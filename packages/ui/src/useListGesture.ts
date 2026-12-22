import { useRef, type MouseEvent } from 'react'

export function useListGesture() {
  const lastScroll = useRef(-Infinity)
  const blocked = useRef(false)
  function blockClick() { blocked.current = true }
  return {
    blockClick,
    handlers: {
      onPointerDownCapture() { blocked.current = performance.now() - lastScroll.current < 90 },
      onScroll() { lastScroll.current = performance.now(); blockClick() },
      onClickCapture(e: MouseEvent) {
        if (e.detail && blocked.current) { e.preventDefault(); e.stopPropagation() }
      },
    },
  }
}
