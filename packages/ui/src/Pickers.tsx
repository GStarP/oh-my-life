import { Box, Drawer, Grid, HStack, Portal, Text } from '@chakra-ui/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PlainAction } from './ui'

const pad2 = (n: number) => String(n).padStart(2, '0')
const daysInMonth = (year: number, month: number) => new Date(year, month, 0).getDate()

function WheelColumn({ items, index, open, session, ariaLabel, onChange }: {
  items: string[]
  index: number
  open: boolean
  session: number
  ariaLabel: string
  onChange: (nextIndex: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const indexRef = useRef(index)
  indexRef.current = index
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const [active, setActive] = useState(index)

  const itemHeight = () => {
    const first = ref.current?.firstElementChild as HTMLElement | null
    return first?.offsetHeight || 40
  }

  useEffect(() => {
    setActive(index)
    if (!open) return
    const id = requestAnimationFrame(() => {
      const el = ref.current
      if (!el) return
      const target = index * itemHeight()
      if (Math.abs(el.scrollTop - target) > 2) el.scrollTop = target
    })
    return () => cancelAnimationFrame(id)
  }, [open, session, items.length])

  useEffect(() => {
    setActive(index)
  }, [index])

  function handleScroll() {
    const el = ref.current
    if (!el) return
    const h = itemHeight()
    const next = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / h)))
    setActive(next)
    if (next !== indexRef.current) onChangeRef.current(next)
  }

  return <Box ref={ref} role="listbox" aria-label={ariaLabel}
    h="calc(var(--chakra-sizes-10) * 5)" overflowY="auto" overscrollBehavior="contain"
    scrollSnapType="y mandatory" position="relative" zIndex="1" py="20"
    css={{ scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}
    onScroll={handleScroll}>
    {items.map((label, i) => {
      const selected = i === active
      return <Box key={label} role="option" aria-selected={selected}
        h="10" display="flex" alignItems="center" justifyContent="center"
        scrollSnapAlign="center" cursor="pointer" userSelect="none"
        textStyle="md" fontVariantNumeric="tabular-nums"
        fontWeight={selected ? 'semibold' : 'normal'}
        color={selected ? 'fg' : 'fg.muted'}
        transition="color 0.12s"
        onClick={() => {
          const el = ref.current
          if (el) el.scrollTo({ top: i * itemHeight(), behavior: 'smooth' })
          setActive(i)
          if (i !== indexRef.current) onChangeRef.current(i)
        }}>
        {label}
      </Box>
    })}
  </Box>
}

function WheelFrame({ children, columns, px = '4' }: {
  children: React.ReactNode
  columns: string
  px?: string
}) {
  return <Box position="relative" layerStyle="formGroup" py="0" px={px} overflow="hidden"
    h="calc(var(--chakra-sizes-10) * 5)">
    <Box position="absolute" insetInline="3" top="20" h="10" borderRadius="l2" bg="bg.muted" pointerEvents="none" />
    <Box position="absolute" insetInline="0" top="0" h="16" pointerEvents="none" zIndex="2"
      style={{ background: 'linear-gradient(to bottom, var(--chakra-colors-bg-subtle) 15%, transparent)' }} />
    <Box position="absolute" insetInline="0" bottom="0" h="16" pointerEvents="none" zIndex="2"
      style={{ background: 'linear-gradient(to top, var(--chakra-colors-bg-subtle) 15%, transparent)' }} />
    <Grid templateColumns={columns} alignItems="center" h="full">
      {children}
    </Grid>
  </Box>
}

export interface DatePickerDrawerProps {
  open: boolean
  value: string
  onConfirm: (date: string) => void
  onClose: () => void
}

