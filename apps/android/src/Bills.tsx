import {
  Box, Button, chakra, Dialog, Drawer, Flex, Grid, HStack, Icon, IconButton, Input, Portal, Spinner, Stack, Text,
} from '@chakra-ui/react'
import { useQuery } from '@tanstack/react-query'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { icons, type Bill, type BillCategory, type BillDirection, type DailyTotal, type Icon as IconName } from 'life'
import { ArrowLeft, Calendar, Pencil, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SettingsButton, SyncButton } from './BarButtons'
import {
  billBusyAtom, billCategoriesAtom, billCategoryEditorAtom, billConfirmAtom, billMonthPickerAtom,
  billParentDetailAtom, billSheetAtom, life, noticeAtom, settingsAtom, tabAtom,
} from './state'
import {
  dayLabel, EmptyState, FormRow, MonthDrawer, Page, PlainAction, PlainInput, ScrollArea, SymbolIcon,
  tagPalette, TopBar,
} from './ui'
import { useListGesture } from './useListGesture'
import { useTimeline } from './useTimeline'

export function formatCents(cents: number) {
  const neg = cents < 0
  const abs = Math.abs(Math.round(cents))
  const whole = Math.floor(abs / 100)
  const frac = abs % 100
  const fracStr = frac === 0 ? '' : frac % 10 === 0 ? `.${frac / 10}` : `.${String(frac).padStart(2, '0')}`
  return `${neg ? '-' : ''}${whole}${fracStr}`
}

export function useBillCategories(enabled = true) {
  return useQuery({ queryKey: ['bills.categories'], queryFn: life.bills.categories.list, enabled })
}

export function DirectionTabs({
  value, onChange, surface = 'page',
}: {
  value: BillDirection
  onChange: (dir: BillDirection) => void
  surface?: 'page' | 'sheet'
}) {
  return <HStack w="full" bg="bg.muted" p="1" borderRadius="l3" gap="1">
    {([['expense', '支出'], ['income', '收入']] as const).map(([dir, label]) => {
      const active = value === dir
      return <Button key={dir} flex="1" size="xs" variant="plain" h="8" borderRadius="l2"
        bg={active ? surface === 'page' ? 'bg.panel' : 'bg.subtle' : 'transparent'}
        color={active ? 'fg' : 'fg.muted'} fontWeight={active ? 'semibold' : 'medium'}
        onClick={() => onChange(dir)}>{label}</Button>
    })}
  </HStack>
}

export function CategoryGlyph({
  icon, palette, muted = false, boxSize = '10', iconSize = '5', radius = 'l2',
}: {
  icon: IconName
  palette: ReturnType<typeof tagPalette>
  muted?: boolean
  boxSize?: string
  iconSize?: string
  radius?: string
}) {
  const neutral = muted || palette === 'gray'
  return <Flex align="center" justify="center" flexShrink="0" boxSize={boxSize} borderRadius={radius}
    colorPalette={neutral ? 'gray' : palette}
    bg={neutral ? 'bg.muted' : 'colorPalette.500'}
    color={neutral ? 'fg.subtle' : 'white'}>
    <SymbolIcon name={icon} boxSize={iconSize} />
  </Flex>
}

function DailySummary({ total }: { total?: DailyTotal }) {
  if (!total || (!total.expense_cents && !total.income_cents)) return null
  return <HStack gap="2.5" textStyle="xs" color="fg.muted" fontVariantNumeric="tabular-nums" flexShrink="0">
    {total.expense_cents > 0 && <Text>支出 {formatCents(total.expense_cents)}</Text>}
    {total.income_cents > 0 && <Text>收入 {formatCents(total.income_cents)}</Text>}
  </HStack>
}

