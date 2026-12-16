import { Box, Button, Center, chakra, Flex, Icon, IconButton, Portal, Text } from '@chakra-ui/react'
import Panzoom from '@panzoom/panzoom'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { imageUrls, type EditableImage } from './images'
import { imageRevisionAtom, previewAtom } from './state'
import { useListGesture } from './useListGesture'

function withRetry(url: string, retry: number) {
  if (!retry) return url
  return `${url}${url.includes('?') ? '&' : '?'}r=${retry}`
}

export function ImagePreview() {
  const [src, setSrc] = useAtom(previewAtom)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const canvasRef = useRef<HTMLDivElement>(null)
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setFailed(false)
    setRetry(0)
  }, [src])

  useEffect(() => {
    if (!src) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setSrc(null) }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [src, setSrc])

  useEffect(() => {
    const canvas = canvasRef.current
    const host = hostRef.current
    if (!src || failed || !canvas || !host) return
    const panzoom = Panzoom(canvas, {
      minScale: 1,
      maxScale: 8,
      contain: 'outside',
      panOnlyWhenZoomed: true,
      cursor: 'default',
    })
    host.addEventListener('wheel', panzoom.zoomWithWheel, { passive: false })
    return () => {
      host.removeEventListener('wheel', panzoom.zoomWithWheel)
      panzoom.destroy()
    }
  }, [src, failed, retry])

  if (!src) return null
  const close = () => setSrc(null)

  return <Portal>
    <Box ref={hostRef} role="dialog" aria-modal="true" aria-label="图片预览"
      position="fixed" inset="0" zIndex="2100" h="100dvh" w="full" bg="blackAlpha.900"
      overflow="hidden" touchAction="none" userSelect="none" pointerEvents="auto"
      onClick={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()}
      onContextMenu={e => e.preventDefault()}>
      {failed ? <Center h="full" px="6">
        <Button variant="subtle" onClick={() => { setFailed(false); setRetry(r => r + 1) }}>读取失败，点击重试</Button>
      </Center> : <Flex ref={canvasRef} w="full" h="full" align="center" justify="center" px="4" py="16">
        <chakra.img src={withRetry(src, retry)} alt="记录图片大图" maxW="full" maxH="full"
          objectFit="contain" draggable={false} pointerEvents="none"
          onError={() => setFailed(true)} />
      </Flex>}
      <IconButton aria-label="关闭图片预览" position="absolute" top="calc(var(--top) + 0.75rem)" right="3" zIndex="1"
        boxSize="10" minW="10" rounded="full" bg="blackAlpha.700" color="white"
        _active={{ bg: 'blackAlpha.800' }} onClick={close}>
        <Icon as={X} boxSize="5" />
      </IconButton>
    </Box>
  </Portal>
}

function Thumb({ image, onRemove }: { image: EditableImage, onRemove?: () => void }) {
  const preview = useSetAtom(previewAtom)
  const globalRev = useAtomValue(imageRevisionAtom)
  const hostRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const { thumb, full } = imageUrls(image)

  useEffect(() => {
    setFailed(false)
    setRetry(0)
  }, [thumb, globalRev])

  useEffect(() => {
    const node = hostRef.current
    if (!node) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '160px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const rev = retry + globalRev
  function open() {
    if (failed) {
      setFailed(false)
      setRetry(r => r + 1)
      return
    }
    preview(withRetry(full, rev))
  }

  return <Box ref={hostRef} position="relative" boxSize="16" flexShrink="0" borderRadius="l2" overflow="hidden" bg="bg.muted">
    <chakra.button type="button" w="full" h="full" display="flex" alignItems="center" justifyContent="center"
      aria-label={failed ? '重新读取图片' : '查看记录图片'}
      onClick={e => { e.stopPropagation(); open() }}>
      {failed ? <Text textStyle="xs" color="fg.muted" px="1" textAlign="center">重试</Text> :
        visible ? <chakra.img src={withRetry(thumb, rev)} alt="记录图片" w="full" h="full"
          objectFit="cover" draggable={false} onError={() => setFailed(true)} /> : null}
    </chakra.button>
    {onRemove && <IconButton aria-label="移除图片" position="absolute" top="1" right="1"
      boxSize="5" minW="5" rounded="full" bg="blackAlpha.700" color="white" p="0"
      _active={{ bg: 'blackAlpha.800' }} onClick={e => { e.stopPropagation(); onRemove() }}>
      <Icon as={X} boxSize="3" />
    </IconButton>}
  </Box>
}

export function ImageStrip({ images, onRemove, mt }: {
  images: EditableImage[]
  onRemove?: (index: number) => void
  mt?: string
}) {
  const { handlers } = useListGesture()
  if (!images.length) return null
  return <Flex className="image-strip" mt={mt} gap="2" overflowX="auto" overscrollBehaviorX="contain"
    css={{ scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}
    {...handlers}>
    {images.map((image, i) => <Thumb
      key={image.kind === 'saved' ? `s:${image.sha256}:${i}` : `d:${image.token}`}
      image={image}
      onRemove={onRemove ? () => onRemove(i) : undefined} />)}
  </Flex>
}
