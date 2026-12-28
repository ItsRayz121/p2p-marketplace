'use client'
import { useEffect } from 'react'

/**
 * Admin screens show links that users sent in. The API now refuses anything but http(s), but rows
 * saved earlier may still hold a `javascript:` or `data:` link, so a click on one does nothing.
 */
export function UnsafeLinkGuard() {
  useEffect(() => {
    const stop = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (link && /^(javascript|data|vbscript):$/i.test(link.protocol)) { e.preventDefault(); e.stopPropagation() }
    }
    document.addEventListener('click', stop, true)
    document.addEventListener('auxclick', stop, true)
    return () => { document.removeEventListener('click', stop, true); document.removeEventListener('auxclick', stop, true) }
  }, [])
  return null
}