export function DatePickerDrawer({ open, value, onConfirm, onClose }: DatePickerDrawerProps) {
  const baseYear = new Date().getFullYear()
  const years = useMemo(() => {
    const parsedYear = value ? Number(value.slice(0, 4)) : baseYear
    const start = Math.min(baseYear - 10, parsedYear - 2)
    const end = Math.max(baseYear + 20, parsedYear + 2)
    return Array.from({ length: end - start + 1 }, (_, i) => start + i)
  }, [baseYear, value])
  const yearLabels = useMemo(() => years.map(y => `${y}年`), [years])
  const monthLabels = useMemo(() => Array.from({ length: 12 }, (_, i) => `${i + 1}月`), [])

  const parseInit = (v: string) => {
    if (/^\d{4}-\d\d-\d\d$/.test(v)) {
      const [y, m, d] = v.split('-').map(Number)
      return { y, m, d }
    }
    const now = new Date()
    return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() }
  }

  const [state, setState] = useState(() => parseInit(value))
  const [session, setSession] = useState(0)
  useEffect(() => {
    if (!open) return
    setState(parseInit(value))
    setSession(n => n + 1)
  }, [open, value])

  const maxDay = daysInMonth(state.y, state.m)
  const day = Math.min(state.d, maxDay)
  const dayLabels = useMemo(() => Array.from({ length: maxDay }, (_, i) => `${i + 1}日`), [maxDay])
  const formatted = `${state.y}-${pad2(state.m)}-${pad2(day)}`

  return <Drawer.Root open={open} placement="bottom" initialFocusEl={() => null}
    onOpenChange={e => { if (!e.open) onClose() }}>
    <Portal>
      <Drawer.Backdrop />
      <Drawer.Positioner>
        <Drawer.Content>
          <Drawer.Header>
            <Drawer.Title flex="1" fontVariantNumeric="tabular-nums">{formatted}</Drawer.Title>
            <PlainAction onClick={() => { onConfirm(formatted); onClose() }}>确定</PlainAction>
          </Drawer.Header>
          <Drawer.Body>
            <WheelFrame columns="1.2fr 1fr 1fr" px="3">
              <WheelColumn open={open} session={session} ariaLabel="选择年份" items={yearLabels}
                index={Math.max(0, years.indexOf(state.y))}
                onChange={i => setState(s => {
                  const y = years[i]
                  return { y, m: s.m, d: Math.min(s.d, daysInMonth(y, s.m)) }
                })} />
              <WheelColumn open={open} session={session} ariaLabel="选择月份" items={monthLabels}
                index={state.m - 1}
                onChange={i => setState(s => {
                  const m = i + 1
                  return { y: s.y, m, d: Math.min(s.d, daysInMonth(s.y, m)) }
                })} />
              <WheelColumn open={open} session={session} ariaLabel="选择日期" items={dayLabels}
                index={day - 1}
                onChange={i => setState(s => ({ ...s, d: i + 1 }))} />
            </WheelFrame>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Positioner>
    </Portal>
  </Drawer.Root>
}

const HOUR_LABELS = Array.from({ length: 24 }, (_, i) => pad2(i))
const MINUTE_LABELS = Array.from({ length: 60 }, (_, i) => pad2(i))

export interface TimePickerDrawerProps {
  open: boolean
  value: string
  onConfirm: (time: string) => void
  onClose: () => void
}

export function TimePickerDrawer({ open, value, onConfirm, onClose }: TimePickerDrawerProps) {
  const parseInit = (v: string) => {
    if (/^\d\d:\d\d$/.test(v)) {
      const [h, m] = v.split(':').map(Number)
      return { h, m }
    }
    return { h: new Date().getHours(), m: 0 }
  }

  const [state, setState] = useState(() => parseInit(value))
  const [session, setSession] = useState(0)
  useEffect(() => {
    if (!open) return
    setState(parseInit(value))
    setSession(n => n + 1)
  }, [open, value])

  const formatted = `${pad2(state.h)}:${pad2(state.m)}`

  return <Drawer.Root open={open} placement="bottom" initialFocusEl={() => null}
    onOpenChange={e => { if (!e.open) onClose() }}>
    <Portal>
      <Drawer.Backdrop />
      <Drawer.Positioner>
        <Drawer.Content>
          <Drawer.Header>
            <Drawer.Title flex="1" fontVariantNumeric="tabular-nums">{formatted}</Drawer.Title>
            <HStack gap="3">
              {value && <PlainAction color="fg.muted" onClick={() => { onConfirm(''); onClose() }}>清除</PlainAction>}
              <PlainAction onClick={() => { onConfirm(formatted); onClose() }}>确定</PlainAction>
            </HStack>
          </Drawer.Header>
          <Drawer.Body>
            <WheelFrame columns="1fr auto 1fr" px="6">
              <WheelColumn open={open} session={session} ariaLabel="选择小时" items={HOUR_LABELS}
                index={state.h}
                onChange={h => setState(s => ({ ...s, h }))} />
              <Text textStyle="lg" fontWeight="semibold" color="fg" zIndex="1" px="2">:</Text>
              <WheelColumn open={open} session={session} ariaLabel="选择分钟" items={MINUTE_LABELS}
                index={state.m}
                onChange={m => setState(s => ({ ...s, m }))} />
            </WheelFrame>
          </Drawer.Body>
        </Drawer.Content>
      </Drawer.Positioner>
    </Portal>
  </Drawer.Root>
}
