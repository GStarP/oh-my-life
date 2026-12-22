/// <reference path="./raw.d.ts" />
import { createReplica, s3, type Driver, type ExternalStore, type SyncStatus } from 'sqlite-sync'
import todosSchema from '../todos.sql?raw'
import { access, parseVersion, rows, type StoreStatus } from './db'
import { todos } from './todos'

export type SyncDirection = 'upload' | 'download' | 'synced'
export type SyncChoice = Exclude<SyncDirection, 'synced'> | 'cancel'
export type TodosSyncStage = 'check' | 'upload' | 'download'

export interface TodosSyncOptions {
  onConflict?: () => SyncChoice | Promise<SyncChoice>
  onProgress?: (progress: { stage: TodosSyncStage, current: number, total: number }) => void
}

export interface TodosConfig {
  local_dir: string
  bucket: ExternalStore | null
  prefix?: string
  driver: Driver
  schema?: string
}

function decodeXml(s: string) {
  return s.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"').replaceAll('&apos;', "'")
}

export function parseListBucketXml(xmlText: string) {
  if (typeof DOMParser !== 'undefined') {
    const xml = new DOMParser().parseFromString(xmlText, 'application/xml')
    const text = (tag: string) => xml.querySelector(tag)?.textContent ?? null
    return {
      valid: xml.documentElement.localName === 'ListBucketResult',
      prefix: text('Prefix'),
      isTruncated: text('IsTruncated'),
      nextToken: text('NextContinuationToken'),
      keys: [...xml.querySelectorAll('Contents > Key')].map(el => el.textContent ?? ''),
    }
  }
  const tag = (name: string) => {
    const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xmlText)
    return m ? decodeXml(m[1]) : null
  }
  const keys: string[] = []
  for (const m of xmlText.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) keys.push(decodeXml(m[1]))
  return {
    valid: /<ListBucketResult[\s>]/.test(xmlText),
    prefix: tag('Prefix'),
    isTruncated: tag('IsTruncated'),
    nextToken: tag('NextContinuationToken'),
    keys,
  }
}

export async function verifyBucket(bucket: ExternalStore, http: Driver['http'], prefix = 'data/') {
  if (!/^[\w-]+(\/[\w-]+)*\/$/.test(prefix)) throw Error('无效对象前缀')
  const url = new URL(bucket.url.replace(/\/$/, ''))
  url.searchParams.set('list-type', '2')
  url.searchParams.set('prefix', prefix)
  url.searchParams.set('max-keys', '1')
  const response = await s3({ ...bucket, url: url.href }, http)('GET', {}, undefined, true)
  if (response.status !== 200) throw Error('连接失败 HTTP ' + response.status)
  if (!parseListBucketXml(response.data).valid) throw Error('云端响应无效')
}

export function createTodos({ local_dir, bucket, prefix = 'data/', driver, schema = todosSchema }: TodosConfig) {
  if (!/^[\w-]+(\/[\w-]+)*\/$/.test(prefix)) throw Error('无效对象前缀')
  const version = parseVersion(schema)
  let current = bucket
  const toStore = (next: ExternalStore | null) =>
    next && { ...next, url: next.url.replace(/\/$/, '') + '/' + prefix + 'todos.sqlite' }
  const replica = createReplica({
    local_dir,
    external_store: toStore(current),
    schema_version: version,
    driver,
  })
  const emptyQuery = 'SELECT 1 FROM todos LIMIT 1'
  const api = access(replica, schema, emptyQuery)

  async function choose(status: SyncStatus, options: TodosSyncOptions) {
    if (status === 'synced') return 'synced' as const
    if (status === 'local_changed') return 'upload' as const
    if (status === 'remote_changed') return 'download' as const
    const empty = await api.read(async db => !(await rows(db, emptyQuery)).length)
    if (empty) return 'download' as const
    return await options.onConflict?.() ?? 'cancel'
  }

  return {
    todos: todos(api),
    subscribe: api.subscribe,
    check: (): Promise<StoreStatus> => api.check(),
    sync: (options: TodosSyncOptions = {}) => api.duringSync(async old => {
      if (!current) throw Error('未配置云端')
      const report = (stage: TodosSyncStage) => options.onProgress?.({ stage, current: 1, total: 1 })
      report('check')
      const direction = old ? 'download' : await choose(await replica.check(), options)
      if (direction === 'cancel') return direction
      if (direction === 'download') {
        report('download')
        await api.download()
      } else if (direction === 'upload') {
        report('upload')
        await replica.upload()
      }
      return direction
    }),
    async configure(next: ExternalStore | null) {
      await replica.configure(toStore(next))
      current = next
    },
    reset(next: ExternalStore | null) {
      return api.reset(async () => {
        await replica.reset(toStore(next))
        current = next
      })
    },
    verifyBucket: (target: ExternalStore) => verifyBucket(target, driver.http, prefix),
  }
}
