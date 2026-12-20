import { useInfiniteQuery } from '@tanstack/react-query'
import { nowAtEight } from 'life'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { life } from './state'

export interface TimelineCursor {
  id: number
  occurred_at: string
}

export interface TimelinePage<TItem, TExtra = undefined> {
  items: TItem[]
  next?: TimelineCursor
  prev?: TimelineCursor
  extra?: TExtra
}

type PageParam = { kind: 'initial' } | { kind: 'older', cursor: TimelineCursor } | { kind: 'newer', cursor: TimelineCursor }
const ABOVE_BUFFER = 20

export function useTimeline<TItem extends TimelineCursor, TExtra = undefined>({
  key, filter, active, visible, onDatabaseReset, load, mergeExtra,
}: {
  key: string
  filter: string
  active: boolean
  visible: boolean
  onDatabaseReset: () => void
  load: (params: {
    cursor?: TimelineCursor
    direction?: 'older' | 'newer'
    month?: string
    limit?: number
  }) => Promise<TimelinePage<TItem, TExtra>>
  mergeExtra?: (newer: TExtra | undefined, older: TExtra | undefined) => TExtra | undefined
}) {
  const [anchor, setAnchor] = useState<{ month: string, seq: number } | null>(null)
  const [visibleDate, setVisibleDate] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(0)
  const end = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Map<number, HTMLElement>>(new Map())
  const prevHead = useRef<{ id: number, offsetTop: number } | null>(null)
  const prevFirstParam = useRef<PageParam | undefined>(undefined)
  const pendingAnchor = useRef<null | { kind: 'top' } | { kind: 'item', id: number }>(null)
  const anchorSeq = useRef(0)
  const lastConsumedSeq = useRef(0)

  useEffect(() => life.subscribe(change => {
    if (change === 'database') {
      setAnchor(null)
      onDatabaseReset()
      prevHead.current = null
      pendingAnchor.current = { kind: 'top' }
      scrollTop.current = 0
      if (scroll.current) scroll.current.scrollTop = 0
    }
  }), [onDatabaseReset])

  const [today, setToday] = useState(nowAtEight().slice(0, 10))
  useEffect(() => {
    if (!active) return
    const refresh = () => setToday(nowAtEight().slice(0, 10))
    refresh()
    const timer = setInterval(refresh, 30000)
    return () => clearInterval(timer)
  }, [active])

  const list = useInfiniteQuery({
    enabled: active,
    queryKey: [key, filter, anchor?.month ?? '', anchor?.seq ?? 0],
    initialPageParam: { kind: 'initial' } as PageParam,
    queryFn: async ({ pageParam }) => {
      if (pageParam.kind === 'older') {
        const res = await load({ cursor: pageParam.cursor, direction: 'older' })
        return { items: res.items, extra: res.extra, next: res.next, prev: undefined as TimelineCursor | undefined, anchorId: undefined as number | undefined }
      }
      if (pageParam.kind === 'newer') {
        const res = await load({ cursor: pageParam.cursor, direction: 'newer' })
        return { items: res.items, extra: res.extra, next: undefined as TimelineCursor | undefined, prev: res.prev, anchorId: undefined as number | undefined }
      }
      if (!anchor) {
        const res = await load({})
        return { items: res.items, extra: res.extra, next: res.next, prev: undefined as TimelineCursor | undefined, anchorId: undefined as number | undefined }
      }
      const older = await load({ month: anchor.month })
      const first = older.items[0]
      const newer = first
        ? await load({ cursor: first, direction: 'newer', limit: ABOVE_BUFFER })
        : { items: [] as TItem[], extra: undefined as TExtra | undefined, prev: undefined as TimelineCursor | undefined }
      return {
        items: [...newer.items, ...older.items],
        extra: mergeExtra ? mergeExtra(newer.extra, older.extra) : older.extra,
        next: older.next,
        prev: newer.prev,
        anchorId: first?.id,
      }
    },
    getNextPageParam: page => page.next ? { kind: 'older', cursor: page.next } as PageParam : undefined,
    getPreviousPageParam: page => page.prev ? { kind: 'newer', cursor: page.prev } as PageParam : undefined,
  })

  const {
    hasNextPage, hasPreviousPage, isFetchingNextPage, isFetchingPreviousPage,
    isError, fetchNextPage, fetchPreviousPage,
  } = list

  const items = useMemo(() => {
    const out: TItem[] = []
    for (const page of list.data?.pages ?? []) out.push(...page.items)
    return out
  }, [list.data])

  const groups = useMemo(() => {
    const map = new Map<string, TItem[]>()
    for (const item of items) {
      const day = item.occurred_at.slice(0, 10)
      if (!map.has(day)) map.set(day, [])
      map.get(day)!.push(item)
    }
    return [...map.entries()]
  }, [items])

  useEffect(() => {
    if (anchor && !list.isPending && !list.isError && !items.length) {
      pendingAnchor.current = { kind: 'top' }
      setAnchor(null)
    }
  }, [anchor, list.isPending, list.isError, items.length])

  const initialAnchorId = list.data?.pages.find(p => p.anchorId !== undefined)?.anchorId
  const firstParam = list.data?.pageParams[0] as PageParam | undefined

  const syncVisibleDate = useCallback(() => {
    const container = scroll.current
    if (!container || !items.length) return
    const topEdge = container.scrollTop + 4
    for (const item of items) {
      const el = itemRefs.current.get(item.id)
      if (!el) continue
      if (el.offsetTop + el.offsetHeight > topEdge) {
        const d = item.occurred_at.slice(0, 10)
        setVisibleDate(prev => prev === d ? prev : d)
        return
      }
    }
    const fallback = items[0].occurred_at.slice(0, 10)
    setVisibleDate(prev => prev === fallback ? prev : fallback)
  }, [items])

  useLayoutEffect(() => {
    const container = scroll.current
    if (!visible || !container) return
    if (anchor && anchor.seq !== lastConsumedSeq.current && initialAnchorId !== undefined) {
      lastConsumedSeq.current = anchor.seq
      pendingAnchor.current = { kind: 'item', id: initialAnchorId }
    }
    const prependedPage = firstParam !== prevFirstParam.current && firstParam?.kind === 'newer'
    if (pendingAnchor.current) {
      if (pendingAnchor.current.kind === 'top') {
        container.scrollTop = 0
        scrollTop.current = 0
        pendingAnchor.current = null
      } else {
        const target = itemRefs.current.get(pendingAnchor.current.id)
        if (target) {
          container.scrollTop = target.offsetTop
          scrollTop.current = target.offsetTop
          pendingAnchor.current = null
        }
      }
    } else if (prevHead.current && items[0] && items[0].id !== prevHead.current.id && (prependedPage || scrollTop.current > 0)) {
      const oldEl = itemRefs.current.get(prevHead.current.id)
      if (oldEl) {
        const delta = oldEl.offsetTop - prevHead.current.offsetTop
        if (delta > 0) {
          container.scrollTop += delta
          scrollTop.current = container.scrollTop
        }
      }
    } else {
      container.scrollTop = scrollTop.current
    }
    const head = items[0]
    prevHead.current = head ? { id: head.id, offsetTop: itemRefs.current.get(head.id)?.offsetTop ?? 0 } : null
    prevFirstParam.current = firstParam
    syncVisibleDate()
  }, [visible, items, anchor, initialAnchorId, firstParam, syncVisibleDate])

  useEffect(() => {
    if (!active || !hasNextPage || isFetchingNextPage || isError || !end.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void fetchNextPage()
    }, { root: scroll.current, rootMargin: '300px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [active, hasNextPage, isFetchingNextPage, isError, fetchNextPage, filter, anchor])

  const displayDate = visibleDate || groups[0]?.[0] || today

  function resetToTop() {
    setAnchor(null)
    prevHead.current = null
    pendingAnchor.current = { kind: 'top' }
    scrollTop.current = 0
    if (scroll.current) scroll.current.scrollTop = 0
  }

  function selectMonth(ym: string, isLatest: boolean) {
    prevHead.current = null
    if (isLatest) {
      scrollTop.current = 0
      if (anchor === null) {
        pendingAnchor.current = null
        if (scroll.current) scroll.current.scrollTop = 0
        syncVisibleDate()
      } else {
        pendingAnchor.current = { kind: 'top' }
        setAnchor(null)
      }
      return
    }
    setAnchor({ month: ym, seq: ++anchorSeq.current })
  }

  function onScroll(el: HTMLDivElement) {
    if (!visible) return
    scrollTop.current = el.scrollTop
    syncVisibleDate()
    if (el.scrollTop < 240 && hasPreviousPage && !isFetchingPreviousPage && !list.isFetchPreviousPageError) {
      void fetchPreviousPage()
    }
  }

  function setItemRef(id: number, el: HTMLElement | null) {
    if (el) itemRefs.current.set(id, el)
    else itemRefs.current.delete(id)
  }

  return { list, items, groups, today, displayDate, scroll, end, setItemRef, onScroll, resetToTop, selectMonth }
}
