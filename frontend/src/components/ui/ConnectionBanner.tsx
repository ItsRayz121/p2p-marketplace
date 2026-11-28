'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ServerOff, WifiOff } from 'lucide-react'
import { API_BASE } from '@/lib/api'
import {
  beginRetry, classifyReadiness, endRetry, getConnectionState, reportConnectionFailure, reportConnectionSuccess,
  subscribeConnection, type ConnectionState,
} from '@/lib/connectionStatus'

/**
 * Small banner for connection trouble while the app is already open. It never
 * reloads the page or replays a request, so the current screen and anything the
 * user has typed stay as they are.
 *
 *  - "Reconnecting…" only while a request is actually being retried (and only
 *    after a short delay, so the routine instant retry of a dead socket after the
 *    phone wakes up does not flash a banner).
 *  - A connection failure and a server failure get different wording.
 *  - Recovery is checked with an uncached request to the API's readiness check
 *    (/health/ready: server AND database), on a bounded backoff — never with
 *    navigator.onLine alone, and never with /health/ping, which touches no
 *    database and so cannot show that the app's data is reachable again. On
 *    recovery, screens showing an error refetch their own (safe, GET) reads.
 */
const SHOW_RETRY_AFTER_MS = 1_500
const PROBE_TIMEOUT_MS = 6_000
const PROBE_DELAYS_MS = [5_000, 10_000, 20_000, 40_000, 60_000]

export function ConnectionBanner() {
  const [state, setState] = useState<ConnectionState>(() => getConnectionState())
  const [shown, setShown] = useState<ConnectionState>('ok')
  const probing = useRef(false)
  const probeAttempt = useRef(0)

  useEffect(() => subscribeConnection(setState), [])

  // What is displayed follows the state, except a retry starting from a healthy
  // state waits SHOW_RETRY_AFTER_MS before it appears.
  useEffect(() => {
    if (state !== 'retrying') { setShown(state); return }
    if (shown !== 'ok') { setShown('retrying'); return }
    const t = setTimeout(() => setShown('retrying'), SHOW_RETRY_AFTER_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])

  const probe = useCallback(async () => {
    if (probing.current) return
    probing.current = true
    beginRetry()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
    try {
      const res = await fetch(`${API_BASE}/health/ready`, { cache: 'no-store', signal: controller.signal })
      // 404 = reachable, readiness unknown: clears only a connection problem.
      const result = classifyReadiness(res.status)
      if (result === 'server') reportConnectionFailure('server')
      else {
        if (result === 'ready') probeAttempt.current = 0
        reportConnectionSuccess(result)
      }
    } catch {
      reportConnectionFailure('offline')
    } finally {
      clearTimeout(timer)
      endRetry()
      probing.current = false
    }
  }, [])

  // While there is a problem: re-check on a bounded backoff while the page is
  // visible, and straight away when the device reports it is back online or the
  // app returns to the foreground.
  // (A probe in flight shows as 'retrying'; only a real recovery resets the backoff.)
  useEffect(() => {
    if (state === 'ok') { probeAttempt.current = 0; return }
    if (state === 'retrying') return
    const delay = PROBE_DELAYS_MS[Math.min(probeAttempt.current, PROBE_DELAYS_MS.length - 1)]
    const t = setTimeout(() => {
      if (document.hidden) return
      probeAttempt.current += 1
      void probe()
    }, delay)
    const now = () => { if (!document.hidden) { probeAttempt.current = 0; void probe() } }
    window.addEventListener('online', now)
    document.addEventListener('visibilitychange', now)
    return () => {
      clearTimeout(t)
      window.removeEventListener('online', now)
      document.removeEventListener('visibilitychange', now)
    }
  }, [state, probe])

  if (shown === 'ok') return null

  const copy = shown === 'retrying'
    ? { title: 'Reconnecting to RupChain', detail: null }
    : shown === 'server'
      ? { title: 'RupChain isn’t responding', detail: 'We’ll keep checking. This screen stays as it is.' }
      : { title: 'Can’t reach RupChain', detail: 'Check your internet connection. This screen stays as it is.' }

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[100] flex justify-center px-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-4">
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex w-full max-w-[26rem] items-center gap-3 rounded-xl sm:max-w-[30rem] border border-white/10 bg-brand-navy py-2.5 pl-3.5 pr-2.5 text-white shadow-[0_16px_40px_-16px_rgb(8_18_29/0.6)] animate-fade-in sm:w-auto sm:min-w-[20rem]"
      >
        {shown === 'retrying' ? (
          <span
            aria-hidden
            className="h-4 w-4 shrink-0 rounded-full border-2 border-white/25 border-t-brand-teal motion-safe:animate-spin"
          />
        ) : shown === 'server' ? (
          <ServerOff aria-hidden className="h-4 w-4 shrink-0 text-amber-300" strokeWidth={1.75} />
        ) : (
          <WifiOff aria-hidden className="h-4 w-4 shrink-0 text-amber-300" strokeWidth={1.75} />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-5">{copy.title}</span>
          {copy.detail && <span className="block text-xs leading-4 text-white/70">{copy.detail}</span>}
        </span>
        {shown !== 'retrying' && (
          <button
            type="button"
            onClick={() => { probeAttempt.current = 0; void probe() }}
            className="min-h-[36px] shrink-0 rounded-lg px-3 text-sm font-medium text-brand-teal transition-colors duration-150 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal"
          >
            Retry
          </button>
        )}
      </div>
    </div>
  )
}
