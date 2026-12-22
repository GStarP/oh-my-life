import { Badge, Box, Button, Center, chakra, Flex, HStack, Icon, Input, Spinner, Text } from '@chakra-ui/react'
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin,
  useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragMoveEvent,
} from '@dnd-kit/core'
import { useQuery } from '@tanstack/react-query'
import { deadline, type Todo } from 'life'
import { Check, ChevronDown, Text as TextIcon } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Editor, type TodoApi } from './Editor'
import { EmptyState, Page, ScrollArea, TopBar } from './ui'
import { useListGesture } from './useListGesture'

type Drop = { id: number, side: 'before' | 'after' }
const activationConstraint = { delay: 200, tolerance: 7 }
const ringRadius = 8.2
const ringCircumference = 2 * Math.PI * ringRadius

const dueStyle: Record<string, { bg: string, color: string, px?: string }> = {
  urgent: { bg: 'bg.error', color: 'fg.error' },
  soon: { bg: 'bg.warning', color: 'fg.warning' },
  expired: { bg: 'bg.muted', color: 'fg.muted' },
  later: { bg: 'transparent', color: 'fg.muted', px: '0' },
}

function TodoCheck({ done, completedSubtasks, totalSubtasks }: {
  done: boolean
  completedSubtasks: number
  totalSubtasks: number
}) {
  if (done) {
    return <Center boxSize="5" borderWidth="1.5px" borderRadius="full"
      borderColor="bg.inverted" bg="bg.inverted" color="bg.panel">
      <Icon as={Check} boxSize="3" strokeWidth={3} />
    </Center>
  }
  if (totalSubtasks === 0) {
    return <Center boxSize="5" borderWidth="1.5px" borderRadius="full" borderColor="border.control" />
  }
  if (totalSubtasks >= 2 && totalSubtasks <= 8) {
    const gapPx = totalSubtasks <= 5 ? 4.8 : 3.8
    const segLen = Math.max(1, ringCircumference / totalSubtasks - gapPx)
    const stepDeg = 360 / totalSubtasks
    const gapDeg = (gapPx / ringCircumference) * 360
    return <chakra.svg boxSize="5" viewBox="0 0 20 20" aria-hidden="true">
      {Array.from({ length: totalSubtasks }, (_, i) => {
        const filled = i < completedSubtasks
        const startDeg = -90 + i * stepDeg + gapDeg / 2
        return <circle key={i} cx="10" cy="10" r={ringRadius} fill="none"
          stroke={filled ? 'var(--chakra-colors-fg)' : 'var(--chakra-colors-border-control)'}
          strokeWidth={filled ? '2.3' : '1.6'}
          strokeLinecap="round"
          strokeDasharray={`${segLen.toFixed(2)} ${(ringCircumference - segLen).toFixed(2)}`}
          transform={`rotate(${startDeg.toFixed(2)} 10 10)`} />
      })}
    </chakra.svg>
  }
  const dash = ringCircumference * (completedSubtasks / totalSubtasks)
  return <chakra.svg boxSize="5" viewBox="0 0 20 20" aria-hidden="true">
    <circle cx="10" cy="10" r={ringRadius} fill="none" stroke="var(--chakra-colors-border-control)"
      strokeOpacity={completedSubtasks === 0 ? '1' : '0.35'} strokeWidth="1.5" />
    {completedSubtasks > 0 && <circle cx="10" cy="10" r={ringRadius} fill="none" stroke="var(--chakra-colors-fg)"
      strokeWidth="2.3" strokeLinecap={completedSubtasks === totalSubtasks ? 'butt' : 'round'}
      strokeDasharray={`${dash.toFixed(2)} ${ringCircumference.toFixed(2)}`} transform="rotate(-90 10 10)" />}
  </chakra.svg>
}

