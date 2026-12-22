/// <reference path="./raw.d.ts" />
import { createReplica, type Driver, type ExternalStore } from 'sqlite-sync'
import mainSchema from '../schema.sql?raw'
import { bills } from './bills'
import { access, parseVersion, type Change } from './db'
import type { Images } from './images-api'
import { records } from './records'
import {
  combineSyncStatus, MAIN_EMPTY_QUERY, PendingImages, synchronizeMain,
  type AggregatedSyncStatus, type LifeSyncStatus, type SyncOptions, type SyncProgress, type SyncResult,
  type SyncScope, type SyncStage,
} from './sync'
import { createTodos, verifyBucket, type SyncChoice, type SyncDirection, type TodosConfig, type TodosSyncOptions, type TodosSyncStage } from './todos-client'

export {
  combineSyncStatus, createTodos, PendingImages, verifyBucket,
  type AggregatedSyncStatus, type LifeSyncStatus, type SyncChoice, type SyncDirection,
  type SyncOptions, type SyncProgress, type SyncResult, type SyncScope, type SyncStage,
  type TodosConfig, type TodosSyncOptions, type TodosSyncStage,
}
export type { Driver, ExternalStore } from 'sqlite-sync'
export type { ImageInput, Images } from './images-api'
export { icons, editFields, type Icon, type Field, type Template, type Attributes } from './templates'
export type { Bill, BillCategory, BillCategoryInput, BillDirection, BillInput, DailyTotal } from './bills'
export type { LifeRecord, MonthCount, RecordInput } from './records'
export type { Subtask, SubtaskInput, Todo } from './todos'
export type { Change, StoreStatus } from './db'
export { deadline, nowAtEight } from './time'

export interface Config {
  local_dir: string
  bucket: ExternalStore | null
  prefix?: string
  driver: Driver
  images: Images
  schema?: string
  todosSchema?: string
}

export function createLife({ local_dir, bucket, prefix = 'data/', driver, images, schema = mainSchema, todosSchema }: Config) {
  if (!/^[\w-]+(\/[\w-]+)*\/$/.test(prefix)) throw Error('无效对象前缀')
  let current = bucket
  let syncing = false
  let resetting = false
  const listeners = new Set<(change: Change) => void>()
  const emit = (change: Change) => {
    for (const listener of listeners) {
      try { listener(change) } catch (error) { console.error(error) }
    }
  }
  const mainVersion = parseVersion(schema)
  const toMainStore = (next: ExternalStore | null) =>
    next && { ...next, url: next.url.replace(/\/$/, '') + '/' + prefix + 'database.sqlite' }

  const todosClient = createTodos({
    local_dir: local_dir + '_todos',
    bucket: current,
    prefix,
    driver,
    schema: todosSchema,
  })
  const mainReplica = createReplica({
    local_dir,
    external_store: toMainStore(current),
    schema_version: mainVersion,
    driver,
  })
  const mainApi = access(mainReplica, schema, MAIN_EMPTY_QUERY)
  const syncMain = synchronizeMain(mainApi, mainReplica, images, () => current, driver.http, prefix)

  todosClient.subscribe(change => { if (!resetting) emit(change) })
  mainApi.subscribe(change => { if (!resetting) emit(change) })

  return {
    todos: todosClient.todos,
    records: records(mainApi, images),
    bills: bills(mainApi),
    subscribe(listener: (change: Change) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async check(): Promise<LifeSyncStatus> {
      if (syncing) throw Error('正在同步')
      const [todosStatus, mainStatus] = await Promise.all([todosClient.check(), mainApi.check()])
      return { todos: todosStatus, main: mainStatus }
    },
    async sync(options: SyncOptions = {}): Promise<SyncResult> {
      if (syncing) throw Error('正在同步')
      syncing = true
      try {
        const todosResult = await todosClient.sync({
          onConflict: () => options.onConflict?.('todos') ?? 'cancel',
          onProgress: p => options.onProgress?.({ ...p, scope: 'todos' }),
        })
        if (todosResult === 'cancel') return { todos: 'cancel', main: 'cancel' }
        const mainResult = await syncMain({
          onConflict: () => options.onConflict?.('main') ?? 'cancel',
          onProgress: options.onProgress,
        })
        return { todos: todosResult, main: mainResult }
      } finally {
        syncing = false
      }
    },
    async configure(next: ExternalStore | null) {
      await Promise.all([todosClient.configure(next), mainReplica.configure(toMainStore(next))])
      current = next
    },
    async reset(next: ExternalStore | null) {
      if (syncing) throw Error('正在同步')
      syncing = true
      resetting = true
      try {
        await todosClient.reset(next)
        await mainApi.reset(async () => {
          await mainReplica.reset(toMainStore(next))
          await images.clear()
          current = next
        })
      } finally {
        resetting = false
        syncing = false
      }
      emit('database')
    },
    verifyBucket: (target: ExternalStore) => verifyBucket(target, driver.http, prefix),
  }
}
