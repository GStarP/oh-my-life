import {
  Box, Button, chakra, Combobox, createListCollection, Dialog, Drawer, Grid, HStack,
  Icon, IconButton, Menu, Popover, Portal, Stack, Switch, TagsInput, Text, Textarea,
} from '@chakra-ui/react'
import { getDefaultStore, useAtom, useSetAtom, type ExtractAtomValue } from 'jotai'
import { editFields, icons, nowAtEight, type Field } from 'life'
import { Scroll, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { encodeImage, pickImages, releaseImages, type EditableImage } from './images'
import { ImageStrip } from './RecordImages'
import { SymbolIcon, useTemplates } from './Records'
import { life, noticeAtom, previewAtom, recordBusyAtom, recordSheetAtom, removalAtom } from './state'
import { FormLabel, FormRow, PickerText, PlainAction, PlainInput, TileButton } from './ui'

type Sheet = NonNullable<ExtractAtomValue<typeof recordSheetAtom>>
type Draft = { name: string, kind: Field['kind'], value: string, options: string[] }
const kinds = { text: '文本', number: '数值', boolean: '布尔', option: '选项' } as const

function values(fields: Draft[]) {
  const seen = new Set<string>()
  return Object.fromEntries(fields.map(f => {
    const name = f.name.trim()
    if (!name || seen.has(name)) throw Error('属性名不能为空或重复')
    seen.add(name)
    const v = f.value
    return [name, f.kind === 'boolean' ? v === 'true' : f.kind === 'number' ? v.trim() ? Number(v) : null : v]
  }))
}

function OptionInput({ options, value, onChange }: { options: string[], value: string, onChange: (v: string) => void }) {
  const collection = createListCollection({ items: options.map(o => ({ label: o, value: o })) })
  return <Combobox.Root collection={collection} value={value ? [value] : []} inputValue={value}
    allowCustomValue openOnClick flex="1" minW="0"
    onValueChange={d => onChange(d.value[0] ?? '')}
    onInputValueChange={d => onChange(d.inputValue)}>
    <Combobox.Control>
      <Combobox.Input aria-label="属性值" placeholder="选择或输入"
        bg="transparent" borderWidth="0" px="0" h="10" textStyle="md" color="fg"
        _focusVisible={{ outline: 'none', boxShadow: 'none' }} />
    </Combobox.Control>
    <Portal>
      <Combobox.Positioner zIndex="2000">
        <Combobox.Content bg="bg.panel" borderRadius="l3" p="1" boxShadow="lg">
          <Combobox.Empty px="3" py="2" textStyle="sm" color="fg.muted">没有匹配的选项</Combobox.Empty>
          <Combobox.List>
            {options.map(option =>
              <Combobox.Item key={option} item={{ label: option, value: option }}
                px="3" py="2" borderRadius="l2" textStyle="sm">
                <Combobox.ItemText>{option}</Combobox.ItemText>
                <Combobox.ItemIndicator />
              </Combobox.Item>)}
          </Combobox.List>
        </Combobox.Content>
      </Combobox.Positioner>
    </Portal>
  </Combobox.Root>
}

export function RecordSheet({ sheet }: { sheet: Sheet }) {
  const open = useSetAtom(recordSheetAtom)
  const notify = useSetAtom(noticeAtom)
  const [busy, setBusy] = useAtom(recordBusyAtom)
  const [remove, ask] = useAtom(removalAtom)
  const [error, fail] = useState('')
  const [pickIcon, setPickIcon] = useState(false)
  const [picking, setPicking] = useState(false)
  const choose = sheet === 'choose'
  const config = !choose && sheet.kind === 'template'
  const template = choose ? undefined : sheet.template
  const item = !choose && sheet.kind === 'record' ? sheet.item : undefined
  const templates = useTemplates(choose)
  const [type, setType] = useState(template?.type ?? item?.type ?? '')
  const [icon, setIcon] = useState<typeof icons[number]>(template?.icon ?? 'utensils')
  const [name, setName] = useState(item?.name ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [time, setTime] = useState(() => (item?.occurred_at ?? nowAtEight()).slice(0, 16).replace(' ', 'T'))
  const [images, setImages] = useState<EditableImage[]>(() => (item?.images ?? []).map(sha256 => ({ kind: 'saved', sha256 })))
  const draftTokens = useRef<string[]>([])
  useEffect(() => () => releaseImages(draftTokens.current), [])
  const [fields, setFields] = useState<Draft[]>(() =>
    editFields(config ? undefined : item?.attributes, template).map(f => ({
      name: f.name, kind: f.kind,
      options: f.kind === 'option' ? [...f.options] : [],
      value: String(f.value ?? ''),
    })),
  )
  const title = choose ? '选择类型' : config ? template ? '编辑模板' : '新建模板' : item ? '编辑记录' : '新建记录'

  function change(index: number, patch: Partial<Draft>) {
    setFields(all => all.map((f, i) => i === index ? { ...f, ...patch } : f))
  }
  function close() {
    if (!busy && remove === null && !pickIcon && !getDefaultStore().get(previewAtom)) open(null)
  }
  async function addImages() {
    if (busy) return
    setBusy(true)
    setPicking(true)
    fail('')
    try {
      const picked = await pickImages()
      if (picked.images.length) {
        draftTokens.current.push(...picked.images.map(i => i.token))
        setImages(all => [...all, ...picked.images])
      }
      if (picked.error) fail(picked.error)
    } catch (e) { fail(e instanceof Error ? e.message : String(e)) }
    finally { setPicking(false); setBusy(false) }
  }
  async function submit(deleting = false) {
    if (busy) return
    setBusy(true)
    fail('')
    try {
      if (deleting) {
        if (item) await life.records.delete(item.id)
        else await life.records.templates.delete(template!.type)
      } else if (config) {
        await life.records.templates.save({
          type, icon, mode: template ? 'edit' : 'create',
          fields: fields.map(({ name, kind, options }) => kind === 'option' ? { name, kind, options } : { name, kind }),
        })
      } else {
        if (!time) throw Error('请选择发生时间')
        const minute = time.replace('T', ' ')
        const encoded: (string | { base64: string })[] = []
        for (const image of images) {
          encoded.push(image.kind === 'saved' ? image.sha256 : { base64: await encodeImage(image.token) })
        }
        await life.records.save({
          id: item?.id, type, name, description,
          occurred_at: item?.occurred_at.slice(0, 16) === minute ? item.occurred_at : minute + ':00',
          attributes: values(fields), images: encoded,
        })
      }
      notify(deleting ? '已删除' : '已保存')
      open(null)
    } catch (e) { fail(e instanceof Error ? e.message : String(e)) }
    finally { ask(null); setBusy(false) }
  }

  return <>
    <Drawer.Root open placement="bottom" initialFocusEl={() => null} onOpenChange={e => { if (!e.open) close() }}>
      <Portal><Drawer.Backdrop /><Drawer.Positioner><Drawer.Content>
        <Drawer.Header>
          <Drawer.Title flex="1">{title}</Drawer.Title>
          {!choose && <PlainAction disabled={busy} onClick={() => submit()}>保存</PlainAction>}
        </Drawer.Header>
        {error && <Text role="alert" color="fg.error" px="5" pb="2" textStyle="sm">{error}</Text>}
        <Drawer.Body overflowY="auto">
          {choose ? <Grid templateColumns="repeat(4, minmax(0, 1fr))" gap="2.5" pb="2">
            <TileButton onClick={() => open({ kind: 'record' })}>
              <Icon as={Scroll} boxSize="6" strokeWidth={1.75} />
              <Text w="full" textStyle="xs" fontWeight="medium" color="fg" truncate>自由</Text>
            </TileButton>
            {templates.data?.map(t =>
              <TileButton key={t.type} onClick={() => open({ kind: 'record', template: t })}>
                <SymbolIcon name={t.icon} boxSize="6" />
                <Text w="full" textStyle="xs" fontWeight="medium" color="fg" truncate>{t.type}</Text>
              </TileButton>)}
            {templates.error && <Button gridColumn="1 / -1" variant="subtle" onClick={() => templates.refetch()}>重试</Button>}
          </Grid> : config ? <fieldset disabled={busy}><Stack gap="3.5" minW="0">
            <Grid templateColumns="3rem minmax(0, 1fr)" gap="2.5" alignItems="center">
              <Popover.Root open={pickIcon} onOpenChange={e => setPickIcon(e.open)}>
                <Popover.Trigger asChild>
                  <IconButton aria-label="选择图标" variant="plain" layerStyle="tile" boxSize="12"
                    _active={{ bg: 'bg.muted' }}>
                    <SymbolIcon name={icon} boxSize="6" />
                  </IconButton>
                </Popover.Trigger>
                <Portal>
                  <Popover.Positioner zIndex="2000">
                    <Popover.Content bg="bg.panel" borderRadius="l3" p="2.5" w="64" boxShadow="lg">
                      <Grid templateColumns="repeat(5, minmax(0, 1fr))" gap="1.5">
                        {icons.map(i =>
                          <IconButton key={i} aria-label={i} aria-pressed={icon === i}
                            w="full" h="auto" minH="0" aspectRatio="1" borderRadius="l2"
                            variant={icon === i ? 'solid' : 'plain'}
                            bg={icon === i ? 'bg.inverted' : 'bg.subtle'}
                            color={icon === i ? 'fg.inverted' : 'fg'}
                            onClick={() => { setIcon(i); setPickIcon(false) }}>
                            <SymbolIcon name={i} boxSize="5" />
                          </IconButton>)}
                      </Grid>
                    </Popover.Content>
                  </Popover.Positioner>
                </Portal>
              </Popover.Root>
              <Box layerStyle="formGroup" py="0">
                <FormRow>
                  <FormLabel w="11">类型</FormLabel>
                  <PlainInput aria-label="类型" placeholder="类型名称" value={type} readOnly={!!template}
                    color={template ? 'fg.muted' : 'fg'} onChange={e => setType(e.target.value)} />
                </FormRow>
              </Box>
            </Grid>

            <Box>
              <HStack justify="space-between" mb="2" px="0.5">
                <Text textStyle="sm" fontWeight="semibold" color="fg.subtle">预置属性</Text>
                <Menu.Root>
                  <Menu.Trigger asChild><PlainAction aria-label="添加属性" fontWeight="medium">添加</PlainAction></Menu.Trigger>
                  <Portal>
                    <Menu.Positioner zIndex="2000">
                      <Menu.Content bg="bg.panel" borderRadius="l3" p="1" minW="28" boxShadow="lg">
                        {(['text', 'number', 'boolean', 'option'] as const).map(kind =>
                          <Menu.Item key={kind} value={kind} px="3" py="2" borderRadius="l2" textStyle="sm"
                            onClick={() => setFields([...fields, { name: '', kind, value: '', options: [] }])}>
                            {kinds[kind]}
                          </Menu.Item>)}
                      </Menu.Content>
                    </Menu.Positioner>
                  </Portal>
                </Menu.Root>
              </HStack>
              <Stack gap="2.5">
                {fields.map((f, i) => <Box key={i} layerStyle="formGroup">
                  <FormRow>
                    <FormLabel>{kinds[f.kind]}</FormLabel>
                    <PlainInput aria-label="属性名" placeholder="属性名" value={f.name}
                      flex="1" minW="0" fontWeight="medium"
                      onChange={e => change(i, { name: e.target.value })} />
                    <IconButton aria-label="移除属性" variant="ghost" size="2xs" color="fg.muted"
                      onClick={() => ask({ kind: 'field', index: i })}><Icon as={X} boxSize="4" /></IconButton>
                  </FormRow>
                  {f.kind === 'option' && <TagsInput.Root w="full" value={f.options} allowDuplicates={false}
                    blurBehavior="add" onValueChange={d => change(i, { options: d.value })}>
                    <TagsInput.Control>
                      <TagsInput.Items />
                      <TagsInput.Input aria-label="建议值" placeholder="输入选项后回车" />
                    </TagsInput.Control>
                  </TagsInput.Root>}
                </Box>)}
              </Stack>
            </Box>

            {template && <Button w="full" colorPalette="red" variant="subtle" onClick={() => ask('delete')}>
              删除模板
            </Button>}
          </Stack></fieldset> : <fieldset disabled={busy}><Stack gap="3.5" minW="0">
            <Box layerStyle="formGroup">
              <FormRow as="label" position="relative" cursor="pointer">
                <FormLabel>时间</FormLabel>
                <PickerText as="span" flex="1" minW="0" empty={!time}>
                  {time ? time.replace('T', ' ') : '选择时间'}
                </PickerText>
                <chakra.input aria-label="发生时间" type="datetime-local" value={time}
                  position="absolute" inset="0" opacity="0" w="full" h="full"
                  onChange={e => setTime(e.target.value)} />
              </FormRow>
              <FormRow>
                <FormLabel>类型</FormLabel>
                <PlainInput aria-label="类型" placeholder="选填" value={type}
                  onChange={e => setType(e.target.value)} />
              </FormRow>
              <FormRow>
                <FormLabel>名称</FormLabel>
                <PlainInput aria-label="名称" placeholder="选填" value={name} fontWeight="medium"
                  onChange={e => setName(e.target.value)} />
              </FormRow>
            </Box>

            <Textarea aria-label="描述" placeholder="添加描述" minH="20" px="3.5" py="3"
              autoresize textStyle="sm" resize="none"
              value={description} onChange={e => setDescription(e.target.value)} />

            <Box>
              <HStack justify="space-between" mb="2" px="0.5">
                <Text textStyle="sm" fontWeight="semibold" color="fg.subtle">属性</Text>
                <Menu.Root>
                  <Menu.Trigger asChild><PlainAction aria-label="添加属性" fontWeight="medium">添加</PlainAction></Menu.Trigger>
                  <Portal>
                    <Menu.Positioner zIndex="2000">
                      <Menu.Content bg="bg.panel" borderRadius="l3" p="1" minW="28" boxShadow="lg">
                        {(['text', 'number', 'boolean'] as const).map(kind =>
                          <Menu.Item key={kind} value={kind} px="3" py="2" borderRadius="l2" textStyle="sm"
                            onClick={() => setFields([...fields, { name: '', kind, value: '', options: [] }])}>
                            {kinds[kind]}
                          </Menu.Item>)}
                      </Menu.Content>
                    </Menu.Positioner>
                  </Portal>
                </Menu.Root>
              </HStack>
              {!!fields.length && <Box layerStyle="formGroup">
                {fields.map((f, i) => <FormRow key={i}>
                  <PlainInput aria-label="属性名" placeholder="属性名" value={f.name}
                    w="16" flexShrink="0" textStyle="sm" fontWeight="medium"
                    onChange={e => change(i, { name: e.target.value })} />
                  {f.kind === 'option' ?
                    <OptionInput options={f.options} value={f.value} onChange={v => change(i, { value: v })} /> :
                    f.kind === 'boolean' ?
                      <HStack flex="1" minW="0" gap="2">
                        <Switch.Root size="sm" checked={f.value === 'true'}
                          onCheckedChange={e => change(i, { value: String(e.checked) })}>
                          <Switch.HiddenInput aria-label="布尔值" />
                          <Switch.Control />
                        </Switch.Root>
                        <Text textStyle="sm" color="fg.muted">{f.value === 'true' ? '是' : '否'}</Text>
                      </HStack> :
                      <PlainInput flex="1" minW="0" aria-label="属性值"
                        inputMode={f.kind === 'number' ? 'decimal' : 'text'}
                        placeholder={kinds[f.kind]} value={f.value}
                        onChange={e => change(i, { value: e.target.value })} />}
                  <IconButton aria-label="移除属性" variant="ghost" size="2xs" color="fg.muted"
                    onClick={() => ask({ kind: 'field', index: i })}><Icon as={X} boxSize="4" /></IconButton>
                </FormRow>)}
              </Box>}
            </Box>

            <Box>
              <HStack justify="space-between" mb="2" px="0.5">
                <Text textStyle="sm" fontWeight="semibold" color="fg.subtle">图片</Text>
                <PlainAction aria-label="添加图片" fontWeight="medium" disabled={busy} onClick={() => void addImages()}>
                  {picking ? '准备中…' : '添加'}
                </PlainAction>
              </HStack>
              <ImageStrip images={images} onRemove={index => ask({ kind: 'image', index })} />
            </Box>

            {item && <Button w="full" colorPalette="red" variant="subtle" onClick={() => ask('delete')}>
              删除记录
            </Button>}
          </Stack></fieldset>}
        </Drawer.Body>
      </Drawer.Content></Drawer.Positioner></Portal>
    </Drawer.Root>

    <Dialog.Root open={remove !== null} placement="center" role="alertdialog" onOpenChange={e => { if (!busy && !e.open) ask(null) }}>
      <Portal><Dialog.Backdrop /><Dialog.Positioner px="6"><Dialog.Content>
        <Dialog.Header><Dialog.Title>{remove === 'delete' ? config ? '删除模板？' : '删除记录？' : remove?.kind === 'image' ? '移除图片？' : '移除属性？'}</Dialog.Title></Dialog.Header>
        <Dialog.Footer>
          <Button variant="ghost" disabled={busy} onClick={() => ask(null)}>取消</Button>
          <Button colorPalette="red" disabled={busy} onClick={() => {
            if (remove === 'delete') void submit(true)
            else if (remove?.kind === 'image') { setImages(all => all.filter((_, i) => i !== remove.index)); ask(null) }
            else if (remove?.kind === 'field') { setFields(all => all.filter((_, i) => i !== remove.index)); ask(null) }
          }}>{remove === 'delete' ? '删除' : '移除'}</Button>
        </Dialog.Footer>
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root>
  </>
}
