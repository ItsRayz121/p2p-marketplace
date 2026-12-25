'use client'
import { useState, useCallback, useEffect } from 'react'
import { usePathname } from 'next/navigation'
import Navbar from '@/components/layout/Navbar'
import Footer from '@/components/layout/Footer'
import RateCredit from '@/components/layout/RateCredit'
import BottomNav from '@/components/layout/BottomNav'
import { usePolling } from '@/hooks/usePolling'
import { useMobileKeyboard } from '@/hooks/useMobileKeyboard'
import { marketplaceApi } from '@/lib/api'
import { useAuthStore } from '@/store/auth.store'
import { prefetchCommonScreens } from '@/lib/prefetch'
import { PushOptInBanner } from '@/components/ui/PushOptInBanner'
import { InstallAppBanner } from '@/components/ui/InstallAppBanner'
import { AnnouncementBanner } from '@/components/ui/AnnouncementBanner'
import { StartupLoader } from '@/components/ui/StartupLoader'

interface SiteConfig {
  site_notice?: string
  site_notice_type?: 'info' | 'warning' | 'danger'
}

function hashStr(s: string): string {
  let h = 0
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
  }
  return String(h)
}

const noticeColors: Record<string, string> = {
  info: 'bg-primary/10 text-primary border-primary/20',
  warning: 'bg-warning/10 text-warning border-warning/20',
  danger: 'bg-danger/10 text-danger border-danger/20',
}

