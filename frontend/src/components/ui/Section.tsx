'use client'
import { useId, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Collapsible card section. Works controlled (`open` + `onToggle`) or uncontrolled
 * (`defaultOpen`). The header keeps one short line; longer text goes in `hint`.
 */
export function Section({
  title,
  hint,
  summary,
  badge,
  open: openProp,
  defaultOpen = false,
  onToggle,
  children,
  className,
}: {
  title: ReactNode
  /** <Hint> shown next to the title (kept outside the toggle button). */
  hint?: ReactNode
  /** One short line under the title. */
  summary?: ReactNode
  badge?: ReactNode
  open?: boolean
  defaultOpen?: boolean
  onToggle?: () => void
  children: ReactNode
  className?: string
}) {
  const [inner, setInner] = useState(defaultOpen)
  const open = openProp ?? inner
  const toggle = onToggle ?? (() => setInner((v) => !v))
  const id = useId()

  return (
    <section className={cn('overflow-hidden rounded-xl border border-border bg-surface shadow-card', className)}>
      <div className="flex items-start gap-2 px-4 py-3 sm:px-5 sm:py-4">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={id}
          className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 rounded-lg"
        >
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-text-primary">{title}</span>
              {badge}
            </span>
            {summary && <span className="mt-0.5 block text-xs text-text-muted">{summary}</span>}
          </span>
          <ChevronDown aria-hidden className={cn('h-5 w-5 shrink-0 text-text-muted transition-transform motion-reduce:transition-none', open && 'rotate-180')} />
        </button>
        {hint && <span className="flex min-h-[44px] items-center">{hint}</span>}
      </div>
      <div id={id} hidden={!open} className="border-t border-border">
        {open && children}
      </div>
    </section>
  )
}
