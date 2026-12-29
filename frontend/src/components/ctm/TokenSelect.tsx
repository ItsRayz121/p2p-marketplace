'use client'
import { useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { AnchoredMenu } from '@/components/ui/AnchoredMenu'
import { filterChip } from '@/components/listings/MarketControls'
import { cn } from '@/lib/utils'

export interface TokenOption {
  id: string
  name: string
  symbol: string
  logoUrl?: string | null
}

interface TokenSelectProps {
  tokens: TokenOption[]
  value: string
  onChange: (tokenId: string) => void
  /** Placeholder shown when nothing is selected. */
  placeholder?: string
  /** When set, an extra "all" entry (empty value) is prepended with this label — useful for filters. */
  allLabel?: string
  className?: string
  /** Smaller paddings/logo for compact filter bars. */
  compact?: boolean
  disabled?: boolean
  /** Draws the trigger as a market filter: this label until a token is chosen, then its symbol. */
  filterLabel?: string
}

/**
 * Custom token dropdown that renders each token's logo beside its name. A native
 * <select> cannot show images, so this is a lightweight click-to-open list with
 * the same selection semantics (controlled value + onChange with the token id).
 */
export function TokenSelect({
  tokens, value, onChange, placeholder = 'Select a token', allLabel, className = '', compact = false, disabled = false, filterLabel,
}: TokenSelectProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const selected = tokens.find((t) => t.id === value) ?? null
  const logoSize = compact ? 'xs' : 'sm'
  const btnPad = compact ? 'px-3 py-2' : 'px-3 py-2.5'

  return (
    <div ref={ref} className={`relative ${className}`}>
      {filterLabel ? (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-label={selected ? `${filterLabel}: ${selected.name}` : filterLabel}
        aria-expanded={open}
        className={cn(filterChip(!!selected), 'relative after:absolute after:inset-x-0 after:-inset-y-1 after:content-[""] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40')}
      >
        <span className="min-w-0 truncate">{selected?.symbol ?? filterLabel}</span>
        <ChevronDown size={14} className="flex-shrink-0" aria-hidden />
      </button>
      ) : (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={`w-full flex items-center gap-2 ${btnPad} text-sm bg-surface border border-border rounded-xl text-left focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60 ${open ? 'ring-2 ring-primary/30' : ''}`}
      >
        {selected ? (
          <>
            <EntityLogo type="token" slug={selected.symbol} size={logoSize} logoUrl={selected.logoUrl} className="flex-shrink-0" />
            <span className="flex-1 min-w-0 truncate text-text-primary">{selected.name} ({selected.symbol})</span>
          </>
        ) : (
          <span className="flex-1 min-w-0 truncate text-text-muted">{allLabel ?? placeholder}</span>
        )}
        <ChevronDown size={14} className={`flex-shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      )}

      <AnchoredMenu anchorRef={ref} open={open} onClose={() => setOpen(false)} width={filterLabel ? 260 : undefined}>
        <div className="w-full h-full overflow-y-auto bg-surface border border-border rounded-xl shadow-card py-1">
          {allLabel && (
            <button
              type="button"
              onClick={() => { onChange(''); setOpen(false) }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-surface-alt transition-colors ${value === '' ? 'bg-primary/5 text-primary' : 'text-text-primary'}`}
            >
              <span className="w-6 flex-shrink-0" />
              {allLabel}
            </button>
          )}
          {tokens.map((t) => (
            <button
              type="button"
              key={t.id}
              onClick={() => { onChange(t.id); setOpen(false) }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-surface-alt transition-colors ${value === t.id ? 'bg-primary/5' : ''}`}
            >
              <EntityLogo type="token" slug={t.symbol} size="sm" logoUrl={t.logoUrl} className="flex-shrink-0" />
              <span className="flex-1 min-w-0 truncate text-text-primary">{t.name} <span className="text-text-muted">({t.symbol})</span></span>
            </button>
          ))}
          {tokens.length === 0 && (
            <p className="px-3 py-2 text-sm text-text-muted">No tokens available.</p>
          )}
        </div>
      </AnchoredMenu>
    </div>
  )
}
