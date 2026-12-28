'use client'
import { cn } from '@/lib/utils'

/**
 * Date (or date and time) input that is never a blank box: while empty it shows its
 * label ("From", "To"), which iPhones otherwise leave out completely. Fills its column.
 */
export function DateField({ value, onChange, label, min, max, type = 'date', className, id, disabled }: {
  value: string
  onChange: (value: string) => void
  /** Shown while empty, and the accessible name. */
  label: string
  min?: string
  max?: string
  type?: 'date' | 'datetime-local' | 'time'
  className?: string
  id?: string
  disabled?: boolean
}) {
  return (
    <span className={cn('relative block min-w-0', className)}>
      <input
        id={id}
        type={type}
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'peer block h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-60',
          value ? 'text-text-primary' : 'text-transparent focus:text-text-primary',
        )}
      />
      {!value && (
        <span aria-hidden className="pointer-events-none absolute inset-y-px left-px right-9 flex items-center gap-2 overflow-hidden whitespace-nowrap rounded-l-lg bg-surface pl-3 text-sm text-text-muted peer-focus:hidden">
          {label}
        </span>
      )}
    </span>
  )
}

/** Two equal date fields side by side: From and To. */
export function DateRange({ from, to, onFrom, onTo, className }: {
  from: string
  to: string
  onFrom: (value: string) => void
  onTo: (value: string) => void
  className?: string
}) {
  return (
    <div className={cn('grid min-w-0 grid-cols-2 gap-2 sm:min-w-[19rem]', className)}>
      <DateField label="From" value={from} max={to || undefined} onChange={onFrom} />
      <DateField label="To" value={to} min={from || undefined} onChange={onTo} />
    </div>
  )
}
