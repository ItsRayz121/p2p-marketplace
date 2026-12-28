import Link from 'next/link'
import { Megaphone } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Opens the announcement form with the text for this task, giveaway or code already written. */
export function AnnounceButton({ source, name, className, compact = false }: { source: `task:${string}` | `giveaway:${string}` | `promo:${string}` | `blog:${string}`; name: string; className?: string; /** Icon only on phones. */ compact?: boolean }) {
  return (
    <Link
      href={`/admin/announcements?source=${encodeURIComponent(source)}`}
      aria-label={`Announce ${name}`}
      title="Announce"
      className={cn('inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg border border-border px-2.5 text-xs font-semibold text-text-primary hover:bg-surface-alt', className)}
    >
      <Megaphone className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className={cn(compact && 'max-sm:hidden')}>Announce</span>
    </Link>
  )
}
