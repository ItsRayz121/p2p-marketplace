'use client'
import { useState, useEffect, useCallback, useMemo, Fragment } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useAuth } from '@/hooks/useAuth'
import { usePolling } from '@/hooks/usePolling'
import { notificationsApi, airdropApi } from '@/lib/api'
import { dedupe, userKey } from '@/lib/swrCache'
import { messagingApi, type InboxSummary } from '@/lib/messaging'
import { cn } from '@/lib/utils'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { ThemeToggle } from '@/components/ui/ThemeToggle'
import {
  ArrowLeftRight,
  Coins,
  Sparkles,
  Fuel,
  Trophy,
  LayoutGrid,
  Bell,
  ShieldCheck,
  ClipboardList,
  Wallet,
  Tag,
  Settings,
  Gift,
  LogOut,
  ChevronDown,
  Heart,
  HelpCircle,
  Users,
  MessageSquare,
  LineChart,
} from 'lucide-react'

// ─── Nav items ────────────────────────────────────────────────────────────────

const NAV_ITEMS: { href: string; Icon: React.ElementType; label: string; shortLabel?: string }[] = [
  { href: '/marketplace', Icon: ArrowLeftRight, label: 'USDT Marketplace', shortLabel: 'Market' },
  { href: '/ctm',         Icon: Coins,          label: 'Community Tokens', shortLabel: 'Tokens' },
  { href: '/gas',         Icon: Fuel,           label: 'Crypto Gas Fees',  shortLabel: 'Gas'    },
  { href: '/dashboard',   Icon: LayoutGrid,     label: 'Dashboard'                              },
]

// Grouped by usage & mental model: Home → Trading → Social → Account → Support.
// A divider is rendered whenever `group` changes (see render below).
const DROPDOWN_ITEMS: { href: string; Icon: React.ElementType; label: string; iconCls: string; bgCls: string; group: string }[] = [
  // Home
  { href: '/dashboard',   Icon: LayoutGrid,        label: 'Dashboard',        iconCls: 'text-blue-500',    bgCls: 'bg-blue-500/10',   group: 'home'    },
  // Trading — highest-frequency daily actions
  { href: '/wallet',      Icon: Wallet,            label: 'Wallet & Payment Methods', iconCls: 'text-violet-500',  bgCls: 'bg-violet-500/10', group: 'trading' },
  { href: '/orders',      Icon: ClipboardList,     label: 'My Trades',        iconCls: 'text-emerald-500', bgCls: 'bg-emerald-500/10',group: 'trading' },
  { href: '/my-ads',      Icon: Tag,               label: 'My Ads',           iconCls: 'text-cyan-500',    bgCls: 'bg-cyan-500/10',   group: 'trading' },
  // Growth & Social
  // Airdrop tab intentionally hidden — points accrue silently in the background
  // (see backend `airdrop_accrual_enabled`). Restore this line when the airdrop
  // is revealed and `airdrop_enabled` is flipped ON.
  { href: '/referral',    Icon: Gift,              label: 'Referral',         iconCls: 'text-pink-500',    bgCls: 'bg-pink-500/10',   group: 'social'  },
  { href: '/leaderboard', Icon: Trophy,            label: 'Leaderboard',      iconCls: 'text-yellow-500',  bgCls: 'bg-yellow-500/10', group: 'social'  },
  { href: '/markets',     Icon: LineChart,         label: 'Markets',          iconCls: 'text-indigo-500',  bgCls: 'bg-indigo-500/10', group: 'social'  },
  // Account — set-and-forget
  { href: '/kyc',         Icon: ShieldCheck,       label: 'KYC Verification', iconCls: 'text-amber-500',   bgCls: 'bg-amber-500/10',  group: 'account' },
  { href: '/settings',    Icon: Settings,          label: 'Settings',         iconCls: 'text-slate-500',   bgCls: 'bg-slate-400/10',  group: 'account' },
]

// Low-frequency destinations shown as one compact row at the foot of the dropdown (instead of
// three full-width rows) — still one tap away, but the menu stays short.
const QUICK_LINKS: { href: string; Icon: React.ElementType; label: string; iconCls: string }[] = [
  { href: '/favorites', Icon: Heart,      label: 'Favorites', iconCls: 'text-red-500' },
  { href: '/help',      Icon: HelpCircle, label: 'Help',      iconCls: 'text-sky-500' },
  { href: '/community', Icon: Users,      label: 'Community', iconCls: 'text-teal-500' },
]

// ─── Component ────────────────────────────────────────────────────────────────

