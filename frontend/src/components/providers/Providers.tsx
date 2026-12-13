'use client'
import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import * as ToastPrimitive from '@radix-ui/react-toast'
import { authApi, miniAppAuthenticate, isNetworkError, beginSessionRestore, endSessionRestore } from '@/lib/api'
import { useAuthStore, hasCachedUser } from '@/store/auth.store'
import { hasAuthHint } from '@/lib/authCookie'
import { initPostHog, identifyUser } from '@/lib/analytics'
import { isTelegramMiniApp, isStaffRole } from '@/lib/telegram'
import { initConnectionWarmup } from '@/lib/connectionWarmup'
import { ensureServiceWorker } from '@/lib/installApp'
import { installKeepFocusVisible } from '@/lib/keepFocusVisible'
import { TotpPrompt } from '@/components/providers/TotpPrompt'
import { ConnectionBanner } from '@/components/ui/ConnectionBanner'

interface ProvidersProps {
  children: React.ReactNode
}

// Public / guest routes that must NEVER render their signup-or-marketing UI
// inside Telegram — the bot often advertises the bare root URL, so "/" is
// guarded too. Matched by exact "/" or prefix for the rest. Telegram users are
// bounced to the "/mini-app" auth bridge instead (Rule #5). This runs
// client-side because the launch hash that proves "we're in Telegram" never
// reaches the Vercel edge middleware.
const TELEGRAM_REDIRECT_PREFIXES = [
  '/login',
  '/register',
  '/forgot-password',
  '/verify-email',
  '/r/',
  '/invite',
  '/join',
]

function isGuardedPublicPath(pathname: string): boolean {
  if (pathname === '/') return true
  return TELEGRAM_REDIRECT_PREFIXES.some((p) => pathname === p || pathname.startsWith(p))
}

