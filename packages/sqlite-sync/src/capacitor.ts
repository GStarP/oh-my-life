import { CapacitorHttp } from '@capacitor/core'
import { Filesystem } from '@capacitor/filesystem'
import { Preferences } from '@capacitor/preferences'
import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite'
import { checkVersion, digest } from './cloud'
import type { Database, Driver, HttpRequest, Snapshot } from './driver'

const sqlite = new SQLiteConnection(CapacitorSQLite)

async function exists(name: string) {
  return (await sqlite.isDatabase(name)).result === true
}

async function ensureIdle(name: string) {
  if (!(await sqlite.isConnection(name, false)).result) return
  const db = await sqlite.retrieveConnection(name, false)
  if ((await db.isTransactionActive()).result) throw new Error('Database transaction active')
}

async function close(name: string, readonly = false) {
  if ((await sqlite.isConnection(name, readonly)).result)
    await sqlite.closeConnection(name, readonly)
}

async function scalar(db: Database, pragma: string) {
  return (await db.query('PRAGMA ' + pragma)).values?.[0]?.[pragma]
}

async function open(name: string, version: number): Promise<SQLiteDBConnection> {
  if ((await sqlite.isConnection(name, false)).result)
    return sqlite.retrieveConnection(name, false)
  const db = await sqlite.createConnection(name, false, 'no-encryption', version, false)
  try {
    await db.open()
    await db.execute('PRAGMA foreign_keys = ON;', false)
    if (await scalar(db, 'foreign_keys') !== 1) throw new Error('Foreign keys disabled')
    return db
  } catch (error) {
    await close(name)
    throw error
  }
}

async function url(db: Database) {
  const result = await db.getUrl?.()
  if (!result?.url?.startsWith('file:///')) throw new Error('Invalid database path')
  return result.url
}

async function snapshot(db: Database, version: number): Promise<Snapshot> {
  checkVersion('Local', Number(await scalar(db, 'user_version')), version)
  if ((await db.isTransactionActive()).result) throw new Error('Database transaction active')
  const path = await url(db) + '.snapshot'
  const file = decodeURIComponent(new URL(path).pathname).replaceAll("'", "''")
  // VACUUM INTO also accepts an existing zero-length file.
  await Filesystem.writeFile({ path, data: '' })
  try {
    await db.execute("VACUUM INTO '" + file + "';", false)
    const { data } = await Filesystem.readFile({ path })
    if (typeof data !== 'string' || !data) throw new Error('Empty snapshot')
    return { data, sha256: await digest(data) }
  } finally {
    await Filesystem.deleteFile({ path })
  }
}

async function clearSlot(path: string) {
  const dir = path.slice(0, path.lastIndexOf('/') + 1)
  const files = (await Filesystem.readdir({ path: dir })).files
  for (const suffix of ['-wal', '-shm', '-journal', '']) {
    const target = path + suffix
    if (files.some(f => dir + f.name === target))
      await Filesystem.deleteFile({ path: target })
  }
}

async function prepareSlot(name: string, version: number, source?: Snapshot) {
  await close(name)
  const reader = await sqlite.createConnection(name, false, 'no-encryption', version, true)
  try {
    const path = await url(reader)
    await clearSlot(path)
    if (!source) return
    await Filesystem.writeFile({ path, data: source.data })
    const { data } = await Filesystem.readFile({ path })
    if (typeof data !== 'string' || await digest(data) !== source.sha256)
      throw new Error('Stored snapshot SHA-256 mismatch')
    await reader.open()
    checkVersion('Snapshot', Number(await scalar(reader, 'user_version')), version)
    if (await scalar(reader, 'integrity_check') !== 'ok') throw new Error('Snapshot integrity check failed')
  } finally {
    await close(name, true)
  }
}

async function discard(name: string, version: number) {
  await prepareSlot(name, version)
}

async function install(name: string, version: number, source: Snapshot) {
  await prepareSlot(name, version, source)
  return open(name, version)
}

export const capacitorHttp: Driver['http'] = {
  async request({ url, method, headers, data, text }: HttpRequest) {
    const response = await CapacitorHttp.request({
      url,
      method,
      headers,
      responseType: text ? 'text' : 'arraybuffer',
      disableRedirects: true,
      connectTimeout: 15000,
      readTimeout: 60000,
      ...(data && { data, dataType: 'file' }),
    })
    return {
      status: response.status,
      headers: response.headers ?? {},
      data: typeof response.data === 'string' ? response.data : String(response.data ?? ''),
    }
  },
}

export const capacitorDriver: Driver = {
  kv: {
    get: async key => (await Preferences.get({ key })).value,
    set: (key, value) => Preferences.set({ key, value }),
    remove: key => Preferences.remove({ key }),
  },
  http: capacitorHttp,
  db: { exists, ensureIdle, open, close, snapshot, install, discard },
}
