import { capacitorDriver, capacitorHttp } from 'sqlite-sync/capacitor'
import type { ExternalStore } from 'sqlite-sync'
import { images } from './images'
import { createLife, verifyBucket } from './index'

export { images } from './images'

export interface AndroidConfig {
  local_dir: string
  bucket: ExternalStore | null
  prefix?: string
}

export function createAndroidLife(config: AndroidConfig) {
  return createLife({
    ...config,
    driver: capacitorDriver,
    images: images(config.local_dir),
  })
}

export function verifyAndroidBucket(bucket: ExternalStore, prefix = 'data/') {
  return verifyBucket(bucket, capacitorHttp, prefix)
}
