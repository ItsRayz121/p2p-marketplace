import Link from 'next/link'
import { ArrowLeft, Home } from 'lucide-react'

/** Static (server-renderable) back/home nav for public info pages. */
export function StaticPageNav({ backHref = '/' }: { backHref?: string }) {
  return (
    <nav aria-label="Page" className="-ml-2 mb-6 flex items-center gap-1">
      <Link
        href={backHref}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm text-text-secondary transition-colors duration-150 hover:bg-surface-alt hover:text-text-primary"
      >
        <ArrowLeft size={16} strokeWidth={1.75} aria-hidden />
        Back
      </Link>
      <span aria-hidden className="h-4 w-px bg-border-strong" />
      <Link
        href="/"
        className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm text-text-secondary transition-colors duration-150 hover:bg-surface-alt hover:text-text-primary"
      >
        <Home size={16} strokeWidth={1.75} aria-hidden />
        Home
      </Link>
    </nav>
  )
}