function QuickAdd({ dragging, api, onError, leftAction, rightAction }: {
  dragging: boolean
  api: Pick<TodoApi, 'create'>
  onError: (error: unknown) => void
  leftAction: ReactNode
  rightAction: ReactNode
}) {
  const [value, setValue] = useState('')
  const { setNodeRef, isOver } = useDroppable({ id: 'highest' })
  const pending = useRef(false)
  async function submit() {
    const title = value.trim()
    if (!title || pending.current) return
    pending.current = true
    try {
      await api.create({ title })
      setValue(current => current === value ? '' : current)
    } catch (error) { onError(error) }
    finally { pending.current = false }
  }

  return <TopBar ref={setNodeRef}>
    {leftAction}
    <HStack as="form" flex="1" minW="0" h="10" px="3" borderRadius="l3" bg="bg.panel"
      borderWidth="1.5px" borderColor="transparent" _focusWithin={{ borderColor: 'fg' }}
      onSubmit={e => { e.preventDefault(); void submit() }}>
      <Input variant="subtle" bg="transparent" borderWidth="0" px="0" h="full" flex="1" minW="0"
        textStyle="sm" placeholder="添加待办" aria-label="添加待办" enterKeyHint="done"
        _focusVisible={{ outline: 'none', boxShadow: 'none' }}
        value={value} onChange={e => setValue(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault()
        }} />
    </HStack>
    {rightAction}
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
    <HStack flex="1" minW="0" gap="1.5">
      <Text as="span" className="title" textStyle="md" minW="0" overflowWrap="anywhere"
        color={done ? 'fg.muted' : 'fg'} textDecoration={done ? 'line-through' : undefined}>{item.title}</Text>
      {item.notes && <Icon as={TextIcon} boxSize="3.5" strokeWidth={1.8} aria-label="有备注" color="fg.muted" opacity="0.65" flexShrink="0" />}
    </HStack>
    {due && <Badge flexShrink="0" whiteSpace="nowrap" fontVariantNumeric="tabular-nums"
      {...dueStyle[due.level]}>{due.text}</Badge>}
  </>
})

const Item = memo(function Item({ item, now, side, expanded, api, onEdit, onError, onToggleExpand, onCollapse }: {
  item: Todo
  now: Date
  side?: Drop['side']
  expanded: boolean
  api: Pick<TodoApi, 'update' | 'toggleSubtask'>
  onEdit: (id: number) => void
  onError: (error: unknown) => void
  onToggleExpand: (id: number) => void
  onCollapse: (id: number) => void
}) {
  const done = item.completed_at !== null
  const totalSubs = item.subtasks.length
  const doneSubs = item.subtasks.filter(s => s.completed).length
  const drag = useDraggable({ id: item.id, disabled: done })
  const drop = useDroppable({ id: item.id, disabled: done })
  return <Box as="li" ref={drop.setNodeRef} listStyleType="none" position="relative">
    {side && <Box position="absolute" insetInline="2.5" h="0.5" borderRadius="full" bg="fg" zIndex="1"
      top={side === 'before' ? '-1px' : undefined} bottom={side === 'after' ? '-1px' : undefined} />}
    <Flex ref={drag.setNodeRef} minH="14" align="stretch" borderRadius="l3"
      opacity={drag.isDragging ? 0 : 1}>
      <Center as="button" w="11" flex="none" role="checkbox"
        aria-label={item.title} aria-checked={done}
        onClick={() => {
          if (!done) onCollapse(item.id)
          void api.update(item.id, { completed: !done }).catch(onError)
        }}>
        <TodoCheck done={done} completedSubtasks={doneSubs} totalSubtasks={totalSubs} />
      </Center>
      <HStack as="button" {...drag.listeners} flex="1" minW="0" gap="3" textAlign="start"
        py="3" pe={totalSubs > 0 ? '0' : '3.5'}
        onClick={() => onEdit(item.id)}>
        <Contents item={item} now={now} />
      </HStack>
      {totalSubs > 0 && <Center as="button" flex="none" alignSelf="stretch" ps="2" pe="3"
        color="fg.muted"
        aria-label={expanded ? `收起${item.title}的子待办` : `展开${item.title}的子待办`}
        aria-expanded={expanded} onClick={() => onToggleExpand(item.id)}>
        <Icon as={ChevronDown} boxSize="4.5" strokeWidth={1.9} opacity={expanded ? 1 : 0.8}
          color={expanded ? 'fg.subtle' : 'fg.muted'}
          transform={expanded ? 'rotate(180deg)' : undefined} transition="transform 0.18s ease" />
      </Center>}
    </Flex>
    {totalSubs > 0 && expanded && !drag.isDragging && <Box as="ul" ps="4" pe="3" pb="1.5">
      {item.subtasks.map(sub => <Box as="li" key={sub.id} listStyleType="none">
        <HStack as="button" w="full" minH="11" gap="0" pe="2" py="2"
          textAlign="start" role="checkbox" aria-label={sub.title} aria-checked={sub.completed}
          onClick={() => void api.toggleSubtask(sub.id, !sub.completed).catch(onError)}>
          <Center w="9" flex="none">
            <Center boxSize="4.5" borderWidth="1.5px" borderRadius="full"
              borderColor={sub.completed ? 'bg.inverted' : 'border.control'}
              bg={sub.completed ? 'bg.inverted' : 'transparent'} color="bg.panel">
              {sub.completed && <Icon as={Check} boxSize="2.5" strokeWidth={3} />}
            </Center>
          </Center>
          <Text as="span" textStyle="sm" minW="0" overflowWrap="anywhere"
            color={sub.completed ? 'fg.muted' : 'fg'}
            textDecoration={sub.completed ? 'line-through' : undefined}>{sub.title}</Text>
        </HStack>
      </Box>)}
    </Box>}
  </Box>
})

