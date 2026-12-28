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
