import {
  Box, Button, Drawer, Flex, Grid, HStack, Icon, Input, Portal, Spinner, Stack, Text,
  type BoxProps, type ButtonProps, type FlexProps, type InputProps, type StackProps,
} from '@chakra-ui/react'
import type { Icon as IconName, MonthCount } from 'life'
import {
  Aperture, Banknote, Bike, BookOpen, Bus, Camera, Car, ChessPawn, CircleDollarSign, Coffee, CreditCard,
  CupSoda, Dumbbell, Film, Fuel, Gamepad2, Gift, GraduationCap, HeartPulse, House, Library, MapPin, Music,
  Package, PawPrint, Pill, Plane, Receipt, Shirt, ShoppingBag, Smartphone, Sparkles, Star, Ticket, TrainFront,
  TrendingUp, Tv, Utensils, Wallet, Zap,
} from 'lucide-react'
import { forwardRef, useMemo, type ReactNode } from 'react'

export function Page(props: FlexProps) {
  return <Flex as="section" direction="column" h="full" minH="0" bg="bg" {...props} />
}

export const TopBar = forwardRef<HTMLDivElement, StackProps>(function TopBar(props, ref) {
  return <HStack ref={ref} className="bar" position="relative" flex="none" h="12" gap="1.5" px="2.5" bg="bg" {...props} />
})

export const ScrollArea = forwardRef<HTMLDivElement, BoxProps>(function ScrollArea(props, ref) {
  return <Box ref={ref} className="scroll" flex="1" minH="0" overflowY="auto" overscrollBehavior="contain"
    overflowAnchor="none" px="3.5" pt="1.5" pb="7" {...props} />
})

export function EmptyState({ children }: { children: ReactNode }) {
  return <Flex flex="1" h="full" direction="column" align="center" justify="center"
    pb="12vh" gap="3" color="fg.muted" textStyle="sm" textAlign="center">{children}</Flex>
}

export function FormRow(props: StackProps) {
  return <HStack minH="11" px="3.5" py="1" gap="3" align="center" {...props} />
}

export function FormLabel({ w = '16', ...props }: BoxProps) {
  return <Text w={w} flexShrink="0" textStyle="sm" color="fg.subtle" truncate {...props} />
}

export function PlainAction(props: ButtonProps) {
  return <Button size="xs" variant="plain" h="8" px="1" textStyle="sm" fontWeight="semibold" color="fg" {...props} />
}

export function TileButton({ surface = 'sheet', ...props }: ButtonProps & { surface?: 'page' | 'sheet' }) {
  return <Button variant="plain" layerStyle={surface === 'page' ? 'card' : 'tile'}
    w="full" h="auto" minH="0" aspectRatio="1" p="2" flexDirection="column" gap="2"
    _active={{ bg: 'bg.muted' }} {...props} />
}

export const PlainInput = forwardRef<HTMLInputElement, InputProps>(function PlainInput(props, ref) {
  return <Input ref={ref} variant="subtle" bg="transparent" borderWidth="0" px="0" h="10"
    textStyle="md" color="fg" _focusVisible={{ outline: 'none', boxShadow: 'none' }} {...props} />
})

export function PickerText({ empty, children, ...props }: BoxProps & { empty?: boolean }) {
  return <Box as="label" position="relative" cursor="pointer" textStyle="md"
    fontVariantNumeric="tabular-nums" color={empty ? 'fg.muted' : 'fg'} {...props}>{children}</Box>
}

const symbols: Record<IconName, typeof Utensils> = {
  utensils: Utensils, 'circle-dollar-sign': CircleDollarSign, 'book-open': BookOpen, 'chess-pawn': ChessPawn,
  'heart-pulse': HeartPulse, aperture: Aperture, package: Package, library: Library, wallet: Wallet, 'shopping-bag': ShoppingBag,
  film: Film, music: Music, 'gamepad-2': Gamepad2, 'map-pin': MapPin, star: Star, dumbbell: Dumbbell,
  plane: Plane, house: House, camera: Camera, coffee: Coffee,
  'cup-soda': CupSoda, car: Car, 'train-front': TrainFront, bus: Bus, bike: Bike, fuel: Fuel,
  shirt: Shirt, smartphone: Smartphone, zap: Zap, tv: Tv, ticket: Ticket, 'trending-up': TrendingUp,
  banknote: Banknote, receipt: Receipt, 'credit-card': CreditCard, pill: Pill, 'graduation-cap': GraduationCap,
  gift: Gift, 'paw-print': PawPrint, sparkles: Sparkles,
}

export function SymbolIcon({ name, boxSize = '5' }: { name: IconName, boxSize?: string }) {
  return <Icon as={symbols[name]} boxSize={boxSize} strokeWidth={1.75} />
}

export const tagPalettes = ['red', 'orange', 'yellow', 'green', 'teal', 'cyan', 'blue', 'purple', 'pink'] as const

export function tagPalette(name: string) {
  if (!name) return 'gray' as const
  let h = 568765
  for (const ch of name) {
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

export function dayLabel(date: string, today: string) {
  if (date === today) return '今天'
  if (Date.parse(today) - Date.parse(date) === 86400000) return '昨天'
  const [year, m, d] = date.split('-')
  return (year === today.slice(0, 4) ? '' : year + '年') + Number(m) + '月' + Number(d) + '日'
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

export function MonthDrawer({
  open, close, months, isPending, error, refetch, activeMonth, unit = '条', onSelect,
}: {
  open: boolean
  close: () => void
  months: MonthCount[] | undefined
  isPending: boolean
  error: unknown
  refetch: () => void
  activeMonth: string
  unit?: string
  onSelect: (ym: string, isLatest: boolean) => void
}) {
  const years = useMemo(() => groupMonthsByYear(months ?? []), [months])
  const latestMonth = months?.[0]?.month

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
            {isPending ? <Flex justify="center" py="8"><Spinner size="sm" /></Flex> :
              error ? <Button w="full" variant="ghost" onClick={refetch}>加载失败，重试</Button> :
              <Stack gap="4">
                {years.map(([year, counts]) => <Box key={year}>
                  <Text textStyle="sm" fontWeight="semibold" color="fg.subtle" px="1" mb="2"
                    fontVariantNumeric="tabular-nums">{year}年</Text>
                  <Grid templateColumns="repeat(3, minmax(0, 1fr))" gap="2">
                    {Array.from({ length: 12 }, (_, idx) => {
                      const m = 12 - idx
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
                          {hasData ? `${count}${unit}` : '—'}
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
