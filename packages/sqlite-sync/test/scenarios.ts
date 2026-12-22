import { Filesystem } from '@capacitor/filesystem'
import { Preferences } from '@capacitor/preferences'
import { createReplica, type ExternalStore, type Replica } from '../src'
import { capacitorDriver } from '../src/capacitor'

function replica(local_dir: string, external_store: ExternalStore | null, schema_version = 1) {
  return createReplica({ local_dir, external_store, schema_version, driver: capacitorDriver })
}

function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) throw Error('Expected ' + expected + ', got ' + actual)
}

async function fails(action: () => Promise<unknown>, message: string) {
  try {
    await action()
  } catch (e) {
    if (String(e).includes(message)) return
    throw e
  }
  throw Error('Expected failure: ' + message)
}

async function init(r: Replica, value: number) {
  const db = await r.getDatabase()
  await db.execute(`
    CREATE TABLE items(id INTEGER PRIMARY KEY, value INTEGER, payload BLOB);
    CREATE TABLE refs(id INTEGER REFERENCES items(id));
    INSERT INTO items VALUES (1, ${value}, randomblob(163000));
    PRAGMA user_version = 1;
  `)
}

async function verify(r: Replica, value: number) {
  const db = await r.getDatabase()
  equal((await db.query('SELECT value FROM items')).values?.[0].value, value)
  await fails(() => db.run('INSERT INTO refs VALUES (999)'), 'FOREIGN KEY')
}

// Local-only use, first upload/download and two independent copies.
export async function initial(store: ExternalStore) {
  const offline = replica('offline', null)
  await init(offline, 42)
  for (const op of [offline.check, offline.download, offline.upload]) await fails(op, 'not configured')
  await verify(offline, 42)
  const a = replica('left', store), b = replica('right', store)
  await init(a, 1)
  equal(await a.check(), 'local_changed')
  await replica('left', store).upload()
  equal(await b.check(), 'remote_changed')
  await replica('right', store).download()
  await verify(b, 1)
  for (const r of [a, b]) equal(await r.check(), 'synced')
  // Verify configure preserves data and reset clears both slots and baseline.
  const temp = replica('temp_reset', null)
  const tdb = await temp.getDatabase()
  await tdb.execute('CREATE TABLE items (id INTEGER PRIMARY KEY, n INTEGER) STRICT;', false)
  await tdb.run('INSERT INTO items VALUES (1, 99)')
  await temp.configure(store)
  equal((await (await temp.getDatabase()).query('SELECT n FROM items')).values?.[0]?.n, 99)
  await temp.reset(null)
  equal((await Preferences.get({ key: 'sync:temp_reset' })).value, null)
  const fresh = await temp.getDatabase()
  equal((await fresh.query("SELECT name FROM sqlite_master WHERE type='table' AND name='items'")).values?.length ?? 0, 0)
  await temp.reset(null)
}

// Verify persistence after an actual process restart.
export async function restart(store: ExternalStore) {
  await verify(replica('offline', null), 42)
  for (const id of ['left', 'right']) {
    const r = replica(id, store)
    await verify(r, 1)
    equal(await r.check(), 'synced')
  }
}

async function update(r: Replica, value: number) {
  await (await r.getDatabase()).run('UPDATE items SET value = ?', [value])
}

// Exercise both choices after divergence and reuse each slot after closing its connection.
export async function changes(store: ExternalStore) {
  const a = replica('left', store), b = replica('right', store)
  await update(a, 2)
  equal(await a.check(), 'local_changed')
  await a.upload()
  equal(await b.check(), 'remote_changed')
  await update(b, 3)
  equal(await b.check(), 'conflict')
  await verify(b, 3)
  await b.upload()
  const pathA = (await (await a.getDatabase()).getUrl!()).url!
  await a.download()
  await verify(a, 3)
  const pathB = (await (await a.getDatabase()).getUrl!()).url!
  if (pathA === pathB) throw Error('Slot did not change')
  await update(b, 4)
  await b.upload()
  await update(a, 5)
  equal(await a.check(), 'conflict')
  await a.download()
  await verify(a, 4)
  equal((await (await a.getDatabase()).getUrl!()).url, pathA)
  // A non-empty directory at the journal path prevents safe slot cleanup.
  const path = pathB + '-journal'
  await Filesystem.mkdir({ path })
  await Filesystem.writeFile({ path: path + '/keep', data: 'AQ==' })
  const before = await Preferences.get({ key: 'sync:left' })
  try {
    await fails(a.download, '')
    equal((await Preferences.get({ key: 'sync:left' })).value, before.value)
    await verify(a, 4)
  } finally {
    await Filesystem.rmdir({ path, recursive: true })
  }
  await Preferences.set({ key: 'rightPath', value: (await (await b.getDatabase()).getUrl!()).url! })
  equal(await a.check(), 'synced')
}

