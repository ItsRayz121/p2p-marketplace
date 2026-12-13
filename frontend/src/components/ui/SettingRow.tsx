import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * One setting: label (+ hint icon), at most one short line, and its control.
 * `stack` puts the control under the label (text inputs); otherwise it sits on the right
 * (switches, small selects) and drops under the label only when there's no room.
 */
export function SettingRow({
  label,
  hint,
  description,
  children,
  htmlFor,
  stack = false,
  className,
}: {
  label: ReactNode
  hint?: ReactNode
  /** One short line. Anything longer goes in `hint`. */
  description?: ReactNode
  children: ReactNode
  htmlFor?: string
  stack?: boolean
  className?: string
}) {
  const Label = htmlFor ? 'label' : 'span'
  return (
    <div className={cn(stack ? 'space-y-1.5' : 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2', className)}>
      <div className="min-w-0 flex-1 basis-48">
        <div>
          <Label {...(htmlFor ? { htmlFor } : {})} className="text-sm font-medium text-text-primary">{label}</Label>
          {hint && <span className="ml-1.5 inline-flex align-middle">{hint}</span>}
        </div>
        {description && <p className="mt-0.5 text-xs text-text-muted">{description}</p>}
      </div>
      <div className={cn(stack ? 'w-full' : 'shrink-0')}>{children}</div>
    </div>
  )
}

/** Small inputs side by side: 2 per row on phones, more on wider screens. */
export function FieldGrid({ children, cols = 3, className }: { children: ReactNode; cols?: 2 | 3 | 4; className?: string }) {
  return (
    <div
      className={cn(
        'grid grid-cols-2 gap-3',
        cols >= 3 && 'sm:grid-cols-3',
        cols === 4 && 'lg:grid-cols-4',
        className,
      )}
    >
      {children}
    </div>
  )
}

/** Buttons that share a row at equal widths (wrap to full width on very narrow screens). */
export function ButtonRow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid auto-cols-fr grid-flow-col gap-2 [&>*]:w-full [&>*]:min-w-0', className)}>
      {children}
    </div>
  )
}
