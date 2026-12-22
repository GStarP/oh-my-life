import { useAtomValue, useSetAtom } from 'jotai'
import { combineSyncStatus, type AggregatedSyncStatus } from 'life'
import { SettingsButton as SharedSettingsButton, SyncButton as SharedSyncButton } from 'ui'
import { needsAppUpdate, needsDbDownload, pendingImagesAtom, settingsAtom, syncModalAtom, syncStateAtom } from './state'
import { runManualSync } from './sync'
import { updateStateAtom } from './update'

export function SettingsButton() {
  const show = useSetAtom(settingsAtom)
  const syncing = useAtomValue(syncModalAtom) !== null
  const { hasUpdate } = useAtomValue(updateStateAtom)
  return <SharedSettingsButton disabled={syncing} hasUpdate={hasUpdate} onClick={() => show(true)} />
}

const labels: Record<AggregatedSyncStatus, string> = {
  synced: '已同步',
  local_changed: '待上传',
  remote_changed: '待下载',
  mixed: '待同步',
  conflict: '有冲突',
}

export function SyncButton() {
  const state = useAtomValue(syncStateAtom)
  const pendingImages = useAtomValue(pendingImagesAtom)
  const syncing = useAtomValue(syncModalAtom) !== null
  const labelFor = (s: AggregatedSyncStatus) => s === 'synced' && pendingImages ? '待同步' : labels[s]
  const updateRequired = state.kind === 'error' && needsAppUpdate(state.message)
  const dbDownloadRequired = state.kind === 'error' && needsDbDownload(state.message)
  const text = state.kind === 'unconfigured' ? '未配置'
    : state.kind === 'ready' ? labelFor(combineSyncStatus(state.status))
    : state.kind === 'checking' ? (state.previous ? labelFor(combineSyncStatus(state.previous)) : '检查中')
    : updateRequired ? '需更新'
    : dbDownloadRequired ? '待下载'
    : '无法检查'

  return <SharedSyncButton
    text={text}
    busy={syncing || state.kind === 'checking'}
    disabled={syncing}
    isError={state.kind === 'error' && !dbDownloadRequired}
    onClick={() => void runManualSync()}
  />
}