export default function Providers({ children }: ProvidersProps) {
  const router = useRouter()
  const pathname = usePathname()
  const setAccessToken = useAuthStore((s) => s.setAccessToken)
  const setUser = useAuthStore((s) => s.setUser)
  const setCsrfToken = useAuthStore((s) => s.setCsrfToken)
  const setLoading = useAuthStore((s) => s.setLoading)

  // Open the session-restore gate before any child effect can fire a token-less
  // request (see lib/api.ts). Render-time on purpose: effects run child-first.
  // Idempotent, and init() below always closes it.
  const gateOpened = useRef(false)
  if (typeof window !== 'undefined' && !gateOpened.current) {
    gateOpened.current = true
    const s = useAuthStore.getState()
    if (!s.accessToken && (hasCachedUser() || hasAuthHint() || isTelegramMiniApp())) beginSessionRestore()
  }
  const clearAuth = useAuthStore((s) => s.clearAuth)

  // ── Telegram staff landing ──
  // A Telegram-linked admin whose Mini App opens straight on the user dashboard (an old bot button, a
  // pinned menu URL) lands in the admin panel instead. Only the first screen of a session is redirected,
  // so an admin can still go to /dashboard on purpose afterwards.
  const authedUser = useAuthStore((s) => s.user)
  useEffect(() => {
    if (!authedUser || !isTelegramMiniApp()) return
    try {
      if (sessionStorage.getItem('tg_landed')) return
      sessionStorage.setItem('tg_landed', '1')
    } catch { return }
    if (isStaffRole(authedUser.role) && pathname === '/dashboard') router.replace('/admin')
  }, [authedUser, pathname, router])

  // ── Telegram route guard ──
  // Bounce guarded public routes to the auth bridge. Skips "/mini-app" itself.
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (!isTelegramMiniApp()) return
    if (pathname === '/mini-app') return
    if (isGuardedPublicPath(pathname)) {
      router.replace('/mini-app')
    }
  }, [pathname, router])

  // Replace connections the carrier reaped while we were backgrounded, BEFORE the
  // page's real reads go out — see lib/connectionWarmup.
  useEffect(() => initConnectionWarmup(), [])

  // Register the service worker on EVERY route, public ones included: push
  // subscriptions are bound to it, and it is what replaces the browser's
  // connection-error screen with our static recovery page (see public/sw.js —
  // it never caches application documents).
  useEffect(() => { void ensureServiceWorker() }, [])

  // Keep the focused field above the on-screen keyboard (iOS and WebViews).
  useEffect(() => installKeepFocusVisible(), [])

  useEffect(() => {
    initPostHog()

    async function init() {
      // First thing after hydration: show the cached signed-in shell (see auth.store.ts).
      useAuthStore.getState().applyCachedUser()
      // Only force the spinner on a genuinely cold load (see auth.store.ts) —
      // when a cached snapshot already rendered the shell, this reconciliation
      // must run silently in the background. Setting loading=true here
      // unconditionally would re-introduce the exact blank-spinner flash the
      // cache exists to remove, on every single app open.
      const hadCachedUser = useAuthStore.getState().user !== null
      if (!hadCachedUser) setLoading(true)
      // CSRF doesn't depend on the session, so fetch it in PARALLEL with the
      // refresh→me auth chain instead of after it — removes one sequential
      // round-trip from the cold-start critical path (noticeable on mobile).
      // A browser with no session (no cached user, no hint cookie) has nothing to restore.
      const isGuest = !isTelegramMiniApp() && !hadCachedUser && !hasAuthHint()
      const csrfPromise = authApi.getCsrf()
        .then((csrfData) => setCsrfToken(csrfData.token))
        .catch(() => { /* non-fatal */ })
      try {
        if (isTelegramMiniApp()) {
          // Inside Telegram the cross-site refresh cookie is blocked — bootstrap
          // (and silently re-issue) the session from the launch-hash initData.
          // This covers reloads on deep routes, not just the bridge.
          try { sessionStorage.removeItem('tg_auth_error') } catch { /* ignore */ }
          const data = await miniAppAuthenticate()
          setAccessToken(data.accessToken)
          endSessionRestore() // requests held by the restore gate can go now (lib/api.ts)
          setUser(data.user)
          identifyUser(data.user.id, { email: data.user.email, role: data.user.role, kycLevel: data.user.kycLevel })
        } else if (isGuest) {
          // Never signed in on this browser (or the 7-day hint lapsed with the refresh
          // token): skip the refresh call. It could only 401, which logged a console
          // error and cost a round-trip on every logged-out visit. Protected routes
          // already treat a missing hint as signed out (middleware.ts).
        } else {
          const refreshData = await authApi.refresh()
          setAccessToken(refreshData.accessToken)
          endSessionRestore() // requests held by the restore gate can go now (lib/api.ts)
          const user = await authApi.me()
          setUser(user)
          identifyUser(user.id, { email: user.email, role: user.role, kycLevel: user.kycLevel })
        }
      } catch (err) {
        // Stash the real failure reason so the Mini App bridge can show it
        // (e.g. NO_INITDATA vs HTTP_401 vs NETWORK) — invaluable for diagnosing
        // sign-in problems we can't reproduce off-device.
        if (isTelegramMiniApp()) {
          try { sessionStorage.setItem('tg_auth_error', err instanceof Error ? err.message : 'unknown') } catch { /* ignore */ }
        }
        // A transport failure means we never learned whether the session is valid —
        // the refresh cookie is still sitting on the device. Clearing auth here would
        // show a spurious "logged out" to someone whose only problem is a sleeping
        // radio, and would drop the hint cookie the middleware uses to keep them on
        // their page. Leave the session alone; the next request re-auths cleanly.
        if (!isNetworkError(err)) {
          // Not logged in — drop any stale hint cookie so the middleware
          // doesn't keep us on /dashboard with an expired backend session.
          clearAuth()
          // A warm reopen may have already rendered a signed-in page straight
          // from the cached snapshot (see auth.store.ts) before this
          // reconciliation found the session actually dead — the user would
          // otherwise be left staring at a real page with a suddenly-null
          // user instead of being sent to sign in again. Telegram is exempt:
          // the /mini-app bridge already renders its own "couldn't sign you
          // in" state once isLoading clears with no user (see that page).
          if (hadCachedUser && !isTelegramMiniApp() && pathname !== '/login') {
            router.replace('/login')
          }
        }
      }

      // Ensure CSRF has settled (it ran alongside auth) before we clear loading.
      // Guests skip the wait: they only browse (GET), and any unsafe request
      // fetches the token on demand (apiRequest), so the page shows one round-trip sooner.
      endSessionRestore() // every exit path, including a failed or skipped restore
      if (!isGuest) await csrfPromise
      setLoading(false)
    }

    init()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <ToastPrimitive.Provider swipeDirection="right">
      {children}
      <TotpPrompt />
      <ConnectionBanner />
    </ToastPrimitive.Provider>
  )
}
