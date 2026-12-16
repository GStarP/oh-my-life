import {
  Box, Button, chakra, Drawer, Flex, Grid, HStack, Icon, IconButton, Input, Portal, Spinner, Stack, Text,
} from '@chakra-ui/react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { icons, nowAtEight, type LifeRecord, type MonthCount } from 'life'
import {
  Aperture, ArrowLeft, BookOpen, Calendar, Camera, ChessPawn, CircleDollarSign, Coffee, Dumbbell, Film, Gamepad2,
  HeartPulse, House, Library, MapPin, Music, Package, Plane, Plus, ShoppingBag, Star, Utensils, Wallet,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SettingsButton, SyncButton } from './BarButtons'
import { ImageStrip } from './RecordImages'
import { life, monthPickerAtom, recordSheetAtom, settingsAtom, tabAtom, templatesAtom } from './state'
import { EmptyState, Page, PlainAction, ScrollArea, TileButton, TopBar } from './ui'
import { useListGesture } from './useListGesture'

const symbols: Record<typeof icons[number], typeof Utensils> = {
  utensils: Utensils, 'circle-dollar-sign': CircleDollarSign, 'book-open': BookOpen, 'chess-pawn': ChessPawn,
  'heart-pulse': HeartPulse, aperture: Aperture, package: Package, library: Library, wallet: Wallet, 'shopping-bag': ShoppingBag,
  film: Film, music: Music, 'gamepad-2': Gamepad2, 'map-pin': MapPin, star: Star, dumbbell: Dumbbell,
  plane: Plane, house: House, camera: Camera, coffee: Coffee,
}

export function SymbolIcon({ name, boxSize = '5' }: { name: typeof icons[number], boxSize?: string }) {
  return <Icon as={symbols[name]} boxSize={boxSize} strokeWidth={1.75} />
}

export function useTemplates(enabled = true) {
  return useQuery({ queryKey: ['records.templates'], queryFn: life.records.templates.list, enabled })
}

export function Templates() {
  const manage = useSetAtom(templatesAtom)
  const open = useSetAtom(recordSheetAtom)
  const list = useTemplates()
  return <Page>
    <TopBar>
      <IconButton aria-label="返回" variant="ghost" boxSize="10" minW="10" borderRadius="l2" color="fg.secondary"
        onClick={() => manage(false)}>
        <Icon as={ArrowLeft} boxSize="5" strokeWidth={1.75} />
      </IconButton>
      <Text flex="1" textStyle="lg" fontWeight="semibold">类型模板</Text>
      <PlainAction onClick={() => open({ kind: 'template' })}>添加</PlainAction>
    </TopBar>
    <ScrollArea>
      {list.isPending ? <EmptyState><Spinner /></EmptyState> : list.error ?
        <EmptyState><Button variant="subtle" onClick={() => list.refetch()}>重试</Button></EmptyState> :
        !list.data.length ? <EmptyState>暂无模板</EmptyState> :
        <Grid templateColumns="repeat(4, minmax(0, 1fr))" gap="2.5" pt="1">
          {list.data.map(template =>
            <TileButton key={template.type} surface="page" onClick={() => open({ kind: 'template', template })}>
              <SymbolIcon name={template.icon} boxSize="6" />
              <Text w="full" textStyle="xs" fontWeight="medium" color="fg" truncate>{template.type}</Text>
            </TileButton>)}
        </Grid>}
    </ScrollArea>
  </Page>
}

function dayLabel(date: string, today: string) {
  if (date === today) return '今天'
  if (Date.parse(today) - Date.parse(date) === 86400000) return '昨天'
  const [year, m, d] = date.split('-')
  return (year === today.slice(0, 4) ? '' : year + '年') + Number(m) + '月' + Number(d) + '日'
}

const tagPalettes = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const

function tagPalette(type: string) {
  if (!type) return 'gray'
  let h = 0x811c9dc5
  for (const ch of type) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193)
  }
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return tagPalettes[(h >>> 0) % tagPalettes.length]
}

