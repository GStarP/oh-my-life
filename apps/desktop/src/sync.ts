import { getDefaultStore } from 'jotai'
import type { SyncChoice } from 'life'
import { createStageDwell, stageText as sharedStageText } from 'ui'
import {
  bumpSyncEpoch, client, cloudAtom, cloudPageAtom, editorAtom, noticeAtom, report, settingsAtom,
  syncModalAtom, syncStateAtom, type SyncProgress,
} from './state'

const store = getDefaultStore()

export const stageText = (progress: SyncProgress) => sharedStageText({ ...progress, scope: 'todos' })

export async function runManualSync() {
  if (!store.get(cloudAtom)) {
    store.set(settingsAtom, true)
    store.set(cloudPageAtom, true)
    return
  }
  if (store.get(syncModalAtom) !== null) return
  if (store.get(editorAtom) !== null) {
    store.set(noticeAtom, '请先保存或取消当前编辑')
    return
  }

  const dwell = createStageDwell<SyncProgress>(
    p => p.stage,
    progress => store.set(syncModalAtom, { kind: 'progress', progress }),
  )

  function onConflict() {
    dwell.pause()
    return new Promise<SyncChoice>(resolve => {
      store.set(syncModalAtom, {
        kind: 'conflict',
        resolve: choice => {
          dwell.resume()
          resolve(choice)
        },
      })
    })
  }

  dwell.show({ stage: 'check', current: 1, total: 1 })
  try {
    const result = await client.sync({ onConflict, onProgress: p => dwell.push(p) })
    bumpSyncEpoch()
    if (result === 'cancel') {
      dwell.clear()
      store.set(syncStateAtom, { kind: 'ready', status: 'conflict' })
      return
    }
    await dwell.finish()
    store.set(syncStateAtom, { kind: 'ready', status: 'synced' })
    store.set(noticeAtom, result === 'upload' ? '云端已更新' : result === 'download' ? '本地已更新' : '已是最新')
  } catch (error) {
    dwell.clear()
    bumpSyncEpoch()
    report(error)
  } finally {
    dwell.clear()
    store.set(syncModalAtom, null)
  }
}
