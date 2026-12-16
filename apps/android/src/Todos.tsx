import { App as Android } from '@capacitor/app'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { Badge, Box, Button, Center, Flex, HStack, Icon, IconButton, Input, Spinner, Text } from '@chakra-ui/react'
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin,
  useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragMoveEvent,
} from '@dnd-kit/core'
import { useQuery } from '@tanstack/react-query'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { deadline, type Todo } from 'life'
import { ArrowUp, Check, ChevronDown, Text as TextIcon } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SettingsButton, SyncButton } from './BarButtons'
import { Editor } from './Editor'
import { editorAtom, life, report, settingsAtom, tabAtom } from './state'
import { EmptyState, Page, ScrollArea, TopBar } from './ui'
import { useListGesture } from './useListGesture'

type Drop = { id: number, side: 'before' | 'after' }
const activationConstraint = { delay: 200, tolerance: 7 }

const dueStyle: Record<string, { bg: string, color: string, px?: string }> = {
  urgent: { bg: 'bg.error', color: 'fg.error' },
  soon: { bg: 'bg.warning', color: 'fg.warning' },
  expired: { bg: 'bg.muted', color: 'fg.muted' },
  later: { bg: 'transparent', color: 'fg.muted', px: '0' },
}

function QuickAdd({ dragging }: { dragging: boolean }) {
  const [value, setValue] = useState('')
  const { setNodeRef, isOver } = useDroppable({ id: 'highest' })
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef(false)
  async function submit() {
    const title = value.trim()
    if (!title || pending.current) return
    pending.current = true
    try {
      await life.todos.create({ title })
      setValue(current => current === value ? '' : current)
    } catch (error) { report(error) }
    finally { pending.current = false }
  }

  return <TopBar ref={setNodeRef}>
    <SettingsButton />
    <HStack as="form" flex="1" minW="0" h="10" gap="1.5" ps="3" pe="1.5" borderRadius="l3" bg="bg.panel"
      borderWidth="1.5px" borderColor="transparent" _focusWithin={{ borderColor: 'fg' }}
      onSubmit={e => { e.preventDefault(); void submit() }}>
      <Input ref={input} variant="subtle" bg="transparent" borderWidth="0" px="0" h="full" flex="1" minW="0"
        textStyle="sm" placeholder="添加待办" aria-label="添加待办" enterKeyHint="done"
        _focusVisible={{ outline: 'none', boxShadow: 'none' }}
        value={value} onChange={e => setValue(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault()
        }} />
      {value.trim() && <IconButton type="submit" aria-label="提交待办" boxSize="7" minW="7" borderRadius="l2"
        bg="bg.inverted" color="fg.inverted" onMouseDown={e => e.preventDefault()}
        onClick={() => input.current?.focus()}>
        <Icon as={ArrowUp} boxSize="4" />
      </IconButton>}
    </HStack>
    <SyncButton />
    {dragging && <Center position="absolute" inset="0" zIndex="2" textStyle="sm" fontWeight="semibold"
      bg={isOver ? 'bg.inverted' : 'bg.muted'} color={isOver ? 'fg.inverted' : 'fg'}>
      高优先级
    </Center>}
  </TopBar>
}

const Contents = memo(function Contents({ item, now }: { item: Todo, now: Date }) {
  const due = !item.completed_at && deadline(item.due_at, now)
  const done = item.completed_at !== null
  return <>
    <Text as="span" className="title" textStyle="md" minW="0" overflowWrap="anywhere"
      color={done ? 'fg.muted' : 'fg'} textDecoration={done ? 'line-through' : undefined}>{item.title}</Text>
    {item.notes && <Icon as={TextIcon} boxSize="3.5" strokeWidth={1.8} aria-label="有备注" color="fg.muted" opacity="0.65" flexShrink="0" />}
    {due && <Badge ms="auto" flexShrink="0" whiteSpace="nowrap" fontVariantNumeric="tabular-nums"
      {...dueStyle[due.level]}>{due.text}</Badge>}
  </>
})

const Item = memo(function Item({ item, now, side }: { item: Todo, now: Date, side?: Drop['side'] }) {
  const edit = useSetAtom(editorAtom)
  const done = item.completed_at !== null
  const drag = useDraggable({ id: item.id, disabled: done })
  const drop = useDroppable({ id: item.id, disabled: done })
  return <Box as="li" ref={drop.setNodeRef} listStyleType="none" position="relative">
    {side && <Box position="absolute" insetInline="2.5" h="0.5" borderRadius="full" bg="fg" zIndex="1"
      top={side === 'before' ? '-1px' : undefined} bottom={side === 'after' ? '-1px' : undefined} />}
    <Flex ref={drag.setNodeRef} minH="14" align="stretch" borderRadius="l3"
      opacity={drag.isDragging ? 0 : 1} css={{ '&:has(button:active)': { bg: 'bg.muted' } }}>
      <Center as="button" w="11" flex="none" role="checkbox" aria-label={item.title} aria-checked={done}
        onClick={() => void life.todos.update(item.id, { completed: !done }).catch(report)}>
        <Center boxSize="5" borderWidth="1.5px" borderRadius="full"
          borderColor={done ? 'bg.inverted' : 'border.control'}
          bg={done ? 'bg.inverted' : 'transparent'} color="bg.panel">
          {done && <Icon as={Check} boxSize="3" strokeWidth={3} />}
        </Center>
      </Center>
      <HStack as="button" {...drag.listeners} flex="1" minW="0" gap="1.5" textAlign="start"
        py="3" pe="3.5" onClick={() => edit(item.id)}>
        <Contents item={item} now={now} />
      </HStack>
    </Flex>
  </Box>
})

