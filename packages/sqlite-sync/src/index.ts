import { cloud, digestPattern, type ExternalStore } from './cloud'
import type { Database, Driver } from './driver'

export { checkVersion, digest, digestPattern } from './cloud'
export { s3 } from './s3'
export type { Database, Driver, HttpRequest, HttpResponse, Snapshot } from './driver'
export type { ExternalStore }
export type SyncStatus = 'synced' | 'local_changed' | 'remote_changed' | 'conflict'

export interface Replica {
  getDatabase(): Promise<Database>
  check(): Promise<SyncStatus>
  upload(): Promise<void>
  download(): Promise<void>
  configure(store: ExternalStore | null): Promise<void>
  reset(store: ExternalStore | null): Promise<void>
}

interface State {
  active: 'a' | 'b'
  local_sha256: string | null
  remote_sha256: string | null
}

function queue() {
  let pending = Promise.resolve()
  return function enqueue<T>(run: () => Promise<T>) {
    const result = pending.then(run)
    pending = result.then(() => {}, () => {})
    return result
  }
}

export function createReplica(options: {
  local_dir: string
  external_store: ExternalStore | null
  schema_version: number
  driver: Driver
}): Replica {
  const { local_dir: id, schema_version: version, driver } = options
  const { db: dbDriver, kv, http } = driver
  let external_store = options.external_store
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid local_dir')
  if (!Number.isInteger(version) || version < 1 || version > 2147483647)
    throw new Error('Invalid schema_version')

  const key = 'sync:' + id
  const name = (slot: State['active']) => id + '_' + slot
  async function state(): Promise<State | null> {
    const value = await kv.get(key)
    if (value === null) {
      if (await dbDriver.exists(name('a')) || await dbDriver.exists(name('b')))
        throw new Error('Missing replica state')
      return null
    }
    const s = JSON.parse(value)
    const valid = (v: unknown) => typeof v === 'string' && digestPattern.test(v)
    if (!s || !['a', 'b'].includes(s.active) ||
        !(s.local_sha256 === null && s.remote_sha256 === null ||
          valid(s.local_sha256) && valid(s.remote_sha256)))
      throw new Error('Invalid replica state')
    if (!await dbDriver.exists(name(s.active))) throw new Error('Local database missing')
    return s
  }

  function save(active: State['active'], local: string | null, remote = local) {
    return kv.set(key, JSON.stringify({ active, local_sha256: local, remote_sha256: remote }))
  }

  // Keep local access available while a background check waits for R2.
  const access = queue()
  const sync = queue()

  function exportSlot(s: State) {
    return access(async () => dbDriver.snapshot(await dbDriver.open(name(s.active), version), version))
  }

  return {
    getDatabase: () => access(async () => {
      const s = await state()
      const db = await dbDriver.open(name(s?.active ?? 'a'), version)
      if (!s) {
        try {
          await save('a', null)
        } catch (error) {
          await dbDriver.discard(name('a'), version)
          throw error
        }
      }
      return db
    }),

    check: () => sync<SyncStatus>(async () => {
      const store = cloud(external_store, version, http)
      const s = await access(state)
      const remote = await store.head(!!s?.remote_sha256)
      if (!s) {
        if (!remote) throw new Error('Initialize local database first')
        return 'remote_changed'
      }
      const { sha256: local } = await exportSlot(s)
      if (local === remote) {
        if (local !== s.local_sha256 || remote !== s.remote_sha256) await save(s.active, local)
        return 'synced'
      }
      if (!remote) return 'local_changed'
      if (local === s.local_sha256) return remote === s.remote_sha256 ? 'synced' : 'remote_changed'
      return remote === s.remote_sha256 ? 'local_changed' : 'conflict'
    }),

    upload: () => sync(async () => {
      const store = cloud(external_store, version, http)
      const s = await access(state)
      if (!s) throw new Error('Local database missing')
      const file = await exportSlot(s)
      await store.head(!!s.remote_sha256)
      await store.put(file)
      await save(s.active, file.sha256)
    }),

    download: () => sync(() => access(async () => {
      const store = cloud(external_store, version, http)
      const s = await state()
      const slot = s?.active === 'a' ? 'b' : 'a'
      if (s) await dbDriver.ensureIdle(name(s.active))
      const source = await store.get()
      try {
        const db = await dbDriver.install(name(slot), version, source)
        const local = await dbDriver.snapshot(db, version)
        await save(slot, local.sha256, source.sha256)
      } catch (error) {
        await dbDriver.discard(name(slot), version)
        throw error
      }
      if (s) await dbDriver.close(name(s.active))
    })),

    configure: next => sync(async () => {
      external_store = next
    }),

    reset: next => sync(() => access(async () => {
      await dbDriver.ensureIdle(name('a'))
      await dbDriver.ensureIdle(name('b'))
      await dbDriver.discard(name('a'), version)
      await dbDriver.discard(name('b'), version)
      await kv.remove(key)
      external_store = next
    })),
  }
}
