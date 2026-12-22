import type { SyncProgress } from 'life'

const STAGE_MIN_MS = 800
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export function needsAppUpdate(message: string) {
  if (message.includes('请升级应用')) return true
  const m = /Remote schema version (\d+), expected (\d+)/.exec(message)
  return Boolean(m && Number(m[1]) > Number(m[2]))
}

export function needsDbDownload(message: string) {
  return message.includes('请点击右上角同步最新数据')
}

export function stageText({ scope, stage, current, total }: SyncProgress) {
  switch (stage) {
    case 'check': return '检查状态…'
    case 'download': return scope === 'todos' ? '下载待办…' : '下载数据库…'
    case 'upload': return scope === 'todos' ? '上传待办…' : '上传数据库…'
    case 'list': return '核对图片…'
    case 'downloadImages': return `下载图片（${current}/${total}）`
    case 'uploadImages': return `上传图片（${current}/${total}）`
    case 'cleanup': return `清理图片（${current}/${total}）`
  }
}

export function createStageDwell<T>(keyOf: (item: T) => string, onShow: (item: T) => void) {
  let shownKey: string | null = null
  let shownAt = 0
  let queued: T | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let paused = false

  function clear() {
    if (timer) { clearTimeout(timer); timer = null }
  }

  function show(item: T) {
    shownKey = keyOf(item)
    shownAt = Date.now()
    onShow(item)
  }

  return {
    show,
    clear,
    pause() {
      clear()
      queued = null
      paused = true
    },
    resume() {
      paused = false
      shownKey = null
      shownAt = 0
    },
    push(item: T) {
      if (paused) { queued = item; return }
      if (!shownKey) { show(item); return }
      const nextKey = keyOf(item)
      if (nextKey === shownKey && !queued) { onShow(item); return }
      if (queued && nextKey === keyOf(queued)) { queued = item; return }
      queued = item
      if (!timer) {
        const delay = Math.max(0, STAGE_MIN_MS - (Date.now() - shownAt))
        timer = setTimeout(() => {
          timer = null
          if (queued && !paused) {
            const next = queued
            queued = null
            show(next)
          }
        }, delay)
      }
    },
    async finish() {
      clear()
      if (shownKey) {
        const wait = STAGE_MIN_MS - (Date.now() - shownAt)
        if (wait > 0) await sleep(wait)
      }
      if (queued) {
        const next = queued
        queued = null
        show(next)
        await sleep(STAGE_MIN_MS)
      }
    },
  }
}
