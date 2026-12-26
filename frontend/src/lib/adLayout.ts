import { useSyncExternalStore } from 'react'

// Which ad card the viewer sees in the token and USDT markets. Kept in this browser only: it changes the look,
// never the data or what a button does. Bump the version in the key if a stored value ever changes meaning.
export type AdLayout = 'hybrid' | 'legacy'

export const AD_LAYOUT_KEY = 'rupchain-ad-layout-v1'

const listeners = new Set<() => void>()
/** The choice made in this tab when the browser refuses to store it (private mode, blocked cookies). */
let unsaved: AdLayout | null = null

function read(): AdLayout {
  if (unsaved) return unsaved
  try { return localStorage.getItem(AD_LAYOUT_KEY) === 'legacy' ? 'legacy' : 'hybrid' } catch { return 'hybrid' }
}

export function setAdLayout(next: AdLayout) {
  try {
    localStorage.setItem(AD_LAYOUT_KEY, next)
    unsaved = null
  } catch { unsaved = next }
  listeners.forEach((l) => l())
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => { if (e.key === AD_LAYOUT_KEY || e.key === null) onChange() }
  listeners.add(onChange)
  window.addEventListener('storage', onStorage)
  return () => { listeners.delete(onChange); window.removeEventListener('storage', onStorage) }
}

/** The server always draws the hybrid card. */
export const useAdLayout = (): AdLayout => useSyncExternalStore(subscribe, read, () => 'hybrid')
