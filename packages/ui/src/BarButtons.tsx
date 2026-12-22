import { Box, Button, Icon, IconButton, Text } from '@chakra-ui/react'
import { RefreshCw, Settings } from 'lucide-react'

export function SettingsButton({ disabled, hasUpdate = false, onClick }: {
  disabled: boolean
  hasUpdate?: boolean
  onClick: () => void
}) {
  return <IconButton aria-label="设置" variant="ghost" position="relative" boxSize="10" minW="10" borderRadius="l2"
    color="fg.secondary" disabled={disabled} onClick={onClick}>
    <Icon as={Settings} boxSize="5" strokeWidth={1.75} />
    {hasUpdate && <Box as="span" aria-hidden="true" data-update-dot="" position="absolute" top="2" right="2"
      boxSize="2" borderRadius="full" bg="red.solid" outlineWidth="2px" outlineStyle="solid" outlineColor="bg" />}
  </IconButton>
}

export function SyncButton({ text, busy, disabled, isError = false, onClick }: {
  text: string
  busy: boolean
  disabled: boolean
  isError?: boolean
  onClick: () => void
}) {
  return <Button aria-label={`同步，${text}`} aria-busy={busy || undefined}
    disabled={disabled} variant="ghost" h="10" px="1.5" gap="1.5" borderRadius="l2"
    color={isError ? 'fg.error' : 'fg.secondary'}
    textStyle="sm" fontWeight="medium" flexShrink="0" onClick={onClick}>
    <Icon as={RefreshCw} boxSize="5" strokeWidth={1.75} />
    <Text as="span">{text}</Text>
  </Button>
}
