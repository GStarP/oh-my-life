import { Box, Button, Dialog, Icon, IconButton, Portal, Stack, Text } from '@chakra-ui/react'
import type { ExternalStore } from 'life'
import { ArrowLeft, Eye, EyeOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { EMPTY_CLOUD, parseCloud, sameSource, type CloudConfig } from './cloud'
import { FormLabel, FormRow, Page, PlainAction, PlainInput, ScrollArea, TopBar } from './ui'

export interface CloudPageProps {
  active: CloudConfig | null
  confirm: CloudConfig | null
  onConfirmChange: (next: CloudConfig | null) => void
  switching: boolean
  onSwitchingChange: (busy: boolean) => void
  loadDraft: () => Promise<CloudConfig | null>
  saveDraft: (draft: CloudConfig) => Promise<void>
  verifyBucket: (store: ExternalStore) => Promise<void>
  applyCloud: (next: CloudConfig, switchSource: boolean) => Promise<void>
  switchWarning: string
  onNotice: (text: string) => void
  onClose: () => void
}

export function CloudPageView({
  active, confirm, onConfirmChange, switching, onSwitchingChange,
  loadDraft, saveDraft, verifyBucket, applyCloud, switchWarning, onNotice, onClose,
}: CloudPageProps) {
  const [draft, setDraft] = useState<CloudConfig>(active ?? EMPTY_CLOUD)
  const [showSecret, setShowSecret] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  const attempt = useRef(0)

  useEffect(() => {
    mounted.current = true
    void loadDraft().then(saved => {
      if (mounted.current && saved) setDraft(saved)
    })
    return () => {
      mounted.current = false
      attempt.current++
      onConfirmChange(null)
    }
  }, [loadDraft, onConfirmChange])

  function update<K extends keyof CloudConfig>(key: K, value: string) {
    setDraft(prev => {
      const next = { ...prev, [key]: value }
      void saveDraft(next).catch(() => {})
      return next
    })
  }

  async function connect() {
    if (verifying || switching) return
    setError('')
    let parsed: ReturnType<typeof parseCloud>
    try {
      parsed = parseCloud(draft)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return
    }
    const id = ++attempt.current
    setVerifying(true)
    try {
      await verifyBucket(parsed.store)
      if (!mounted.current || attempt.current !== id) return
      if (active && !sameSource(active, parsed.config)) {
        onConfirmChange(parsed.config)
        return
      }
      onSwitchingChange(true)
      try {
        await applyCloud(parsed.config, false)
      } finally {
        onSwitchingChange(false)
      }
      if (!mounted.current || attempt.current !== id) return
      onNotice('已连接')
      onClose()
    } catch (e) {
      if (!mounted.current || attempt.current !== id) return
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (mounted.current && attempt.current === id) setVerifying(false)
    }
  }

  async function confirmSwitch() {
    if (!confirm || switching) return
    onSwitchingChange(true)
    setError('')
    try {
      await applyCloud(confirm, true)
      onConfirmChange(null)
      if (!mounted.current) return
      onNotice('已更换数据源')
      onClose()
    } catch (e) {
      if (mounted.current) {
        onConfirmChange(null)
        setError(e instanceof Error ? e.message : String(e))
      }
    } finally {
      onSwitchingChange(false)
    }
  }

  const busy = verifying || switching

  return <>
    <Page>
      <TopBar>
        <IconButton aria-label="返回" variant="ghost" boxSize="10" minW="10" borderRadius="l2" color="fg.secondary"
          disabled={switching} onClick={onClose}>
          <Icon as={ArrowLeft} boxSize="5" strokeWidth={1.75} />
        </IconButton>
        <Text as="h1" flex="1" textStyle="lg" fontWeight="semibold">云端配置</Text>
        <PlainAction disabled={busy} onClick={() => void connect()}>
          {verifying ? '连接中…' : '连接'}
        </PlainAction>
      </TopBar>
      <ScrollArea>
        <Stack gap="3" pt="1">
          {error && <Text role="alert" color="fg.error" px="1.5" textStyle="sm">{error}</Text>}
          <fieldset disabled={busy}>
            <Box layerStyle="card" py="1">
              <FormRow>
                <FormLabel>端点</FormLabel>
                <PlainInput aria-label="端点" placeholder="https://<account>.r2.cloudflarestorage.com"
                  inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  value={draft.endpoint} onChange={e => update('endpoint', e.target.value)} />
              </FormRow>
              <FormRow>
                <FormLabel>桶名</FormLabel>
                <PlainInput aria-label="桶名" placeholder="存储桶名称"
                  autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  value={draft.bucket} onChange={e => update('bucket', e.target.value)} />
              </FormRow>
              <FormRow>
                <FormLabel>Key ID</FormLabel>
                <PlainInput aria-label="Access Key ID" placeholder="Access Key ID"
                  autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  value={draft.accessKeyId} onChange={e => update('accessKeyId', e.target.value)} />
              </FormRow>
              <FormRow>
                <FormLabel>Secret</FormLabel>
                <PlainInput aria-label="Access Key Secret" placeholder="Access Key Secret"
                  type={showSecret ? 'text' : 'password'}
                  autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  value={draft.secretAccessKey} onChange={e => update('secretAccessKey', e.target.value)} />
                <IconButton aria-label={showSecret ? '隐藏密钥' : '显示密钥'} variant="ghost" size="2xs" color="fg.muted"
                  onClick={() => setShowSecret(v => !v)}>
                  <Icon as={showSecret ? EyeOff : Eye} boxSize="4" />
                </IconButton>
              </FormRow>
            </Box>
          </fieldset>
        </Stack>
      </ScrollArea>
    </Page>

    <Dialog.Root open={confirm !== null} placement="center" role="alertdialog"
      onOpenChange={e => { if (!switching && !e.open) onConfirmChange(null) }}>
      <Portal><Dialog.Backdrop /><Dialog.Positioner px="6"><Dialog.Content>
        <Dialog.Header><Dialog.Title>更换数据源？</Dialog.Title></Dialog.Header>
        <Dialog.Body>{switchWarning}</Dialog.Body>
        <Dialog.Footer>
          <Button variant="ghost" disabled={switching} onClick={() => onConfirmChange(null)}>取消</Button>
          <Button colorPalette="red" disabled={switching} onClick={() => void confirmSwitch()}>确认更换</Button>
        </Dialog.Footer>
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root>
  </>
}
