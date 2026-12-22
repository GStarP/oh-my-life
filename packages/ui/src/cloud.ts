import type { ExternalStore } from 'life'

export interface CloudConfig {
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

export const EMPTY_CLOUD: CloudConfig = { endpoint: '', bucket: '', accessKeyId: '', secretAccessKey: '' }

const CONFIG_KEY = 'cloud'
const DRAFT_KEY = 'cloud_draft'

export function parseCloud(raw: CloudConfig): { config: CloudConfig, store: ExternalStore } {
  const endpointRaw = raw.endpoint.trim()
  const bucket = raw.bucket.trim()
  const accessKeyId = raw.accessKeyId.trim()
  const secretAccessKey = raw.secretAccessKey.trim()
  if (!endpointRaw) throw Error('请填写端点')
  if (!bucket) throw Error('请填写桶名')
  if (!accessKeyId) throw Error('请填写 Access Key ID')
  if (!secretAccessKey) throw Error('请填写 Access Key Secret')

  let parsed: URL
  try { parsed = new URL(endpointRaw) } catch { throw Error('端点格式不正确') }
  if (parsed.protocol !== 'https:') throw Error('端点必须使用 HTTPS')
  if (parsed.search || parsed.hash) throw Error('端点不能包含查询参数或锚点')
  if (!/^[^\s/]+$/.test(bucket)) throw Error('桶名不能包含空格或斜杠')

  const endpoint = endpointRaw.replace(/\/+$/, '')
  const config: CloudConfig = { endpoint, bucket, accessKeyId, secretAccessKey }
  return {
    config,
    store: {
      url: `${endpoint}/${encodeURIComponent(bucket)}`,
      accessKeyId,
      secretAccessKey,
    },
  }
}

export function sameSource(a: CloudConfig, b: CloudConfig) {
  return a.endpoint.replace(/\/+$/, '').toLowerCase() === b.endpoint.replace(/\/+$/, '').toLowerCase()
    && a.bucket.trim() === b.bucket.trim()
}

function readJson(value: string | null): CloudConfig | null {
  if (!value) return null
  try {
    const parsed = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object') return null
    return {
      endpoint: typeof parsed.endpoint === 'string' ? parsed.endpoint : '',
      bucket: typeof parsed.bucket === 'string' ? parsed.bucket : '',
      accessKeyId: typeof parsed.accessKeyId === 'string' ? parsed.accessKeyId : '',
      secretAccessKey: typeof parsed.secretAccessKey === 'string' ? parsed.secretAccessKey : '',
    }
  } catch {
    return null
  }
}

export interface KeyValueStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
}

export function createCloudStorage(kv: KeyValueStore) {
  return {
    async loadCloudConfig(): Promise<CloudConfig | null> {
      const raw = readJson(await kv.get(CONFIG_KEY))
      if (!raw) return null
      try {
        return parseCloud(raw).config
      } catch {
        return null
      }
    },
    async saveCloudConfig(config: CloudConfig) {
      const serialized = JSON.stringify(config)
      await kv.set(CONFIG_KEY, serialized)
      await kv.set(DRAFT_KEY, serialized)
    },
    async loadCloudDraft(): Promise<CloudConfig | null> {
      return readJson(await kv.get(DRAFT_KEY))
    },
    saveCloudDraft(draft: CloudConfig) {
      return kv.set(DRAFT_KEY, JSON.stringify(draft))
    },
  }
}
