'use client'
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowDownLeft, ArrowUpRight, ChevronDown, MoreHorizontal, Plus, RotateCcw, Search, type LucideIcon } from 'lucide-react'
import { AnchoredMenu } from '@/components/ui/AnchoredMenu'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { cn } from '@/lib/utils'
import { AdLayoutSwitch } from './AdLayoutSwitch'

// The top of the USDT and community token markets: title, statistics, Buy/Sell and the one-line filter bar.
// Each market keeps its own data and filter state; these only draw it.

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40'
/** Taller to the finger than to the eye. */
const TOUCH = 'relative after:absolute after:inset-x-0 after:-inset-y-1 after:content-[""]'

export function MarketHeader({ title, createHref, searching, onToggleSearch, searchOpen }: {
  title: string
  createHref: string
  searchOpen: boolean
  /** The field is open or a name is being searched. */
  searching: boolean
  onToggleSearch: () => void
}) {
  const square = cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border transition-colors', TOUCH, FOCUS)
  return (
    <div className="mb-2.5 flex items-center gap-1.5">
      <h1 className="min-w-0 flex-1 text-xl font-bold leading-tight tracking-tight text-text-primary max-[374px]:text-base sm:text-2xl">{title}</h1>
      <button
        type="button"
        onClick={onToggleSearch}
        aria-label="Search by seller name"
        aria-expanded={searchOpen}
        className={cn(square, searching ? 'border-primary bg-primary/5 text-primary' : 'border-border bg-surface text-text-primary hover:bg-surface-alt')}
      >
        <Search size={18} aria-hidden />
      </button>
      <Link href={createHref} aria-label="Create listing" title="Create listing" className={cn(square, 'border-primary bg-primary text-white hover:bg-primary-hover')}>
        <Plus size={18} aria-hidden />
      </Link>
    </div>
  )
}

/** One line at every width, closed off by a thin rule. */
export function MarketStatsRow({ children }: { children: ReactNode }) {
  return <div className="flex items-center justify-between gap-2 whitespace-nowrap border-b border-border pb-2 text-xs text-text-muted max-[374px]:gap-1 max-[374px]:text-[11px] sm:justify-start sm:gap-8">{children}</div>
}

const shortCount = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

/** Counts of 1,000 or more turn into 1.2K and drop their icon on small phones, so the row stays on one line. */
export function MarketStat({ icon: Icon, value, label }: { icon: LucideIcon; value?: number; label: ReactNode }) {
  const large = value !== undefined && value >= 1000
  return (
    <span className="flex items-center gap-1">
      <Icon size={13} className={cn('flex-shrink-0 text-primary', large && 'max-[389px]:hidden')} aria-hidden />
      {value !== undefined && (
        <span className="font-bold tabular-nums text-text-primary">
          <span className={cn(large && 'max-[389px]:hidden')}>{value.toLocaleString('en-US')}</span>
          {large && <span className="hidden max-[389px]:inline">{shortCount.format(value)}</span>}
        </span>
      )}
      {label}
    </span>
  )
}

export function SideTabs({ side, onChange }: { side: 'buy' | 'sell'; onChange: (side: 'buy' | 'sell') => void }) {
  return (
    <div role="group" aria-label="Buy or sell" className="grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-surface md:w-64 md:flex-shrink-0">
      {(['buy', 'sell'] as const).map((s) => {
        const Arrow = s === 'buy' ? ArrowDownLeft : ArrowUpRight
        return (
          <button
            key={s}
            type="button"
            onClick={() => onChange(s)}
            aria-pressed={side === s}
            className={cn('inline-flex h-10 items-center justify-center gap-1.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/60', side === s ? (s === 'buy' ? 'bg-green-700 text-white' : 'bg-red-700 text-white') : 'text-text-secondary hover:bg-surface-alt')}
          >
            <Arrow size={16} aria-hidden />
            {s === 'buy' ? 'Buy' : 'Sell'}
          </button>
        )
      })}
    </div>
  )
}

const BOX = 'h-9 rounded-xl border bg-surface transition-colors'
/** Look of the three named filters, shared with the token picker. */
export const filterChip = (active: boolean) => cn(
  'flex w-full items-center justify-center gap-1 px-1 text-xs font-medium max-[359px]:gap-0.5 max-[359px]:px-0.5 max-[359px]:text-[11px] sm:text-sm',
  BOX,
  active ? 'border-primary text-primary' : 'border-border text-text-primary hover:bg-surface-alt',
)
const FILTER_SLOT = 'relative min-w-0 flex-1 max-[359px]:flex-auto'
const ICON_BTN = cn('flex w-10 flex-shrink-0 items-center justify-center border-border max-[359px]:w-8', BOX, TOUCH, FOCUS)

