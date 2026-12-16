import { Button, Icon, IconButton, Text } from '@chakra-ui/react'
import { useAtomValue, useSetAtom } from 'jotai'
import { RefreshCw, Settings } from 'lucide-react'
import { pendingImagesAtom, settingsAtom, syncModalAtom, syncStateAtom } from './state'
import { runManualSync } from './sync'

export function SettingsButton() {
  const show = useSetAtom(settingsAtom)
  const syncing = useAtomValue(syncModalAtom) !== null
  return <IconButton aria-label="设置" variant="ghost" boxSize="10" minW="10" borderRadius="l2"
    color="fg.secondary" disabled={syncing} onClick={() => show(true)}>
    <Icon as={Settings} boxSize="5" strokeWidth={1.75} />
  </IconButton>
}

const labels = { synced: '已同步', local_changed: '待上传', remote_changed: '待下载', conflict: '有冲突' }

export function SyncButton() {
  const state = useAtomValue(syncStateAtom)
  const pendingImages = useAtomValue(pendingImagesAtom)
  const syncing = useAtomValue(syncModalAtom) !== null
  const labelFor = (s: keyof typeof labels) => s === 'synced' && pendingImages ? '待同步' : labels[s]
  const text = state.kind === 'unconfigured' ? '未配置'
    : state.kind === 'ready' ? labelFor(state.status)
    : state.kind === 'checking' ? (state.previous ? labelFor(state.previous) : '检查中')
    : '无法检查'

  return <Button aria-label={`同步，${text}`} aria-busy={syncing || state.kind === 'checking' || undefined}
    disabled={syncing} variant="ghost" h="10" px="1.5" gap="1.5" borderRadius="l2"
    color={state.kind === 'error' ? 'fg.error' : 'fg.secondary'}
    textStyle="sm" fontWeight="medium" flexShrink="0" onClick={() => void runManualSync()}>
    <Icon as={RefreshCw} boxSize="5" strokeWidth={1.75} />
    <Text as="span">{text}</Text>
  </Button>
}