function target({ active, over }: DragMoveEvent): Drop | undefined {
  const rect = active.rect.current.translated
  if (!over || !rect || typeof over.id !== 'number' || over.id === active.id) return
  return { id: over.id, side: rect.top + rect.height / 2 < over.rect.top + over.rect.height / 2 ? 'before' : 'after' }
}

export function Todos() {
  const tab = useAtomValue(tabAtom)
  const settings = useAtomValue(settingsAtom)
  const visible = tab === 'todos' && !settings
  const { data = [], error, isPending, refetch } = useQuery({ queryKey: ['todos'], queryFn: life.todos.list })
  const [editor, edit] = useAtom(editorAtom)
  const [folded, fold] = useState(new Set<number | string>(['done']))
  const [now, setNow] = useState(new Date())
  const [active, setActive] = useState<Todo>()
  const [drop, setDrop] = useState<Drop>()
  const sensors = useSensors(useSensor(TouchSensor, { activationConstraint }), useSensor(MouseSensor, { activationConstraint }))
  const scroll = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(0)
  const { blockClick, handlers } = useListGesture()
  useLayoutEffect(() => {
    if (visible && scroll.current) scroll.current.scrollTop = scrollTop.current
  }, [visible])
  const selected = data.find(t => t.id === editor)
  const groups = new Map<number | 'done', Todo[]>()
  for (const item of data) {
    const key = item.completed_at ? 'done' : item.importance
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(item)
  }
  useEffect(() => {
    const tick = () => setNow(new Date())
    const timer = setInterval(tick, 1000 * 15)
    const listener = Android.addListener('resume', tick)
    return () => { clearInterval(timer); void listener.then(l => l.remove()) }
  }, [])

  function finish(event?: DragEndEvent) {
    setActive(undefined)
    setDrop(undefined)
    if (!event) return
    const to = event.over?.id === 'highest' ? 'highest' : target(event)
    if (to) void life.todos.move(Number(event.active.id), to).catch(report)
  }

  return <Page>
    <DndContext sensors={sensors} collisionDetection={pointerWithin}
      onDragStart={e => {
        blockClick()
        setActive(data.find(t => t.id === e.active.id))
        void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
      }}
      onDragMove={e => {
        const next = target(e)
        setDrop(prev => prev?.id === next?.id && prev?.side === next?.side ? prev : next)
      }}
      onDragCancel={() => finish()} onDragEnd={finish}>
      <QuickAdd dragging={!!active} />
      {isPending ? <EmptyState><Spinner /></EmptyState> : error ?
        <EmptyState><Text>{error.message}</Text><Button variant="subtle" onClick={() => void refetch()}>重试</Button></EmptyState> :
        !data.length ? <EmptyState>暂无待办</EmptyState> :
        <ScrollArea ref={scroll} {...handlers}
          onScroll={e => { handlers.onScroll(); if (visible) scrollTop.current = e.currentTarget.scrollTop }}>
          {[...groups].map(([key, items]) => {
            const closed = folded.has(key)
            return <Box as="section" key={key} mb="3.5">
              <HStack as="button" className="group-title" w="full" h="9" px="1.5" gap="2"
                textStyle="sm" fontWeight="semibold" color="fg.subtle" fontVariantNumeric="tabular-nums"
                aria-expanded={!closed} onClick={() => {
                  const next = new Set(folded)
                  if (closed) next.delete(key)
                  else next.add(key)
                  fold(next)
                }}>
                <Text as="span">{key === 'done' ? '已完成' : 'Lv.' + key}</Text>
                <Center minW="5" h="5" px="1.5" borderRadius="l1" bg="bg.badge" color="fg.badge"
                  textStyle="xs" fontWeight="semibold">{items.length}</Center>
                <Icon as={ChevronDown} boxSize="4" strokeWidth={1.8} color="fg.muted" opacity="0.7" ms="auto"
                  transform={closed ? 'rotate(-90deg)' : undefined} />
              </HStack>
              {!closed && <Box as="ul" layerStyle="card">{items.map(item =>
                <Item key={item.id} item={item} now={now} side={drop?.id === item.id ? drop.side : undefined} />
              )}</Box>}
            </Box>
          })}
        </ScrollArea>}
      <DragOverlay dropAnimation={null} style={{ willChange: 'transform' }}>
        {active && <Flex minH="14" align="stretch" borderRadius="l3" bg="bg.panel" boxShadow="lg">
          <Center w="11" flex="none"><Box boxSize="5" borderWidth="1.5px" borderRadius="full" borderColor="border.control" /></Center>
          <HStack flex="1" minW="0" gap="1.5" py="3" pe="3.5"><Contents item={active} now={now} /></HStack>
        </Flex>}
      </DragOverlay>
    </DndContext>
    {selected && <Editor key={selected.id} item={selected} close={() => edit(null)} />}
  </Page>
}
