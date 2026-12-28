import Link from 'next/link'
import { BadgeCheck, ChevronRight, Megaphone } from 'lucide-react'

/** RupChain's own news channel. Everyone has it, so it is not one of the joined channels. */
export function OfficialRow({ unread }: { unread: boolean }) {
  return (
    <Link href="/messages/official" className="mb-4 flex w-full items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-left transition-colors hover:border-primary/50">
      <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-primary/15">
        <Megaphone className="h-5 w-5 text-primary" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <span className="font-semibold text-text-primary">RupChain Official</span>
          <BadgeCheck className="h-4 w-4 text-sky-500" aria-label="Verified" />
          {unread && <span className="h-2 w-2 flex-shrink-0 rounded-full bg-primary" role="img" aria-label="New post" />}
        </div>
        <p className="mt-0.5 truncate text-xs text-text-muted">News and updates from the RupChain team</p>
      </div>
    </Link>
  )
}

/** One line in Messages for an important post. It goes away once the person opens RupChain Official. */
export function ImportantNews({ title }: { title: string }) {
  return (
    <Link href="/messages/official?from=messages" className="mb-4 flex min-h-11 w-full items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm transition-colors hover:border-warning/70">
      <Megaphone className="h-4 w-4 flex-shrink-0 text-warning" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-text-primary"><span className="font-semibold">Important:</span> {title}</span>
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-text-muted" aria-hidden />
    </Link>
  )
}
