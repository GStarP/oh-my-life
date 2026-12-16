import { Box, Button, chakra, Flex, Grid, HStack, Icon, IconButton, Input, Spinner, Text } from '@chakra-ui/react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useAtomValue, useSetAtom } from 'jotai'
import { icons, nowAtEight, type LifeRecord } from 'life'
import {
  Aperture, ArrowLeft, BookOpen, Camera, ChessPawn, CircleDollarSign, Coffee, Dumbbell, Film, Gamepad2,
  HeartPulse, House, Library, MapPin, Music, Package, Plane, Plus, ShoppingBag, Star, Utensils, Wallet,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SettingsButton, SyncButton } from './BarButtons'
import { ImageStrip } from './RecordImages'
import { life, recordSheetAtom, settingsAtom, tabAtom, templatesAtom } from './state'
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

export function Records() {
  const active = useAtomValue(tabAtom) === 'records'
  const settings = useAtomValue(settingsAtom)
  const visible = active && !settings
  const open = useSetAtom(recordSheetAtom)
  const templates = useTemplates(active)
  const [filter, setFilter] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(0)
  const end = useRef<HTMLDivElement>(null)
  const { handlers } = useListGesture()
  useLayoutEffect(() => {
    if (visible && scroll.current) scroll.current.scrollTop = scrollTop.current
  }, [visible])
  useEffect(() => life.subscribe(change => {
    if (change === 'database') {
      scrollTop.current = 0
      if (scroll.current) scroll.current.scrollTop = 0
    }
  }), [])
  const [today, setToday] = useState(nowAtEight().slice(0, 10))
  useEffect(() => {
    if (!active) return
    const refresh = () => setToday(nowAtEight().slice(0, 10))
    refresh()
    const timer = setInterval(refresh, 30000)
    return () => clearInterval(timer)
  }, [active])
  const list = useInfiniteQuery({
    enabled: active, queryKey: ['records', filter],
    initialPageParam: undefined as Pick<LifeRecord, 'id' | 'occurred_at'> | undefined,
    queryFn: ({ pageParam }) => life.records.list({ type: filter, cursor: pageParam }),
    getNextPageParam: page => page.next,
  })
  const { hasNextPage, isFetching, isError, fetchNextPage } = list
  useEffect(() => {
    if (!active || !hasNextPage || isFetching || isError || !end.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void fetchNextPage()
    }, { root: scroll.current, rootMargin: '300px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [active, hasNextPage, isFetching, isError, fetchNextPage, filter])
  const groups = new Map<string, LifeRecord[]>()
  for (const page of list.data?.pages ?? []) for (const item of page.items) {
    const day = item.occurred_at.slice(0, 10)
    if (!groups.has(day)) groups.set(day, [])
    groups.get(day)!.push(item)
  }
  return <Page position="relative">
    <TopBar>
      <SettingsButton />
      <chakra.form display="flex" alignItems="center" flex="1" minW="0" h="10" px="3" borderRadius="l3" bg="bg.panel"
        borderWidth="1.5px" borderColor="transparent" _focusWithin={{ borderColor: 'fg' }}
        onSubmit={e => {
          e.preventDefault()
          const value = String(new FormData(e.currentTarget).get('type')).trim()
          if (value !== filter) { setFilter(value); scrollTop.current = 0; if (scroll.current) scroll.current.scrollTop = 0 }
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
      !groups.size && !isError && !templates.error ? <EmptyState>{filter ? '没有匹配的记录' : '暂无记录'}</EmptyState> :
      <ScrollArea ref={scroll} pb="20" {...handlers}
        onScroll={e => { handlers.onScroll(); if (visible) scrollTop.current = e.currentTarget.scrollTop }}>
        {templates.data && [...groups].map(([date, items]) => <Box as="section" key={date}>
          <Flex align="center" h="9" px="1.5">
            <Text textStyle="sm" fontWeight="semibold" color="fg.subtle">{dayLabel(date, today)}</Text>
          </Flex>
          {items.map(item => <RecordCard key={item.id} item={item}
            edit={() => open({ kind: 'record', item, template: templates.data?.find(t => t.type === item.type) })} />)}
        </Box>)}
        <Box ref={end} />
        {list.isFetchingNextPage && <Flex justify="center" py="3"><Spinner size="sm" /></Flex>}
        {(isError || templates.error) && <Button w="full" variant="ghost" onClick={() =>
          templates.error ? templates.refetch() : list.isFetchNextPageError ? fetchNextPage() : list.refetch()}>加载失败，重试</Button>}
      </ScrollArea>}
    <IconButton position="absolute" bottom="4" right="4" boxSize="12" rounded="full"
      bg="bg.inverted" color="fg.inverted" boxShadow="lg"
      aria-label="新建记录" onClick={() => open('choose')}><Icon as={Plus} boxSize="5" /></IconButton>
  </Page>
}
