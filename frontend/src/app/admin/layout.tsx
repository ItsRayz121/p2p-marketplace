'use client'
import { useEffect, useState, useCallback, useRef } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import Link from 'next/link'
import { useAuthStore } from '@/store/auth.store'
import { authApi, adminApi, type AdminNotif, type AdminNotifGroup } from '@/lib/api'
import { GROUP_COLOR, GROUP_LABEL, PREFS_CHANGED_EVENT, groupOf, playNotifChime, resolveNotifHref } from '@/lib/adminNotifications'
import { cn } from '@/lib/utils'
import { ADMIN_ROUTES, PAYMENT_ORDERS_ROUTE } from '@/lib/adminRoutes'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { StartupLoader } from '@/components/ui/StartupLoader'
import CommandPalette, { type PaletteCommand } from './CommandPalette'
import { AdminTableLabels } from '@/components/admin/AdminTableLabels'
import { UnsafeLinkGuard } from '@/components/admin/UnsafeLinkGuard'

type AdminRole = 'admin' | 'super_admin' | 'kyc_reviewer' | 'support_agent'

type NavCountKey = 'kyc' | 'appeals' | 'disputes' | 'ctmDisputes' | 'withdrawals' | 'gasRequests' | 'makers' | 'adReview' | 'paymentProofs'
type NavCounts = Record<NavCountKey, number>

interface NavItem {
  label: string
  href: string
  roles: AdminRole[]
  icon: React.ReactNode
  /** Hidden from the sidebar but route + code kept intact (re-enable by removing). */
  hidden?: boolean
  /** Key into the live nav-counts payload — renders a pending-count badge. */
  badgeKey?: NavCountKey
  /** Extra path prefixes that keep this item highlighted (e.g. detail pages it owns). */
  match?: string[]
}

interface NavGroup {
  id: string
  label: string
  icon: React.ReactNode
  items: NavItem[]
}

/** True when `pathname` belongs to this nav item (its href or any declared extra prefix). */
function navItemOwnsPath(item: NavItem, pathname: string): boolean {
  const prefixes = [item.href, ...(item.match ?? [])]
  return prefixes.some((p) => (p === '/admin' ? pathname === '/admin' : pathname === p || pathname.startsWith(p + '/')))
}

/**
 * Top-level sections the collapsible groups roll up into. Purely presentational: it
 * orders the groups and prints a small caption — routes and roles are unchanged.
 */
const NAV_SECTIONS: { label: string; groups: string[] }[] = [
  { label: 'Operations', groups: ['overview', 'users', 'treasury', 'gas'] },
  { label: 'Marketplaces & disputes', groups: ['trading', 'ads', 'trust'] },
  { label: 'Growth', groups: ['content', 'promotions', 'affiliates'] },
  { label: 'System', groups: ['system'] },
]
const SECTION_OF: Record<string, number> = Object.fromEntries(NAV_SECTIONS.flatMap((sec, i) => sec.groups.map((g) => [g, i])))

/** Routes that sit under a more permissive nav item but require a stricter role (the API enforces this too). */
const ROUTE_ROLE_OVERRIDES: Record<string, AdminRole[]> = {
  '/admin/gas/free-gas': ['super_admin'],
  '/admin/gas/free-codes': ['super_admin'],
}

const ALLOWED_ROLES: AdminRole[] = ['admin', 'super_admin', 'kyc_reviewer', 'support_agent']
const STORAGE_KEY = 'admin_nav_open_groups'