// Fresh copies with no baseline, failed validation, and recovery after losing a PUT response.
export async function failures(store: ExternalStore) {
  const a = replica('left', store)
  await verify(a, 4)
  equal(await a.check(), 'synced')
  // Remove the closed working file after restart, then restore it.
  const path = (await Preferences.get({ key: 'rightPath' })).value!
  const right = replica('right', store)
  await Filesystem.rename({ from: path, to: path + '.hold' })
  try {
    await fails(right.getDatabase, 'Local database missing')
    await fails(right.check, 'Local database missing')
  } finally {
    await Filesystem.rename({ from: path + '.hold', to: path })
  }
  const saved = await Preferences.get({ key: 'sync:right' })
  await Preferences.remove({ key: 'sync:right' })
  await fails(right.getDatabase, 'Missing replica state')
  await Preferences.set({ key: 'sync:right', value: saved.value! })
  await verify(right, 4)
  const other = replica('fresh', store)
  await init(other, 9)
  equal(await other.check(), 'conflict')
  const db = await a.getDatabase()
  await db.beginTransaction()
  await fails(a.download, 'transaction active')
  await db.rollbackTransaction()
  await fails(replica('left', store, 2).upload, 'Local schema version')
  await fails(replica('left', store, 2).download, 'Remote schema version')
  await verify(a, 4)
  const key = 'sync:left'
  const before = await Preferences.get({ key })
  await update(a, 6)
  await a.upload()
  // Simulate PUT success with no acknowledgement by restoring the pre-PUT baseline.
  await Preferences.set({ key, value: before.value! })
  equal(await a.check(), 'synced')
  await update(a, 4)
  await a.upload()
  const active = JSON.parse((await Preferences.get({ key })).value!).active
  await Preferences.set({ key, value: JSON.stringify({ active, local_sha256: null, remote_sha256: null }) })
  equal(await a.check(), 'synced')
}

// Each bad object must leave both the active database and its baseline intact.
export async function invalid(store: ExternalStore, message: string) {
  const r = replica('left', store)
  const before = await Preferences.get({ key: 'sync:left' })
  await fails(r.download, message)
  if (message === 'Invalid snapshot metadata') {
    await fails(r.upload, message)
    await fails(r.check, message)
  }
  if (message === 'Snapshot integrity check failed') {
    const empty = replica('retry', store)
    await fails(empty.download, message)
    equal(await empty.check(), 'remote_changed')
  }
  equal((await Preferences.get({ key: 'sync:left' })).value, before.value)
  await verify(r, 4)
}

// Replacing an older database is allowed only in the download direction.
export async function upgradeFault(store: ExternalStore, message: string) {
  const r = replica('left', store, 2)
  const before = await Preferences.get({ key: 'sync:left' })
  await fails(r.upload, 'Local schema version')
  await fails(replica('left', { ...store, url: 'https://127.0.0.1:1/offline.sqlite' }, 2).download, '')
  await fails(r.download, message)
  equal((await Preferences.get({ key: 'sync:left' })).value, before.value)
  // Original v1 database must still be intact and readable by a v1 handle.
  await verify(replica('left', store, 1), 4)
}

export async function upgrade(store: ExternalStore) {
  const r = replica('left', store, 2)
  await fails(r.upload, 'Local schema version')
  await r.download()
  await verify(r, 4)
  equal(await r.check(), 'synced')
  // Subsequent edits and uploads after upgrade use the new v2 baseline.
  await update(r, 7)
  equal(await r.check(), 'local_changed')
  await r.upload()
  equal(await r.check(), 'synced')
  await verify(r, 7)
}

// A missing cloud object must not be silently recreated.
export async function missing(store: ExternalStore) {
  const r = replica('left', store, 2)
  await fails(r.check, 'Remote database missing')
  await fails(r.upload, 'Remote database missing')
  await verify(r, 7)
}
