import { Button, Dialog, HStack, Portal, Spinner, Text } from '@chakra-ui/react'
import type { SyncChoice } from 'life'

export type SyncDialogState =
  | null
  | { kind: 'progress', text: string }
  | { kind: 'conflict', title: string, body: string, resolve: (choice: SyncChoice) => void }

export function SyncDialog({ modal }: { modal: SyncDialogState }) {
  if (!modal) return null

  if (modal.kind === 'progress') {
    return <Dialog.Root open placement="center" closeOnInteractOutside={false} closeOnEscape={false}>
      <Portal><Dialog.Backdrop /><Dialog.Positioner px="6"><Dialog.Content>
        <Dialog.Body py="6">
          <HStack gap="3.5" align="center">
            <Spinner size="sm" />
            <Text textStyle="md" color="fg">{modal.text}</Text>
          </HStack>
        </Dialog.Body>
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root>
  }

  return <Dialog.Root open placement="center" role="alertdialog" closeOnInteractOutside={false}
    onOpenChange={e => { if (!e.open) modal.resolve('cancel') }}>
    <Portal><Dialog.Backdrop /><Dialog.Positioner px="6"><Dialog.Content>
      <Dialog.Header><Dialog.Title>{modal.title}</Dialog.Title></Dialog.Header>
      <Dialog.Body>{modal.body}</Dialog.Body>
      <Dialog.Footer flexDirection="column" alignItems="stretch" gap="2">
        <Button w="full" variant="subtle" onClick={() => modal.resolve('upload')}>用本地覆盖云端</Button>
        <Button w="full" variant="subtle" onClick={() => modal.resolve('download')}>用云端覆盖本地</Button>
        <Button w="full" variant="ghost" onClick={() => modal.resolve('cancel')}>取消</Button>
      </Dialog.Footer>
    </Dialog.Content></Dialog.Positioner></Portal>
  </Dialog.Root>
}
