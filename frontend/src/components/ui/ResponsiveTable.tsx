'use client'
import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * A real table on wide screens, stacked cards below `breakpoint`.
 * Every column shows on the card too (label: value), so phones lose nothing.
 * Mark one column `primary` to use it as the card heading, and `actions` for buttons
 * that go in the card footer.
 *
 * First paint renders both views and CSS shows the right one (no layout shift). After
 * mount only the matching view stays in the DOM, so screen readers and tests see one copy.
 */
export interface Column<T> {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  /** Card heading on phones. */
  primary?: boolean
  /** Rendered at the bottom of the card on phones. */
  actions?: boolean
  /** Hide on the card (e.g. a value already shown in the heading). */
  hideOnCard?: boolean
  align?: 'left' | 'right' | 'center'
  className?: string
}

const SHOW_TABLE = { md: 'hidden md:block', lg: 'hidden lg:block' } as const
const SHOW_CARDS = { md: 'md:hidden', lg: 'lg:hidden' } as const
const MIN_WIDTH = { md: 768, lg: 1024 } as const

/** 'table' | 'cards' once mounted; null before (render both). Without matchMedia: table. */
export function useView(breakpoint: 'md' | 'lg'): 'table' | 'cards' | null {
  const [view, setView] = useState<'table' | 'cards' | null>(null)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') { setView('table'); return }
    const mq = window.matchMedia(`(min-width: ${MIN_WIDTH[breakpoint]}px)`)
    const update = () => setView(mq.matches ? 'table' : 'cards')
    update()
    mq.addEventListener?.('change', update)
    return () => mq.removeEventListener?.('change', update)
  }, [breakpoint])
  return view
}

export function ResponsiveTable<T>({
  rows,
  columns,
  rowKey,
  breakpoint = 'md',
  empty,
  onRowClick,
  className,
  caption,
  dense = false,
}: {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T, i: number) => string
  /** Admin pages use 'lg' (cards below 1024px). */
  breakpoint?: 'md' | 'lg'
  empty?: ReactNode
  onRowClick?: (row: T) => void
  className?: string
  caption?: string
  /** Cards as rows of three boxes, label over value (admin pages). */
  dense?: boolean
}) {
  const view = useView(breakpoint)
  if (rows.length === 0 && empty) return <>{empty}</>
  const primary = columns.find((c) => c.primary)
  const actions = columns.filter((c) => c.actions)
  const fields = columns.filter((c) => !c.primary && !c.actions && !c.hideOnCard)
  const alignCls = (a?: Column<T>['align']) => (a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left')

  return (
    <div className={className}>
      {view !== 'cards' && (
      <div className={cn(SHOW_TABLE[breakpoint], 'overflow-x-auto')}>
        <table className="w-full text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr className="border-b border-border text-xs text-text-muted">
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cn('px-3 py-2 font-medium', alignCls(c.align))}>{c.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={rowKey(r, i)}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={cn('border-b border-border last:border-0', onRowClick && 'cursor-pointer hover:bg-surface-alt')}
              >
                {columns.map((c) => (
                  <td key={c.key} className={cn('px-3 py-2.5 align-middle', alignCls(c.align), c.className)}>{c.cell(r)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}

      {view !== 'table' && (
      <ul className={cn(SHOW_CARDS[breakpoint], 'space-y-2')}>
        {rows.map((r, i) => (
          <li
            key={rowKey(r, i)}
            onClick={onRowClick ? () => onRowClick(r) : undefined}
            className={cn('rounded-xl border border-border bg-surface p-3 text-sm', onRowClick && 'cursor-pointer active:bg-surface-alt')}
          >
            {primary && <div className="mb-2 min-w-0 break-words font-medium text-text-primary">{primary.cell(r)}</div>}
            <dl className={cn('grid gap-x-3 gap-y-1.5', dense ? 'grid-cols-3' : 'grid-cols-[minmax(0,auto)_minmax(0,1fr)]')}>
              {fields.map((c) => (
                <div key={c.key} className={dense ? 'min-w-0' : 'contents'}>
                  <dt className="text-xs text-text-muted">{c.header}</dt>
                  <dd className={cn('min-w-0 break-words text-text-primary', !dense && 'text-right')}>{c.cell(r)}</dd>
                </div>
              ))}
            </dl>
            {actions.length > 0 && (
              <div className={cn('flex flex-wrap gap-2', dense ? 'mt-2' : 'mt-3 border-t border-border pt-3')} onClick={(e) => e.stopPropagation()}>
                {actions.map((c) => <div key={c.key} className="contents">{c.cell(r)}</div>)}
              </div>
            )}
          </li>
        ))}
      </ul>
      )}
    </div>
  )
}
