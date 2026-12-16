import { Button, Dialog, HStack, Portal, Spinner, Text } from '@chakra-ui/react'
import { useAtomValue } from 'jotai'
import { syncModalAtom } from './state'
import { stageText } from './sync'

export function SyncDialog() {
  const modal = useAtomValue(syncModalAtom)
  if (!modal) return null

  if (modal.kind === 'progress') {
    return <Dialog.Root open placement="center" closeOnInteractOutside={false} closeOnEscape={false}>
      <Portal><Dialog.Backdrop /><Dialog.Positioner px="6"><Dialog.Content>
        <Dialog.Body py="6">
          <HStack gap="3.5" align="center">
            <Spinner size="sm" />
            <Text textStyle="md" color="fg">{stageText(modal.progress)}</Text>
          </HStack>
        </Dialog.Body>
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root>
  }

  return <Dialog.Root open placement="center" role="alertdialog" closeOnInteractOutside={false}
    onOpenChange={e => { if (!e.open) modal.resolve('cancel') }}>
    <Portal><Dialog.Backdrop /><Dialog.Positioner px="6"><Dialog.Content>
      <Dialog.Header><Dialog.Title>发现云端冲突</Dialog.Title></Dialog.Header>
      <Dialog.Body>覆盖将替换目标端的整个数据库，并清理失去引用的图片。</Dialog.Body>
      <Dialog.Footer flexDirection="column" alignItems="stretch" gap="2">
        <Button w="full" variant="subtle" onClick={() => modal.resolve('upload')}>用本地覆盖云端</Button>
        <Button w="full" variant="subtle" onClick={() => modal.resolve('download')}>用云端覆盖本地</Button>
        <Button w="full" variant="ghost" onClick={() => modal.resolve('cancel')}>取消</Button>
      </Dialog.Footer>
    </Dialog.Content></Dialog.Positioner></Portal>
  </Dialog.Root>
}
