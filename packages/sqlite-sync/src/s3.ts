import { CapacitorHttp } from '@capacitor/core'
import { AwsClient } from 'aws4fetch'

export interface ExternalStore {
  url: string
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

export const digestPattern = /^[0-9a-f]{64}$/

export async function digest(data: string) {
  const raw = atob(data)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const sha = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(sha), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function s3(store: ExternalStore) {
  const { url, ...credentials } = store
  if (new URL(url).protocol !== 'https:') throw new Error('HTTPS required')
  const signer = new AwsClient({ ...credentials, region: 'auto', service: 's3' })

  return async function send(method: 'GET' | 'HEAD' | 'PUT' | 'DELETE', headers?: Record<string, string>, data?: string, text = false) {
    const signed = await signer.sign(url, { method, headers })
    return CapacitorHttp.request({
      url: signed.url, method, headers: Object.fromEntries(signed.headers),
      responseType: text ? 'text' : 'arraybuffer', disableRedirects: true,
      connectTimeout: 15000, readTimeout: 60000,
      ...(data && { data, dataType: 'file' }),
    })
  }
}
