import { App as Android } from '@capacitor/app'
import { Box, Flex, HStack, Icon, IconButton, Switch, Text } from '@chakra-ui/react'
import { getDefaultStore, useAtom, useAtomValue, useSetAtom } from 'jotai'
import { ArrowLeft, BookOpen, ChevronRight, CircleCheck, CircleDollarSign, X } from 'lucide-react'
import { useEffect } from 'react'
import { BillCategories, Bills } from './Bills'
import { BillSheet } from './BillSheet'
import { CloudPage } from './CloudPage'
import { ImagePreview } from './RecordImages'
import { Records, Templates } from './Records'
import { RecordSheet } from './RecordSheet'
import { SyncDialog } from './SyncDialog'
import {
  billBusyAtom, billCategoriesAtom, billCategoryEditorAtom, billConfirmAtom, billMonthPickerAtom,
  billParentDetailAtom, billSheetAtom, billSubPickerAtom, bumpImageRevision, cloudAtom, cloudBusyAtom,
  cloudConfirmAtom, cloudPageAtom, confirmAtom, darkAtom, editorAtom, errorAtom, life, monthPickerAtom,
  noticeAtom, onLocalMutation, previewAtom, queries, recordBusyAtom, recordPickerAtom, recordSheetAtom,
  refreshSyncStatus, removalAtom, setDark, settingsAtom, syncModalAtom, tabAtom, templatesAtom, todoPickerAtom,
} from './state'
import { Todos } from './Todos'
import { Page, ScrollArea, TopBar } from 'ui'
import { checkAndUpdate, initAppUpdate, updateStateAtom } from './update'

function back() {
  const store = getDefaultStore()
  const syncModal = store.get(syncModalAtom)
  if (syncModal) {
    if (syncModal.kind === 'conflict') syncModal.resolve('cancel')
    return
  }
  if (store.get(previewAtom)) { store.set(previewAtom, null); return }
  if (store.get(recordBusyAtom) || store.get(cloudBusyAtom) || store.get(billBusyAtom)) return
  if (store.get(cloudConfirmAtom)) store.set(cloudConfirmAtom, null)
  else if (store.get(billConfirmAtom) !== null) store.set(billConfirmAtom, null)
  else if (store.get(billCategoryEditorAtom) !== null) store.set(billCategoryEditorAtom, null)
  else if (store.get(billSubPickerAtom) !== null) store.set(billSubPickerAtom, null)
  else if (store.get(billParentDetailAtom) !== null) store.set(billParentDetailAtom, null)
  else if (store.get(billCategoriesAtom)) store.set(billCategoriesAtom, false)
  else if (store.get(billSheetAtom) !== null) store.set(billSheetAtom, null)
  else if (store.get(billMonthPickerAtom)) store.set(billMonthPickerAtom, false)
  else if (store.get(removalAtom) !== null) store.set(removalAtom, null)
  else if (store.get(recordPickerAtom) !== null) store.set(recordPickerAtom, null)
  else if (store.get(recordSheetAtom)) store.set(recordSheetAtom, null)
  else if (store.get(monthPickerAtom)) store.set(monthPickerAtom, false)
  else if (store.get(templatesAtom)) store.set(templatesAtom, false)
  else if (store.get(cloudPageAtom)) store.set(cloudPageAtom, false)
  else if (store.get(confirmAtom)) store.set(confirmAtom, false)
  else if (store.get(todoPickerAtom)) store.set(todoPickerAtom, null)
  else if (store.get(editorAtom) !== null) {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    store.set(editorAtom, null)
  } else if (store.get(settingsAtom)) store.set(settingsAtom, false)
  else void Android.minimizeApp()
}

function SettingsPage() {
  const show = useSetAtom(settingsAtom)
  const [templates, manage] = useAtom(templatesAtom)
  const [billCategories, manageBillCategories] = useAtom(billCategoriesAtom)
  const [cloudPage, openCloud] = useAtom(cloudPageAtom)
  const cloud = useAtomValue(cloudAtom)
  const dark = useAtomValue(darkAtom)
  const update = useAtomValue(updateStateAtom)
  const updateLabel = update.phase === 'checking' ? '检查中…'
    : update.phase === 'downloading' ? (update.progress !== null && update.progress >= 0 ? `下载中 ${update.progress}%` : '下载中…')
    : update.currentVersion ? `v${update.currentVersion}` : ''
  if (templates) return <Templates />
  if (billCategories) return <BillCategories />
  if (cloudPage) return <CloudPage />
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
        <HStack as="button" w="full" minH="14" px="4" gap="2" textStyle="md" textAlign="left"
          _active={{ bg: 'bg.muted' }} onClick={() => void checkAndUpdate()}>
          <Text flex="1">检查更新</Text>
          {updateLabel && <Text textStyle="sm" color={update.phase === 'downloading' ? 'fg' : 'fg.muted'}
            fontVariantNumeric="tabular-nums">{updateLabel}</Text>}
          {update.phase === 'idle' && update.hasUpdate &&
            <Box as="span" aria-hidden="true" data-update-dot="" boxSize="2" borderRadius="full" bg="red.solid" flexShrink="0" />}
        </HStack>
      </Box>
      <Text as="h2" textStyle="sm" fontWeight="semibold" color="fg.subtle" px="1.5" mt="4" mb="1.5">记录</Text>
      <Box layerStyle="card">
        <HStack as="button" w="full" minH="14" px="4" gap="3" textStyle="md" textAlign="left"
          _active={{ bg: 'bg.muted' }} onClick={() => manage(true)}>
          <Text flex="1">类型模板</Text>
          <Icon as={ChevronRight} boxSize="4" color="fg.muted" />
        </HStack>
      </Box>
      <Text as="h2" textStyle="sm" fontWeight="semibold" color="fg.subtle" px="1.5" mt="4" mb="1.5">记账</Text>
      <Box layerStyle="card">
        <HStack as="button" w="full" minH="14" px="4" gap="3" textStyle="md" textAlign="left"
          _active={{ bg: 'bg.muted' }} onClick={() => manageBillCategories('expense')}>
          <Text flex="1">分类管理</Text>
          <Icon as={ChevronRight} boxSize="4" color="fg.muted" />
        </HStack>
      </Box>
    </ScrollArea>
  </Page>
}

