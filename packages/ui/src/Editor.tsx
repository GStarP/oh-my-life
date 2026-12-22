import { Box, Button, Center, Dialog, Drawer, HStack, Icon, IconButton, Input, Portal, Stack, Textarea } from '@chakra-ui/react'
import type { SubtaskInput, Todo } from 'life'
import { Check, Plus, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { DatePickerDrawer, TimePickerDrawer } from './Pickers'
import { FormLabel, FormRow, PlainAction, PlainInput } from './ui'

type SubDraft = { key: number, id?: number, title: string, completed: boolean }

export interface TodoApi {
  list(): Promise<Todo[]>
  create(input: { title: string }): Promise<number>
  update(id: number, changes: {
    title?: string
    notes?: string
    importance?: number
    due_at?: string | null
    completed?: boolean
    subtasks?: SubtaskInput[]
  }): Promise<void>
  toggleSubtask(id: number, completed: boolean): Promise<void>
  delete(id: number): Promise<void>
  move(id: number, target: 'highest' | { id: number, side: 'before' | 'after' }): Promise<void>
}

export function Editor({ item, api, confirm, onConfirmChange, picker: controlledPicker, onPickerChange, onError, close }: {
  item: Todo
  api: Pick<TodoApi, 'update' | 'delete'>
  confirm: boolean
  onConfirmChange: (open: boolean) => void
  picker?: null | 'date' | 'time'
  onPickerChange?: (next: null | 'date' | 'time') => void
  onError: (error: unknown) => void
  close: () => void
}) {
  const [title, setTitle] = useState(item.title)
  const [notes, setNotes] = useState(item.notes)
  const [importance, setImportance] = useState(String(item.importance))
  const [initialDate, initialTime = ''] = item.due_at?.split(' ') ?? ['', '']
  const [date, setDate] = useState(initialDate)
  const [time, setTime] = useState(initialTime)
  const [localPicker, setLocalPicker] = useState<null | 'date' | 'time'>(null)
  const picker = controlledPicker !== undefined ? controlledPicker : localPicker
  const setPicker = onPickerChange ?? setLocalPicker
  const [subtasks, setSubtasks] = useState<SubDraft[]>(() =>
    item.subtasks.map(s => ({ key: s.id, id: s.id, title: s.title, completed: s.completed })),
  )
  const [newSub, setNewSub] = useState('')
  const nextKey = useRef(-1)
  const addRef = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)

  function commitNewSub() {
    const text = newSub.trim()
    if (!text) return
    setSubtasks(all => [...all, { key: nextKey.current--, title: text, completed: false }])
    setNewSub('')
    requestAnimationFrame(() => addRef.current?.focus())
  }

  function dismiss() {
    if (saving) return
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setPicker(null)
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
      const pending = newSub.trim()
      const nextSubtasks = pending
        ? [...subtasks, { key: nextKey.current--, title: pending, completed: false }]
        : subtasks
      await api.update(item.id, {
        title: nextTitle,
        notes,
        importance: nextImportance,
        due_at: nextDue,
        subtasks: nextSubtasks.map(({ id, title: subTitle, completed }) => ({ id, title: subTitle, completed })),
      })
      setPicker(null)
      close()
    } catch (error) { onError(error) }
    finally { setSaving(false) }
  }

  return <Drawer.Root open placement="bottom" initialFocusEl={() => null}
    onOpenChange={e => { if (!e.open && !confirm && !picker) dismiss() }}>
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
                    <Button as="button" type="button" variant="plain" h="10" px="0" minW="0"
                      textStyle="md" fontWeight="normal" fontVariantNumeric="tabular-nums"
                      color={date ? 'fg' : 'fg.muted'} aria-label="截止日期"
                      onClick={() => setPicker('date')}>
                      {date || '选择日期'}
                    </Button>
                    {date && <Button as="button" type="button" variant="plain" h="10" px="0" minW="0"
                      textStyle="md" fontWeight="normal" fontVariantNumeric="tabular-nums"
                      color={time ? 'fg' : 'fg.muted'} aria-label="截止时间"
                      onClick={() => setPicker('time')}>
                      {time || '选择时间'}
                    </Button>}
                  </HStack>
                  {date && <IconButton aria-label="清除截止时间" variant="ghost" size="2xs" color="fg.muted"
                    onClick={() => { setDate(''); setTime('') }}><Icon as={X} boxSize="4" /></IconButton>}
                </FormRow>
              </Box>
              <Box layerStyle="formGroup">
                {subtasks.map(sub => <HStack key={sub.key} minH="11" ps="1.5" pe="2" gap="1" align="center">
                  <Center as="button" boxSize="9" flex="none" borderRadius="l2"
                    role="checkbox" aria-label={sub.title || '子待办'} aria-checked={sub.completed}
                    _active={{ bg: 'bg.muted' }}
                    onClick={() => setSubtasks(all => all.map(s => s.key === sub.key ? { ...s, completed: !s.completed } : s))}>
                    <Center boxSize="4.5" borderWidth="1.5px" borderRadius="full"
                      borderColor={sub.completed ? 'bg.inverted' : 'border.control'}
                      bg={sub.completed ? 'bg.inverted' : 'transparent'} color="bg.panel">
                      {sub.completed && <Icon as={Check} boxSize="2.5" strokeWidth={3} />}
                    </Center>
                  </Center>
                  <PlainInput aria-label="子待办标题" flex="1" minW="0" textStyle="sm"
                    color={sub.completed ? 'fg.muted' : 'fg'}
                    textDecoration={sub.completed ? 'line-through' : undefined}
                    value={sub.title}
                    onChange={e => setSubtasks(all => all.map(s => s.key === sub.key ? { ...s, title: e.target.value } : s))}
                    enterKeyHint="done"
                    onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }} />
                  <IconButton aria-label="删除子待办" variant="ghost" size="xs" color="fg.muted"
                    onClick={() => setSubtasks(all => all.filter(s => s.key !== sub.key))}>
                    <Icon as={X} boxSize="4" />
                  </IconButton>
                </HStack>)}
                <HStack minH="11" ps="1.5" pe="3.5" gap="1" align="center">
                  <Center boxSize="9" flex="none" color="fg.muted">
                    <Icon as={Plus} boxSize="4" strokeWidth={1.9} />
                  </Center>
                  <PlainInput ref={addRef} flex="1" minW="0" textStyle="sm" placeholder="添加子待办" aria-label="添加子待办"
                    enterKeyHint="done" value={newSub} onChange={e => setNewSub(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        if (e.nativeEvent.isComposing) { e.preventDefault(); return }
                        e.preventDefault()
                        commitNewSub()
                      }
                    }} />
                </HStack>
              </Box>
              <Button w="full" variant="subtle" colorPalette="red" disabled={saving} onClick={() => onConfirmChange(true)}>
                删除待办
              </Button>
            </Stack>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Positioner>
    </Portal>
    <DatePickerDrawer open={picker === 'date'} value={date}
      onConfirm={next => { setDate(next); if (!next) setTime('') }} onClose={() => setPicker(null)} />
    <TimePickerDrawer open={picker === 'time'} value={time}
      onConfirm={next => setTime(next)} onClose={() => setPicker(null)} />
    <Dialog.Root open={confirm} placement="center" role="alertdialog" onOpenChange={e => onConfirmChange(e.open)}>
      <Portal><Dialog.Backdrop /><Dialog.Positioner px="6"><Dialog.Content>
        <Dialog.Header><Dialog.Title>删除待办？</Dialog.Title></Dialog.Header>
        <Dialog.Body overflowWrap="anywhere" maxH="40dvh" overflowY="auto">{item.title}</Dialog.Body>
        <Dialog.Footer>
          <Button variant="ghost" onClick={() => onConfirmChange(false)}>取消</Button>
          <Button colorPalette="red" onClick={() => {
            void api.delete(item.id).then(() => { onConfirmChange(false); setPicker(null); close() }).catch(onError)
          }}>删除</Button>
        </Dialog.Footer>
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root>
  </Drawer.Root>
}
