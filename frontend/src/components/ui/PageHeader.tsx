import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Slim page header: title (+ optional hint icon), at most one short line under it,
 * and actions. On phones the actions wrap under the title instead of squeezing it.
 */
export function PageHeader({
  title,
  hint,
  subtitle,
  actions,
  back,
  className,
}: {
  title: ReactNode
  /** A <Hint> placed right after the title. Use it for the intro paragraph. */
  hint?: ReactNode
  /** One short line (counts, status). Longer explanations belong in `hint`. */
  subtitle?: ReactNode
  actions?: ReactNode
  /** Optional back link rendered above the title. */
  back?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('space-y-1', className)}>
      {back}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-56">
          {/* Inline, so a wrapped title keeps its hint icon right after the last word. */}
          <h1 className="break-words text-xl font-bold text-text-primary sm:text-2xl">
            {title}
            {hint && <span className="ml-2 inline-flex align-middle">{hint}</span>}
          </h1>
          {subtitle && <p className="mt-0.5 text-sm text-text-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  )
}