export function BillCategoryEditorDrawer({
  onSaved,
}: {
  onSaved?: (id: number, input: { direction: BillDirection, parent_id: number | null }) => void
}) {
  const [target, setTarget] = useAtom(billCategoryEditorAtom)
  const [busy, setBusy] = useAtom(billBusyAtom)
  const notify = useSetAtom(noticeAtom)
  const [name, setName] = useState('')
  const [icon, setIcon] = useState<IconName>('utensils')
  const [error, setError] = useState('')
  const activeIconRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!target) return
    setError('')
    if (target.mode === 'edit') {
      setName(target.category.name)
      setIcon(target.category.icon)
    } else {
      setName('')
      setIcon(target.parent ? target.parent.icon : 'utensils')
    }
    const frame = requestAnimationFrame(() => activeIconRef.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [target])

  const parent = target?.parent ?? null
  const direction: BillDirection = target
    ? target.mode === 'edit' ? target.category.direction : target.direction
    : 'expense'
  const palette = tagPalette(parent ? parent.name : name.trim())
  const title = !target ? '' : parent
    ? `${target.mode === 'edit' ? '编辑子类' : '添加子类'} · ${parent.name}`
    : target.mode === 'edit' ? '编辑' : '添加'

  async function save() {
    if (!target || busy) return
    const trimmed = name.trim()
    if (!trimmed) { setError('名称不能为空'); return }
    setBusy(true)
    setError('')
    try {
      const parentId = parent ? parent.id : null
      const id = await life.bills.categories.save({
        id: target.mode === 'edit' ? target.category.id : undefined,
        direction,
        parent_id: parentId,
        name: trimmed,
        icon,
      })
      notify('已保存')
      setTarget(null)
      onSaved?.(id, { direction, parent_id: parentId })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  return <Drawer.Root open={target !== null} modal={false} closeOnInteractOutside={!busy} closeOnEscape={!busy}
    lazyMount unmountOnExit placement="bottom" initialFocusEl={() => null}
    onOpenChange={e => { if (!e.open && !busy) setTarget(null) }}>
    <Portal>
      <Drawer.Backdrop pointerEvents="auto" />
      <Drawer.Positioner>
        <Drawer.Content maxH="72dvh">
          <Drawer.Header>
            <Drawer.Title flex="1" truncate>{title}</Drawer.Title>
            <PlainAction disabled={busy} onClick={() => void save()}>保存</PlainAction>
          </Drawer.Header>
          <Drawer.Body overflowY="auto">
            <Stack gap="4">
              <Box layerStyle="formGroup">
                <FormRow py="1.5">
                  <CategoryGlyph icon={icon} palette={palette} boxSize="10" iconSize="5" radius="l2" />
                  <PlainInput flex="1" value={name} onChange={e => { setName(e.target.value); setError('') }}
                    placeholder="输入分类名称" />
                </FormRow>
              </Box>
              {error && <Text textStyle="xs" color="fg.error" px="1">{error}</Text>}
              <Box>
                <Text textStyle="sm" fontWeight="semibold" color="fg.subtle" px="1" mb="2">图标</Text>
                <Grid templateColumns="repeat(5, minmax(0, 1fr))" gap="2">
                  {icons.map(ic => {
                    const active = ic === icon
                    const colored = active && palette !== 'gray'
                    const isParentIcon = parent !== null && ic === parent.icon
                    return <Button key={ic} ref={active ? activeIconRef : undefined} variant="plain"
                      position="relative" transition="none" w="full" h="auto" minH="0" aspectRatio="1" p="0"
                      borderRadius="l3" aria-label={ic} colorPalette={colored ? palette : 'gray'}
                      bg={active ? colored ? 'colorPalette.500' : 'bg.inverted' : 'bg.subtle'}
                      color={active ? colored ? 'white' : 'fg.inverted' : 'fg.subtle'}
                      onClick={() => setIcon(ic)}>
                      <SymbolIcon name={ic} boxSize="5" />
                      {isParentIcon && <Box as="span" aria-label="父类图标" position="absolute" top="1.5" right="1.5"
                        boxSize="1.5" borderRadius="full"
                        colorPalette={palette === 'gray' ? 'gray' : palette}
                        bg={active ? 'white' : palette === 'gray' ? 'fg.muted' : 'colorPalette.500'} />}
                    </Button>
                  })}
                </Grid>
              </Box>
            </Stack>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Positioner>
    </Portal>
  </Drawer.Root>
}

export function BillCategories() {
  const [initialDir, setOpen] = useAtom(billCategoriesAtom)
  const [direction, setDirection] = useState<BillDirection>(initialDir || 'expense')
  const [parentDetailId, setParentDetailId] = useAtom(billParentDetailAtom)
  const setEditor = useSetAtom(billCategoryEditorAtom)
  const [confirm, setConfirm] = useAtom(billConfirmAtom)
  const [busy, setBusy] = useAtom(billBusyAtom)
  const notify = useSetAtom(noticeAtom)
  const list = useBillCategories()

  useEffect(() => {
    if (initialDir) setDirection(initialDir)
  }, [initialDir])

  useEffect(() => () => {
    setParentDetailId(null)
    setEditor(null)
    setConfirm(null)
  }, [setParentDetailId, setEditor, setConfirm])

  const all = list.data ?? []
  const parents = useMemo(
    () => all.filter(c => c.direction === direction && c.parent_id === null),
    [all, direction],
  )
  const activeParent = useMemo(
    () => all.find(c => c.id === parentDetailId) ?? null,
    [all, parentDetailId],
  )
  const activeSubs = useMemo(
    () => activeParent ? all.filter(c => c.parent_id === activeParent.id) : [],
    [all, activeParent],
  )

  async function confirmDeleteSub(sub: BillCategory, parentName: string) {
    if (busy) return
    setBusy(true)
    try {
      await life.bills.categories.delete(sub.id)
      notify(sub.bill_count > 0 ? `已删除，${sub.bill_count} 笔账单已归入「${parentName}」` : '已删除')
      setConfirm(null)
    } catch (e) { notify(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  return <Page>
    <TopBar>
      <IconButton aria-label="返回" variant="ghost" boxSize="10" minW="10" borderRadius="l2" color="fg.secondary"
        onClick={() => setOpen(false)}>
        <Icon as={ArrowLeft} boxSize="5" strokeWidth={1.75} />
      </IconButton>
      <Text flex="1" textStyle="lg" fontWeight="semibold">分类管理</Text>
      <PlainAction onClick={() => setEditor({ mode: 'create', direction, parent: null })}>添加</PlainAction>
    </TopBar>
    <Box px="3.5" py="1.5" flex="none">
      <DirectionTabs value={direction} onChange={d => { setDirection(d); setParentDetailId(null) }} />
    </Box>
    <ScrollArea>
      {list.isPending ? <EmptyState><Spinner /></EmptyState> : list.error ?
        <EmptyState><Button variant="subtle" onClick={() => list.refetch()}>重试</Button></EmptyState> :
        !parents.length ? <EmptyState>暂无分类</EmptyState> :
        <Grid templateColumns="repeat(auto-fill, minmax(var(--chakra-sizes-14), 1fr))" rowGap="3" columnGap="1.5" pt="2">
          {parents.map(parent => {
            const subCount = all.filter(c => c.parent_id === parent.id).length
            const palette = tagPalette(parent.name)
            return <Flex as="button" key={parent.id} direction="column" align="center" gap="1.5" py="1"
              transition="none" onClick={() => setParentDetailId(parent.id)}>
              <Box position="relative">
                <CategoryGlyph icon={parent.icon} palette={palette} boxSize="11" iconSize="5" radius="l3" />
                {subCount > 0 && <Box position="absolute" bottom="-1" right="-1" minW="4.5" h="4.5" px="1"
                  borderRadius="full" bg="bg.panel" color="fg.subtle"
                  outlineWidth="1.5px" outlineStyle="solid" outlineColor="bg"
                  textStyle="xs" lineHeight="1" display="flex" alignItems="center" justifyContent="center"
                  fontVariantNumeric="tabular-nums">
                  {subCount}
                </Box>}
              </Box>
              <Text w="full" textAlign="center" textStyle="xs" fontWeight="medium" color="fg" truncate>{parent.name}</Text>
            </Flex>
          })}
        </Grid>}
    </ScrollArea>

    <Drawer.Root open={activeParent !== null} placement="bottom" initialFocusEl={() => null}
      closeOnInteractOutside={!busy && !confirm} closeOnEscape={!busy && !confirm}
      onOpenChange={e => { if (!e.open && !busy && !confirm) setParentDetailId(null) }}>
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content>
            {activeParent && <>
              <Drawer.Header>
                <HStack gap="2.5" flex="1" minW="0">
                  <CategoryGlyph icon={activeParent.icon} palette={tagPalette(activeParent.name)} boxSize="8" iconSize="4" />
                  <Drawer.Title truncate>{activeParent.name}</Drawer.Title>
                </HStack>
                <PlainAction onClick={() => setEditor({ mode: 'edit', category: activeParent, parent: null })}>编辑</PlainAction>
              </Drawer.Header>
              <Drawer.Body overflowY="auto">
                <Stack gap="3">
                  {activeSubs.length > 0 && <Box layerStyle="formGroup">
                    {activeSubs.map(sub => <HStack key={sub.id} minH="12" px="3.5" gap="2.5">
                      <CategoryGlyph icon={sub.icon} palette={tagPalette(activeParent.name)} boxSize="7" iconSize="3.5" />
                      <Text flex="1" textStyle="md" color="fg" truncate>{sub.name}</Text>
                      <IconButton aria-label={`编辑${sub.name}`} variant="ghost" size="xs" color="fg.subtle"
                        onClick={() => setEditor({ mode: 'edit', category: sub, parent: activeParent })}>
                        <Icon as={Pencil} boxSize="4" />
                      </IconButton>
                      <IconButton aria-label={`删除${sub.name}`} variant="ghost" size="xs" color="fg.error"
                        onClick={() => setConfirm({ kind: 'subcategory', sub, parentName: activeParent.name })}>
                        <Icon as={Trash2} boxSize="4" />
                      </IconButton>
                    </HStack>)}
                  </Box>}
                  <Button variant="subtle" w="full"
                    onClick={() => setEditor({ mode: 'create', direction: activeParent.direction, parent: activeParent })}>
                    <Icon as={Plus} boxSize="4" />添加
                  </Button>
                </Stack>
              </Drawer.Body>
            </>}
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>

    <BillCategoryEditorDrawer />

    <Dialog.Root open={confirm?.kind === 'subcategory'} role="alertdialog"
      onOpenChange={e => { if (!e.open && !busy) setConfirm(null) }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner alignItems="center" justifyContent="center" p="4">
          <Dialog.Content maxW="80">
            <Dialog.Header>
              <Dialog.Title>删除「{confirm?.kind === 'subcategory' ? confirm.sub.name : ''}」</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              {confirm?.kind === 'subcategory' && (confirm.sub.bill_count > 0
                ? `该子类下有 ${confirm.sub.bill_count} 笔账单，删除后将自动归入「${confirm.parentName}」。`
                : `确定删除「${confirm.sub.name}」？`)}
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>取消</Button>
              <Button colorPalette="red" disabled={busy} onClick={() => {
                if (confirm?.kind === 'subcategory') void confirmDeleteSub(confirm.sub, confirm.parentName)
              }}>删除</Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  </Page>
}

function BillMonthDrawer({
  open, close, filter, activeMonth, onSelect,
}: {
  open: boolean
  close: () => void
  filter: string
  activeMonth: string
  onSelect: (ym: string, isLatest: boolean) => void
}) {
  const query = useQuery({
    queryKey: ['bills', 'months', filter],
    queryFn: () => life.bills.months({ category: filter }),
    enabled: open,
  })
  return <MonthDrawer open={open} close={close} months={query.data} isPending={query.isPending}
    error={query.error} refetch={() => void query.refetch()} activeMonth={activeMonth} unit="笔" onSelect={onSelect} />
}

export function Bills() {
  const active = useAtomValue(tabAtom) === 'bills'
  const settings = useAtomValue(settingsAtom)
  const managing = useAtomValue(billCategoriesAtom)
  const openSheet = useSetAtom(billSheetAtom)
  const [monthPicker, setMonthPicker] = useAtom(billMonthPickerAtom)
  const [filter, setFilter] = useState('')
  const { handlers } = useListGesture()

  const closeMonthPicker = useCallback(() => setMonthPicker(false), [setMonthPicker])
  const timeline = useTimeline<Bill, Record<string, DailyTotal>>({
    key: 'bills',
    filter,
    active,
    visible: active && !settings && !managing,
    onDatabaseReset: closeMonthPicker,
    load: async params => {
      const res = await life.bills.list({ category: filter, ...params })
      return { items: res.items, next: res.next, prev: res.prev, extra: res.days }
    },
    mergeExtra: (newer, older) => ({ ...newer, ...older }),
  })
  const { list, groups, today, displayDate, scroll, end, setItemRef, onScroll, resetToTop, selectMonth } = timeline

  const dayTotals = useMemo(() => {
    const merged: Record<string, DailyTotal> = {}
    for (const page of list.data?.pages ?? []) Object.assign(merged, page.extra)
    return merged
  }, [list.data])

  return <Page position="relative">
    <TopBar>
      <SettingsButton />
      <chakra.form display="flex" alignItems="center" flex="1" minW="0" h="10" px="3" borderRadius="l3" bg="bg.panel"
        borderWidth="1.5px" borderColor="transparent" _focusWithin={{ borderColor: 'fg' }}
        onSubmit={e => {
          e.preventDefault()
          const value = String(new FormData(e.currentTarget).get('category')).trim()
          if (value !== filter) {
            setFilter(value)
            resetToTop()
          }
          e.currentTarget.querySelector('input')?.blur()
        }}>
        <Input name="category" variant="subtle" bg="transparent" borderWidth="0" px="0" h="full" flex="1" minW="0"
          textStyle="sm" aria-label="筛选分类" placeholder="筛选分类" enterKeyHint="search"
          _focusVisible={{ outline: 'none', boxShadow: 'none' }}
          onKeyDown={e => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault() }} />
      </chakra.form>
      <SyncButton />
    </TopBar>

    {list.isPending ? <EmptyState><Spinner /></EmptyState> :
      !groups.length && list.isError ? <EmptyState>
        <Text>{list.error.message}</Text>
        <Button variant="subtle" onClick={() => void list.refetch()}>重试</Button>
      </EmptyState> :
      !groups.length ? <EmptyState>{filter ? '没有匹配的账单' : '暂无账单'}</EmptyState> : <>
        {!!groups.length && <HStack flex="none" h="10" pl="5" pr="3.5" justify="space-between" align="center" bg="bg">
          <HStack gap="3" minW="0">
            <Text textStyle="sm" fontWeight="semibold" color="fg.subtle" fontVariantNumeric="tabular-nums">
              {dayLabel(displayDate, today)}
            </Text>
            <DailySummary total={dayTotals[displayDate]} />
          </HStack>
          <IconButton aria-label="选择月份" variant="ghost" boxSize="9" minW="9" borderRadius="l2" color="fg.secondary"
            onClick={() => setMonthPicker(true)}>
            <Icon as={Calendar} boxSize="5" strokeWidth={1.75} />
          </IconButton>
        </HStack>}
        <ScrollArea ref={scroll} position="relative" pb="20" {...handlers}
          onScroll={e => { handlers.onScroll(); onScroll(e.currentTarget) }}>
          {groups.map(([date, dayItems], groupIdx) => <Box as="section" key={date} mb="3">
            {(groupIdx > 0 || list.hasPreviousPage) && <HStack h="9" px="1.5" gap="3" align="center">
              <Text textStyle="sm" fontWeight="semibold" color="fg.subtle">{dayLabel(date, today)}</Text>
              <DailySummary total={dayTotals[date]} />
            </HStack>}
            <Box layerStyle="card" py="1">
              {dayItems.map(item => {
                const palette = tagPalette(item.parent_name)
                return <HStack as="button" key={item.id} w="full" minH="14" px="3.5" py="2" gap="3" textAlign="left"
                  _active={{ bg: 'bg.muted' }}
                  ref={(el: HTMLElement | null) => setItemRef(item.id, el)}
                  onClick={() => openSheet({ kind: 'edit', item })}>
                  <CategoryGlyph icon={item.parent_icon} palette={palette} boxSize="10" iconSize="5" />
                  <Box flex="1" minW="0">
                    <HStack gap="1.5" align="center">
                      <Text textStyle="sm" fontWeight="medium" color="fg" truncate>{item.parent_name}</Text>
                      {item.sub_name && item.sub_icon && <HStack layerStyle="pill" gap="1" textStyle="xs" fontWeight="medium"
                        colorPalette={palette} bg="colorPalette.subtle" color="colorPalette.fg" flexShrink="0">
                        <SymbolIcon name={item.sub_icon} boxSize="3" />
                        <Text as="span">{item.sub_name}</Text>
                      </HStack>}
                    </HStack>
                    {item.note && <Text textStyle="xs" color="fg.muted" truncate mt="0.5">{item.note}</Text>}
                  </Box>
                  <Text textStyle="md" fontWeight="normal" fontVariantNumeric="tabular-nums" flexShrink="0"
                    color={item.direction === 'income' ? 'green.fg' : 'fg'}>
                    {item.direction === 'income' ? `+${formatCents(item.amount_cents)}` : `-${formatCents(item.amount_cents)}`}
                  </Text>
                </HStack>
              })}
            </Box>
          </Box>)}
          <Box ref={end} />
          {list.isFetchingNextPage && <Flex justify="center" py="3"><Spinner size="sm" /></Flex>}
          {list.isError && <Button w="full" variant="ghost" onClick={() =>
            list.isFetchPreviousPageError ? list.fetchPreviousPage()
              : list.isFetchNextPageError ? list.fetchNextPage()
              : list.refetch()}>加载失败，重试</Button>}
        </ScrollArea>
      </>}
    <BillMonthDrawer open={monthPicker} close={closeMonthPicker} filter={filter}
      activeMonth={displayDate.slice(0, 7)} onSelect={(ym, isLatest) => { setMonthPicker(false); selectMonth(ym, isLatest) }} />
    <IconButton position="absolute" bottom="4" right="4" boxSize="12" rounded="full"
      bg="bg.inverted" color="fg.inverted" boxShadow="lg"
      aria-label="记一笔" onClick={() => openSheet({ kind: 'create' })}><Icon as={Plus} boxSize="5" /></IconButton>
  </Page>
}
