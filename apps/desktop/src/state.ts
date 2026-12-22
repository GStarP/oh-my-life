import { QueryClient } from '@tanstack/react-query'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { atom, getDefaultStore } from 'jotai'
import { type StoreStatus, type SyncChoice, type TodosSyncStage } from 'life'
import { createTodos } from 'life/todos'
import { createCloudStorage, needsAppUpdate, needsDbDownload, parseCloud, type CloudConfig } from 'ui'
import { tauriDriver } from './tauriDriver'

export const client = createTodos({ local_dir: 'todos', bucket: null, driver: tauriDriver })
export const cloudStorage = createCloudStorage(tauriDriver.kv)

export const queries = new QueryClient({
  defaultOptions: { queries: {
    networkMode: 'always', staleTime: Infinity, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  } },
})

export type SyncProgress = { stage: TodosSyncStage, current: number, total: number }
export type SyncModal =
  | null
  | { kind: 'progress', progress: SyncProgress }
  | { kind: 'conflict', resolve: (choice: SyncChoice) => void }
export type SyncState =
  | { kind: 'unconfigured' }
  | { kind: 'checking', previous?: StoreStatus }
  | { kind: 'ready', status: StoreStatus }
  | { kind: 'error', message: string, previous?: StoreStatus }

export const cloudAtom = atom<CloudConfig | null>(null)
export const syncStateAtom = atom<SyncState>({ kind: 'unconfigured' })
export const syncModalAtom = atom<SyncModal>(null)
export const settingsAtom = atom(false)
export const cloudPageAtom = atom(false)
export const cloudConfirmAtom = atom<CloudConfig | null>(null)
export const cloudBusyAtom = atom(false)
export const editorAtom = atom<number | null>(null)
export const confirmAtom = atom(false)
export const darkAtom = atom(false)
export const noticeAtom = atom('')
export const errorAtom = atom('')

const store = getDefaultStore()
let configGen = 0
let mutationGen = 0
let checkSeq = 0

export function report(error: unknown) {
  store.set(errorAtom, error instanceof Error ? error.message : String(error))
}

export function bumpSyncEpoch() {
  checkSeq++
}

export { needsAppUpdate, needsDbDownload }

function knownStatus(state: SyncState): StoreStatus | undefined {
  if (state.kind === 'ready') return state.status
  if (state.kind === 'checking' || state.kind === 'error') return state.previous
  return undefined
}

export function onLocalMutation() {
  mutationGen++
  if (!store.get(cloudAtom)) return
  const prev = knownStatus(store.get(syncStateAtom))
  const next: StoreStatus = prev === 'remote_changed' || prev === 'conflict' ? 'conflict' : 'local_changed'
  store.set(syncStateAtom, { kind: 'ready', status: next })
}

export async function refreshSyncStatus(options?: { manual?: boolean }) {
  if (!store.get(cloudAtom)) {
    store.set(syncStateAtom, { kind: 'unconfigured' })
    return
  }
  const myConfig = configGen
  const myMutation = mutationGen
  const myCheck = ++checkSeq
  const previous = knownStatus(store.get(syncStateAtom))
  store.set(syncStateAtom, { kind: 'checking', previous })
  try {
    const result = await client.check()
    if (myConfig !== configGen || myCheck !== checkSeq) return
    if (myMutation !== mutationGen) {
      const next: StoreStatus = result === 'remote_changed' || result === 'conflict' ? 'conflict' : 'local_changed'
      store.set(syncStateAtom, { kind: 'ready', status: next })
      return
    }
    store.set(syncStateAtom, { kind: 'ready', status: result })
  } catch (error) {
    if (myConfig !== configGen || myCheck !== checkSeq) return
    if (myMutation !== mutationGen) return
    const message = error instanceof Error ? error.message : String(error)
    store.set(syncStateAtom, { kind: 'error', message, previous })
    if (needsAppUpdate(message)) {
      if (options?.manual) report('请升级应用')
      else store.set(noticeAtom, '请升级应用')
    } else if (needsDbDownload(message)) {
      if (options?.manual) report(message)
    } else if (options?.manual) report('无法检查云端状态：' + message)
    else store.set(noticeAtom, '无法检查云端状态')
  }
}

export async function loadCloud() {
  const saved = await cloudStorage.loadCloudConfig()
  if (!saved) {
    store.set(cloudAtom, null)
    store.set(syncStateAtom, { kind: 'unconfigured' })
    return
  }
  const { config, store: bucket } = parseCloud(saved)
  await client.configure(bucket)
  store.set(cloudAtom, config)
  store.set(syncStateAtom, { kind: 'checking' })
}

export async function applyCloud(next: CloudConfig, switchSource: boolean) {
  const { config, store: bucket } = parseCloud(next)
  configGen++
  mutationGen++
  checkSeq++
  if (switchSource) await client.reset(bucket)
  else await client.configure(bucket)
  await cloudStorage.saveCloudConfig(config)
  store.set(cloudAtom, config)
  store.set(syncStateAtom, { kind: 'checking' })
  void refreshSyncStatus()
}

function applyTheme(dark: boolean) {
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  store.set(darkAtom, dark)
  void getCurrentWindow().setTheme(dark ? 'dark' : 'light').catch(() => {})
}

export async function loadTheme() {
  applyTheme((await tauriDriver.kv.get('dark')) === '1')
}

export function setDark(dark: boolean) {
  applyTheme(dark)
  void tauriDriver.kv.set('dark', dark ? '1' : '0').catch(report)
}
