import { digestPattern, s3, type Driver, type ExternalStore, type Replica, type SyncStatus } from 'sqlite-sync'
import { rows, type Access, type StoreStatus } from './db'
import type { Images } from './images-api'
import { parseListBucketXml, type SyncChoice, type SyncDirection } from './todos-client'

export type SyncScope = 'todos' | 'main'
export type SyncStage = 'check' | 'upload' | 'download' | 'list' | 'uploadImages' | 'downloadImages' | 'cleanup'

export interface SyncProgress {
  scope?: SyncScope
  stage: SyncStage
  current: number
  total: number
}

export interface SyncOptions {
  onConflict?: (scope: SyncScope) => SyncChoice | Promise<SyncChoice>
  onProgress?: (progress: SyncProgress) => void
}

export interface LifeSyncStatus {
  todos: StoreStatus
  main: StoreStatus
}

export type AggregatedSyncStatus = 'synced' | 'local_changed' | 'remote_changed' | 'mixed' | 'conflict'

export interface SyncResult {
  todos: SyncDirection | 'cancel'
  main: SyncDirection | 'cancel'
}

export function combineSyncStatus(status: LifeSyncStatus): AggregatedSyncStatus {
  if (status.todos === 'conflict' || status.main === 'conflict') return 'conflict'
  const hasUpload = status.todos === 'local_changed' || status.main === 'local_changed'
  const hasDownload = status.todos === 'remote_changed' || status.todos === 'needs_download'
    || status.main === 'remote_changed' || status.main === 'needs_download'
  if (hasUpload && hasDownload) return 'mixed'
  if (hasUpload) return 'local_changed'
  if (hasDownload) return 'remote_changed'
  return 'synced'
}

export class PendingImages extends Error {
  constructor(public remaining: number, cause: unknown) {
    super(`数据库已同步，仍有 ${remaining} 张图片待下载`, { cause })
  }
}

export const MAIN_EMPTY_QUERY = `SELECT 1 FROM records
  UNION ALL SELECT 1 FROM record_templates
  UNION ALL SELECT 1 FROM bill_categories
  UNION ALL SELECT 1 FROM bills LIMIT 1`

function remoteImages(bucket: ExternalStore, http: Driver['http'], prefix: string) {
  const base = bucket.url.replace(/\/$/, '')
  function object(hash: string) {
    if (!digestPattern.test(hash)) throw Error('无效图片摘要')
    return s3({ ...bucket, url: base + '/' + prefix + hash }, http)
  }

  async function list() {
    const url = new URL(base)
    url.searchParams.set('list-type', '2')
    url.searchParams.set('prefix', prefix)
    const images = new Set<string>()
    while (true) {
      const response = await s3({ ...bucket, url: url.href }, http)('GET', {}, undefined, true)
      if (response.status !== 200) throw Error('列出图片失败 HTTP ' + response.status)
      const parsed = parseListBucketXml(response.data)
      if (!parsed.valid || parsed.prefix !== prefix) throw Error('无效图片列表')
      for (const key of parsed.keys) {
        const hash = key.slice(prefix.length)
        if (key.startsWith(prefix) && digestPattern.test(hash)) images.add(hash)
      }
      if (parsed.isTruncated === 'false') return images
      const token = parsed.nextToken
      if (!token || token === url.searchParams.get('continuation-token')) throw Error('无效图片分页')
      url.searchParams.set('continuation-token', token)
    }
  }
  return {
    list,
    async get(hash: string) {
      const result = await object(hash)('GET')
      if (result.status !== 200) throw Error('下载图片失败 HTTP ' + result.status)
      return result.data
    },
    async put(hash: string, data: string) {
      const result = await object(hash)('PUT', { 'content-type': 'image/webp', 'x-amz-content-sha256': hash }, data)
      if (result.status !== 200) throw Error('上传图片失败 HTTP ' + result.status)
    },
    async remove(hash: string) {
      const result = await object(hash)('DELETE')
      if (result.status !== 204 && result.status !== 200) throw Error('删除图片失败 HTTP ' + result.status)
    },
  }
}

async function chooseMain(api: Access, status: SyncStatus, onConflict?: () => SyncChoice | Promise<SyncChoice>) {
  if (status === 'synced') return 'synced' as const
  if (status === 'local_changed') return 'upload' as const
  if (status === 'remote_changed') return 'download' as const
  const empty = await api.read(async db => !(await rows(db, MAIN_EMPTY_QUERY)).length)
  if (empty) return 'download' as const
  return await onConflict?.() ?? 'cancel'
}

export function synchronizeMain(
  api: Access,
  replica: Replica,
  local: Images,
  getBucket: () => ExternalStore | null,
  http: Driver['http'],
  prefix: string,
) {
  return (options: {
    onConflict?: () => SyncChoice | Promise<SyncChoice>
    onProgress?: (progress: SyncProgress) => void
  } = {}) => api.duringSync(async old => {
    const bucket = getBucket()
    if (!bucket) throw Error('未配置云端')
    const remote = remoteImages(bucket, http, prefix + 'images/')
    const report = (stage: SyncStage, current = 1, total = 1) =>
      options.onProgress?.({ scope: 'main', stage, current, total })
    report('check')
    const direction = old ? 'download' : await chooseMain(api, await replica.check(), options.onConflict)
    if (direction === 'cancel') return direction
    if (direction === 'download') {
      report('download')
      await api.download()
    }

    report('list')
    const refs = await api.read(async db => new Set((await rows<{ sha256: string }>(db,
      'SELECT DISTINCT sha256 FROM record_images ORDER BY sha256')).map(r => r.sha256)))
    const here = await local.list()
    const there = await remote.list()
    const downloads = [...refs].filter(hash => !here.has(hash))
    const uploads = [...refs].filter(hash => !there.has(hash))
    if (uploads.length && direction !== 'upload') throw Error('云端缺少引用的原图')
    for (const [i, hash] of downloads.entries()) {
      report('downloadImages', i + 1, downloads.length)
      if (!there.has(hash)) throw Error('本地缺少引用的原图')
      try {
        await local.put(hash, await remote.get(hash))
      } catch (error) {
        if (direction === 'upload') throw error
        throw new PendingImages(downloads.length - i, error)
      }
    }
    if (direction === 'upload') {
      for (const [i, hash] of uploads.entries()) {
        report('uploadImages', i + 1, uploads.length)
        await remote.put(hash, await local.get(hash))
      }
      report('upload')
      await replica.upload()
    }

    const cleanup = [
      ...[...here].filter(hash => !refs.has(hash)).map(hash => () => local.remove(hash)),
      ...[...there].filter(hash => !refs.has(hash)).map(hash => () => remote.remove(hash)),
    ]
    for (const [i, remove] of cleanup.entries()) {
      report('cleanup', i + 1, cleanup.length)
      await remove()
    }
    return direction
  })
}