/**
 * [first] [Payment] [Amount] [reset] [more]. `first` is the market's own filter (token or network), already
 * wearing `filterChip`.
 */
export function MarketFilterBar({ first, payment, amount, active, onReset }: { first: ReactNode; payment: ReactNode; amount: ReactNode; active: boolean; onReset: () => void }) {
  return (
    <div role="group" aria-label="Filters" className="flex min-w-0 flex-1 items-center gap-1 min-[390px]:gap-1.5">
      <div className={FILTER_SLOT}>{first}</div>
      <div className={FILTER_SLOT}>{payment}</div>
      <div className={FILTER_SLOT}>{amount}</div>
      <button type="button" onClick={onReset} disabled={!active} aria-label="Reset filters" title="Reset filters" className={cn(ICON_BTN, active ? 'text-text-primary hover:bg-surface-alt' : 'text-text-muted opacity-60')}>
        <RotateCcw size={16} aria-hidden />
      </button>
      <MoreMenu />
    </div>
  )
}

function MoreMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  const close = () => { setOpen(false); ref.current?.focus({ preventScroll: true }) }
  return (
    <>
      <button ref={ref} type="button" onClick={() => setOpen((o) => !o)} aria-label="More options" aria-expanded={open} className={cn(ICON_BTN, 'text-text-primary hover:bg-surface-alt')}>
        <MoreHorizontal size={18} aria-hidden />
      </button>
      <AnchoredMenu anchorRef={ref} open={open} onClose={close} width={216} align="end">
        <div className="rounded-xl border border-border bg-surface p-1 shadow-card-lg"><AdLayoutSwitch onDone={close} /></div>
      </AnchoredMenu>
    </>
  )
}

/** A filter that opens the device's own list, so it stays easy to use by thumb, keyboard and screen reader. */
export function SelectFilter({ label, allLabel, value, options, onChange }: { label: string; allLabel: string; value: string; options: { value: string; label: string; short?: string }[]; onChange: (value: string) => void }) {
  const chosen = options.find((o) => o.value === value)
  return (
    <>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="peer absolute inset-x-0 -inset-y-1 z-10 w-full cursor-pointer bg-surface text-text-primary opacity-0"
      >
        <option value="">{allLabel}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <span aria-hidden className={cn(filterChip(!!chosen), 'peer-hover:bg-surface-alt peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40')}>
        <span className="min-w-0 truncate">{chosen ? chosen.short ?? chosen.label : label}</span>
        <ChevronDown size={14} className="flex-shrink-0" />
      </span>
    </>
  )
}

const compact = (v: string) => Number(v).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 })

/** "100–5K", "≥100", "≤5K", or null when nothing is set. */
export function amountRangeText(min: string, max: string): string | null {
  if (min && max) return `${compact(min)}–${compact(max)}`
  return min ? `≥${compact(min)}` : max ? `≤${compact(max)}` : null
}

export function AmountFilter({ unit, min, max, onApply }: { unit: 'PKR' | 'USDT'; min: string; max: string; onApply: (min: string, max: string) => void }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState({ min: '', max: '' })
  const formId = useId()
  const text = amountRangeText(min, max)
  const error = draft.min && draft.max && Number(draft.min) > Number(draft.max) ? 'Minimum is higher than maximum' : undefined

  const apply = (e: FormEvent) => {
    e.preventDefault()
    if (error) return
    onApply(draft.min, draft.max)
    setOpen(false)
  }
  const field = (key: 'min' | 'max', label: string) => (
    <Input
      label={`${label} (${unit})`}
      type="number"
      inputMode="decimal"
      min="0"
      step="any"
      placeholder="Any"
      value={draft[key]}
      onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
    />
  )

  return (
    <>
      <button
        type="button"
        onClick={() => { setDraft({ min, max }); setOpen(true) }}
        aria-haspopup="dialog"
        aria-label={text ? `Amount: ${min || 'any'} to ${max || 'any'} ${unit}` : 'Amount'}
        className={cn(filterChip(!!text), TOUCH, FOCUS)}
      >
        <span className="min-w-0 truncate">{text ?? 'Amount'}</span>
        <ChevronDown size={14} className="flex-shrink-0" aria-hidden />
      </button>
      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title={`Amount in ${unit}`}
        size="sm"
        footer={
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="secondary" onClick={() => { onApply('', ''); setOpen(false) }}>Clear</Button>
            <Button type="submit" form={formId} disabled={!!error}>Apply</Button>
          </div>
        }
      >
        <form id={formId} onSubmit={apply} noValidate>
          <div className="grid grid-cols-2 gap-3">{field('min', 'Minimum')}{field('max', 'Maximum')}</div>
          {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
        </form>
      </Modal>
    </>
  )
}
