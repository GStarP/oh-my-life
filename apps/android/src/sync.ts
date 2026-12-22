import { getDefaultStore } from 'jotai'
import { PendingImages } from 'life'
import { createStageDwell, stageText } from 'ui'
import {
  billCategoryEditorAtom, billSheetAtom, bumpImageRevision, bumpSyncEpoch, cloudAtom, cloudPageAtom, editorAtom, life,
  noticeAtom, recordSheetAtom, report, setKeepAwake, setPendingImages, settingsAtom, syncModalAtom, syncStateAtom,
  type SyncChoice, type SyncProgress, type SyncScope, type SyncStage,
} from './state'

export { stageText }

const store = getDefaultStore()

export async function runManualSync() {
  if (!store.get(cloudAtom)) {
    store.set(settingsAtom, true)
    store.set(cloudPageAtom, true)
    return
  }
  if (store.get(syncModalAtom) !== null) return
  if (store.get(editorAtom) !== null || store.get(recordSheetAtom) !== null
    || store.get(billSheetAtom) !== null || store.get(billCategoryEditorAtom) !== null) {
    store.set(noticeAtom, '请先保存或取消当前编辑')
    return
  }

  let lastStage: SyncStage | null = null
  const dwell = createStageDwell<SyncProgress>(
    p => `${p.scope ?? ''}:${p.stage}`,
    progress => store.set(syncModalAtom, { kind: 'progress', progress }),
  )

  function onConflict(scope: SyncScope) {
    dwell.pause()
    return new Promise<SyncChoice>(resolve => {
      store.set(syncModalAtom, {
        kind: 'conflict',
        scope,
        resolve: choice => {
          dwell.resume()
          resolve(choice)
        },
      })
    })
  }

  await setKeepAwake(true)
  dwell.show({ stage: 'check', current: 1, total: 1 })
  try {
    const result = await life.sync({
      onConflict,
      onProgress: p => { lastStage = p.stage; dwell.push(p) },
    })
    bumpSyncEpoch()
    if (result.todos === 'cancel') {
      dwell.clear()
      const prev = store.get(syncStateAtom)
      const prevMain = prev.kind === 'ready' ? prev.status.main : 'synced'
      store.set(syncStateAtom, { kind: 'ready', status: { todos: 'conflict', main: prevMain } })
      return
    }
    if (result.main === 'cancel') {
      dwell.clear()
      store.set(syncStateAtom, { kind: 'ready', status: { todos: 'synced', main: 'conflict' } })
      return
    }
    await dwell.finish()
    await setPendingImages(false)
    store.set(syncStateAtom, { kind: 'ready', status: { todos: 'synced', main: 'synced' } })
    if (result.main === 'download' || result.main === 'synced') bumpImageRevision()
    const uploaded = result.todos === 'upload' || result.main === 'upload'
    const downloaded = result.todos === 'download' || result.main === 'download'
    store.set(noticeAtom, uploaded && downloaded ? '同步完成' : uploaded ? '云端已更新' : downloaded ? '本地已更新' : '已是最新')
  } catch (error) {
    dwell.clear()
    bumpSyncEpoch()
    if (error instanceof PendingImages) {
      await setPendingImages(true)
      bumpImageRevision()
      store.set(syncStateAtom, { kind: 'ready', status: { todos: 'synced', main: 'synced' } })
      report(error)
    } else {
      if (lastStage === 'cleanup') {
        await setPendingImages(true)
        bumpImageRevision()
        store.set(syncStateAtom, { kind: 'ready', status: { todos: 'synced', main: 'synced' } })
      } else if (lastStage === 'downloadImages' || lastStage === 'uploadImages') {
        bumpImageRevision()
      }
      report(error)
    }
  } finally {
    dwell.clear()
    store.set(syncModalAtom, null)
    await setKeepAwake(false)
  }
}
