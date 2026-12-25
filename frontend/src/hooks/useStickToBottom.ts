'use client'
import { useEffect, type RefObject } from 'react'

/**
 * Keeps a chat list on its latest message when the list itself changes height (keyboard opening,
 * composer growing). Someone who has scrolled up to read history is left where they are.
 * `ready` flips once the list is mounted, for screens that show a loader first.
 */
export function useStickToBottom(ref: RefObject<HTMLElement | null>, ready: boolean) {
  useEffect(() => {
    const el = ref.current
    if (!ready || !el || typeof ResizeObserver === 'undefined') return
    let height = el.clientHeight
    let atBottom = true
    const onScroll = () => {
      // A height change can move the scroll position by itself; only a real scroll counts.
      if (el.clientHeight === height) atBottom = el.scrollHeight - el.scrollTop - height < 80
    }
    onScroll()
    const observer = new ResizeObserver(() => {
      height = el.clientHeight
      if (atBottom) el.scrollTop = el.scrollHeight
    })
    observer.observe(el)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', onScroll)
    }
  }, [ref, ready])
}
