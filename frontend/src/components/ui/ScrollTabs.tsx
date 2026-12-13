'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Wrapper for a tab bar that may not fit on a phone. The row scrolls on its own
 * (never the page), the active tab is scrolled into view, and a soft fade marks
 * the side that has more tabs.
 */
export function ScrollTabs({ children, className, activeKey }: { children: ReactNode; className?: string; activeKey?: string | number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [fade, setFade] = useState({ l: false, r: false })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setFade({ l: el.scrollLeft > 2, r: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 })
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => { el.removeEventListener('scroll', update); ro.disconnect() }
  }, [])

  useEffect(() => {
    const el = ref.current
    const active = el?.querySelector<HTMLElement>('[aria-selected="true"],[aria-current="page"],[data-active="true"]')
    if (el && active) {
      const left = active.offsetLeft - el.clientWidth / 2 + active.clientWidth / 2
      el.scrollTo({ left: Math.max(0, left) })
    }
  }, [activeKey])

  return (
    <div className={cn('relative min-w-0', className)}>
      <div ref={ref} className="no-scrollbar flex min-w-0 overflow-x-auto overscroll-x-contain">
        {children}
      </div>
      <span aria-hidden className={cn('pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-canvas to-transparent transition-opacity', fade.l ? 'opacity-100' : 'opacity-0')} />
      <span aria-hidden className={cn('pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-canvas to-transparent transition-opacity', fade.r ? 'opacity-100' : 'opacity-0')} />
    </div>
  )
}
