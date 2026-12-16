import {
  Box, Button, Flex, HStack, Input, Text,
  type BoxProps, type ButtonProps, type FlexProps, type InputProps, type StackProps,
} from '@chakra-ui/react'
import { forwardRef, type ReactNode } from 'react'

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

export function PlainInput(props: InputProps) {
  return <Input variant="subtle" bg="transparent" borderWidth="0" px="0" h="10"
    textStyle="md" color="fg" _focusVisible={{ outline: 'none', boxShadow: 'none' }} {...props} />
}

export function PickerText({ empty, children, ...props }: BoxProps & { empty?: boolean }) {
  return <Box as="label" position="relative" cursor="pointer" textStyle="md"
    fontVariantNumeric="tabular-nums" color={empty ? 'fg.muted' : 'fg'} {...props}>{children}</Box>
}
