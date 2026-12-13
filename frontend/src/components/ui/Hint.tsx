'use client'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, HelpCircle, Info } from 'lucide-react'
import { AnchoredMenu } from './AnchoredMenu'
import { cn } from '@/lib/utils'

/**
 * Small icon that opens a short explanation on tap, click or Enter.
 *  - kind="help"  (?)  what a setting or section does
 *  - kind="info"  (i)  facts: counts, limits, formats, config key names
 *  - kind="issue" (!)  a problem next to the thing it affects. Shows what is wrong and
 *    how to fix it, plus a "Noted" button. Noting hides the icon in this browser until
 *    `issueKey` changes, so include the condition in the key (e.g. `tron-wallet:missing`).
 */
type Kind = 'help' | 'info' | 'issue'

const NOTED_PREFIX = 'rc-hint-noted:'

function readNoted(key: string): boolean {
  try { return localStorage.getItem(NOTED_PREFIX + key) === '1' } catch { return false }
}

export interface HintProps {
  kind?: Kind
  /** Short heading in the popover. Also the button's accessible name when given. */
  title?: string
  /** Main text. Keep it to a sentence or two. */
  children: ReactNode
  /** issue only: how to fix it. */
  fix?: ReactNode
  /** issue only: enables "Noted". Change the key when the condition changes. */
  issueKey?: string
  /** Accessible name for the icon when there is no title. */
  label?: string
  className?: string
}

const ICON: Record<Kind, typeof Info> = { help: HelpCircle, info: Info, issue: AlertTriangle }
const DEFAULT_LABEL: Record<Kind, string> = { help: 'What is this?', info: 'More info', issue: 'Problem: details' }

export function Hint({ kind = 'help', title, children, fix, issueKey, label, className }: HintProps) {
  const [open, setOpen] = useState(false)
  const [noted, setNoted] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    if (kind === 'issue' && issueKey) setNoted(readNoted(issueKey))
  }, [kind, issueKey])

  if (noted) return null

  const Icon = ICON[kind]
  const note = () => {
    if (!issueKey) return
    try { localStorage.setItem(NOTED_PREFIX + issueKey, '1') } catch { /* private mode */ }
    setOpen(false)
    setNoted(true)
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        aria-label={title ? `${kind === 'issue' ? 'Problem: ' : ''}${title}` : (label ?? DEFAULT_LABEL[kind])}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o) }}
        className={cn(
          // 32px tap target around a 16px glyph, without growing the line.
          'relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full align-middle',
          'before:absolute before:-inset-2 before:content-[""]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
          kind === 'issue' ? 'text-warning hover:text-warning-hover' : 'text-text-muted hover:text-text-primary',
          className,
        )}
      >
        <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
      </button>
      <AnchoredMenu anchorRef={btnRef} open={open} onClose={close} width={popoverWidth()} desiredMaxH={320}>
        <div
          id={id}
          role="dialog"
          aria-label={title ?? DEFAULT_LABEL[kind]}
          className={cn(
            'max-h-[inherit] overflow-y-auto rounded-xl border bg-surface p-3 text-left text-sm shadow-card-lg',
            kind === 'issue' ? 'border-warning/40' : 'border-border',
          )}
        >
          {title && (
            <p className={cn('mb-1 flex items-center gap-1.5 font-semibold', kind === 'issue' ? 'text-warning' : 'text-text-primary')}>
              {kind === 'issue' && <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />}
              {title}
            </p>
          )}
          <div className="space-y-1.5 leading-snug text-text-secondary">{children}</div>
          {fix && (
            <div className="mt-2 rounded-lg bg-surface-alt px-2.5 py-2 leading-snug text-text-secondary">
              <span className="font-medium text-text-primary">How to fix: </span>{fix}
            </div>
          )}
          {kind === 'issue' && issueKey && (
            <div className="mt-2.5 flex justify-end">
              <button
                type="button"
                onClick={note}
                className="min-h-[36px] rounded-lg border border-border px-3 text-sm font-medium text-text-primary hover:bg-surface-alt"
              >
                Noted
              </button>
            </div>
          )}
        </div>
      </AnchoredMenu>
    </>
  )
}

function popoverWidth(): number {
  if (typeof window === 'undefined') return 288
  return Math.min(300, window.innerWidth - 16)
}

/** A label followed by a hint icon, kept on one baseline. */
export function LabelWithHint({ children, hint, className }: { children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <span>{children}</span>
      {hint}
    </span>
  )
}