const navGroups: NavGroup[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
      </svg>
    ),
    items: [
      {
        label: 'Dashboard',
        href: '/admin',
        roles: ['admin', 'super_admin', 'kyc_reviewer', 'support_agent'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
          </svg>
        ),
      },
      {
        label: 'Analytics',
        href: '/admin/analytics',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
          </svg>
        ),
      },
      {
        label: 'Notifications',
        href: '/admin/notifications',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
          </svg>
        ),
      },
      {
        label: 'Support Chat',
        href: '/admin/support',
        roles: ['admin', 'super_admin', 'support_agent'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
          </svg>
        ),
      },
      {
        label: 'Announcements',
        href: '/admin/announcements',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
          </svg>
        ),
      },
      {
        label: 'Audit Log',
        href: '/admin/audit-log',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'users',
    label: 'Users & KYC',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
      </svg>
    ),
    items: [
      {
        label: 'Users',
        href: '/admin/users',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
          </svg>
        ),
      },
      {
        label: 'Scammer List',
        href: '/admin/scammer-list',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
        ),
      },
      {
        label: 'KYC Queue',
        href: '/admin/kyc',
        roles: ['admin', 'super_admin', 'kyc_reviewer'],
        badgeKey: 'kyc',
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-5m-4 0V5a2 2 0 114 0v1m-4 0a2 2 0 104 0m-5 8a2 2 0 100-4 2 2 0 000 4zm0 0c1.306 0 2.417.835 2.83 2M9 14a3.001 3.001 0 00-2.83 2" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'trust',
    label: 'Trust & Safety',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
      </svg>
    ),
    items: [
      {
        label: 'Appeals',
        href: '/admin/appeals',
        roles: ['admin', 'super_admin'],
        badgeKey: 'appeals',
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129" />
          </svg>
        ),
      },
      {
        label: 'USDT Marketplace Disputes',
        href: '/admin/disputes',
        roles: ['admin', 'super_admin'],
        badgeKey: 'disputes',
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        ),
      },
      {
        label: 'Identity Conflicts',
        href: '/admin/identity-conflicts',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zM3 3l18 18" />
          </svg>
        ),
      },
      {
        label: 'CTM Marketplace Disputes',
        href: '/admin/ctm/disputes',
        roles: ['admin', 'super_admin'],
        badgeKey: 'ctmDisputes',
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        ),
      },
      {
        label: 'Ratings',
        href: '/admin/ratings',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
          </svg>
        ),
      },
      {
        label: 'Gas Flagged',
        href: '/admin/gas/flagged',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2zm9-13.5V9" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'trading',
    label: 'Trading & Markets',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
      </svg>
    ),
    items: [
      {
        label: 'USDT Trades',
        href: '/admin/trades',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
          </svg>
        ),
      },
      {
        label: 'CTM Tokens',
        href: '/admin/ctm/tokens',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ),
      },
      {
        label: 'CTM Queue',
        href: '/admin/ctm/tokens/queue',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" />
          </svg>
        ),
      },
      {
        label: 'CTM Merchants',
        href: '/admin/ctm/merchants',
        roles: ['admin', 'super_admin'],
        hidden: true, // Phase 3: merchant role retired from platform direction; route kept for re-enable
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
          </svg>
        ),
      },
      {
        label: 'CTM Trades',
        href: '/admin/ctm/trades',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'ads',
    label: 'Ads & Makers',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 8h10M7 12h4m1 8l-2-2H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2h-5l-2 2z" />
      </svg>
    ),
    items: [
      {
        label: 'USDT Marketplace',
        href: '/admin/ads/usdt',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
          </svg>
        ),
      },
      {
        label: 'CTM Marketplace',
        href: '/admin/ads/ctm',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ),
      },
      {
        label: 'Maker Applications',
        href: '/admin/makers',
        roles: ['admin', 'super_admin'],
        badgeKey: 'makers',
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z" />
          </svg>
        ),
      },
      {
        label: 'Ad Review',
        href: '/admin/ad-review',
        roles: ['admin', 'super_admin'],
        badgeKey: 'adReview',
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'treasury',
    label: 'Treasury & Finance',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
      </svg>
    ),
    items: [
      {
        label: 'Treasury Overview',
        href: '/admin/wallet',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
          </svg>
        ),
      },
      {
        label: 'Wallet Activity',
        href: '/admin/gas/wallet-activity',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
          </svg>
        ),
      },
      {
        label: 'Reconciliation',
        href: '/admin/gas/reconciliation',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
          </svg>
        ),
      },
      {
        label: 'Deposits & Withdrawals',
        href: ADMIN_ROUTES.transactions,
        roles: ['admin', 'super_admin'],
        badgeKey: 'withdrawals',
        match: [ADMIN_ROUTES.deposits, ADMIN_ROUTES.withdrawals],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
          </svg>
        ),
      },
      {
        label: 'Instant Buy',
        href: '/admin/instant-buy',
        roles: ['admin', 'super_admin'],
        hidden: true, // Retired in favor of Crypto Gas Fees; route kept live only to clear orders already in the pipeline
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
          </svg>
        ),
      },
      {
        label: 'Platform Revenue',
        href: '/admin/platform-revenue',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'gas',
    label: 'Gas',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 18.657A8 8 0 016.343 7.343S7 9 9 10c0-2 .5-5 2.986-7C14 5 16.09 5.777 17.656 7.343A7.975 7.975 0 0120 13a7.975 7.975 0 01-2.343 5.657z" />
      </svg>
    ),
    items: [
      {
        label: 'Payment Orders',
        href: PAYMENT_ORDERS_ROUTE,
        roles: ['admin', 'super_admin'],
        badgeKey: 'paymentProofs',
        match: ['/admin/gas/orders', '/admin/gas/trades'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
          </svg>
        ),
      },
      {
        label: 'Gas Fee',
        href: '/admin/gas',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 18.657A8 8 0 016.343 7.343S7 9 9 10c0-2 .5-5 2.986-7C14 5 16.09 5.777 17.656 7.343A7.975 7.975 0 0120 13a7.975 7.975 0 01-2.343 5.657z" />
          </svg>
        ),
      },
      {
        label: 'Deposit Chains',
        href: '/admin/chains',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
          </svg>
        ),
      },
      {
        label: 'Gas Analytics',
        href: '/admin/gas/analytics',
        roles: ['admin', 'super_admin'],
        hidden: true, // Phase 5: consolidated into Wallet Activity as a tab; route kept
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 8v8m-4-5v5m-4-2v2m-2 4h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        ),
      },
      {
        label: 'Analytics',
        href: '/admin/gas/insights',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
          </svg>
        ),
      },
      {
        label: 'Custom Requests',
        href: '/admin/gas/requests',
        roles: ['admin', 'super_admin'],
        badgeKey: 'gasRequests',
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'content',
    label: 'Content',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
      </svg>
    ),
    items: [
      {
        label: 'Blog',
        href: '/admin/blog',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
          </svg>
        ),
      },
      {
        label: 'Subscribers',
        href: '/admin/subscribers',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
          </svg>
        ),
      },
      {
        label: 'Listing interest',
        href: '/admin/portfolio-interest',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
          </svg>
        ),
      },
      {
        label: 'Airdrop',
        href: '/admin/airdrop',
        roles: ['super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
          </svg>
        ),
      },
      {
        label: 'Tasks',
        href: '/admin/tasks',
        roles: ['super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'promotions',
    label: 'Promotions',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
      </svg>
    ),
    items: [
      {
        label: 'Promotions',
        href: '/admin/promotions',
        roles: ['admin', 'super_admin'],
        // One dashboard; the underlying pages keep their URLs and stay reachable from its tabs.
        match: ['/admin/gas/promo-codes', '/admin/gas/giveaways', '/admin/promo-giveaways', '/admin/gas/free-gas', '/admin/gas/free-codes', '/admin/gas/share-rewards'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'affiliates',
    label: 'Affiliates',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
      </svg>
    ),
    items: [
      {
        label: 'Affiliates',
        href: '/admin/gas/affiliates',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-1.13a4 4 0 10-4-4 4 4 0 004 4zm6-4a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        ),
      },
      {
        label: 'Referrals',
        href: '/admin/referrals',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        ),
      },
    ],
  },
  {
    id: 'system',
    label: 'System',
    icon: (
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
    items: [
      {
        label: 'System Health',
        href: '/admin/system-health',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12h4l3 8 4-16 3 8h4" />
          </svg>
        ),
      },
      {
        label: 'Config',
        href: '/admin/config',
        roles: ['super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        ),
      },
      {
        label: 'Logo Registry',
        href: '/admin/logos',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        ),
      },
      {
        label: 'Settings',
        href: '/admin/settings',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
          </svg>
        ),
      },
      {
        label: 'Gas Merchants',
        href: '/admin/gas/merchants',
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-2 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
          </svg>
        ),
      },
      {
        label: 'Exchange Accounts',
        href: ADMIN_ROUTES.exchangeAccounts,
        roles: ['admin', 'super_admin'],
        icon: (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
          </svg>
        ),
      },
    ],
  },
]

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const { user, isLoading } = useAuthStore()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)

  // Global ⌘K / Ctrl+K to open the command palette.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  // ── Admin notification bell ────────────────────────────────────────────────
  const [unreadCount, setUnreadCount]   = useState(0)
  const [bellOpen, setBellOpen]         = useState(false)
  const [bellNotifs, setBellNotifs]     = useState<AdminNotif[]>([])
  const [bellLoading, setBellLoading]   = useState(false)
  const bellRef                         = useRef<HTMLDivElement>(null)

  // Sound: per-admin, per-group (see Notifications → My preferences). Loaded once, refreshed when preferences change.
  const soundGroups = useRef<Set<AdminNotifGroup>>(new Set())
  const seenIds = useRef<Set<string> | null>(null)
  const lastCount = useRef<number | null>(null)

  const loadSoundPrefs = useCallback(async () => {
    try {
      const { prefs } = await adminApi.getAdminNotificationPreferences()
      soundGroups.current = new Set((Object.keys(prefs) as AdminNotifGroup[]).filter((g) => prefs[g].sound))
    } catch { /* ignore — sound just stays off */ }
  }, [])
  useEffect(() => {
    void loadSoundPrefs()
    window.addEventListener(PREFS_CHANGED_EVENT, loadSoundPrefs)
    return () => window.removeEventListener(PREFS_CHANGED_EVENT, loadSoundPrefs)
  }, [loadSoundPrefs])

  const fetchUnreadCount = useCallback(async () => {
    try {
      const res = await adminApi.getAdminUnreadCount()
      setUnreadCount(res.count)
      const prev = lastCount.current
      lastCount.current = res.count
      // Only look for new alerts when the unread count grew (cheap) and the tab is open.
      if (prev !== null && res.count > prev && soundGroups.current.size > 0) {
        const latest = await adminApi.getAdminNotifications({ unreadOnly: true, limit: 10 })
        const seen = seenIds.current ?? new Set<string>()
        const fresh = latest.notifications.filter((n) => !seen.has(n.id) && soundGroups.current.has(groupOf(n)))
        latest.notifications.forEach((n) => seen.add(n.id))
        seenIds.current = seen
        if (fresh.length > 0) playNotifChime()
      } else if (seenIds.current === null && res.count > 0) {
        // First load: remember what is already there so it doesn't chime on page open.
        const latest = await adminApi.getAdminNotifications({ unreadOnly: true, limit: 10 })
        seenIds.current = new Set(latest.notifications.map((n) => n.id))
      }
    } catch { /* ignore — non-critical */ }
  }, [])

  // ── Sidebar queue badges (live pending counts) ─────────────────────────────
  const [navCounts, setNavCounts] = useState<NavCounts | null>(null)

  const fetchNavCounts = useCallback(async () => {
    try {
      setNavCounts(await adminApi.getAdminNavCounts())
    } catch { /* ignore — non-critical */ }
  }, [])

  const fetchBellNotifs = useCallback(async () => {
    setBellLoading(true)
    try {
      const res = await adminApi.getAdminNotifications({ limit: 10 })
      setBellNotifs(res.notifications)
      setUnreadCount(res.unreadCount)
    } catch { /* ignore */ } finally {
      setBellLoading(false)
    }
  }, [])

  // Poll unread count + queue badge counts every 30 s
  useEffect(() => {
    void fetchUnreadCount()
    void fetchNavCounts()
    const id = setInterval(() => {
      if (document.visibilityState === 'hidden') return
      void fetchUnreadCount()
      void fetchNavCounts()
    }, 30_000)
    return () => clearInterval(id)
  }, [fetchUnreadCount, fetchNavCounts])

  // Open bell dropdown
  const handleBellClick = () => {
    if (!bellOpen) void fetchBellNotifs()
    setBellOpen((o) => !o)
  }

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setBellOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const markRead = async (id: string) => {
    try { await adminApi.markAdminNotifRead(id) } catch { /* ignore */ }
    setBellNotifs((prev) => prev.map((n) => n.id === id ? { ...n, isRead: true } : n))
    setUnreadCount((c) => Math.max(0, c - 1))
  }

  const markAllRead = async () => {
    try { await adminApi.markAllAdminNotifsRead() } catch { /* ignore */ }
    setBellNotifs((prev) => prev.map((n) => ({ ...n, isRead: true })))
    setUnreadCount(0)
  }

  // Every group is independently collapsible. The state is plain user intent (persisted);
  // the active route only *reveals* its group when the route itself changes — it never
  // pins a group open, so a manual collapse always sticks until the admin navigates.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const defaults = Object.fromEntries(navGroups.map((g) => [g.id, true]))
    if (typeof window === 'undefined') return defaults
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved) return { ...defaults, ...JSON.parse(saved) as Record<string, boolean> }
    } catch {}
    return defaults
  })

  useEffect(() => {
    const owner = navGroups.find((g) => g.items.some((it) => navItemOwnsPath(it, pathname)))
    if (!owner) return
    setOpenGroups((prev) => {
      if (prev[owner.id] !== false) return prev
      const next = { ...prev, [owner.id]: true }
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch {}
      return next
    })
  }, [pathname])

  useEffect(() => {
    if (isLoading) return
    if (!user) {
      router.replace('/login')
      return
    }
    if (!ALLOWED_ROLES.includes(user.role as AdminRole)) {
      router.replace('/dashboard')
    }
  }, [user, isLoading, router])

  // Hard gate: render nothing until auth is confirmed AND role is verified.
  if (isLoading || !user || !ALLOWED_ROLES.includes(user.role as AdminRole)) {
    return (
      <StartupLoader fullScreen label="Loading admin panel" />
    )
  }

  const visibleGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.hidden && item.roles.includes(user.role as AdminRole)),
    }))
    .filter((group) => group.items.length > 0)
    // Group order follows the sections; within a section the original order is kept (sort is stable).
    .sort((a, b) => (SECTION_OF[a.id] ?? 99) - (SECTION_OF[b.id] ?? 99))

  const allVisibleItems = visibleGroups.flatMap((g) => g.items)

  const paletteCommands: PaletteCommand[] = visibleGroups.flatMap((g) =>
    g.items.map((it) => ({
      id: it.href,
      label: it.label,
      group: g.label,
      href: it.href,
      icon: it.icon,
    })),
  )

  // H-10: per-route role guard — block direct URL navigation to pages the
  // user's role doesn't permit.
  const allNavItems = navGroups.flatMap((g) => g.items)
  const ownerLen = (item: NavItem) =>
    Math.max(
      -1,
      ...[item.href, ...(item.match ?? [])]
        .filter((p) => (p === '/admin' ? pathname === p : pathname === p || pathname.startsWith(p + '/')))
        .map((p) => p.length),
    )
  // The most specific nav item decides the role gate (e.g. /admin/gas/free-gas is super-admin only
  // even though its parent /admin/gas is open to admins). Items hidden from the sidebar still count.
  const currentNavItem = allNavItems.reduce<NavItem | undefined>(
    (best, item) => (ownerLen(item) > (best ? ownerLen(best) : -1) ? item : best),
    undefined,
  )
  // Pages folded under a shared nav item that are still stricter than the item itself.
  const stricter = Object.entries(ROUTE_ROLE_OVERRIDES).find(([p]) => pathname === p || pathname.startsWith(p + '/'))
  const blockedByOverride = !!stricter && !stricter[1].includes(user.role as AdminRole)
  if (blockedByOverride || (currentNavItem && !currentNavItem.roles.includes(user.role as AdminRole))) {
    router.replace('/admin')
    return (
      <div className="flex h-screen items-center justify-center bg-surface">
        <div className="flex items-center gap-3 text-text-muted">
          <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          <span className="text-sm">Redirecting…</span>
        </div>
      </div>
    )
  }

  // L-10: warn admins who have not enabled 2FA
  const adminNeedsTwoFa =
    (user.role === 'admin' || user.role === 'super_admin') && !user.twoFaEnabled

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await authApi.logout()
    } finally {
      useAuthStore.getState().clearAuth()
      router.push('/login')
    }
  }

  // The item with the longest matching prefix wins, so a more specific route
  // (e.g. /admin/gas/orders → Payment Orders, /admin/gas/merchants) beats its parent.
  const matchLen = (item: NavItem) =>
    Math.max(
      -1,
      ...[item.href, ...(item.match ?? [])]
        .filter((p) => (p === '/admin' ? pathname === p : pathname === p || pathname.startsWith(p + '/')))
        .map((p) => p.length),
    )
  const bestMatchLen = Math.max(-1, ...allVisibleItems.map(matchLen))
  const isActive = (item: NavItem) => navItemOwnsPath(item, pathname) && matchLen(item) === bestMatchLen

  const isGroupOpen = (groupId: string) => openGroups[groupId] ?? true

  function toggleGroup(id: string) {
    setOpenGroups((prev) => {
      const next = { ...prev, [id]: !prev[id] }
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch {}
      return next
    })
  }

  const Sidebar = (
    <nav className="flex flex-col h-full">
      <div className="px-4 py-5 border-b border-gray-700">
        <div className="flex items-center gap-2">
          <BrandLogo size={32} className="w-8 h-8" />
          <span className="text-white font-bold text-lg">RupChain Admin</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
        {visibleGroups.map((group, gi) => {
          const sectionIdx = SECTION_OF[group.id] ?? 99
          const showSection = gi === 0 || sectionIdx !== (SECTION_OF[visibleGroups[gi - 1]!.id] ?? 99)
          const groupOpen = isGroupOpen(group.id)
          const groupHasActive = group.items.some((it) => isActive(it))
          const groupBadge = group.items.reduce(
            (sum, it) => sum + (it.badgeKey ? (navCounts?.[it.badgeKey] ?? 0) : 0),
            0,
          )
          return (
          <div key={group.id}>
            {showSection && NAV_SECTIONS[sectionIdx] && (
              <p className={cn('px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-gray-500', gi === 0 ? 'pt-1' : 'pt-4')}>
                {NAV_SECTIONS[sectionIdx]!.label}
              </p>
            )}
            <button
              type="button"
              onClick={() => toggleGroup(group.id)}
              aria-expanded={groupOpen}
              aria-controls={`admin-nav-group-${group.id}`}
              className={cn(
                'w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold uppercase tracking-wider transition-colors hover:bg-gray-800 hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                groupHasActive ? 'text-gray-200' : 'text-gray-400',
              )}
            >
              <span className="text-gray-500 flex-shrink-0">{group.icon}</span>
              <span className="flex-1 text-left">{group.label}</span>
              {!groupOpen && groupBadge > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold leading-none">
                  {groupBadge > 99 ? '99+' : groupBadge}
                </span>
              )}
              <svg
                className={cn(
                  'w-3 h-3 flex-shrink-0 transition-transform duration-200',
                  groupOpen ? 'rotate-180' : '',
                )}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            <div
              id={`admin-nav-group-${group.id}`}
              className={cn(
                'grid transition-all duration-200 ease-in-out',
                groupOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
              )}
            >
              <div className={cn('overflow-hidden', !groupOpen && 'invisible')}>
                <div className="mt-0.5 pb-1 space-y-0.5 pl-1.5">
                  {group.items.map((item) => {
                    const badge = item.badgeKey ? navCounts?.[item.badgeKey] ?? 0 : 0
                    const active = isActive(item)
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setMobileOpen(false)}
                        className={cn(
                          'flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors',
                          active
                            ? 'bg-primary text-white'
                            : 'text-gray-300 hover:bg-gray-800 hover:text-white',
                        )}
                      >
                        {item.icon}
                        <span className="flex-1">{item.label}</span>
                        {badge > 0 && (
                          <span
                            className={cn(
                              'min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full text-[11px] font-bold leading-none',
                              active ? 'bg-white/25 text-white' : 'bg-red-500 text-white',
                            )}
                          >
                            {badge > 99 ? '99+' : badge}
                          </span>
                        )}
                      </Link>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
          )
        })}
      </div>

      <div className="px-3 py-4 border-t border-gray-700">
        <div className="px-3 py-2 mb-2">
          <p className="text-gray-400 text-xs">Signed in as</p>
          <p className="text-white text-sm font-medium truncate">{user?.email}</p>
          <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-xs bg-gray-700 text-gray-300">
            {user?.role?.replace('_', ' ')}
          </span>
        </div>
        <button
          onClick={handleLogout}
          disabled={loggingOut}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-gray-300 hover:bg-gray-800 hover:text-white transition-colors disabled:opacity-50"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
          </svg>
          {loggingOut ? 'Logging out...' : 'Logout'}
        </button>
      </div>
    </nav>
  )

  return (
    <div className="flex h-[100dvh] bg-surface overflow-clip">
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={paletteCommands} />

      {/* Desktop sidebar */}
      <aside className="hidden md:flex w-56 flex-col bg-gray-900 flex-shrink-0">
        {Sidebar}
      </aside>

      {/* Mobile sidebar overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-64 h-full bg-gray-900 flex flex-col">
            {Sidebar}
          </aside>
        </div>
      )}

      {/* Main content — the column itself is the scroll container so the
          sticky header below pins on every platform (mobile WebView / PWA /
          desktop), not just well-behaved desktop browsers. */}
      <div className="flex-1 min-w-0 flex flex-col overflow-y-auto overscroll-contain">
        {/* Top bar — sticky so it stays visible no matter how far the page scrolls */}
        <header className="sticky top-0 z-30 flex-shrink-0 h-14 bg-surface border-b border-border flex items-center px-4 gap-4">
          <button
            className="md:hidden p-2 rounded-lg text-text-secondary hover:bg-surface transition-colors"
            onClick={() => setMobileOpen(true)}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <span className="text-text-primary font-semibold text-base flex-1">Admin Panel</span>

          {/* Command palette trigger */}
          <button
            onClick={() => setPaletteOpen(true)}
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-border text-text-muted hover:text-text-secondary hover:bg-surface-alt transition-colors"
            aria-label="Open command palette"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <span className="hidden md:block text-xs">Search…</span>
            <kbd className="hidden md:block text-[10px] border border-border rounded px-1 py-0.5 leading-none">⌘K</kbd>
          </button>

          <span className="hidden sm:block text-text-muted text-sm">{user?.username || user?.email}</span>

          {/* Notification bell */}
          <div className="relative" ref={bellRef}>
            <button
              onClick={handleBellClick}
              className="relative p-2 rounded-lg text-text-secondary hover:bg-surface transition-colors"
              aria-label="Notifications"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
              </svg>
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-bold leading-none">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>

            {/* Dropdown */}
            {bellOpen && (
              <div className="absolute right-0 top-12 w-[calc(100vw-1.5rem)] sm:w-96 bg-surface rounded-xl shadow-xl border border-border z-50 overflow-hidden">
                {/* Header */}
                <div className="flex items-center justify-between px-4 py-3 border-b border-border">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-text-primary">Notifications</span>
                    {unreadCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-bold">{unreadCount}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button onClick={markAllRead} className="text-xs text-primary hover:underline font-medium">Mark all read</button>
                    )}
                    <Link href="/admin/notifications" onClick={() => setBellOpen(false)} className="text-xs text-text-muted hover:text-primary">View all</Link>
                    <Link href="/admin/notifications?view=preferences" onClick={() => setBellOpen(false)} className="text-xs text-text-muted hover:text-primary" title="Choose which alerts reach you">Preferences</Link>
                  </div>
                </div>

                {/* List */}
                <div className="max-h-[420px] overflow-y-auto divide-y divide-border">
                  {bellLoading ? (
                    <div className="flex items-center justify-center py-8 text-text-muted text-sm">Loading…</div>
                  ) : bellNotifs.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-8 text-text-muted gap-2">
                      <svg className="w-8 h-8 opacity-30" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                      </svg>
                      <span className="text-xs">No notifications</span>
                    </div>
                  ) : (
                    bellNotifs.map((n) => (
                      <div
                        key={n.id}
                        className={cn('px-4 py-3 hover:bg-surface transition-colors', !n.isRead && 'bg-blue-500/10')}
                      >
                        <div className="flex items-start gap-3">
                          <span className={cn('mt-0.5 shrink-0 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide', GROUP_COLOR[groupOf(n)])}>
                            {GROUP_LABEL[groupOf(n)]}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-semibold text-text-primary truncate">{n.title}</p>
                            <p className="text-xs text-text-muted mt-0.5 line-clamp-2">{n.body}</p>
                            <p className="text-[10px] text-text-muted mt-1">{new Date(n.createdAt).toLocaleString()}</p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {resolveNotifHref(n) && (
                              <Link
                                href={resolveNotifHref(n)!}
                                onClick={() => { void markRead(n.id); setBellOpen(false) }}
                                className="p-1 rounded hover:bg-primary/10 text-primary transition-colors"
                                title="Go to page"
                              >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                </svg>
                              </Link>
                            )}
                            {!n.isRead && (
                              <button
                                onClick={() => void markRead(n.id)}
                                className="p-1 rounded hover:bg-green-500/10 text-green-600 dark:text-green-400 transition-colors"
                                title="Mark read"
                              >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                </svg>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* Footer */}
                <div className="border-t border-border px-4 py-2.5 text-center">
                  <Link
                    href="/admin/notifications"
                    onClick={() => setBellOpen(false)}
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    View all notifications →
                  </Link>
                </div>
              </div>
            )}
          </div>
        </header>

        {/* L-10: 2FA warning banner for admin/super_admin accounts without 2FA */}
        {adminNeedsTwoFa && (
          <div className="flex-shrink-0 bg-warning/10 border-b border-warning/30 px-4 py-2 flex items-center gap-3 text-sm text-warning">
            <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span>Your admin account does not have 2FA enabled. Enable it in{' '}
              <Link href="/admin/settings?tab=security" className="underline font-medium">Admin Settings → Security</Link>{' '}
              to protect against account compromise.
            </span>
          </div>
        )}

        {/* Page content — column owns the scroll now, so no nested overflow here */}
        <main id="admin-main" className="admin-tables flex-1 p-4 md:p-6">
          <AdminTableLabels rootId="admin-main" />
          <UnsafeLinkGuard />
          {isLoading ? (
            <div className="flex items-center justify-center h-full">
              <div className="flex items-center gap-3 text-text-muted">
                <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                <span className="text-sm">Loading…</span>
              </div>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  )
}
