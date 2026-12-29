'use client'
import { useCallback, useEffect, useRef, useState } from 'react'

interface UsePollingReturn {
  isPolling: boolean
}

export function usePolling(
  fn: () => Promise<void>,
  intervalMs: number,
  enabled: boolean = true,
  // Optional: force an extra immediate fetch whenever these values change
  // (e.g. filters), on top of the mount fetch and the regular interval —
  // for callers whose fn identity changes for reasons other than a poll tick.
  refetchDeps: readonly unknown[] = [],
): UsePollingReturn {
  const [isPolling, setIsPolling] = useState(false)
  const runningRef = useRef(false)
  const fnRef = useRef(fn)
  const isFirstDepsRun = useRef(true)

  useEffect(() => {
    fnRef.current = fn
  }, [fn])

  const rerunRef = useRef(false)
  const run = useCallback(async (queue = false) => {
    if (runningRef.current) {
      // A filter changed while the previous list was still loading: that answer
      // is for the old filter, so fetch once more as soon as it lands.
      if (queue) rerunRef.current = true
      return
    }
    runningRef.current = true
    setIsPolling(true)
    try {
      do {
        rerunRef.current = false
        try {
          await fnRef.current()
        } catch (err) {
          if (!rerunRef.current) throw err
        }
      } while (rerunRef.current)
    } finally {
      runningRef.current = false
      setIsPolling(false)
    }
  }, [])

  useEffect(() => {
    if (!enabled) return

    let lastRun = Date.now()
    const tick = () => {
      lastRun = Date.now()
      void run()
    }
    tick()

    // A hidden tab (backgrounded, phone locked) has nobody looking at the data,
    // so skip the tick instead of spending requests and battery on it. When the
    // tab comes back, refresh right away if a tick was missed.
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      tick()
    }, intervalMs)
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRun >= intervalMs) tick()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [intervalMs, enabled, run])

  useEffect(() => {
    // The effect above already fetches once on mount; skip its first run so
    // this only fires for a genuine refetchDeps change afterward.
    if (isFirstDepsRun.current) {
      isFirstDepsRun.current = false
      return
    }
    if (!enabled) return
    void run(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetchDeps is caller-supplied and intentionally dynamic
  }, refetchDeps)

  return { isPolling }
}