export default function Navbar() {
  const { user: authUser, logout } = useAuth()
  // The auth store starts from the user cached in this browser, which the server cannot know. Rendering it
  // on the very first pass made server and browser disagree (header with a bell vs. with a Login link), so
  // React threw the server markup away and logged a hydration error. The first pass now matches the server
  // and the signed-in header appears right after.
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => { setHydrated(true) }, [])
  const user = hydrated ? authUser : null
  const pathname = usePathname()
  const [unreadCount, setUnreadCount] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [msgSummary, setMsgSummary] = useState<InboxSummary | null>(null)

  const fetchUnread = useCallback(async () => {
    if (!user) return
    try {
      const res = await notificationsApi.getUnreadCount()
      setUnreadCount(res.count)
    } catch {
      // silently fail
    }
  }, [user])

  usePolling(fetchUnread, 60_000, !!user)

  // Messaging inbox summary — reveals the dropdown item once the flag is ON and
  // drives its unread/active-trade badge. Silent-fails; feature stays hidden.
  const fetchMsgSummary = useCallback(async () => {
    if (!user) return
    try {
      setMsgSummary(await dedupe(userKey(user.id, 'msg-summary'), 5_000, () => messagingApi.getSummary()))
    } catch {
      // silently fail — item stays hidden
    }
  }, [user])

  usePolling(fetchMsgSummary, 60_000, !!user)

  // Airdrop tab: shown only when the server says it is live for THIS user (globally ON, or
  // an allowlisted test account). Silent-fails; the tab stays hidden.
  const [airdropOn, setAirdropOn] = useState(false)
  useEffect(() => {
    if (!user) { setAirdropOn(false); return }
    airdropApi.getStatus().then((st) => setAirdropOn(!!st.enabled)).catch(() => setAirdropOn(false))
  }, [user])

  // Insert "Messaging" into the Trading group when the feature is enabled. Its
  // badge shows active-trade count first (the merchant work-queue signal), else
  // unread threads.
  const dropdownItems = useMemo(() => {
    const items = DROPDOWN_ITEMS.map((it) => ({ ...it, badge: 0 }))
    if (airdropOn) {
      const ri = items.findIndex((it) => it.href === '/referral')
      const airdrop = { href: '/points', Icon: Sparkles, label: 'Points & Tasks', iconCls: 'text-fuchsia-500', bgCls: 'bg-fuchsia-500/10', group: 'social', badge: 0 }
      items.splice(ri >= 0 ? ri + 1 : items.length, 0, airdrop)
    }
    if (!msgSummary?.enabled) return items
    const badge = msgSummary.activeTrades || msgSummary.unreadThreads || 0
    const idx = items.findIndex((it) => it.href === '/my-ads')
    const messaging = { href: '/messages', Icon: MessageSquare, label: 'Messaging', iconCls: 'text-indigo-500', bgCls: 'bg-indigo-500/10', group: 'trading', badge }
    if (idx >= 0) items.splice(idx + 1, 0, messaging)
    else items.push(messaging)
    return items
  }, [msgSummary, airdropOn])

  const kycBadge =
    user?.kycStatus === 'approved' && user?.kycLevel === 'enhanced'
      ? { label: 'Level 2', cls: 'text-warning bg-warning/10' }
      : user?.kycStatus === 'approved' && user?.kycLevel === 'basic'
      ? { label: 'Level 1', cls: 'text-blue-700 dark:text-blue-300 bg-primary/10' }
      : user?.kycStatus === 'pending'
      ? { label: 'Pending', cls: 'text-warning bg-warning/10' }
      : null

  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname.startsWith(href)

  return (
    <header className="sticky top-0 z-30 bg-surface border-b border-border pt-[env(safe-area-inset-top)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between">

          {/* Logo */}
          <Link href="/" className="flex items-center gap-2 flex-shrink-0">
            <BrandLogo size={40} className="w-10 h-10" priority />
            <span className="hidden sm:block font-black text-xl text-text-primary tracking-normal leading-none">
              RupChain
            </span>
          </Link>

          {/* Center nav — md+ */}
          <nav className="hidden md:flex items-center gap-0.5">
            {NAV_ITEMS.map(({ href, Icon, label, shortLabel }) => {
              const active = isActive(href)
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    'flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors',
                    active
                      ? 'text-blue-700 dark:text-blue-300 bg-primary/10'
                      : 'text-text-secondary hover:text-text-primary hover:bg-surface-alt',
                  )}
                >
                  <Icon className="w-4 h-4 flex-shrink-0" aria-hidden />
                  <span className="lg:hidden">{shortLabel ?? label}</span>
                  <span className="hidden lg:inline">{label}</span>
                </Link>
              )
            })}
          </nav>

          {/* Right actions */}
          <div className="flex items-center gap-1">
            {/* Theme toggle — visible to all users */}
            <ThemeToggle />

            {!user ? (
              <>
                <Link
                  href="/login"
                  className="hidden sm:inline-flex items-center px-3 py-1.5 text-sm font-medium text-text-secondary hover:text-text-primary transition-colors"
                >
                  Login
                </Link>
                <Link
                  href="/register"
                  className="inline-flex items-center px-4 py-1.5 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors"
                >
                  Register
                </Link>
              </>
            ) : (
              <>
                {/* Notification bell */}
                <Link
                  href="/notifications"
                  className="relative p-2 text-text-secondary hover:text-text-primary hover:bg-surface-alt rounded-lg transition-colors"
                  aria-label="Notifications"
                >
                  <Bell className="w-5 h-5" aria-hidden />
                  {unreadCount > 0 && (
                    <span className="absolute top-1 right-1 min-w-[18px] h-[18px] bg-danger text-white text-[10px] font-bold rounded-full flex items-center justify-center px-1">
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </Link>

                {/* Avatar dropdown */}
                <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
                  <DropdownMenu.Trigger asChild>
                    <button
                      className={cn(
                        'flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-lg border border-border hover:bg-surface-alt transition-colors',
                        menuOpen && 'bg-surface-alt',
                      )}
                    >
                      <UserAvatar
                        name={user.fullName || user.username || user.email}
                        avatarUrl={user.avatarUrl}
                        size="sm"
                      />
                      <span className="hidden sm:block text-sm font-medium text-text-primary max-w-[120px] truncate">
                        {user.fullName || user.username || user.email}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-text-muted hidden sm:block" aria-hidden />
                    </button>
                  </DropdownMenu.Trigger>

                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      align="end"
                      sideOffset={8}
                      className="z-50 w-56 bg-surface rounded-xl border border-border shadow-card-lg py-1 animate-fade-in"
                    >
                      {/* User info header */}
                      <div className="px-3 py-2 border-b border-border">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-text-primary truncate">
                            {user.fullName || user.username || 'No username'}
                          </p>
                          {kycBadge && (
                            <span className={cn('shrink-0 inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none', kycBadge.cls)}>
                              <ShieldCheck className="w-2.5 h-2.5" aria-hidden />
                              {kycBadge.label}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-text-muted truncate mt-0.5">{user.email}</p>
                      </div>

                      {dropdownItems.map(({ href, Icon, label, iconCls, bgCls, group, badge }, i) => (
                        <Fragment key={href}>
                          {i > 0 && group !== dropdownItems[i - 1].group && (
                            <DropdownMenu.Separator className="my-0.5 h-px bg-border" />
                          )}
                          <DropdownMenu.Item asChild>
                            <Link href={href} className={dropdownItemCls}>
                              <span className={cn('flex items-center justify-center w-6 h-6 rounded-md flex-shrink-0', bgCls)}>
                                <Icon className={cn('w-3.5 h-3.5', iconCls)} aria-hidden />
                              </span>
                              {label}
                              {badge > 0 && (
                                <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-white text-[10px] font-bold">
                                  {badge > 99 ? '99+' : badge}
                                </span>
                              )}
                            </Link>
                          </DropdownMenu.Item>
                        </Fragment>
                      ))}

                      <DropdownMenu.Separator className="my-0.5 h-px bg-border" />

                      <div className="grid grid-cols-3 gap-0.5 px-1 py-0.5" role="group" aria-label="Quick links">
                        {QUICK_LINKS.map(({ href, Icon, label, iconCls }) => (
                          <DropdownMenu.Item key={href} asChild>
                            <Link href={href} className="flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium text-text-secondary hover:bg-surface-alt hover:text-text-primary cursor-pointer outline-none focus:bg-surface-alt transition-colors">
                              <Icon className={cn('w-4 h-4', iconCls)} aria-hidden />
                              {label}
                            </Link>
                          </DropdownMenu.Item>
                        ))}
                      </div>

                      <DropdownMenu.Separator className="my-0.5 h-px bg-border" />

                      <DropdownMenu.Item
                        onSelect={() => logout()}
                        className={cn(dropdownItemCls, 'text-danger focus:text-danger focus:bg-danger/10')}
                      >
                        <span className="flex items-center justify-center w-6 h-6 rounded-md flex-shrink-0 bg-red-500/10">
                          <LogOut className="w-3.5 h-3.5 text-red-500" aria-hidden />
                        </span>
                        Logout
                      </DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}

const dropdownItemCls =
  'flex items-center gap-2.5 px-3 py-1.5 text-sm text-text-primary hover:bg-surface-alt rounded-lg mx-1 cursor-pointer outline-none focus:bg-surface-alt transition-colors'