function RecordCard({ item, edit }: { item: LifeRecord, edit: () => void }) {
  const attrs = Object.entries(item.attributes)
  const palette = tagPalette(item.type)
  return <Box role="button" tabIndex={0} cursor="pointer" display="block" w="full" textAlign="left"
    layerStyle="card" p="3.5" mb="2.5" overflowWrap="anywhere" onClick={edit}
    css={{ '&:active:not(:has(button:active))': { bg: 'bg.muted' } }}>
    <HStack justify="space-between" align="center">
      <Box layerStyle="pill" textStyle="xs" fontWeight="medium" colorPalette={palette}
        bg="colorPalette.subtle" color="colorPalette.fg">{item.type || '未分类'}</Box>
      <Text textStyle="xs" color="fg.muted" fontVariantNumeric="tabular-nums">{item.occurred_at.slice(11, 16)}</Text>
    </HStack>
    {item.name && <Text mt="2" textStyle="md" fontWeight="semibold" color="fg">{item.name}</Text>}
    {item.description && <Text mt="1.5" whiteSpace="pre-wrap" textStyle="sm" color="fg.muted">{item.description}</Text>}
    {!!attrs.length && <Flex wrap="wrap" gap="2" mt="2.5">{attrs.map(([key, v]) =>
      <Box key={key} layerStyle="pill" textStyle="xs" display="inline-flex" alignItems="center" gap="1"
        fontVariantNumeric="tabular-nums">
        <Text as="span" color="fg.muted" fontWeight="medium">{key}</Text>{' '}
        <Text as="span" color="fg" fontWeight="medium">{typeof v === 'boolean' ? v ? '是' : '否' : v}</Text>
      </Box>)}</Flex>}
    <ImageStrip mt="2.5" images={item.images.map(sha256 => ({ kind: 'saved', sha256 }))} />
  </Box>
}

function groupMonthsByYear(months: MonthCount[]) {
  const map = new Map<number, Map<number, number>>()
  for (const { month, count } of months) {
    const year = Number(month.slice(0, 4))
    const m = Number(month.slice(5, 7))
    if (!map.has(year)) map.set(year, new Map())
    map.get(year)!.set(m, count)
  }
  return [...map.entries()].sort((a, b) => b[0] - a[0])
}

function MonthDrawer({
  open, close, filter, activeMonth, onSelect,
}: {
  open: boolean
  close: () => void
  filter: string
  activeMonth: string
  onSelect: (ym: string, isLatest: boolean) => void
}) {
  const query = useQuery({
    queryKey: ['records', 'months', filter],
    queryFn: () => life.records.months({ type: filter }),
    enabled: open,
  })
  const years = useMemo(() => groupMonthsByYear(query.data ?? []), [query.data])
  const latestMonth = query.data?.[0]?.month

  return <Drawer.Root open={open} placement="end" initialFocusEl={() => null}
    onOpenChange={e => { if (!e.open) close() }}>
    <Portal>
      <Drawer.Backdrop />
      <Drawer.Positioner>
        <Drawer.Content>
          <Drawer.Header px="4">
            <Drawer.Title>选择月份</Drawer.Title>
          </Drawer.Header>
          <Drawer.Body px="4" pt="1" overflowY="auto" overscrollBehavior="contain">
            {query.isPending ? <Flex justify="center" py="8"><Spinner size="sm" /></Flex> :
              query.error ? <Button w="full" variant="ghost" onClick={() => query.refetch()}>加载失败，重试</Button> :
              <Stack gap="4">
                {years.map(([year, counts]) => <Box key={year}>
                  <Text textStyle="sm" fontWeight="semibold" color="fg.subtle" px="1" mb="2"
                    fontVariantNumeric="tabular-nums">{year}年</Text>
                  <Grid templateColumns="repeat(3, minmax(0, 1fr))" gap="2">
                    {Array.from({ length: 12 }, (_, idx) => {
                      const m = idx + 1
                      const ym = `${year}-${String(m).padStart(2, '0')}`
                      const count = counts.get(m) ?? 0
                      const hasData = count > 0
                      const current = ym === activeMonth
                      return <Button key={ym} variant="plain" flexDirection="column" gap="0.5"
                        w="full" h="12" p="0" borderRadius="l2" fontVariantNumeric="tabular-nums"
                        aria-label={`${year}年${m}月`} disabled={!hasData}
                        bg={current ? 'bg.inverted' : hasData ? 'bg.subtle' : 'transparent'}
                        color={current ? 'fg.inverted' : hasData ? 'fg' : 'fg.muted'}
                        opacity={hasData || current ? 1 : 0.35}
                        _disabled={{ opacity: current ? 1 : 0.35, cursor: 'default' }}
                        _active={hasData ? { bg: current ? 'bg.inverted' : 'bg.muted' } : undefined}
                        onClick={() => { if (hasData) onSelect(ym, ym === latestMonth) }}>
                        <Text textStyle="sm" fontWeight="medium" lineHeight="1.2">{m}月</Text>
                        <Text textStyle="xs" lineHeight="1.2"
                          color={current ? 'fg.inverted' : 'fg.muted'} opacity={current ? 0.8 : 1}>
                          {hasData ? `${count}条` : '—'}
                        </Text>
                      </Button>
                    })}
                  </Grid>
                </Box>)}
              </Stack>}
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Positioner>
    </Portal>
  </Drawer.Root>
}

