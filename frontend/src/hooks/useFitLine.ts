import { useCallback, useRef } from 'react'

const STEPS = ['data-tight', 'data-tighter'] as const
const LAST_RESORT = ['data-crowded', 'data-overcrowded'] as const

/** True when the text is cut, even by part of a pixel: `scrollWidth` is rounded, but the browser still draws "…". */
function isCut(text: HTMLElement) {
  if (text.scrollWidth > text.clientWidth) return true
  const range = document.createRange()
  range.selectNodeContents(text)
  // jsdom has no Range layout.
  return !!range.getBoundingClientRect && range.getBoundingClientRect().width > text.getBoundingClientRect().width + 0.01
}

/**
 * Keeps a row on one line at any width. The row's `data-fit-text` element is the one that may be cut short; while it
 * does not fit, the row gets `data-tight` and then `data-tighter`, and its other parts use those to switch to a
 * shorter form (`group-data-[tight]:…`). Text is only cut once both steps are used up. With enlarged phone text even
 * that can leave no room for it, so below about two letters the row also gets `data-crowded`, then `data-overcrowded`.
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
      for (const step of [...STEPS, ...LAST_RESORT]) row.removeAttribute(step)
      for (const step of STEPS) {
        if (!isCut(text)) return
        row.setAttribute(step, '')
      }
      const least = 2 * parseFloat(getComputedStyle(text).fontSize)
      for (const step of LAST_RESORT) {
        if (!isCut(text) || text.clientWidth >= least) return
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
