import type { ExternalStore, Replica, SyncStatus } from 'sqlite-sync'
import { digestPattern, s3 } from 'sqlite-sync/s3'
import { rows, type Access } from './db'
import type { Images } from './images'

type Direction = 'upload' | 'download' | 'synced'
type Choice = Exclude<Direction, 'synced'> | 'cancel'
type Stage = 'check' | 'upload' | 'download' | 'list' | 'uploadImages' | 'downloadImages' | 'cleanup'
export interface SyncOptions {
  onConflict?: () => Choice | Promise<Choice>
  onProgress?: (progress: { stage: Stage, current: number, total: number }) => void
}

export class PendingImages extends Error {
  constructor(public remaining: number, cause: unknown) {
    super(`数据库已同步，仍有 ${remaining} 张图片待下载`, { cause })
  }
}

function remoteImages(bucket: ExternalStore, prefix: string) {
  const base = bucket.url.replace(/\/$/, '')
  function object(hash: string) {
    if (!digestPattern.test(hash)) throw Error('无效图片摘要')
    return s3({ ...bucket, url: base + '/' + prefix + hash })
  }

  async function list() {
    const url = new URL(base)
    url.searchParams.set('list-type', '2')
    url.searchParams.set('prefix', prefix)
    const images = new Set<string>()
    while (true) {
      const response = await s3({ ...bucket, url: url.href })('GET', {}, undefined, true)
      if (response.status !== 200) throw Error('列出图片失败 HTTP ' + response.status)
      const xml = new DOMParser().parseFromString(response.data, 'application/xml')
      const text = (tag: string) => xml.querySelector(tag)?.textContent
      if (xml.documentElement.localName !== 'ListBucketResult' || text('Prefix') !== prefix)
        throw Error('无效图片列表')
      for (const entry of xml.querySelectorAll('Contents > Key')) {
        const key = entry.textContent!
        const hash = key.slice(prefix.length)
        if (key.startsWith(prefix) && digestPattern.test(hash)) images.add(hash)
      }
      if (text('IsTruncated') === 'false') return images
      const token = text('NextContinuationToken')
      if (!token || token === url.searchParams.get('continuation-token')) throw Error('无效图片分页')
      url.searchParams.set('continuation-token', token)
    }
  }
  return {
    list,
    async get(hash: string) {
      const result = await object(hash)('GET')
      if (result.status !== 200) throw Error('下载图片失败 HTTP ' + result.status)
      return result.data as string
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

async function choose(api: Access, status: SyncStatus, options: SyncOptions) {
  if (status === 'synced') return 'synced'
  if (status === 'local_changed') return 'upload'
  if (status === 'remote_changed') return 'download'
  const empty = await api.read(async db => !(await rows(db, `SELECT 1 FROM todos
    UNION ALL SELECT 1 FROM records UNION ALL SELECT 1 FROM record_templates
    UNION ALL SELECT 1 FROM bill_categories UNION ALL SELECT 1 FROM bills LIMIT 1`)).length)
  if (empty) return 'download'
  return await options.onConflict?.() ?? 'cancel'
}

export async function verifyBucket(bucket: ExternalStore, prefix = 'data/') {
  if (!/^[\w-]+(\/[\w-]+)*\/$/.test(prefix)) throw Error('无效对象前缀')
  const url = new URL(bucket.url.replace(/\/$/, ''))
  url.searchParams.set('list-type', '2')
  url.searchParams.set('prefix', prefix)
  url.searchParams.set('max-keys', '1')
  const response = await s3({ ...bucket, url: url.href })('GET', {}, undefined, true)
  if (response.status !== 200) throw Error('连接失败 HTTP ' + response.status)
  const xml = new DOMParser().parseFromString(response.data, 'application/xml')
  if (xml.documentElement.localName !== 'ListBucketResult') throw Error('云端响应无效')
}

export function synchronize(api: Access, replica: Replica, local: Images, getBucket: () => ExternalStore | null, prefix: string) {
  return (options: SyncOptions = {}) => api.duringSync(async old => {
    const bucket = getBucket()
    if (!bucket) throw Error('未配置云端')
    const remote = remoteImages(bucket, prefix + 'images/')
    const report = (stage: Stage, current = 1, total = 1) => options.onProgress?.({ stage, current, total })
    report('check')
    const direction = old ? 'download' : await choose(api, await replica.check(), options)
    if (direction === 'cancel') return direction
    if (direction === 'download') {
      report('download')
      await api.download()
    }

    report('list')
    const refs = await api.read(async db => new Set((await rows<{sha256: string}>(db,
      'SELECT DISTINCT sha256 FROM record_images ORDER BY sha256')).map(r => r.sha256)))
    const here = await local.list()
    const there = await remote.list()
    const downloads = [...refs].filter(hash => !here.has(hash))
    const uploads = [...refs].filter(hash => !there.has(hash))
    if (uploads.length && direction !== 'upload') throw Error('云端缺少引用的原图')
    for (const [i, hash] of downloads.entries()) {
      report('downloadImages', i+1, downloads.length)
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
        report('uploadImages', i+1, uploads.length)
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
      report('cleanup', i+1, cleanup.length)
      await remove()
    }
    return direction
  })
}