export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  const { isLoading: storeLoading, user: storeUser, accessToken } = useAuthStore()
  // The auth store starts from the user cached in this browser, which the server cannot know. Using it on the
  // first pass made the server's loading screen and the browser's page disagree, so React discarded the server
  // markup and logged a hydration error. The first pass now matches the server; the cached state applies right after.
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => { setHydrated(true) }, [])
  const authLoading = hydrated ? storeLoading : true
  const user = hydrated ? storeUser : null
  const [config, setConfig] = useState<SiteConfig>({})
  const [dismissed, setDismissed] = useState(false)
  const pathname = usePathname()
  // The marketing footer only belongs on the Home tab. On every other app surface
  // (USDT, Gas, CTM, Messages, trade rooms, ...) the content is the end of the
  // page, on mobile AND desktop.
  const isHomeTab = pathname === '/dashboard' || pathname === '/'
  // Open chat rooms (trader thread, channel, support) are a fixed-height app screen:
  // navbar on top, composer glued to the bottom nav, only the message list scrolls.
  const isChatRoom = !!pathname && pathname.startsWith('/messages/')

  // Chat rooms only: have Android Chrome shrink the layout viewport (and so h-dvh)
  // when the keyboard opens, so the composer rides above it. Scoped here (not in
  // the global viewport export) so forms and pages elsewhere keep default behaviour.
  useEffect(() => {
    if (!isChatRoom) return
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
    if (!meta) return
    const original = meta.content
    if (!/interactive-widget/.test(original)) meta.content = `${original}, interactive-widget=resizes-content`
    return () => { meta.content = original }
  }, [isChatRoom])

  // While typing in a chat, only the chat is on screen: its header, the messages and the composer,
  // sized to the space above the keyboard. The navbar, banners and bottom tabs come back when it closes.
  const keyboard = useMobileKeyboard(isChatRoom)
  const chrome = keyboard ? 'hidden' : 'contents'

  const fetchConfig = useCallback(async () => {
    try {
      const data = await marketplaceApi.getConfig()
      setConfig(data as SiteConfig)
    } catch {
      // silently fail
    }
  }, [])

  usePolling(fetchConfig, 5 * 60_000, true)

  const notice = config.site_notice
  const noticeType = config.site_notice_type ?? 'info'
  const noticeHash = notice ? hashStr(notice) : ''

  // Two-tier dismissal: danger notices re-appear next session (urgent), info /
  // warning notices stay dismissed for 7 days via localStorage so daily users
  // don't see the same banner every tab open.
  useEffect(() => {
    if (!noticeHash) return
    const sessKey = `notice_dismissed_${noticeHash}`
    if (sessionStorage.getItem(sessKey) === '1') { setDismissed(true); return }
    if (noticeType !== 'danger') {
      try {
        const raw = localStorage.getItem(sessKey)
        if (raw) {
          const expiresAt = Number(raw)
          if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
            setDismissed(true)
            return
          }
          localStorage.removeItem(sessKey)
        }
      } catch { /* ignore quota errors */ }
    }
    setDismissed(false)
  }, [noticeHash, noticeType])

  const handleDismiss = () => {
    if (noticeHash) {
      const key = `notice_dismissed_${noticeHash}`
      sessionStorage.setItem(key, '1')
      if (noticeType !== 'danger') {
        try {
          const sevenDays = Date.now() + 7 * 24 * 3600_000
          localStorage.setItem(key, String(sevenDays))
        } catch { /* ignore */ }
      }
    }
    setDismissed(true)
  }

  // Once we hold a live session, quietly warm the screens people open next.
  useEffect(() => {
    if (user && accessToken) prefetchCommonScreens(user.id)
  }, [user, accessToken])

  const showNotice = notice && !dismissed

  return (
    <div
      className={keyboard
        ? 'fixed inset-x-0 flex flex-col overflow-hidden bg-canvas pt-[env(safe-area-inset-top)]'
        : isChatRoom ? 'flex flex-col h-dvh overflow-hidden' : 'flex flex-col min-h-screen'}
      style={keyboard ?? undefined}
    >
      <div className={chrome}>
      <Navbar />

      {showNotice && (
        <div className={`border-b px-4 py-2 flex items-center justify-between gap-4 text-sm ${noticeColors[noticeType] ?? noticeColors.info}`}>
          <p className="flex-1 text-center">{notice}</p>
          <button
            onClick={handleDismiss}
            aria-label="Dismiss notice"
            className="flex-shrink-0 p-1 rounded hover:opacity-70 transition-opacity"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {user?.tradingHold && (
        <div className="border-b border-danger/20 bg-danger/10 text-danger px-4 py-2 text-sm text-center">
          <strong>Trading hold:</strong> you cannot post ads or start trades right now.
          {user.tradingHoldReason ? ` Reason: ${user.tradingHoldReason}.` : ''} Answer your open dispute in Messages or contact support to have it lifted.
        </div>
      )}

      {user && <AnnouncementBanner />}
      </div>

      {/* Hold page content until auth hydration finishes to avoid unauthenticated
          API calls racing with the refresh cycle in Providers.tsx */}
      {/* pb reserves space for the mobile BottomNav (FAB clears 64-80px) plus
          the device safe-area inset (home indicator / gesture bar), so content
          is never hidden behind the nav on notched phones or in Telegram.
          individual pages no longer need to add it themselves. */}
      <main className={keyboard
        ? 'flex flex-col flex-1 min-h-0 overflow-hidden'
        : isChatRoom
        // Chat rooms: <main> is itself a flex column so the page below fills it with
        // flex-1 (no percentage-height lookups). pb = BottomNav's exact height:
        // h-16 (4rem) + 1px top border + its max(1rem, safe-area) bottom padding.
        ? 'flex flex-col flex-1 min-h-0 overflow-hidden pb-[calc(4rem+1px+max(1rem,env(safe-area-inset-bottom)))] lg:pb-0'
        : 'flex-1 overflow-x-clip pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-0'}>
        {authLoading ? <StartupLoader /> : children}
        {/* USD/PKR source credit. Not in chat rooms (full-height flex column); on the
            mobile Home tab the Footer below already carries it. */}
        {!authLoading && !isChatRoom && <RateCredit className={isHomeTab ? 'hidden lg:block' : ''} />}
      </main>

      {/* Dashboard is the mobile Home tab; on desktop only the landing page has a footer. */}
      {isHomeTab && <div className="lg:hidden"><Footer /></div>}
      <div className={chrome}>
        <BottomNav />
        {user && <PushOptInBanner />}
        <InstallAppBanner />
      </div>
    </div>
  )
}
