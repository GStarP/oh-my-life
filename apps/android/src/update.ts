import { App as Android } from '@capacitor/app'
import { CapacitorHttp, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { atom, getDefaultStore } from 'jotai'
import { noticeAtom, report } from './state'

const RELEASE_URL = 'https://api.github.com/repos/GStarP/oh-my-life/releases/latest'
const SHA256_RE = /\b([0-9a-f]{64})\b/i

type AppUpdatePlugin = {
  getVersion(): Promise<{ versionName: string, versionCode: number }>
  cleanOldApks(options: { currentVersion: string }): Promise<void>
  hasApk(options: { version: string, sha256?: string }): Promise<{ exists: boolean }>
  downloadApk(options: { version: string, url: string, sha256?: string }): Promise<void>
  installApk(options: { version: string }): Promise<{ status: 'launched' | 'permission_denied' }>
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: { version: string, progress: number }) => void,
  ): Promise<PluginListenerHandle>
}

const appUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate')

export type UpdatePhase = 'idle' | 'checking' | 'downloading'

export type UpdateState = {
  currentVersion: string
  latestVersion: string | null
  hasUpdate: boolean
  phase: UpdatePhase
  progress: number | null
}

type ReleaseAsset = { name?: string, browser_download_url?: string }
type ReleaseInfo = {
  version: string
  apkUrl: string
  sha256Url?: string
}

export const updateStateAtom = atom<UpdateState>({
  currentVersion: '',
  latestVersion: null,
  hasUpdate: false,
  phase: 'idle',
  progress: null,
})

const store = getDefaultStore()
let initialized = false
let inForeground = true
let versionPromise: Promise<string> | null = null

function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '')
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => normalizeVersion(v).split('.').map(part => {
    const m = /^\d+/.exec(part)
    return m ? Number(m[0]) : 0
  })
  const pa = parse(a)
  const pb = parse(b)
  const len = Math.max(pa.length, pb.length, 3)
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0
    const vb = pb[i] ?? 0
    if (va !== vb) return va - vb
  }
  return 0
}

function patchState(patch: Partial<UpdateState>) {
  store.set(updateStateAtom, prev => ({ ...prev, ...patch }))
}

async function ensureCurrentVersion(): Promise<string> {
  const existing = store.get(updateStateAtom).currentVersion
  if (existing) return existing
  if (!versionPromise) {
    versionPromise = appUpdate.getVersion()
      .then(info => {
        const version = normalizeVersion(info.versionName)
        patchState({ currentVersion: version })
        return version
      })
      .finally(() => { versionPromise = null })
  }
  return versionPromise
}

async function fetchLatestRelease(): Promise<ReleaseInfo> {
  const res = await CapacitorHttp.get({
    url: RELEASE_URL,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'oh-my-life-android',
    },
    connectTimeout: 15000,
    readTimeout: 15000,
  })
  if (res.status < 200 || res.status >= 300) {
    throw Error(`检查更新失败（HTTP ${res.status}）`)
  }
  const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
  const tag = typeof data?.tag_name === 'string' ? normalizeVersion(data.tag_name) : ''
  if (!tag) throw Error('无法解析最新版本号')
  const assets: ReleaseAsset[] = Array.isArray(data?.assets) ? data.assets : []
  const apk = assets.find(a => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk') && typeof a.browser_download_url === 'string')
  if (!apk?.browser_download_url || !apk.name) throw Error('最新版本未包含安装包')
  const exactSha = assets.find(a => a.name === `${apk.name}.sha256` && typeof a.browser_download_url === 'string')
  const anySha = assets.find(a => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.sha256') && typeof a.browser_download_url === 'string')
  return {
    version: tag,
    apkUrl: apk.browser_download_url,
    sha256Url: (exactSha ?? anySha)?.browser_download_url,
  }
}

async function fetchSha256(url: string): Promise<string> {
  const res = await CapacitorHttp.get({
    url,
    headers: { 'User-Agent': 'oh-my-life-android' },
    responseType: 'text',
    connectTimeout: 15000,
    readTimeout: 15000,
  })
  if (res.status < 200 || res.status >= 300) {
    throw Error(`获取校验文件失败（HTTP ${res.status}）`)
  }
  const text = typeof res.data === 'string' ? res.data : String(res.data ?? '')
  const match = SHA256_RE.exec(text)
  if (!match) throw Error('校验文件格式不正确')
  return match[1].toLowerCase()
}

async function triggerInstall(version: string) {
  const result = await appUpdate.installApk({ version })
  if (result.status === 'permission_denied') {
    store.set(noticeAtom, '未开启安装未知应用权限')
  }
}

export async function initAppUpdate() {
  if (initialized) return
  initialized = true
  void Android.addListener('appStateChange', ({ isActive }) => {
    inForeground = isActive
  })
  void appUpdate.addListener('downloadProgress', ({ progress }) => {
    const current = store.get(updateStateAtom)
    if (current.phase === 'downloading') {
      patchState({ progress })
    }
  })

  try {
    const currentVersion = await ensureCurrentVersion()
    void appUpdate.cleanOldApks({ currentVersion }).catch(() => {})
    const latest = await fetchLatestRelease()
    const hasUpdate = compareSemver(latest.version, currentVersion) > 0
    patchState({ latestVersion: latest.version, hasUpdate })
  } catch {
    // 启动静默检查失败不打扰离线使用
  }
}

export async function checkAndUpdate() {
  const state = store.get(updateStateAtom)
  if (state.phase === 'checking') return
  if (state.phase === 'downloading') {
    const pct = state.progress !== null && state.progress >= 0 ? ` ${state.progress}%` : ''
    store.set(noticeAtom, `正在后台下载${pct}`)
    return
  }

  patchState({ phase: 'checking', progress: null })
  let currentVersion: string
  let release: ReleaseInfo
  try {
    currentVersion = await ensureCurrentVersion()
    release = await fetchLatestRelease()
  } catch (error) {
    patchState({ phase: 'idle', progress: null })
    report(error)
    return
  }

  const hasUpdate = compareSemver(release.version, currentVersion) > 0
  patchState({ latestVersion: release.version, hasUpdate })
  if (!hasUpdate) {
    patchState({ phase: 'idle', progress: null })
    store.set(noticeAtom, '已是最新版本')
    return
  }

  try {
    const sha256 = release.sha256Url ? await fetchSha256(release.sha256Url) : undefined
    const { exists } = await appUpdate.hasApk({ version: release.version, sha256 })
    if (exists) {
      patchState({ phase: 'idle', progress: null })
      if (inForeground) await triggerInstall(release.version)
      return
    }

    patchState({ phase: 'downloading', progress: 0 })
    await appUpdate.downloadApk({ version: release.version, url: release.apkUrl, sha256 })
    patchState({ phase: 'idle', progress: null })
    if (inForeground) await triggerInstall(release.version)
  } catch (error) {
    patchState({ phase: 'idle', progress: null })
    report(error)
  }
}
