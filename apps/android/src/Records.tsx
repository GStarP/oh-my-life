import {
  Box, Button, chakra, Flex, Grid, HStack, Icon, IconButton, Input, Spinner, Text,
} from '@chakra-ui/react'
import { useQuery } from '@tanstack/react-query'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import type { LifeRecord } from 'life'
import { ArrowLeft, Calendar, Plus } from 'lucide-react'
import { useCallback, useState } from 'react'
import { SettingsButton, SyncButton } from './BarButtons'
import { ImageStrip } from './RecordImages'
import { life, monthPickerAtom, recordSheetAtom, settingsAtom, tabAtom, templatesAtom } from './state'
import { dayLabel, EmptyState, MonthDrawer, Page, PlainAction, ScrollArea, SymbolIcon, tagPalette, TileButton, TopBar } from './ui'
import { useListGesture } from './useListGesture'
import { useTimeline } from './useTimeline'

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

function RecordMonthDrawer({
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
  return <MonthDrawer open={open} close={close} months={query.data} isPending={query.isPending}
    error={query.error} refetch={() => void query.refetch()} activeMonth={activeMonth} onSelect={onSelect} />
}

export function Records() {
  const active = useAtomValue(tabAtom) === 'records'
  const settings = useAtomValue(settingsAtom)
  const open = useSetAtom(recordSheetAtom)
  const [monthPicker, setMonthPicker] = useAtom(monthPickerAtom)
  const templates = useTemplates(active)
  const [filter, setFilter] = useState('')
  const { handlers } = useListGesture()

  const closeMonthPicker = useCallback(() => setMonthPicker(false), [setMonthPicker])
  const timeline = useTimeline<LifeRecord>({
    key: 'records',
    filter,
    active,
    visible: active && !settings,
    onDatabaseReset: closeMonthPicker,
    load: params => life.records.list({ type: filter, ...params }),
  })
  const { list, groups, today, displayDate, scroll, end, setItemRef, onScroll, resetToTop, selectMonth } = timeline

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
            resetToTop()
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
      !groups.length && (list.isError || templates.error) ? <EmptyState>
        <Text>{(list.error ?? templates.error)?.message}</Text>
        <Button variant="subtle" onClick={() => void (templates.error ? templates.refetch() : list.refetch())}>重试</Button>
      </EmptyState> :
      !groups.length ? <EmptyState>{filter ? '没有匹配的记录' : '暂无记录'}</EmptyState> : <>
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
          onScroll={e => { handlers.onScroll(); onScroll(e.currentTarget) }}>
          {templates.data && groups.map(([date, dayItems], groupIdx) => <Box as="section" key={date}>
            {(groupIdx > 0 || list.hasPreviousPage) && <Flex align="center" h="9" px="1.5">
              <Text textStyle="sm" fontWeight="semibold" color="fg.subtle">{dayLabel(date, today)}</Text>
            </Flex>}
            {dayItems.map(item => <Box key={item.id} ref={(el: HTMLElement | null) => setItemRef(item.id, el)}>
              <RecordCard item={item}
                edit={() => open({ kind: 'record', item, template: templates.data?.find(t => t.type === item.type) })} />
            </Box>)}
          </Box>)}
          <Box ref={end} />
          {list.isFetchingNextPage && <Flex justify="center" py="3"><Spinner size="sm" /></Flex>}
          {(list.isError || templates.error) && <Button w="full" variant="ghost" onClick={() =>
            templates.error ? templates.refetch()
              : list.isFetchPreviousPageError ? list.fetchPreviousPage()
              : list.isFetchNextPageError ? list.fetchNextPage()
              : list.refetch()}>加载失败，重试</Button>}
        </ScrollArea>
      </>}
    <RecordMonthDrawer open={monthPicker} close={closeMonthPicker} filter={filter}
      activeMonth={displayDate.slice(0, 7)} onSelect={(ym, isLatest) => { setMonthPicker(false); selectMonth(ym, isLatest) }} />
    <IconButton position="absolute" bottom="4" right="4" boxSize="12" rounded="full"
      bg="bg.inverted" color="fg.inverted" boxShadow="lg"
      aria-label="新建记录" onClick={() => open('choose')}><Icon as={Plus} boxSize="5" /></IconButton>
  </Page>
}