type Cursor = Pick<LifeRecord, 'id' | 'occurred_at'>
type PageParam = { kind: 'initial' } | { kind: 'older', cursor: Cursor } | { kind: 'newer', cursor: Cursor }

const ABOVE_BUFFER = 20

export function Records() {
  const active = useAtomValue(tabAtom) === 'records'
  const settings = useAtomValue(settingsAtom)
  const visible = active && !settings
  const open = useSetAtom(recordSheetAtom)
  const [monthPicker, setMonthPicker] = useAtom(monthPickerAtom)
  const templates = useTemplates(active)
  const [filter, setFilter] = useState('')
  const [anchor, setAnchor] = useState<{ month: string, seq: number } | null>(null)
  const [visibleDate, setVisibleDate] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(0)
  const end = useRef<HTMLDivElement>(null)
  const cardRefs = useRef<Map<number, HTMLElement>>(new Map())
  const prevHead = useRef<{ id: number, offsetTop: number } | null>(null)
  const pendingAnchor = useRef<null | { kind: 'top' } | { kind: 'record', id: number }>(null)
  const anchorSeq = useRef(0)
  const { handlers } = useListGesture()

  useEffect(() => life.subscribe(change => {
    if (change === 'database') {
      setAnchor(null)
      setMonthPicker(false)
      prevHead.current = null
      pendingAnchor.current = { kind: 'top' }
      scrollTop.current = 0
      if (scroll.current) scroll.current.scrollTop = 0
    }
  }), [setMonthPicker])

  const [today, setToday] = useState(nowAtEight().slice(0, 10))
  useEffect(() => {
    if (!active) return
    const refresh = () => setToday(nowAtEight().slice(0, 10))
    refresh()
    const timer = setInterval(refresh, 30000)
    return () => clearInterval(timer)
  }, [active])

  const list = useInfiniteQuery({
    enabled: active,
    queryKey: ['records', filter, anchor?.month ?? '', anchor?.seq ?? 0],
    initialPageParam: { kind: 'initial' } as PageParam,
    queryFn: async ({ pageParam }) => {
      if (pageParam.kind === 'older') {
        const res = await life.records.list({ type: filter, cursor: pageParam.cursor, direction: 'older' })
        return { items: res.items, next: res.next, prev: undefined as Cursor | undefined, anchorId: undefined as number | undefined }
      }
      if (pageParam.kind === 'newer') {
        const res = await life.records.list({ type: filter, cursor: pageParam.cursor, direction: 'newer' })
        return { items: res.items, next: undefined as Cursor | undefined, prev: res.prev, anchorId: undefined as number | undefined }
      }
      if (!anchor) {
        const res = await life.records.list({ type: filter })
        return { items: res.items, next: res.next, prev: undefined as Cursor | undefined, anchorId: undefined as number | undefined }
      }
      const older = await life.records.list({ type: filter, month: anchor.month })
      const first = older.items[0]
      const newer = first
        ? await life.records.list({ type: filter, cursor: first, direction: 'newer', limit: ABOVE_BUFFER })
        : { items: [] as LifeRecord[], prev: undefined as Cursor | undefined }
      return {
        items: [...newer.items, ...older.items],
        next: older.next,
        prev: newer.prev,
        anchorId: first?.id,
      }
    },
    getNextPageParam: page => page.next ? { kind: 'older', cursor: page.next } as PageParam : undefined,
    getPreviousPageParam: page => page.prev ? { kind: 'newer', cursor: page.prev } as PageParam : undefined,
  })

  const {
    hasNextPage, hasPreviousPage, isFetchingNextPage, isFetchingPreviousPage,
    isError, fetchNextPage, fetchPreviousPage,
  } = list

  const items = useMemo(() => {
    const out: LifeRecord[] = []
    for (const page of list.data?.pages ?? []) out.push(...page.items)
    return out
  }, [list.data])

  const groups = useMemo(() => {
    const map = new Map<string, LifeRecord[]>()
    for (const item of items) {
      const day = item.occurred_at.slice(0, 10)
      if (!map.has(day)) map.set(day, [])
      map.get(day)!.push(item)
    }
    return [...map.entries()]
  }, [items])

  // If an anchored month becomes empty after edits/deletions, fall back to latest records
  useEffect(() => {
    if (anchor && !list.isPending && !list.isError && !items.length) {
      pendingAnchor.current = { kind: 'top' }
      setAnchor(null)
    }
  }, [anchor, list.isPending, list.isError, items.length])

  // Track the anchor card ID returned for the current anchored month jump
  const initialAnchorId = list.data?.pages.find(p => p.anchorId !== undefined)?.anchorId
  const lastConsumedSeq = useRef(0)

  const syncVisibleDate = useCallback(() => {
    const container = scroll.current
    if (!container || !items.length) return
    const topEdge = container.scrollTop + 4
    for (const item of items) {
      const el = cardRefs.current.get(item.id)
      if (!el) continue
      if (el.offsetTop + el.offsetHeight > topEdge) {
        const d = item.occurred_at.slice(0, 10)
        setVisibleDate(prev => prev === d ? prev : d)
        return
      }
    }
    const fallback = items[0].occurred_at.slice(0, 10)
    setVisibleDate(prev => prev === fallback ? prev : fallback)
  }, [items])

  // Restore scroll position when returning to tab, anchor on jump, and compensate upward prepends
  useLayoutEffect(() => {
    const container = scroll.current
    if (!visible || !container) return
    if (anchor && anchor.seq !== lastConsumedSeq.current && initialAnchorId !== undefined) {
      lastConsumedSeq.current = anchor.seq
      pendingAnchor.current = { kind: 'record', id: initialAnchorId }
    }
    if (pendingAnchor.current) {
      if (pendingAnchor.current.kind === 'top') {
        container.scrollTop = 0
        scrollTop.current = 0
        pendingAnchor.current = null
      } else {
        const target = cardRefs.current.get(pendingAnchor.current.id)
        if (target) {
          container.scrollTop = target.offsetTop
          scrollTop.current = target.offsetTop
          pendingAnchor.current = null
        }
      }
    } else if (prevHead.current && items[0] && items[0].id !== prevHead.current.id) {
      const oldEl = cardRefs.current.get(prevHead.current.id)
      if (oldEl) {
        const delta = oldEl.offsetTop - prevHead.current.offsetTop
        if (delta > 0) {
          container.scrollTop += delta
          scrollTop.current = container.scrollTop
        }
      }
    } else {
      container.scrollTop = scrollTop.current
    }
    const head = items[0]
    prevHead.current = head ? { id: head.id, offsetTop: cardRefs.current.get(head.id)?.offsetTop ?? 0 } : null
    syncVisibleDate()
  }, [visible, items, anchor, initialAnchorId, syncVisibleDate])

  useEffect(() => {
    if (!active || !hasNextPage || isFetchingNextPage || isError || !end.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void fetchNextPage()
    }, { root: scroll.current, rootMargin: '300px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [active, hasNextPage, isFetchingNextPage, isError, fetchNextPage, filter, anchor])

  const displayDate = visibleDate || groups[0]?.[0] || today

  function handleSelectMonth(ym: string, isLatest: boolean) {
    setMonthPicker(false)
    prevHead.current = null
    if (isLatest) {
      scrollTop.current = 0
      if (anchor === null) {
        pendingAnchor.current = null
        if (scroll.current) scroll.current.scrollTop = 0
        syncVisibleDate()
      } else {
        pendingAnchor.current = { kind: 'top' }
        setAnchor(null)
      }
      return
    }
    setAnchor({ month: ym, seq: ++anchorSeq.current })
  }

  return <Page position="relative">
    <TopBar>
      <SettingsButton />
      <chakra.form display="flex" alignItems="center" flex="1" minW="0" h="10" px="3" borderRadius="l3" bg="bg.panel"
        borderWidth="1.5px" borderColor="transparent" _focusWithin={{ borderColor: 'fg' }}
        onSubmit={e => {
          e.preventDefault()
          const value = String(new FormData(e.currentTarget).get('type')).trim()
          if (value !== filter) {
            setFilter(value)
            setAnchor(null)
            prevHead.current = null
            pendingAnchor.current = { kind: 'top' }
            scrollTop.current = 0
            if (scroll.current) scroll.current.scrollTop = 0
          }
          e.currentTarget.querySelector('input')?.blur()
        }}>
        <Input name="type" variant="subtle" bg="transparent" borderWidth="0" px="0" h="full" flex="1" minW="0"
          textStyle="sm" aria-label="筛选类型" placeholder="筛选类型" enterKeyHint="search"
          _focusVisible={{ outline: 'none', boxShadow: 'none' }}
          onKeyDown={e => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault() }} />
      </chakra.form>
      <SyncButton />
    </TopBar>
    {list.isPending || templates.isPending ? <EmptyState><Spinner /></EmptyState> :
      !groups.length && !isError && !templates.error ? <EmptyState>{filter ? '没有匹配的记录' : '暂无记录'}</EmptyState> : <>
        {!!groups.length && <HStack flex="none" h="10" pl="5" pr="3.5" justify="space-between" align="center" bg="bg">
          <Text textStyle="sm" fontWeight="semibold" color="fg.subtle" fontVariantNumeric="tabular-nums">
            {dayLabel(displayDate, today)}
          </Text>
          <IconButton aria-label="选择月份" variant="ghost" boxSize="9" minW="9" borderRadius="l2" color="fg.secondary"
            onClick={() => setMonthPicker(true)}>
            <Icon as={Calendar} boxSize="5" strokeWidth={1.75} />
          </IconButton>
        </HStack>}
        <ScrollArea ref={scroll} position="relative" pb="20" {...handlers}
          onScroll={e => {
            handlers.onScroll()
            if (!visible) return
            const el = e.currentTarget
            scrollTop.current = el.scrollTop
            syncVisibleDate()
            if (el.scrollTop < 240 && hasPreviousPage && !isFetchingPreviousPage && !list.isFetchPreviousPageError) {
              void fetchPreviousPage()
            }
          }}>
          {templates.data && groups.map(([date, dayItems], groupIdx) => <Box as="section" key={date}>
            {(groupIdx > 0 || hasPreviousPage) && <Flex align="center" h="9" px="1.5">
              <Text textStyle="sm" fontWeight="semibold" color="fg.subtle">{dayLabel(date, today)}</Text>
            </Flex>}
            {dayItems.map(item => <Box key={item.id}
              ref={(el: HTMLElement | null) => {
                if (el) cardRefs.current.set(item.id, el)
                else cardRefs.current.delete(item.id)
              }}>
              <RecordCard item={item}
                edit={() => open({ kind: 'record', item, template: templates.data?.find(t => t.type === item.type) })} />
            </Box>)}
          </Box>)}
          <Box ref={end} />
          {isFetchingNextPage && <Flex justify="center" py="3"><Spinner size="sm" /></Flex>}
          {(isError || templates.error) && <Button w="full" variant="ghost" onClick={() =>
            templates.error ? templates.refetch()
              : list.isFetchPreviousPageError ? fetchPreviousPage()
              : list.isFetchNextPageError ? fetchNextPage()
              : list.refetch()}>加载失败，重试</Button>}
        </ScrollArea>
      </>}
    <MonthDrawer open={monthPicker} close={() => setMonthPicker(false)} filter={filter}
      activeMonth={displayDate.slice(0, 7)} onSelect={handleSelectMonth} />
    <IconButton position="absolute" bottom="4" right="4" boxSize="12" rounded="full"
      bg="bg.inverted" color="fg.inverted" boxShadow="lg"
      aria-label="新建记录" onClick={() => open('choose')}><Icon as={Plus} boxSize="5" /></IconButton>
  </Page>
}
