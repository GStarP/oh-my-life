import { synchronize, verifyBucket } from './sync'
import { bills } from './bills'
import { images } from './images'
import { records } from './records'
import { createReplica, type ExternalStore } from 'sqlite-sync'
import { access, version } from './db'
import { todos } from './todos'

export { PendingImages, verifyBucket, type SyncOptions } from './sync'
export type { ExternalStore } from 'sqlite-sync'
export { icons, editFields, type Icon, type Field, type Template, type Attributes } from './templates'
export type { Bill, BillCategory, BillCategoryInput, BillDirection, BillInput, DailyTotal } from './bills'
export type { LifeRecord, MonthCount, RecordInput } from './records'
export type { Subtask, SubtaskInput, Todo } from './todos'
export type { Change } from './db'
export { deadline, nowAtEight } from './time'

export interface Config {
  local_dir: string
  bucket: ExternalStore | null
  prefix?: string
}

export function createLife({ local_dir, bucket, prefix = 'data/' }: Config) {
  if (!/^[\w-]+(\/[\w-]+)*\/$/.test(prefix)) throw Error('无效对象前缀')
  let current = bucket
  const toStore = (next: ExternalStore | null) =>
    next && { ...next, url: next.url.replace(/\/$/, '') + '/' + prefix + 'database.sqlite' }
  const replica = createReplica({ local_dir, external_store: toStore(current), schema_version: version })
  const api = access(replica)
  const files = images(local_dir)
  return {
    todos: todos(api),
    records: records(api, files),
    bills: bills(api),
    subscribe: api.subscribe,
    sync: synchronize(api, replica, files, () => current, prefix),
    check: api.check,
    async configure(next: ExternalStore | null) {
      await replica.configure(toStore(next))
      current = next
    },
    reset(next: ExternalStore | null) {
      return api.reset(async () => {
        await replica.reset(toStore(next))
        await files.clear()
        current = next
      })
    },
  }
}
