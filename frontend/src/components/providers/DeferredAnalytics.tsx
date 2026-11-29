'use client'
import { useEffect } from 'react'

const FALLBACK_DELAY_MS = 3500
const INTERACTION_EVENTS = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const

/**
 * Loads gtag.js after the page is usable instead of during load. `gtag()` calls
 * (from the inline init snippet in the root layout) only queue onto
 * window.dataLayer, so nothing is lost while we wait: the library replays the
 * queue when it arrives. It loads on the first interaction, or a few seconds
 * after the load event, whichever comes first. `strategy="lazyOnload"` alone
 * still ran its ~180 KB inside the load window on slow phones.
 */
export function DeferredAnalytics({ gaId }: { gaId: string }) {
  useEffect(() => {
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const load = () => {
      if (done) return
      done = true
      cleanup()
      const s = document.createElement('script')
      s.src = `https://www.googletagmanager.com/gtag/js?id=${gaId}`
      s.async = true
      document.head.appendChild(s)
    }
    const startFallback = () => { timer = setTimeout(load, FALLBACK_DELAY_MS) }
    const cleanup = () => {
      for (const e of INTERACTION_EVENTS) window.removeEventListener(e, load)
      window.removeEventListener('load', startFallback)
      if (timer) clearTimeout(timer)
    }

    for (const e of INTERACTION_EVENTS) window.addEventListener(e, load, { once: true, passive: true })
    if (document.readyState === 'complete') startFallback()
    else window.addEventListener('load', startFallback, { once: true })

    return cleanup
  }, [gaId])

  return null
}
