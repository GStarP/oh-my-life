import { Preferences } from '@capacitor/preferences'
import { registerPlugin, SystemBars, SystemBarsStyle } from '@capacitor/core'
import { QueryClient } from '@tanstack/react-query'
import { atom, getDefaultStore } from 'jotai'
import {
  type Bill, type BillCategory, type BillDirection, type Change, type LifeRecord, type LifeSyncStatus,
  type StoreStatus, type SyncChoice, type SyncProgress, type SyncScope, type SyncStage, type Template,
} from 'life'
import { createAndroidLife } from 'life/capacitor'
import { needsAppUpdate, needsDbDownload } from 'ui'
import { loadCloudConfig, parseCloud, saveCloudConfig, type CloudConfig } from './cloud'
import { clearImageCache } from './images'

export const life = createAndroidLife({ local_dir: 'life', bucket: null })
export const queries = new QueryClient({
  defaultOptions: { queries: {
    networkMode: 'always', staleTime: Infinity, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  } },
})

export type SyncStatus = LifeSyncStatus
export type { SyncChoice, SyncProgress, SyncScope, SyncStage }
export type SyncModal =
  | null
  | { kind: 'progress', progress: SyncProgress }
  | { kind: 'conflict', scope: SyncScope, resolve: (choice: SyncChoice) => void }
export type SyncState =
  | { kind: 'unconfigured' }
  | { kind: 'checking', previous?: SyncStatus }
  | { kind: 'ready', status: SyncStatus }
  | { kind: 'error', message: string, previous?: SyncStatus }

export const tabAtom = atom<'todos' | 'records' | 'bills'>('todos')
export const cloudAtom = atom<CloudConfig | null>(null)
export const syncStateAtom = atom<SyncState>({ kind: 'unconfigured' })
export const pendingImagesAtom = atom(false)
export const syncModalAtom = atom<SyncModal>(null)
export const imageRevisionAtom = atom(0)
export const settingsAtom = atom(false)
export const cloudPageAtom = atom(false)
export const cloudConfirmAtom = atom<CloudConfig | null>(null)
export const cloudBusyAtom = atom(false)
export const templatesAtom = atom(false)
export const billCategoriesAtom = atom<false | BillDirection>(false)
export const billMonthPickerAtom = atom(false)
export const billSheetAtom = atom<null | { kind: 'create' } | { kind: 'edit', item: Bill }>(null)
export const billSubPickerAtom = atom<BillCategory | null>(null)
export const billParentDetailAtom = atom<number | null>(null)
export const billCategoryEditorAtom = atom<
  null
  | { mode: 'create', direction: BillDirection, parent: BillCategory | null }
  | { mode: 'edit', category: BillCategory, parent: BillCategory | null }
>(null)
export const billConfirmAtom = atom<
  null
  | { kind: 'bill', id: number }
  | { kind: 'subcategory', sub: BillCategory, parentName: string }
>(null)
export const billBusyAtom = atom(false)
export const monthPickerAtom = atom(false)
export type RecordPicker = null | 'addField' | 'icon' | { kind: 'option', index: number }
export const recordSheetAtom = atom<null | 'choose' | { kind: 'record', item?: LifeRecord, template?: Template } | { kind: 'template', template?: Template }>(null)
export const recordPickerAtom = atom<RecordPicker>(null)
export const recordBusyAtom = atom(false)
export const removalAtom = atom<null | 'delete' | { kind: 'field' | 'image', index: number }>(null)
export const previewAtom = atom<string | null>(null)
export const noticeAtom = atom('')
export const editorAtom = atom<number | null>(null)
export const todoPickerAtom = atom<null | 'date' | 'time'>(null)
export const confirmAtom = atom(false)
export const darkAtom = atom(false)
export const errorAtom = atom('')
const store = getDefaultStore()

let configGen = 0
let todosMutationGen = 0
let mainMutationGen = 0
let checkSeq = 0

export function report(error: unknown) {
  store.set(errorAtom, error instanceof Error ? error.message : String(error))
}

export function bumpImageRevision() {
  store.set(imageRevisionAtom, n => n + 1)
}

export function bumpSyncEpoch() {
  checkSeq++
}

