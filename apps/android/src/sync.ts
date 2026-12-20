import { getDefaultStore } from 'jotai'
import { PendingImages } from 'life'
import {
  billCategoryEditorAtom, billSheetAtom, bumpImageRevision, bumpSyncEpoch, cloudAtom, cloudPageAtom, editorAtom, life,
  noticeAtom, recordSheetAtom, report, setKeepAwake, setPendingImages, settingsAtom, syncModalAtom, syncStateAtom,
  type SyncChoice, type SyncProgress, type SyncStage,
} from './state'

const STAGE_MIN_MS = 800
const store = getDefaultStore()

export function stageText({ stage, current, total }: SyncProgress) {
  switch (stage) {
    case 'check': return '检查状态…'
    case 'download': return '下载数据库…'
    case 'upload': return '上传数据库…'
    case 'list': return '核对图片…'
    case 'downloadImages': return `下载图片（${current}/${total}）`
    case 'uploadImages': return `上传图片（${current}/${total}）`
    case 'cleanup': return `清理图片（${current}/${total}）`
  }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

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
  let shownStage: SyncStage | null = null
  let shownAt = 0
  let queued: SyncProgress | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let inConflict = false

  function clearTimer() {
    if (timer) { clearTimeout(timer); timer = null }
  }

  function show(p: SyncProgress) {
    shownStage = p.stage
    shownAt = Date.now()
    store.set(syncModalAtom, { kind: 'progress', progress: p })
  }

  function onProgress(p: SyncProgress) {
    lastStage = p.stage
    if (inConflict) { queued = p; return }
    if (!shownStage) { show(p); return }
    if (p.stage === shownStage && !queued) {
      store.set(syncModalAtom, { kind: 'progress', progress: p })
      return
    }
    if (queued && p.stage === queued.stage) {
      queued = p
      return
    }
    queued = p
    if (!timer) {
      const delay = Math.max(0, STAGE_MIN_MS - (Date.now() - shownAt))
      timer = setTimeout(() => {
        timer = null
        if (queued && !inConflict) {
          const next = queued
          queued = null
          show(next)
        }
      }, delay)
    }
  }

  async function finishDwell() {
    clearTimer()
    if (shownStage) {
      const wait = STAGE_MIN_MS - (Date.now() - shownAt)
      if (wait > 0) await sleep(wait)
    }
    if (queued) {
      const next = queued
      queued = null
      show(next)
      await sleep(STAGE_MIN_MS)
    }
  }

  function onConflict() {
    clearTimer()
    queued = null
    inConflict = true
    return new Promise<SyncChoice>(resolve => {
      store.set(syncModalAtom, {
        kind: 'conflict',
        resolve: choice => {
          inConflict = false
          shownStage = null
          shownAt = 0
          resolve(choice)
        },
      })
    })
  }

  await setKeepAwake(true)
  show({ stage: 'check', current: 1, total: 1 })
  try {
    const result = await life.sync({ onConflict, onProgress })
    bumpSyncEpoch()
    if (result === 'cancel') {
      clearTimer()
      store.set(syncStateAtom, { kind: 'ready', status: 'conflict' })
      return
    }
    await finishDwell()
    await setPendingImages(false)
    store.set(syncStateAtom, { kind: 'ready', status: 'synced' })
    if (result === 'download' || result === 'synced') bumpImageRevision()
    store.set(noticeAtom, result === 'upload' ? '云端已更新' : result === 'download' ? '本地已更新' : '已是最新')
  } catch (error) {
    clearTimer()
    bumpSyncEpoch()
    if (error instanceof PendingImages) {
      await setPendingImages(true)
      bumpImageRevision()
      store.set(syncStateAtom, { kind: 'ready', status: 'synced' })
      report(error)
    } else {
      if (lastStage === 'cleanup') {
        await setPendingImages(true)
        bumpImageRevision()
        store.set(syncStateAtom, { kind: 'ready', status: 'synced' })
      } else if (lastStage === 'downloadImages' || lastStage === 'uploadImages') {
        bumpImageRevision()
      }
      report(error)
    }
  } finally {
    clearTimer()
    store.set(syncModalAtom, null)
    await setKeepAwake(false)
  }
}