function target({ active, over }: DragMoveEvent): Drop | undefined {
  const rect = active.rect.current.translated
  if (!over || !rect || typeof over.id !== 'number' || over.id === active.id) return
  return { id: over.id, side: rect.top + rect.height / 2 < over.rect.top + over.rect.height / 2 ? 'before' : 'after' }
}

export interface TodosViewProps {
  api: TodoApi
  visible?: boolean
  editorId: number | null
  onEdit: (id: number | null) => void
  confirmOpen: boolean
  onConfirmChange: (open: boolean) => void
  picker?: null | 'date' | 'time'
  onPickerChange?: (next: null | 'date' | 'time') => void
  onError: (error: unknown) => void
  onDragStartHaptic?: () => void
  leftAction: ReactNode
  rightAction: ReactNode
}

export function TodosView({
  api, visible = true, editorId, onEdit, confirmOpen, onConfirmChange,
  picker, onPickerChange, onError, onDragStartHaptic, leftAction, rightAction,
}: TodosViewProps) {
  const { data = [], error, isPending, refetch } = useQuery({ queryKey: ['todos'], queryFn: api.list })
  const [folded, fold] = useState(new Set<number | string>(['done']))
  const [expanded, setExpanded] = useState(() => new Set<number>())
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

  const toggleExpand = useCallback((id: number) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const collapse = useCallback((id: number) => {
    setExpanded(prev => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  const selected = data.find(t => t.id === editorId)
  const groups = new Map<number | 'done', Todo[]>()
  for (const item of data) {
    const key = item.completed_at ? 'done' : item.importance
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(item)
  }
  useEffect(() => {
    const tick = () => setNow(new Date())
    const onVisible = () => { if (!document.hidden) tick() }
    const timer = setInterval(tick, 1000 * 15)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', tick)
    }
  }, [])

  function finish(event?: DragEndEvent) {
    setActive(undefined)
    setDrop(undefined)
    if (!event) return
    const to = event.over?.id === 'highest' ? 'highest' : target(event)
    if (to) void api.move(Number(event.active.id), to).catch(onError)
  }

  return <Page>
    <DndContext sensors={sensors} collisionDetection={pointerWithin}
      onDragStart={e => {
        blockClick()
        const id = Number(e.active.id)
        collapse(id)
        setActive(data.find(t => t.id === id))
        onDragStartHaptic?.()
      }}
      onDragMove={e => {
        const next = target(e)
        setDrop(prev => prev?.id === next?.id && prev?.side === next?.side ? prev : next)
      }}
      onDragCancel={() => finish()} onDragEnd={finish}>
      <QuickAdd dragging={!!active} api={api} onError={onError} leftAction={leftAction} rightAction={rightAction} />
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
                <Item key={item.id} item={item} now={now} side={drop?.id === item.id ? drop.side : undefined}
                  expanded={expanded.has(item.id)} api={api} onEdit={onEdit} onError={onError}
                  onToggleExpand={toggleExpand} onCollapse={collapse} />
              )}</Box>}
            </Box>
          })}
        </ScrollArea>}
      <DragOverlay dropAnimation={null} style={{ willChange: 'transform' }}>
        {active && <Flex minH="14" align="stretch" borderRadius="l3" bg="bg.panel" boxShadow="lg">
          <Center w="11" flex="none">
            <TodoCheck done={false} completedSubtasks={active.subtasks.filter(s => s.completed).length}
              totalSubtasks={active.subtasks.length} />
          </Center>
          <HStack flex="1" minW="0" gap="3" py="3" pe="3.5"><Contents item={active} now={now} /></HStack>
        </Flex>}
      </DragOverlay>
    </DndContext>
    {selected && <Editor key={selected.id} item={selected} api={api} confirm={confirmOpen}
      onConfirmChange={onConfirmChange} picker={picker} onPickerChange={onPickerChange}
      onError={onError} close={() => onEdit(null)} />}
  </Page>
}
