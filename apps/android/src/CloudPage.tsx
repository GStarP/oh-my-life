import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { CloudPageView } from 'ui'
import { loadCloudDraft, saveCloudDraft } from './cloud'
import {
  applyCloud, cloudAtom, cloudBusyAtom, cloudConfirmAtom, cloudPageAtom, life, noticeAtom,
} from './state'

export function CloudPage() {
  const active = useAtomValue(cloudAtom)
  const setOpen = useSetAtom(cloudPageAtom)
  const notify = useSetAtom(noticeAtom)
  const [confirm, setConfirm] = useAtom(cloudConfirmAtom)
  const [switching, setSwitching] = useAtom(cloudBusyAtom)

  return <CloudPageView
    active={active}
    confirm={confirm}
    onConfirmChange={setConfirm}
    switching={switching}
    onSwitchingChange={setSwitching}
    loadDraft={loadCloudDraft}
    saveDraft={saveCloudDraft}
    verifyBucket={life.verifyBucket}
    applyCloud={applyCloud}
    switchWarning="将清除本机待办、记录、记账、模板、分类和图片，未上传的修改将永久丢失"
    onNotice={notify}
    onClose={() => setOpen(false)}
  />
}
