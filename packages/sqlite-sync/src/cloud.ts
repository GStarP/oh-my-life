import type { Driver, Snapshot } from './driver'
import { digest, digestPattern, s3, type ExternalStore } from './s3'
export { digest, digestPattern, type ExternalStore } from './s3'

export function checkVersion(source: string, actual: number, expected: number) {
  if (actual !== expected) throw new Error(source + ' schema version ' + actual + ', expected ' + expected)
}

export function cloud(store: ExternalStore | null, version: number, http: Driver['http']) {
  if (!store) throw new Error('Cloud storage not configured')
  const send = s3(store, http)

  async function read(method: 'GET' | 'HEAD') {
    let response = await send(method).catch(error => {
      // Android can lose the HTTP status for an error with no response body.
      if (method !== 'HEAD' || error?.code !== 'FileNotFoundException') throw error
      return send('GET', { range: 'bytes=0-0' }, undefined, true)
    })
    if (method === 'HEAD' && response.status === 404 && !response.data) {
      response = await send('GET', { range: 'bytes=0-0' }, undefined, true)
    }
    if (method === 'HEAD' && response.status === 404 &&
        String(response.data).includes('<Code>NoSuchKey</Code>')) return null
    if (response.status !== 200) throw new Error(method + ' HTTP ' + response.status)
    const headers = new Headers(response.headers)
    const sha256 = headers.get('x-amz-meta-sha256')
    const schema = headers.get('x-amz-meta-schema-version')
    if (!sha256 || !digestPattern.test(sha256) || !schema || !/^[1-9]\d*$/.test(schema))
      throw new Error('Invalid snapshot metadata')
    checkVersion('Remote', Number(schema), version)
    return { sha256, data: response.data }
  }

  return {
    async head(required: boolean) {
      const result = await read('HEAD')
      if (!result && required) throw new Error('Remote database missing')
      return result?.sha256
    },
    async get() {
      const snapshot = await read('GET')
      if (!snapshot || await digest(snapshot.data) !== snapshot.sha256)
        throw new Error('Snapshot SHA-256 mismatch')
      return snapshot
    },
    async put(snapshot: Snapshot) {
      const response = await send('PUT', {
        'content-type': 'application/octet-stream',
        'x-amz-content-sha256': snapshot.sha256,
        'x-amz-meta-sha256': snapshot.sha256,
        'x-amz-meta-schema-version': String(version),
      }, snapshot.data)
      if (response.status !== 200) throw new Error('PUT HTTP ' + response.status)
    },
  }
}
