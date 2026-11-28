'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, LayoutDashboard, Home } from 'lucide-react'
import { useAuthStore } from '@/store/auth.store'
import { goBackSafe } from '@/lib/nav'

interface PageBackNavProps {
  /** Override the back destination. Default: browser history. */
  backHref?: string
  /** Override the dashboard destination. Default: /dashboard. */
  dashboardHref?: string
}

export function PageBackNav({ backHref, dashboardHref = '/dashboard' }: PageBackNavProps) {
  const router = useRouter()
  const user = useAuthStore((s) => s.user)

  function handleBack() {
    if (backHref) router.push(backHref)
    else goBackSafe(router, dashboardHref)
  }

  return (
    <nav aria-label="Page" className="-ml-2 mb-6 flex items-center gap-1">
      <button
        type="button"
        onClick={handleBack}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm text-text-secondary transition-colors duration-150 hover:bg-surface-alt hover:text-text-primary"
      >
        <ArrowLeft size={16} strokeWidth={1.75} aria-hidden />
        Back
      </button>
      <span aria-hidden className="h-4 w-px bg-border-strong" />
      <Link
        href="/"
        className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm text-text-secondary transition-colors duration-150 hover:bg-surface-alt hover:text-text-primary"
      >
        <Home size={16} strokeWidth={1.75} aria-hidden />
        Home
      </Link>
      {user && (
        <>
          <span aria-hidden className="h-4 w-px bg-border-strong" />
          <Link
            href={dashboardHref}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm text-text-secondary transition-colors duration-150 hover:bg-surface-alt hover:text-text-primary"
          >
            <LayoutDashboard size={16} strokeWidth={1.75} aria-hidden />
            Dashboard
          </Link>
        </>
      )}
    </nav>
  )
}
