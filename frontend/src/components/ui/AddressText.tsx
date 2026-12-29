'use client'
import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CopyButton } from './CopyButton'

/** Longest value that still reads comfortably on one line of a phone (0x + 40, or a TRON address). */
const FITS = 44

/**
 * A wallet address or transaction hash on one line, with a copy icon. Up to 44 characters it is
 * shown in full. Longer ones (Aptos, Sui, transaction hashes) keep both ends; tapping shows the rest
 * (also when a narrow phone cuts a full address off).
 */
export function AddressText({ value, href, short = false, className, label = 'address' }: {
  value: string | null | undefined
  /** Block explorer (or detail page) link. */
  href?: string | null
  /** Always shorten, for list rows. */
  short?: boolean
  className?: string
  /** What is being copied, for the button's name. */
  label?: string
}) {
  const [open, setOpen] = useState(false)
  if (!value) return <span className="text-text-muted">—</span>
  const cut = short ? value.length > 16 : value.length > FITS
  const text = !cut || open ? value : short ? `${value.slice(0, 6)}…${value.slice(-4)}` : `${value.slice(0, 16)}…${value.slice(-12)}`
  const cls = cn('min-w-0 font-mono text-[11px] leading-5', open ? 'break-all' : 'truncate')

  return (
    <span className={cn('inline-flex min-w-0 max-w-full items-center gap-1', className)}>
      {short && href
        ? <a href={href} target={href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer" title={value} className={cn(cls, 'text-primary hover:underline')}>{text}</a>
        : <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={value} className={cn(cls, 'text-left text-text-primary')}>{text}</button>}
      <CopyButton text={value} size="sm" className="shrink-0" label={`Copy ${label}`} />
      {href && !short && (
        <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label} in the explorer`} className="shrink-0 p-1 text-text-muted hover:text-primary">
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      )}
    </span>
  )
}

/**
 * The whole value on exactly one line, however long: the text shrinks to the width it is given
 * (never above `max` px). Use it where the full address, account number or hash must be readable
 * without a tap. Needs room to grow, so put it in a flex or block parent.
 */
export function FullAddress({ value, href, label = 'address', className, max = 12, copy = true }: {
  value: string | null | undefined
  /** Block explorer (or detail page) link. */
  href?: string | null
  label?: string
  className?: string
  max?: number
  copy?: boolean
}) {
  if (!value) return <span className="text-text-muted">—</span>
  return (
    <span className={cn('flex w-full min-w-0 items-center gap-1', className)}>
      <span className="min-w-0 flex-1 [container-type:inline-size]">
        {/* 0.605em is the width of one character in the mono font. */}
        <span
          className="block select-all overflow-hidden whitespace-nowrap font-mono leading-5 tracking-normal"
          style={{ fontSize: `min(${max}px, calc(100cqw / ${(value.length * 0.605).toFixed(2)}))` }}
        >
          {value}
        </span>
      </span>
      {copy && <CopyButton text={value} size="sm" className="shrink-0" label={`Copy ${label}`} />}
      {href && (
        <a href={href} target={href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer" aria-label={`Open ${label} in the explorer`} className="shrink-0 p-1 text-text-muted hover:text-primary">
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      )}
    </span>
  )
}

/** Label with a full one-line value. Hashes and other very long values go under their label to stay readable. */
export function FullLine({ label, value, href, name }: { label: string; value: string | null | undefined; href?: string | null; name?: string }) {
  const long = (value?.length ?? 0) > FITS
  return (
    <div className={cn('min-w-0 text-text-primary', !long && 'flex items-center gap-1.5')}>
      <span className={cn('shrink-0 text-[11px] leading-4 text-text-muted', long ? 'block' : 'w-11')}>{label}</span>
      <FullAddress value={value} href={href} label={name ?? label.toLowerCase()} />
    </div>
  )
}
