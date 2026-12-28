import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Label over value, three to a line on phones. For short values: amounts, dates, statuses. */
export function Facts({ children, cols = 3, className }: { children: ReactNode; cols?: 2 | 3 | 4; className?: string }) {
  return (
    <dl className={cn('grid gap-x-3 gap-y-2 text-sm', cols === 2 ? 'grid-cols-2' : cols === 4 ? 'grid-cols-4' : 'grid-cols-3', className)}>{children}</dl>
  )
}

export function Fact({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="truncate text-[11px] leading-4 text-text-muted">{label}</dt>
      <dd className="min-w-0 font-medium leading-5 text-text-primary [overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

/** Small label on the left, one long value (address, hash, link) filling the rest of the line. */
export function FactLine({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-sm">
      <span className="w-[3.625rem] shrink-0 truncate text-[11px] leading-5 text-text-muted sm:w-24">{label}</span>
      <span className="flex min-w-0 flex-1 items-center gap-1 text-text-primary max-sm:[&_.font-mono]:text-[10px] max-sm:[&_.font-mono]:tracking-tight">{children}</span>
    </div>
  )
}
