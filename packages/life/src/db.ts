import type { Database, Replica, SyncStatus } from 'sqlite-sync'

export type Change = 'todos' | 'records' | 'records.templates' | 'bills' | 'bills.categories' | 'database'
export type StoreStatus = SyncStatus | 'needs_download'
export type Access = ReturnType<typeof access>

export function parseVersion(schema: string) {
  const v = Number(schema.match(/PRAGMA user_version = (\d+);/)?.[1])
  if (!Number.isInteger(v) || v < 1) throw Error('无效数据库版本号')
  return v
}

export async function rows<T>(db: Database, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).values as T[] ?? []
}

export async function run(db: Database, sql: string, params: unknown[] = []) {
  const result = (await db.run(sql, params, false)).changes
  if (!result?.changes) throw Error('目标不存在')
  return result
}

async function initialize(db: Database, schema: string, version: number) {
  const [{ user_version }] = await rows<{ user_version: number }>(db, 'PRAGMA user_version')
  if (user_version !== 0) return user_version
  if ((await rows(db, "SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1")).length)
    throw Error('无法识别本地数据库')
  try {
    await db.execute(schema, false)
  } catch (error) {
    if ((await db.isTransactionActive()).result) await db.rollbackTransaction()
    throw error
  }
  return version
}

export function access(replica: Replica, schema: string, isEmptyQuery?: string) {
  const version = parseVersion(schema)
  const listeners = new Set<(change: Change) => void>()
  let pending = Promise.resolve()
  let syncing = false
  let initialized: Database | undefined

  function queue<T>(task: () => Promise<T>) {
    const result = pending.then(task)
    pending = result.then(() => {}, () => {})
    return result
  }

  function notify(change: Change) {
    for (const listener of listeners) {
      try { listener(change) } catch (error) { console.error(error) }
    }
  }

  async function current(allowOld = false) {
    const db = await replica.getDatabase()
    if (db !== initialized) {
      const actual = await initialize(db, schema, version)
      if (actual > version) throw Error('请升级应用')
      if (actual !== version) {
        if (allowOld && actual > 0) return null
        throw Error('请点击右上角同步最新数据')
      }
      initialized = db
    }
    return db
  }

  function read<T>(task: (db: Database) => Promise<T>) {
    return queue(async () => task((await current())!))
  }

  function write<T>(change: Change, task: (db: Database) => Promise<T>,
                    after?: (db: Database) => Promise<void>) {
    if (syncing) return Promise.reject<T>(Error('正在同步'))
    return read(async db => {
      await db.beginTransaction()
      let result: T
      let changed: boolean
      try {
        const count = async () => (await rows<{ n: number }>(db, 'SELECT total_changes() AS n'))[0].n
        const before = await count()
        result = await task(db)
        changed = await count() !== before
        await db.commitTransaction()
      } catch (error) {
        if ((await db.isTransactionActive()).result) await db.rollbackTransaction()
        throw error
      }
      if (changed) {
        notify(change)
        // Failed file reclamation can be retried during sync. The SQL commit already succeeded.
        if (after) await after(db).catch(error => console.warn(error))
      }
      return result
    })
  }

  async function isEmpty(db: Database) {
    if (!isEmptyQuery) return false
    return !(await rows(db, isEmptyQuery)).length
  }

  return {
    version,
    read,
    write,
    subscribe(listener: (change: Change) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async check(): Promise<StoreStatus> {
      if (syncing) throw Error('正在同步')
      const db = await queue(() => current(true))
      if (db === null) return 'needs_download'
      const status = await replica.check()
      if (status === 'conflict' && await queue(() => isEmpty(db))) return 'remote_changed'
      return status
    },
    async duringSync<T>(task: (old: boolean) => Promise<T>) {
      if (syncing) throw Error('正在同步')
      syncing = true
      try {
        const db = await queue(() => current(true))
        return await task(db === null)
      } finally {
        syncing = false
      }
    },
    download: () => queue(async () => {
      await replica.download()
      await current()
      notify('database')
    }),
    async reset(task: () => Promise<void>) {
      if (syncing) throw Error('正在同步')
      syncing = true
      try {
        await queue(async () => {
          await task()
          initialized = undefined
        })
        notify('database')
      } finally {
        syncing = false
      }
    },
  }
}