export async function setPendingImages(pending: boolean) {
  store.set(pendingImagesAtom, pending)
  if (pending) await Preferences.set({ key: 'sync_pending_images', value: '1' })
  else await Preferences.remove({ key: 'sync_pending_images' })
}

export { needsAppUpdate, needsDbDownload }

function knownStatus(state: SyncState): SyncStatus | undefined {
  if (state.kind === 'ready') return state.status
  if (state.kind === 'checking' || state.kind === 'error') return state.previous
  return undefined
}

function dirtyStore(prev: StoreStatus | undefined): StoreStatus {
  return prev === 'remote_changed' || prev === 'conflict' ? 'conflict' : 'local_changed'
}

export function onLocalMutation(change: Change) {
  const isTodos = change === 'todos'
  if (isTodos) todosMutationGen++
  else mainMutationGen++
  if (!store.get(cloudAtom)) return
  const prev = knownStatus(store.get(syncStateAtom)) ?? { todos: 'synced', main: 'synced' }
  const next: SyncStatus = isTodos
    ? { ...prev, todos: dirtyStore(prev.todos) }
    : { ...prev, main: dirtyStore(prev.main) }
  store.set(syncStateAtom, { kind: 'ready', status: next })
}

export async function refreshSyncStatus(options?: { manual?: boolean }) {
  if (!store.get(cloudAtom)) {
    store.set(syncStateAtom, { kind: 'unconfigured' })
    return
  }
  const myConfig = configGen
  const myTodosMut = todosMutationGen
  const myMainMut = mainMutationGen
  const myCheck = ++checkSeq
  const previous = knownStatus(store.get(syncStateAtom))
  store.set(syncStateAtom, { kind: 'checking', previous })
  try {
    const result = await life.check()
    if (myConfig !== configGen || myCheck !== checkSeq) return
    const next: SyncStatus = {
      todos: myTodosMut !== todosMutationGen ? dirtyStore(result.todos) : result.todos,
      main: myMainMut !== mainMutationGen ? dirtyStore(result.main) : result.main,
    }
    store.set(syncStateAtom, { kind: 'ready', status: next })
  } catch (error) {
    if (myConfig !== configGen || myCheck !== checkSeq) return
    if (myTodosMut !== todosMutationGen || myMainMut !== mainMutationGen) return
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
  const [saved, pending] = await Promise.all([
    loadCloudConfig(),
    Preferences.get({ key: 'sync_pending_images' }),
  ])
  store.set(pendingImagesAtom, pending.value === '1')
  if (!saved) {
    store.set(cloudAtom, null)
    store.set(syncStateAtom, { kind: 'unconfigured' })
    return
  }
  const { config, store: bucket } = parseCloud(saved)
  await life.configure(bucket)
  store.set(cloudAtom, config)
  store.set(syncStateAtom, { kind: 'checking' })
}

export async function applyCloud(next: CloudConfig, switchSource: boolean) {
  const { config, store: bucket } = parseCloud(next)
  configGen++
  todosMutationGen++
  mainMutationGen++
  checkSeq++
  if (switchSource) {
    await life.reset(bucket)
    await clearImageCache()
    await setPendingImages(false)
    bumpImageRevision()
  } else {
    await life.configure(bucket)
  }
  await saveCloudConfig(config)
  store.set(cloudAtom, config)
  store.set(syncStateAtom, { kind: 'checking' })
  void refreshSyncStatus()
}

const appearance = registerPlugin<{
  apply(options: { dark: boolean }): Promise<void>
  keepAwake(options: { awake: boolean }): Promise<void>
  hapticTap(): Promise<void>
}>('Appearance')

export async function setKeepAwake(awake: boolean) {
  await appearance.keepAwake({ awake }).catch(() => {})
}

export function hapticTap() {
  void appearance.hapticTap().catch(() => {})
}

function theme(dark: boolean) {
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  store.set(darkAtom, dark)
  void appearance.apply({ dark })
    .then(() => SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }))
    .catch(report)
}

export async function loadTheme() {
  theme((await Preferences.get({ key: 'dark' })).value === '1')
}

export function setDark(dark: boolean) {
  theme(dark)
  void Preferences.set({ key: 'dark', value: dark ? '1' : '0' }).catch(report)
}