export function App() {
  const [tab, select] = useAtom(tabAtom)
  const settings = useAtomValue(settingsAtom)
  const billCategories = useAtomValue(billCategoriesAtom)
  const sheet = useAtomValue(recordSheetAtom)
  const billSheet = useAtomValue(billSheetAtom)
  const [notice, notify] = useAtom(noticeAtom)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(''), 1500)
    return () => clearTimeout(timer)
  }, [notice])
  const [error, setError] = useAtom(errorAtom)
  useEffect(() => {
    const stop = life.subscribe(change => {
      if (change === 'database') {
        void queries.resetQueries()
        bumpImageRevision()
      } else {
        void queries.invalidateQueries({ queryKey: [change] })
        if (change === 'bills.categories') void queries.invalidateQueries({ queryKey: ['bills'] })
        onLocalMutation(change)
      }
    })
    const backListener = Android.addListener('backButton', back)
    const stateListener = Android.addListener('appStateChange', ({ isActive }) => {
      if (isActive && getDefaultStore().get(cloudAtom)) void refreshSyncStatus()
    })
    if (getDefaultStore().get(cloudAtom)) void refreshSyncStatus()
    void initAppUpdate()
    return () => {
      stop()
      void backListener.then(l => l.remove())
      void stateListener.then(l => l.remove())
    }
  }, [])

  return <>
    <Flex as="main" hidden={settings || Boolean(billCategories)} direction="column" h="full" minH="0">
      <Box hidden={tab !== 'todos'} flex="1" minH="0"><Todos /></Box>
      <Box hidden={tab !== 'records'} flex="1" minH="0"><Records /></Box>
      <Box hidden={tab !== 'bills'} flex="1" minH="0"><Bills /></Box>
      <HStack as="nav" aria-label="子应用" bg="bg" px="3" py="0.5" flex="none">
        {([['todos', '待办', CircleCheck], ['records', '记录', BookOpen], ['bills', '记账', CircleDollarSign]] as const).map(([key, name, Glyph]) => {
          const active = tab === key
          return <Flex as="button" key={key} flex="1" h="12" direction="column" align="center" justify="center"
            gap="0.5" textStyle="xs" fontWeight={active ? 'semibold' : 'medium'}
            color={active ? 'fg' : 'fg.muted'} aria-current={active ? 'page' : undefined}
            onClick={() => select(key)}>
            <Icon as={Glyph} boxSize="5" strokeWidth={1.8} />
            <Text as="span">{name}</Text>
          </Flex>
        })}
      </HStack>
    </Flex>
    {settings && <SettingsPage />}
    {!settings && billCategories && <BillCategories />}
    {sheet && <RecordSheet key={sheet === 'choose' ? sheet : sheet.kind} sheet={sheet} />}
    {billSheet && <BillSheet key={billSheet.kind === 'edit' ? `edit-${billSheet.item.id}` : 'create'} sheet={billSheet} />}
    <ImagePreview />
    <SyncDialog />
    {notice && <Box role="status" position="fixed" bottom="calc(4.5rem + var(--bottom))" left="50%" translate="-50% 0"
      bg="bg.inverted" color="fg.inverted" px="4" py="2" borderRadius="l3" textStyle="sm">{notice}</Box>}
    {error && <HStack as="button" role="alert" position="fixed" bottom="calc(4.5rem + var(--bottom))" left="3" zIndex="2000"
      bg="red.solid" color="red.contrast" borderRadius="l3" px="3" py="2.5" gap="2" textStyle="sm"
      maxW="calc(100% - 1.5rem)" onClick={() => setError('')}>
      <Text as="span" textAlign="left">{error}</Text>
      <Icon as={X} boxSize="4" flexShrink="0" />
    </HStack>}
  </>
}
