import { Haptics, ImpactStyle } from '@capacitor/haptics'
import {
  Box, Button, Dialog, Drawer, Flex, Grid, HStack, Icon, Input, Portal, Spinner, Text,
} from '@chakra-ui/react'
import { getDefaultStore, useAtom, useSetAtom, type ExtractAtomValue } from 'jotai'
import { nowAtEight, type BillCategory, type BillDirection } from 'life'
import { Calendar, Check, Delete, Plus, Settings2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BillCategoryEditorDrawer, CategoryGlyph, DirectionTabs, formatCents, useBillCategories } from './Bills'
import {
  billBusyAtom, billCategoriesAtom, billCategoryEditorAtom, billConfirmAtom, billSheetAtom, billSubPickerAtom,
  life, noticeAtom,
} from './state'
import { dayLabel, PickerText, SymbolIcon, tagPalette } from './ui'

type Sheet = NonNullable<ExtractAtomValue<typeof billSheetAtom>>

function splitExpr(expr: string): { left: string, op: '+' | '-' | null, right: string } {
  for (let i = 1; i < expr.length; i++) {
    const ch = expr[i]
    if (ch === '+' || ch === '-') return { left: expr.slice(0, i), op: ch, right: expr.slice(i + 1) }
  }
  return { left: expr, op: null, right: '' }
}

function hasPendingOp(expr: string) {
  const { op, right } = splitExpr(expr)
  return op !== null && right.length > 0
}

function evaluateExpr(expr: string) {
  const { left, op, right } = splitExpr(expr)
  const a = Number(left) || 0
  const b = right ? Number(right) || 0 : 0
  const value = op === '+' ? a + b : op === '-' ? a - b : a
  const cents = Math.round(value * 100)
  return { cents, formatted: cents <= 0 ? '0' : formatCents(cents) }
}

function applyCalcKey(expr: string, key: string): string {
  if (key === 'backspace') {
    if (expr.length <= 1) return '0'
    const next = expr.slice(0, -1)
    return next === '-' || next === '' ? '0' : next
  }
  if (key === '=') {
    const { cents, formatted } = evaluateExpr(expr)
    return cents > 0 ? formatted : '0'
  }
  if (key === '+' || key === '-') {
    const { left, op, right } = splitExpr(expr)
    if (op && right) {
      const { cents, formatted } = evaluateExpr(expr)
      return `${cents > 0 ? formatted : '0'}${key}`
    }
    const cleanLeft = left.endsWith('.') ? left.slice(0, -1) : left
    return `${cleanLeft || '0'}${key}`
  }
  const { left, op, right } = splitExpr(expr)
  const active = op ? right : left
  if (key === '.') {
    if (active.includes('.')) return expr
    return expr + (active === '' ? '0.' : '.')
  }
  if (/^\d$/.test(key)) {
    const dotIdx = active.indexOf('.')
    if (dotIdx !== -1 && active.length - dotIdx > 2) return expr
    if (dotIdx === -1 && active.length >= 8) return expr
    if (active === '0') return op ? `${left}${op}${key}` : key
    return expr + key
  }
  return expr
}

function formatMinuteLabel(isoMinute: string, today: string) {
  const [d, t] = isoMinute.split('T')
  return `${dayLabel(d, today)} ${t}`
}

function tapHaptic() {
  void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
}

