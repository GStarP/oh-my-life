import { Box, Button, chakra, Dialog, Drawer, HStack, Icon, IconButton, Input, Portal, Stack, Textarea } from '@chakra-ui/react'
import { useAtom } from 'jotai'
import type { Todo } from 'life'
import { X } from 'lucide-react'
import { useState } from 'react'
import { confirmAtom, life, report } from './state'
import { FormLabel, FormRow, PickerText, PlainAction, PlainInput } from './ui'

export function Editor({ item, close }: { item: Todo, close: () => void }) {
  const [confirm, setConfirm] = useAtom(confirmAtom)
  const [title, setTitle] = useState(item.title)
  const [notes, setNotes] = useState(item.notes)
  const [importance, setImportance] = useState(String(item.importance))
  const [initialDate, initialTime = ''] = item.due_at?.split(' ') ?? ['', '']
  const [date, setDate] = useState(initialDate)
  const [time, setTime] = useState(initialTime)
  const [saving, setSaving] = useState(false)

  function dismiss() {
    if (saving) return
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    close()
  }

  async function save() {
    if (saving) return
    setSaving(true)
    try {
      const nextTitle = title.trim() || item.title
      const parsed = Number(importance)
      const nextImportance = importance.trim() && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0
      const nextDue = date ? [date, time].join(' ').trim() : null
      await life.todos.update(item.id, {
        title: nextTitle,
        notes,
        importance: nextImportance,
        due_at: nextDue,
      })
      close()
    } catch (error) { report(error) }
    finally { setSaving(false) }
  }

  return <Drawer.Root open placement="bottom" initialFocusEl={() => null} onOpenChange={e => { if (!e.open && !confirm) dismiss() }}>
    <Portal>
      <Drawer.Backdrop />
      <Drawer.Positioner>
        <Drawer.Content>
          <Drawer.Header>
            <Drawer.Title flex="1">编辑待办</Drawer.Title>
            <PlainAction disabled={saving} onClick={() => void save()}>保存</PlainAction>
          </Drawer.Header>
          <Drawer.Body overflowY="auto">
            <Stack gap="3.5" minW="0">
              <Input aria-label="标题" value={title} onChange={e => setTitle(e.target.value)}
                textStyle="md" fontWeight="medium" px="3.5" py="3" h="auto" enterKeyHint="done"
                onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }} />
              <Textarea aria-label="备注" placeholder="添加备注" value={notes}
                minH="20" px="3.5" py="3" autoresize textStyle="sm" resize="none"
                onChange={e => setNotes(e.target.value)} />
              <Box layerStyle="formGroup">
                <FormRow>
                  <FormLabel>重要度</FormLabel>
                  <PlainInput aria-label="重要度" inputMode="numeric" type="number" min="0" step="1"
                    flex="1" minW="0" value={importance} onChange={e => setImportance(e.target.value)} />
                </FormRow>
                <FormRow>
                  <FormLabel>截止时间</FormLabel>
                  <HStack flex="1" minW="0" gap="3">
                    <PickerText empty={!date}>
                      {date || '选择日期'}
                      <chakra.input aria-label="截止日期" type="date" value={date}
                        position="absolute" inset="0" opacity="0" w="full" h="full"
                        onChange={e => {
                          const next = e.target.value
                          setDate(next)
                          if (!next) setTime('')
                        }} />
                    </PickerText>
                    {date && <PickerText empty={!time}>
                      {time || '选择时间'}
                      <chakra.input aria-label="截止时间" type="time" value={time}
                        position="absolute" inset="0" opacity="0" w="full" h="full"
                        onChange={e => setTime(e.target.value)} />
                    </PickerText>}
                  </HStack>
                  {date && <IconButton aria-label="清除截止时间" variant="ghost" size="2xs" color="fg.muted"
                    onClick={() => { setDate(''); setTime('') }}><Icon as={X} boxSize="4" /></IconButton>}
                </FormRow>
              </Box>
              <Button w="full" variant="subtle" colorPalette="red" disabled={saving} onClick={() => setConfirm(true)}>
                删除待办
              </Button>
            </Stack>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Positioner>
    </Portal>
    <Dialog.Root open={confirm} placement="center" role="alertdialog" onOpenChange={e => setConfirm(e.open)}>
      <Portal><Dialog.Backdrop /><Dialog.Positioner px="6"><Dialog.Content>
        <Dialog.Header><Dialog.Title>删除待办？</Dialog.Title></Dialog.Header>
        <Dialog.Body overflowWrap="anywhere" maxH="40dvh" overflowY="auto">{item.title}</Dialog.Body>
        <Dialog.Footer>
          <Button variant="ghost" onClick={() => setConfirm(false)}>取消</Button>
          <Button colorPalette="red" onClick={() => {
            void life.todos.delete(item.id).then(() => { setConfirm(false); close() }).catch(report)
          }}>删除</Button>
        </Dialog.Footer>
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root>
  </Drawer.Root>
}
