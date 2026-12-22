import { useAtomValue } from 'jotai'
import { SyncDialog as SharedSyncDialog, type SyncDialogState } from 'ui'
import { syncModalAtom } from './state'
import { stageText } from './sync'

export function SyncDialog() {
  const modal = useAtomValue(syncModalAtom)
  const state: SyncDialogState = !modal ? null
    : modal.kind === 'progress' ? { kind: 'progress', text: stageText(modal.progress) }
    : modal.scope === 'todos' ? {
      kind: 'conflict',
      title: '待办存在冲突',
      body: '覆盖将替换目标端的全部待办数据。',
      resolve: modal.resolve,
    } : {
      kind: 'conflict',
      title: '记录与记账存在冲突',
      body: '覆盖将替换目标端的全部记录与记账数据，并清理失去引用的图片。',
      resolve: modal.resolve,
    }
  return <SharedSyncDialog modal={state} />
}