export function BillSheet({ sheet }: { sheet: Sheet }) {
  const setSheet = useSetAtom(billSheetAtom)
  const [managing, setManageCategories] = useAtom(billCategoriesAtom)
  const [subPicker, setSubPicker] = useAtom(billSubPickerAtom)
  const [catEditor, setCatEditor] = useAtom(billCategoryEditorAtom)
  const [confirm, setConfirm] = useAtom(billConfirmAtom)
  const [busy, setBusy] = useAtom(billBusyAtom)
  const notify = useSetAtom(noticeAtom)

  const item = sheet.kind === 'edit' ? sheet.item : undefined
  const categoriesQuery = useBillCategories(true)
  const all = categoriesQuery.data ?? []

  const [direction, setDirection] = useState<BillDirection>(item?.direction ?? 'expense')
  const [parentId, setParentId] = useState<number | null>(item?.parent_id ?? null)
  const [subId, setSubId] = useState<number | null>(item?.sub_id ?? null)
  const [expr, setExpr] = useState(() => item ? formatCents(item.amount_cents) : '0')
  const [time, setTime] = useState(() => (item?.occurred_at ?? nowAtEight()).slice(0, 16).replace(' ', 'T'))
  const [note, setNote] = useState(item?.note ?? '')
  const [error, setError] = useState('')
  const today = nowAtEight().slice(0, 10)
  const prevSubPicker = useRef<BillCategory | null>(null)
  const pickedSub = useRef(false)

  useEffect(() => {
    if (subPicker) {
      pickedSub.current = false
    } else if (prevSubPicker.current && !pickedSub.current) {
      setSubId(null)
    }
    prevSubPicker.current = subPicker
  }, [subPicker])

  useEffect(() => () => {
    getDefaultStore().set(billSubPickerAtom, null)
    getDefaultStore().set(billCategoryEditorAtom, null)
    getDefaultStore().set(billConfirmAtom, null)
  }, [])

  const parents = useMemo(
    () => all.filter(c => c.direction === direction && c.parent_id === null),
    [all, direction],
  )
  const selectedParent = useMemo(() => all.find(c => c.id === parentId) ?? null, [all, parentId])
  const selectedSub = useMemo(() => all.find(c => c.id === subId) ?? null, [all, subId])
  const pickerSubs = useMemo(
    () => subPicker ? all.filter(c => c.parent_id === subPicker.id) : [],
    [all, subPicker],
  )

  useEffect(() => {
    if (!categoriesQuery.data) return
    if (selectedParent && selectedParent.direction === direction) return
    const first = parents[0]
    setParentId(first ? first.id : null)
    setSubId(null)
  }, [categoriesQuery.data, direction, parents, selectedParent])

  function close() {
    if (!busy && !subPicker && !catEditor && !confirm) setSheet(null)
  }

  function handleParentTap(parent: BillCategory) {
    setError('')
    const subs = all.filter(c => c.parent_id === parent.id)
    setParentId(parent.id)
    if (subs.length > 0) {
      if (selectedSub && selectedSub.parent_id !== parent.id) setSubId(null)
      setSubPicker(parent)
    } else {
      setSubId(null)
    }
  }

  async function submit(keepOpen: boolean) {
    if (busy) return
    const categoryId = subId ?? parentId
    if (!categoryId) { setError('请先添加分类'); return }
    const { cents } = evaluateExpr(expr)
    if (cents <= 0) { setError('请输入大于 0 的金额'); return }
    if (!time) { setError('请选择时间'); return }
    setBusy(true)
    setError('')
    try {
      const minute = time.replace('T', ' ')
      await life.bills.save({
        id: item?.id,
        occurred_at: item?.occurred_at.slice(0, 16) === minute ? item.occurred_at : `${minute}:00`,
        amount_cents: cents,
        category_id: categoryId,
        note,
      })
      notify('已保存')
      if (keepOpen) {
        setExpr('0')
        setNote('')
        setTime(nowAtEight().slice(0, 16).replace(' ', 'T'))
      } else {
        setSheet(null)
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  async function remove() {
    if (!item || busy) return
    setBusy(true)
    setError('')
    try {
      await life.bills.delete(item.id)
      notify('已删除')
      setConfirm(null)
      setSheet(null)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }

  const pending = hasPendingOp(expr)
  const activePalette = selectedParent ? tagPalette(selectedParent.name) : 'gray'

  return <>
    <Drawer.Root open={!managing} placement="bottom" initialFocusEl={() => null}
      closeOnInteractOutside={!busy && !subPicker && !catEditor && !confirm}
      closeOnEscape={!busy && !subPicker && !catEditor && !confirm}
      onOpenChange={e => { if (!e.open && !managing) close() }}>
      <Portal>
        <Drawer.Backdrop />
        <Drawer.Positioner>
          <Drawer.Content display="flex" flexDirection="column" maxH="92dvh" overflow="hidden">
            <Drawer.Header pb="2.5" flex="none">
              <DirectionTabs value={direction} onChange={setDirection} surface="sheet" />
            </Drawer.Header>
            <Drawer.Body pt="0" pb="4" flex="1" minH="0" display="flex" flexDirection="column" overflow="hidden">
              <HStack layerStyle="formGroup" minH="16" px="4" py="3" mb="3" justify="space-between" align="center" flex="none">
                {selectedParent ? <HStack gap="2.5" minW="0">
                  <CategoryGlyph icon={selectedSub?.icon ?? selectedParent.icon} palette={activePalette} boxSize="9" iconSize="4.5" />
                  <Text textStyle="md" fontWeight="medium" color="fg" truncate>{selectedParent.name}</Text>
                  {selectedSub && <HStack layerStyle="pill" gap="1" textStyle="xs" fontWeight="medium"
                    colorPalette={activePalette} bg="colorPalette.subtle" color="colorPalette.fg" flexShrink="0">
                    <SymbolIcon name={selectedSub.icon} boxSize="3" />
                    <Text as="span">{selectedSub.name}</Text>
                  </HStack>}
                </HStack> : <Text textStyle="sm" color="fg.muted">请先添加分类</Text>}
                <Text textStyle="lg" fontWeight="normal" fontVariantNumeric="tabular-nums" color="fg" flexShrink="0" pl="2">
                  {expr}
                </Text>
              </HStack>

              {error && <Text textStyle="xs" color="fg.error" px="1" mb="2" flex="none">{error}</Text>}

              <Box flex="none" h="40" overflowY="auto" overscrollBehavior="contain" mb="2.5" py="1">
                {categoriesQuery.isPending ? <Flex justify="center" py="6"><Spinner size="sm" /></Flex> :
                  <Grid templateColumns="repeat(auto-fill, minmax(var(--chakra-sizes-14), 1fr))" rowGap="2.5" columnGap="1.5">
                    {parents.map(parent => {
                      const subs = all.filter(c => c.parent_id === parent.id)
                      const isSelected = parent.id === parentId
                      const palette = tagPalette(parent.name)
                      return <Flex as="button" key={parent.id} direction="column" align="center" gap="1" py="0.5"
                        transition="none" onClick={() => handleParentTap(parent)}>
                        <Box position="relative">
                          <CategoryGlyph icon={parent.icon} palette={palette} muted={!isSelected}
                            boxSize="11" iconSize="5" radius="l3" />
                          {subs.length > 0 && <Box position="absolute" bottom="-1" right="-1" minW="4.5" h="4.5" px="1"
                            borderRadius="full" bg="bg.panel" color={isSelected && selectedSub ? 'fg' : 'fg.subtle'}
                            outlineWidth="1.5px" outlineStyle="solid" outlineColor="bg.sheet"
                            textStyle="xs" lineHeight="1" display="flex" alignItems="center" justifyContent="center"
                            fontVariantNumeric="tabular-nums">
                            {isSelected && selectedSub ? <SymbolIcon name={selectedSub.icon} boxSize="2.5" /> : subs.length}
                          </Box>}
                        </Box>
                        <Text w="full" textAlign="center" textStyle="xs"
                          fontWeight={isSelected ? 'semibold' : 'medium'}
                          color={isSelected ? 'fg' : 'fg.subtle'} truncate>{parent.name}</Text>
                      </Flex>
                    })}
                    <Flex as="button" direction="column" align="center" gap="1" py="0.5"
                      transition="none" onClick={() => setManageCategories(direction)}>
                      <Flex align="center" justify="center" boxSize="11" borderRadius="l3" bg="bg.muted" color="fg.subtle">
                        <Icon as={Settings2} boxSize="5" />
                      </Flex>
                      <Text w="full" textAlign="center" textStyle="xs" color="fg.subtle" truncate>管理分类</Text>
                    </Flex>
                  </Grid>}
              </Box>

              <HStack layerStyle="formGroup" minH="12" px="3.5" py="1" gap="3" flex="none">
                <PickerText display="inline-flex" alignItems="center" gap="1.5" flexShrink="0"
                  py="1" textStyle="sm" color="fg.subtle">
                  <Icon as={Calendar} boxSize="4" />
                  <Text as="span">{time ? formatMinuteLabel(time, today) : '选择时间'}</Text>
                  <Input type="datetime-local" value={time} onChange={e => setTime(e.target.value)}
                    position="absolute" inset="0" opacity="0" cursor="pointer" aria-label="记账时间" />
                </PickerText>
                <Input value={note} onChange={e => setNote(e.target.value)} placeholder="添加备注…"
                  variant="subtle" bg="transparent" borderWidth="0" h="10" px="0" pt="0.5" flex="1" minW="0"
                  textStyle="md" _focusVisible={{ outline: 'none', boxShadow: 'none' }} />
              </HStack>

              <Grid flex="none" templateColumns="repeat(4, minmax(0, 1fr))" gap="2" pt="2.5">
                {['7', '8', '9'].map(n => <Button key={n} variant="plain" bg="bg.subtle" color="fg" h="14"
                  borderRadius="l3" textStyle="md" fontWeight="medium" fontVariantNumeric="tabular-nums"
                  _active={{ bg: 'bg.muted' }} onClick={() => { tapHaptic(); setExpr(e => applyCalcKey(e, n)) }}>{n}</Button>)}
                <Button aria-label="退格" variant="plain" bg="bg.muted" color="fg" h="14" borderRadius="l3"
                  _active={{ bg: 'bg.emphasized' }} onClick={() => { tapHaptic(); setExpr(e => applyCalcKey(e, 'backspace')) }}>
                  <Icon as={Delete} boxSize="5" strokeWidth={1.75} />
                </Button>

                {['4', '5', '6'].map(n => <Button key={n} variant="plain" bg="bg.subtle" color="fg" h="14"
                  borderRadius="l3" textStyle="md" fontWeight="medium" fontVariantNumeric="tabular-nums"
                  _active={{ bg: 'bg.muted' }} onClick={() => { tapHaptic(); setExpr(e => applyCalcKey(e, n)) }}>{n}</Button>)}
                <Button aria-label="加" variant="plain" bg="bg.muted" color="fg" h="14" borderRadius="l3"
                  textStyle="lg" fontWeight="medium" _active={{ bg: 'bg.emphasized' }}
                  onClick={() => { tapHaptic(); setExpr(e => applyCalcKey(e, '+')) }}>+</Button>

                {['1', '2', '3'].map(n => <Button key={n} variant="plain" bg="bg.subtle" color="fg" h="14"
                  borderRadius="l3" textStyle="md" fontWeight="medium" fontVariantNumeric="tabular-nums"
                  _active={{ bg: 'bg.muted' }} onClick={() => { tapHaptic(); setExpr(e => applyCalcKey(e, n)) }}>{n}</Button>)}
                <Button aria-label="减" variant="plain" bg="bg.muted" color="fg" h="14" borderRadius="l3"
                  textStyle="lg" fontWeight="medium" _active={{ bg: 'bg.emphasized' }}
                  onClick={() => { tapHaptic(); setExpr(e => applyCalcKey(e, '-')) }}>−</Button>

                <Button variant="plain" bg="bg.subtle" color="fg" h="14" borderRadius="l3"
                  textStyle="lg" fontWeight="medium" _active={{ bg: 'bg.muted' }}
                  onClick={() => { tapHaptic(); setExpr(e => applyCalcKey(e, '.')) }}>.</Button>
                <Button variant="plain" bg="bg.subtle" color="fg" h="14" borderRadius="l3"
                  textStyle="md" fontWeight="medium" fontVariantNumeric="tabular-nums"
                  _active={{ bg: 'bg.muted' }} onClick={() => { tapHaptic(); setExpr(e => applyCalcKey(e, '0')) }}>0</Button>
                {!item ? <>
                  <Button variant="plain" bg="bg.muted" color="fg" h="14" borderRadius="l3"
                    textStyle="sm" fontWeight="semibold" disabled={busy} _active={{ bg: 'bg.emphasized' }}
                    onClick={() => { tapHaptic(); void submit(true) }}>再记</Button>
                  <Button variant="plain" bg="bg.inverted" color="fg.inverted" h="14" borderRadius="l3"
                    textStyle="sm" fontWeight="semibold" disabled={busy} _active={{ opacity: 0.85 }}
                    onClick={() => { tapHaptic(); if (pending) setExpr(e => applyCalcKey(e, '=')); else void submit(false) }}>
                    {pending ? '=' : '完成'}
                  </Button>
                </> : <>
                  <Button variant="plain" bg="bg.error" color="fg.error" h="14" borderRadius="l3"
                    textStyle="sm" fontWeight="semibold" disabled={busy} _active={{ opacity: 0.85 }}
                    onClick={() => { tapHaptic(); setConfirm({ kind: 'bill', id: item.id }) }}>删除</Button>
                  <Button variant="plain" bg="bg.inverted" color="fg.inverted" h="14" borderRadius="l3"
                    textStyle="sm" fontWeight="semibold" disabled={busy} _active={{ opacity: 0.85 }}
                    onClick={() => { tapHaptic(); if (pending) setExpr(e => applyCalcKey(e, '=')); else void submit(false) }}>
                    {pending ? '=' : '保存'}
                  </Button>
                </>}
              </Grid>
            </Drawer.Body>
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>

    <Drawer.Root open={subPicker !== null} modal={false} closeOnInteractOutside lazyMount unmountOnExit
      placement="bottom" initialFocusEl={() => null}
      onOpenChange={e => { if (!e.open) setSubPicker(null) }}>
      <Portal>
        <Drawer.Backdrop pointerEvents="auto" />
        <Drawer.Positioner>
          <Drawer.Content>
            {subPicker && <>
              <Drawer.Header>
                <HStack gap="2.5" flex="1" minW="0">
                  <CategoryGlyph icon={subPicker.icon} palette={tagPalette(subPicker.name)} boxSize="8" iconSize="4" />
                  <Box minW="0">
                    <Drawer.Title truncate>{subPicker.name}</Drawer.Title>
                    <Text textStyle="xs" color="fg.muted">选择子类，或点空白处仅记大类</Text>
                  </Box>
                </HStack>
              </Drawer.Header>
              <Drawer.Body overflowY="auto">
                <Box layerStyle="formGroup">
                  {pickerSubs.map(sub => {
                    const active = sub.id === subId
                    return <HStack as="button" key={sub.id} w="full" minH="12" px="3.5" gap="3" textAlign="left"
                      _active={{ bg: 'bg.muted' }} onClick={() => { pickedSub.current = true; setSubId(sub.id); setSubPicker(null) }}>
                      <CategoryGlyph icon={sub.icon} palette={tagPalette(subPicker.name)} boxSize="7" iconSize="3.5" />
                      <Text flex="1" textStyle="md" fontWeight={active ? 'semibold' : 'normal'} color="fg" truncate>{sub.name}</Text>
                      {active && <Icon as={Check} boxSize="4" color="fg" />}
                    </HStack>
                  })}
                  <HStack as="button" w="full" minH="12" px="3.5" gap="3" textAlign="left" color="fg.subtle"
                    _active={{ bg: 'bg.muted' }}
                    onClick={() => {
                      const parent = subPicker
                      pickedSub.current = true
                      setSubPicker(null)
                      setCatEditor({ mode: 'create', direction: parent.direction, parent })
                    }}>
                    <Flex align="center" justify="center" boxSize="7" borderRadius="l2" bg="bg.muted">
                      <Icon as={Plus} boxSize="4" />
                    </Flex>
                    <Text flex="1" textStyle="sm" fontWeight="medium">添加</Text>
                  </HStack>
                </Box>
              </Drawer.Body>
            </>}
          </Drawer.Content>
        </Drawer.Positioner>
      </Portal>
    </Drawer.Root>

    {!managing && <BillCategoryEditorDrawer onSaved={(id, input) => {
      if (input.parent_id !== null) {
        setParentId(input.parent_id)
        setSubId(id)
      }
    }} />}

    <Dialog.Root open={confirm?.kind === 'bill'} role="alertdialog"
      onOpenChange={e => { if (!e.open && !busy) setConfirm(null) }}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner alignItems="center" justifyContent="center" p="4">
          <Dialog.Content maxW="80">
            <Dialog.Header><Dialog.Title>删除账单</Dialog.Title></Dialog.Header>
            <Dialog.Body>确定删除这笔账单？删除后无法恢复。</Dialog.Body>
            <Dialog.Footer>
              <Button variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>取消</Button>
              <Button colorPalette="red" disabled={busy} onClick={() => void remove()}>删除</Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  </>
}
