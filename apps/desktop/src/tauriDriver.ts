import { invoke } from '@tauri-apps/api/core'
import type { Database, Driver, HttpRequest, HttpResponse, Snapshot } from 'sqlite-sync'

interface TauriDatabase extends Database {
  readonly name: string
}

const handles = new Map<string, TauriDatabase>()

function createHandle(name: string): TauriDatabase {
  const db: TauriDatabase = {
    name,
    async query(sql, params = []) {
      const values = await invoke<Record<string, unknown>[]>('db_query', { name, sql, params })
      return { values }
    },
    async run(sql, params = []) {
      const changes = await invoke<{ changes: number, lastId: number }>('db_run', { name, sql, params })
      return { changes }
    },
    async execute(sql) {
      await invoke('db_execute', { name, sql })
    },
    async beginTransaction() {
      await invoke('db_execute', { name, sql: 'BEGIN;' })
    },
    async commitTransaction() {
      await invoke('db_execute', { name, sql: 'COMMIT;' })
    },
    async rollbackTransaction() {
      if (await invoke<boolean>('db_is_tx_active', { name })) {
        await invoke('db_execute', { name, sql: 'ROLLBACK;' })
      }
    },
    async isTransactionActive() {
      return { result: await invoke<boolean>('db_is_tx_active', { name }) }
    },
  }
  return db
}

export const tauriDriver: Driver = {
  kv: {
    get: key => invoke<string | null>('kv_get', { key }),
    set: (key, value) => invoke('kv_set', { key, value }),
    remove: key => invoke('kv_remove', { key }),
  },
  http: {
    request: (req: HttpRequest) => invoke<HttpResponse>('http_request', { req }),
  },
  db: {
    exists: name => invoke<boolean>('db_exists', { name }),
    async ensureIdle(name) {
      if (await invoke<boolean>('db_is_tx_active', { name })) {
        throw new Error('Database transaction active')
      }
    },
    async open(name) {
      const existing = handles.get(name)
      if (existing) return existing
      await invoke('db_open', { name })
      const handle = createHandle(name)
      handles.set(name, handle)
      return handle
    },
    async close(name) {
      handles.delete(name)
      await invoke('db_close', { name })
    },
    async snapshot(db, version) {
      const name = (db as TauriDatabase).name
      return invoke<Snapshot>('db_snapshot', { name, version })
    },
    async install(name, version, source) {
      handles.delete(name)
      await invoke('db_install', { name, version, data: source.data, sha256: source.sha256 })
      const handle = createHandle(name)
      handles.set(name, handle)
      return handle
    },
    async discard(name) {
      handles.delete(name)
      await invoke('db_discard', { name })
    },
  },
}
