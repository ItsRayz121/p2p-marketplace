import { useCallback, useRef } from 'react'

const STEPS = ['data-tight', 'data-tighter'] as const

/**
 * Keeps a row on one line at any width. The row's `data-fit-text` element is the one that may be cut short; while it
 * does not fit, the row gets `data-tight` and then `data-tighter`, and its other parts use those to switch to a
 * shorter form (`group-data-[tight]:…`). Text is only cut once both steps are used up.
 *
 * `content` is whatever the row prints: a change measures the row again, as does a change of its width.
 */
export function useFitLine<T extends HTMLElement>(content: string) {
  const stop = useRef<(() => void) | null>(null)
  return useCallback((row: T | null) => {
    stop.current?.()
    stop.current = null
    if (!row) return

    let live = true
    const fit = () => {
      const text = row.querySelector<HTMLElement>('[data-fit-text]')
      if (!live || !text) return
      STEPS.forEach((step) => row.removeAttribute(step))
      for (const step of STEPS) {
        if (text.scrollWidth <= text.clientWidth) return
        row.setAttribute(step, '')
      }
    }
    fit()
    // The web font is wider or narrower than the fallback it replaces.
    document.fonts?.ready.then(fit).catch(() => {})
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    observer?.observe(row)
    stop.current = () => { live = false; observer?.disconnect() }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `content` is the signal to measure again
  }, [content])
}
