import { useAtom, useAtomValue } from 'jotai'
import { TodosView } from 'ui'
import { SettingsButton, SyncButton } from './BarButtons'
import { confirmAtom, editorAtom, hapticTap, life, report, settingsAtom, tabAtom, todoPickerAtom } from './state'

export function Todos() {
  const tab = useAtomValue(tabAtom)
  const settings = useAtomValue(settingsAtom)
  const [editorId, setEditorId] = useAtom(editorAtom)
  const [picker, setPicker] = useAtom(todoPickerAtom)
  const [confirmOpen, setConfirmOpen] = useAtom(confirmAtom)
  return <TodosView
    api={life.todos}
    visible={tab === 'todos' && !settings}
    editorId={editorId}
    onEdit={setEditorId}
    confirmOpen={confirmOpen}
    onConfirmChange={setConfirmOpen}
    picker={picker}
    onPickerChange={setPicker}
    onError={report}
    onDragStartHaptic={hapticTap}
    leftAction={<SettingsButton />}
    rightAction={<SyncButton />}
  />
}
