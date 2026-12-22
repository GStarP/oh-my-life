import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import * as esbuild from '../../sqlite-sync/node_modules/esbuild/lib/main.js'

const pkgDir = fileURLToPath(new URL('..', import.meta.url))
const todosSql = await readFile(join(pkgDir, 'todos.sql'), 'utf8')
const mainSql = await readFile(join(pkgDir, 'schema.sql'), 'utf8')

// Bundle packages/life/src/index.ts in-memory with ?raw SQL loader so Node can import it directly.
const built = await esbuild.build({
  entryPoints: [join(pkgDir, 'src/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  write: false,
  plugins: [{
    name: 'raw-sql',
    setup(build) {
      build.onResolve({ filter: /\?raw$/ }, args => ({
        path: join(args.resolveDir, args.path.slice(0, -4)),
        namespace: 'raw',
      }))
      build.onLoad({ filter: /.*/, namespace: 'raw' }, async args => ({
        contents: `export default ${JSON.stringify(await readFile(args.path, 'utf8'))}`,
        loader: 'js',
      }))
    },
  }],
})

const lifeMod = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'))
const { createLife, createTodos, combineSyncStatus } = lifeMod

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function createMockS3Http() {
  const objects = new Map() // key -> { body: Buffer, headers: Record<string, string> }
  return {
    objects,
    http: {
      async request({ url, method, headers = {}, data, text }) {
        const u = new URL(url)
        if (method === 'GET' && u.searchParams.get('list-type') === '2') {
          const prefix = u.searchParams.get('prefix') ?? ''
          const keys = [...objects.keys()].filter(k => k.startsWith(prefix)).sort()
          const contents = keys.map(k => `<Contents><Key>${k}</Key></Contents>`).join('')
          const xml = `<ListBucketResult><Prefix>${prefix}</Prefix><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`
          return { status: 200, headers: { 'content-type': 'application/xml' }, data: xml }
        }
        // Strip leading /bucket/
        const parts = u.pathname.replace(/^\/+/, '').split('/')
        const key = parts.slice(1).join('/')
        if (method === 'PUT') {
          const buf = Buffer.from(data ?? '', 'base64')
          const meta = {}
          for (const [k, v] of Object.entries(headers)) {
            if (k.toLowerCase().startsWith('x-amz-meta-')) meta[k.toLowerCase()] = v
          }
          objects.set(key, { body: buf, headers: meta })
          return { status: 200, headers: {}, data: '' }
        }
        if (method === 'DELETE') {
          objects.delete(key)
          return { status: 204, headers: {}, data: '' }
        }
        const entry = objects.get(key)
        if (!entry) {
          if (method === 'HEAD') return { status: 404, headers: {}, data: '' }
          return { status: 404, headers: {}, data: '<Error><Code>NoSuchKey</Code></Error>' }
        }
        if (method === 'HEAD') return { status: 200, headers: { ...entry.headers }, data: '' }
        return {
          status: 200,
          headers: { ...entry.headers },
          data: text ? entry.body.toString('utf8') : entry.body.toString('base64'),
        }
      },
    },
  }
}

function createNodeDriver(rootDir, http) {
  const dbDir = join(rootDir, 'dbs')
  const kvFile = join(rootDir, 'kv.json')
  const openConns = new Map()
  const dbPath = name => join(dbDir, name + '.sqlite')

  async function readKv() {
    try { return JSON.parse(await readFile(kvFile, 'utf8')) }
    catch (e) { if (e?.code === 'ENOENT') return {}; throw e }
  }
  async function writeKv(data) {
    await mkdir(rootDir, { recursive: true })
    await writeFile(kvFile + '.tmp', JSON.stringify(data), 'utf8')
    await rename(kvFile + '.tmp', kvFile)
  }
  async function exists(name) {
    try { await stat(dbPath(name)); return true } catch { return false }
  }
  function wrap(raw, path) {
    const conn = {
      raw, path, inTx: false,
      db: {
        async query(sql, params = []) { return { values: raw.prepare(sql).all(...params) } },
        async run(sql, params = []) {
          const res = raw.prepare(sql).run(...params)
          return { changes: { changes: Number(res.changes), lastId: Number(res.lastInsertRowid) } }
        },
        async execute(sql) { raw.exec(sql) },
        async beginTransaction() { raw.exec('BEGIN;'); conn.inTx = true },
        async commitTransaction() { raw.exec('COMMIT;'); conn.inTx = false },
        async rollbackTransaction() { if (conn.inTx) { raw.exec('ROLLBACK;'); conn.inTx = false } },
        async isTransactionActive() { return { result: conn.inTx } },
      },
    }
    return conn
  }
  async function close(name) {
    const c = openConns.get(name)
    if (!c) return
    openConns.delete(name)
    c.raw.close()
  }
  async function open(name) {
    const existing = openConns.get(name)
    if (existing) return existing.db
    await mkdir(dbDir, { recursive: true })
    const path = dbPath(name)
    const raw = new DatabaseSync(path)
    raw.exec('PRAGMA foreign_keys = ON;')
    if (raw.prepare('PRAGMA foreign_keys').get()?.foreign_keys !== 1) throw Error('Foreign keys disabled')
    const conn = wrap(raw, path)
    openConns.set(name, conn)
    return conn.db
  }
  async function clearSlot(path) {
    for (const suffix of ['-wal', '-shm', '-journal', '']) await rm(path + suffix, { force: true })
  }

  return {
    kv: {
      async get(key) { const all = await readKv(); return Object.hasOwn(all, key) ? all[key] : null },
      async set(key, value) { const all = await readKv(); all[key] = value; await writeKv(all) },
      async remove(key) { const all = await readKv(); delete all[key]; await writeKv(all) },
    },
    http,
    db: {
      exists,
      async ensureIdle(name) { if (openConns.get(name)?.inTx) throw Error('Database transaction active') },
      open: name => open(name),
      close: name => close(name),
      async snapshot(db, version) {
        const conn = [...openConns.values()].find(c => c.db === db)
        const uv = conn.raw.prepare('PRAGMA user_version').get()?.user_version
        if (uv !== version) throw Error(`Local schema version ${uv}, expected ${version}`)
        const snap = conn.path + '.snapshot'
        await rm(snap, { force: true })
        try {
          conn.raw.exec(`VACUUM INTO '${snap.replaceAll("'", "''")}';`)
          const buf = await readFile(snap)
          return { data: buf.toString('base64'), sha256: sha256(buf) }
        } finally {
          await rm(snap, { force: true })
        }
      },
      async install(name, version, source) {
        await close(name)
        await mkdir(dbDir, { recursive: true })
        const path = dbPath(name)
        await clearSlot(path)
        const buf = Buffer.from(source.data, 'base64')
        await writeFile(path, buf)
        const reader = new DatabaseSync(path, { readOnly: true })
        try {
          const uv = reader.prepare('PRAGMA user_version').get()?.user_version
          if (uv !== version) throw Error(`Snapshot schema version ${uv}, expected ${version}`)
          if (reader.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok')
            throw Error('Snapshot integrity check failed')
        } finally {
          reader.close()
        }
        return open(name)
      },
      async discard(name) {
        await close(name)
        await clearSlot(dbPath(name))
      },
    },
    closeAll() {
      for (const c of openConns.values()) c.raw.close()
      openConns.clear()
    },
  }
}

function createMemoryImages() {
  const map = new Map()
  return {
    async list() { return new Set(map.keys()) },
    async get(h) { if (!map.has(h)) throw Error('missing'); return map.get(h) },
    async put(h, data) { map.set(h, data) },
    async save() { return [] },
    async clear() { map.clear() },
    async remove(h) { map.delete(h) },
  }
}

const root = await mkdtemp(join(tmpdir(), 'oml-dual-'))
const s3 = createMockS3Http()
const bucket = { url: 'https://r2.example.com/oh-my-life', accessKeyId: 'k', secretAccessKey: 's' }
const desktopDriver = createNodeDriver(join(root, 'desktop'), s3.http)
const androidDriver = createNodeDriver(join(root, 'android'), s3.http)

try {
  const desktop = createTodos({ local_dir: 'todos', bucket, driver: desktopDriver, schema: todosSql })
  const android = createLife({
    local_dir: 'life',
    bucket,
    driver: androidDriver,
    images: createMemoryImages(),
    schema: mainSql,
    todosSchema: todosSql,
  })

  // 1. Desktop creates todos & uploads only data/todos.sqlite.
  const t1 = await desktop.todos.create({ title: '桌面待办 1' })
  await desktop.todos.update(t1, { subtasks: [{ title: '子项 A', completed: true }] })
  assert.equal(await desktop.check(), 'local_changed')
  assert.equal(await desktop.sync(), 'upload')
  assert.equal(s3.objects.has('data/todos.sqlite'), true)
  assert.equal(s3.objects.has('data/database.sqlite'), false)

  // 2. Android adds a bill locally before ever syncing -> todos is remote_changed (empty local), main is local_changed -> mixed!
  const cat = await android.bills.categories.save({ direction: 'expense', name: '吃喝', icon: 'utensils' })
  await android.bills.save({ occurred_at: '2026-12-22 10:00:00', amount_cents: 1500, category_id: cat, note: '咖啡' })
  const status1 = await android.check()
  assert.deepEqual(status1, { todos: 'remote_changed', main: 'local_changed' })
  assert.equal(combineSyncStatus(status1), 'mixed')

  // One-click sync on Android downloads todos AND uploads main with ZERO conflict!
  let conflictCalled = false
  const res1 = await android.sync({ onConflict: () => { conflictCalled = true; return 'cancel' } })
  assert.equal(conflictCalled, false)
  assert.deepEqual(res1, { todos: 'download', main: 'upload' })
  assert.equal((await android.todos.list())[0].title, '桌面待办 1')
  assert.equal((await android.todos.list())[0].subtasks[0].completed, true)

  // 3. Daily cross-device flow: Desktop edits todo & uploads; Android adds record & bill -> mixed, ZERO conflict!
  await desktop.todos.create({ title: '桌面待办 2' })
  assert.equal(await desktop.sync(), 'upload')
  await android.records.save({ occurred_at: '2026-12-22 12:00:00', type: '日记', name: '午饭' })
  const status2 = await android.check()
  assert.deepEqual(status2, { todos: 'remote_changed', main: 'local_changed' })
  assert.equal(combineSyncStatus(status2), 'mixed')
  assert.deepEqual(await android.sync(), { todos: 'download', main: 'upload' })
  assert.equal((await android.todos.list()).length, 2)
  assert.equal((await android.records.list()).items.length, 1)

  // 4. Real conflict on todos only: both Desktop and Android edit todos -> Android prompts onConflict('todos') ONLY.
  await desktop.todos.create({ title: '桌面冲突项' })
  await desktop.sync()
  await android.todos.create({ title: '手机冲突项' })
  const status3 = await android.check()
  assert.deepEqual(status3, { todos: 'conflict', main: 'synced' })
  assert.equal(combineSyncStatus(status3), 'conflict')
  const scopes = []
  assert.deepEqual(await android.sync({ onConflict: scope => { scopes.push(scope); return 'cancel' } }), {
    todos: 'cancel',
    main: 'cancel',
  })
  assert.deepEqual(scopes, ['todos'])
  assert.deepEqual(await android.sync({ onConflict: () => 'upload' }), { todos: 'upload', main: 'synced' })
  assert.equal(await desktop.check(), 'remote_changed')
  assert.equal(await desktop.sync(), 'download')
  assert.equal((await desktop.todos.list()).some(t => t.title === '手机冲突项'), true)

  // 5. Simulate Android v3 -> v4 upgrade: local main DB is v3 (old), local todos DB doesn't exist yet.
  const upgDriver = createNodeDriver(join(root, 'upgrade'), s3.http)
  const oldDbDir = join(root, 'upgrade', 'dbs')
  await mkdir(oldDbDir, { recursive: true })
  const oldRaw = new DatabaseSync(join(oldDbDir, 'life_a.sqlite'))
  oldRaw.exec('CREATE TABLE todos (id INTEGER PRIMARY KEY); PRAGMA user_version = 3;')
  oldRaw.close()
  await upgDriver.kv.set('sync:life', JSON.stringify({ active: 'a', local_sha256: null, remote_sha256: null }))

  const upgraded = createLife({
    local_dir: 'life',
    bucket,
    driver: upgDriver,
    images: createMemoryImages(),
    schema: mainSql,
    todosSchema: todosSql,
  })
  // Reading records fails with upgrade prompt; check() returns needs_download for main and remote_changed for todos.
  await assert.rejects(() => upgraded.records.list(), /请点击右上角同步最新数据/)
  const upgStatus = await upgraded.check()
  assert.deepEqual(upgStatus, { todos: 'remote_changed', main: 'needs_download' })
  assert.equal(combineSyncStatus(upgStatus), 'remote_changed')
  // One-click sync downloads both v1 todos.sqlite and v4 database.sqlite with zero conflict prompt!
  assert.deepEqual(await upgraded.sync(), { todos: 'download', main: 'download' })
  assert.equal((await upgraded.todos.list()).some(t => t.title === '手机冲突项'), true)
  assert.equal((await upgraded.records.list()).items.length, 1)
  assert.equal((await upgraded.bills.list()).items.length, 1)
  upgDriver.closeAll()

  // 6. Verify reset emits database once and clears both stores.
  let dbEvents = 0
  android.subscribe(c => { if (c === 'database') dbEvents++ })
  await android.reset(bucket)
  assert.equal(dbEvents, 1)
  assert.equal((await android.todos.list()).length, 0)
  assert.equal((await android.records.list()).items.length, 0)
  assert.deepEqual(await android.check(), { todos: 'remote_changed', main: 'remote_changed' })

  console.log('ALL DUAL-DB SYNC TESTS PASSED')
} finally {
  desktopDriver.closeAll()
  androidDriver.closeAll()
  await rm(root, { recursive: true, force: true })
}
