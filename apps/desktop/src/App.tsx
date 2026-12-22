import { Box, Flex, HStack, Icon, IconButton, Switch, Text } from '@chakra-ui/react'
import { getDefaultStore, useAtom, useAtomValue, useSetAtom } from 'jotai'
import type { StoreStatus } from 'life'
import { ArrowLeft, ChevronRight, X } from 'lucide-react'
import { useEffect } from 'react'
import {
  CloudPageView, Page, ScrollArea, SettingsButton, SyncButton, SyncDialog, TodosView, TopBar,
  type SyncDialogState,
} from 'ui'
import {
  applyCloud, client, cloudAtom, cloudBusyAtom, cloudConfirmAtom, cloudPageAtom, cloudStorage,
  confirmAtom, darkAtom, editorAtom, errorAtom, needsAppUpdate, needsDbDownload, noticeAtom,
  onLocalMutation, queries, refreshSyncStatus, report, setDark, settingsAtom, syncModalAtom,
  syncStateAtom,
} from './state'
import { runManualSync, stageText } from './sync'

const labels: Record<StoreStatus, string> = {
  synced: '已同步',
  local_changed: '待上传',
  remote_changed: '待下载',
  needs_download: '待下载',
  conflict: '有冲突',
}

function DesktopSyncButton() {
  const state = useAtomValue(syncStateAtom)
  const syncing = useAtomValue(syncModalAtom) !== null
  const updateRequired = state.kind === 'error' && needsAppUpdate(state.message)
  const dbDownloadRequired = state.kind === 'error' && needsDbDownload(state.message)
  const text = state.kind === 'unconfigured' ? '未配置'
    : state.kind === 'ready' ? labels[state.status]
    : state.kind === 'checking' ? (state.previous ? labels[state.previous] : '检查中')
    : updateRequired ? '需更新'
    : dbDownloadRequired ? '待下载'
    : '无法检查'

  return <SyncButton
    text={text}
    busy={syncing || state.kind === 'checking'}
    disabled={syncing}
    isError={state.kind === 'error' && !dbDownloadRequired}
    onClick={() => void runManualSync()}
  />
}

function DesktopSettingsButton() {
  const show = useSetAtom(settingsAtom)
  const syncing = useAtomValue(syncModalAtom) !== null
  return <SettingsButton disabled={syncing} onClick={() => show(true)} />
}

function SettingsPage() {
  const show = useSetAtom(settingsAtom)
  const [cloudPage, openCloud] = useAtom(cloudPageAtom)
  const [confirm, setConfirm] = useAtom(cloudConfirmAtom)
  const [switching, setSwitching] = useAtom(cloudBusyAtom)
  const cloud = useAtomValue(cloudAtom)
  const dark = useAtomValue(darkAtom)
  const notify = useSetAtom(noticeAtom)

  if (cloudPage) {
    return <CloudPageView
      active={cloud}
      confirm={confirm}
      onConfirmChange={setConfirm}
      switching={switching}
      onSwitchingChange={setSwitching}
      loadDraft={cloudStorage.loadCloudDraft}
      saveDraft={cloudStorage.saveCloudDraft}
      verifyBucket={client.verifyBucket}
      applyCloud={applyCloud}
      switchWarning="将清除本机待办，未上传的修改将永久丢失"
      onNotice={notify}
      onClose={() => openCloud(false)}
    />
  }

  return <Page>
    <TopBar>
      <IconButton variant="ghost" boxSize="10" minW="10" borderRadius="l2" color="fg.secondary"
        aria-label="返回" onClick={() => show(false)}>
        <Icon as={ArrowLeft} boxSize="5" strokeWidth={1.75} />
      </IconButton>
      <Text as="h1" textStyle="lg" fontWeight="semibold">设置</Text>
    </TopBar>
    <ScrollArea>
      <Text as="h2" textStyle="sm" fontWeight="semibold" color="fg.subtle" px="1.5" mt="2" mb="1.5">通用</Text>
      <Box layerStyle="card">
        <HStack as="button" w="full" minH="14" px="4" gap="3" textStyle="md" textAlign="left"
          _active={{ bg: 'bg.muted' }} onClick={() => openCloud(true)}>
          <Text flex="1">云端配置</Text>
          <Text textStyle="sm" color="fg.muted" maxW="40" truncate>{cloud ? cloud.bucket : '未配置'}</Text>
          <Icon as={ChevronRight} boxSize="4" color="fg.muted" />
        </HStack>
        <Switch.Root checked={dark} onCheckedChange={e => setDark(e.checked)} colorPalette="gray"
          display="flex" alignItems="center" minH="14" px="4" gap="3" w="full">
          <Switch.HiddenInput />
          <Switch.Label flex="1" textStyle="md" fontWeight="normal">深色模式</Switch.Label>
          <Switch.Control />
        </Switch.Root>
      </Box>
    </ScrollArea>
  </Page>
}

export function App() {
  const settings = useAtomValue(settingsAtom)
  const [editorId, setEditorId] = useAtom(editorAtom)
  const [confirmOpen, setConfirmOpen] = useAtom(confirmAtom)
  const [notice, notify] = useAtom(noticeAtom)
  const [error, setError] = useAtom(errorAtom)
  const modal = useAtomValue(syncModalAtom)

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(''), 1500)
    return () => clearTimeout(timer)
  }, [notice, notify])

  useEffect(() => {
    const stop = client.subscribe(change => {
      if (change === 'database') {
        void queries.resetQueries()
      } else {
        void queries.invalidateQueries({ queryKey: [change] })
        onLocalMutation()
      }
    })
    const onFocus = () => {
      if (getDefaultStore().get(cloudAtom)) void refreshSyncStatus()
    }
    window.addEventListener('focus', onFocus)
    if (getDefaultStore().get(cloudAtom)) void refreshSyncStatus()
    return () => {
      stop()
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  const dialogState: SyncDialogState = !modal ? null
    : modal.kind === 'progress' ? { kind: 'progress', text: stageText(modal.progress) }
    : {
      kind: 'conflict',
      title: '待办存在冲突',
      body: '覆盖将替换目标端的全部待办数据。',
      resolve: modal.resolve,
    }

  return <>
    <Flex as="main" hidden={settings} direction="column" h="full" minH="0">
      <TodosView
        api={client.todos}
        visible={!settings}
        editorId={editorId}
        onEdit={setEditorId}
        confirmOpen={confirmOpen}
        onConfirmChange={setConfirmOpen}
        onError={report}
        leftAction={<DesktopSettingsButton />}
        rightAction={<DesktopSyncButton />}
      />
    </Flex>
    {settings && <SettingsPage />}
    <SyncDialog modal={dialogState} />
    {notice && <Box role="status" position="fixed" bottom="4" left="50%" translate="-50% 0"
      bg="bg.inverted" color="fg.inverted" px="4" py="2" borderRadius="l3" textStyle="sm">{notice}</Box>}
    {error && <HStack as="button" role="alert" position="fixed" bottom="4" left="3" zIndex="2000"
      bg="red.solid" color="red.contrast" borderRadius="l3" px="3" py="2.5" gap="2" textStyle="sm"
      maxW="calc(100% - 1.5rem)" onClick={() => setError('')}>
      <Text as="span" textAlign="left">{error}</Text>
      <Icon as={X} boxSize="4" flexShrink="0" />
    </HStack>}
  </>
}
