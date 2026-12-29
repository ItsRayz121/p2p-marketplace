'use client'
import type { ReactNode } from 'react'
import { History } from 'lucide-react'

export interface TickerBannerItem {
  key: string
  node: ReactNode
}

/** Shortest run that still fills a wide screen, so a feed with only two or
 * three trades never leaves an empty gap before the loop restarts. */
const MIN_RUN = 8

/** Horizontal auto-scrolling strip of recent activity (trades, gas purchases, …).
 * Shared by CTM, USDT Marketplace, Gas Fees and the Home page so the ticker
 * mechanics (and scroll pacing) stay identical everywhere it's used.
 *
 * The track holds two identical runs and slides by exactly one run, so the
 * loop has no visible seam. The second run is hidden from assistive tech.
 * Hover or keyboard focus pauses it; with reduced motion it stops and the row
 * scrolls by hand instead. */
export function TickerBanner({
  items,
  label = 'Recent trades',
  secondsPerItem = 6,
  minDurationSeconds = 30,
  className = 'mb-4',
  plain = false,
}: {
  items: TickerBannerItem[]
  label?: string
  secondsPerItem?: number
  minDurationSeconds?: number
  className?: string
  /** No box: a history icon and a thin rule below, for the market pages. */
  plain?: boolean
}) {
  if (!items.length) return null
  const repeat = Math.ceil(MIN_RUN / items.length)
  const run = Array.from({ length: repeat }, (_, r) => items.map((it) => ({ ...it, key: `${it.key}-${r}` }))).flat()
  const duration = Math.max(run.length * secondsPerItem, minDurationSeconds)

  // Only the first copy of each item is announced or shown with reduced motion;
  // the padding repeats and the whole second run exist for the loop alone.
  const renderRun = (second: boolean) => (
    <ul className="flex shrink-0 items-stretch" aria-hidden={second || undefined}>
      {run.map((it, i) => {
        const repeat = second || i >= items.length
        return (
          <li
            key={it.key}
            aria-hidden={(!second && repeat) || undefined}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-r border-border text-[13px] leading-5 ${plain ? 'my-2 px-3' : 'px-4 py-2.5'} ${repeat ? 'motion-reduce:hidden' : ''}`}
          >
            {it.node}
          </li>
        )
      })}
    </ul>
  )

  return (
    <section
      aria-label={label}
      className={`group flex items-stretch overflow-hidden ${plain ? 'border-b border-border' : 'rounded-xl border border-border bg-surface'} ${className}`}
    >
      {plain ? (
        <div className="flex shrink-0 items-center gap-1.5 pr-1 text-[13px] font-semibold text-primary">
          <History size={15} aria-hidden />Recent
        </div>
      ) : (
      <div className="flex shrink-0 items-center gap-2 border-r border-border bg-surface-alt px-3 sm:px-4">
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-primary" />
        <span className="whitespace-nowrap text-xs font-medium text-text-secondary">
          <span className="sm:hidden">Recent</span>
          <span className="hidden sm:inline">{label}</span>
        </span>
      </div>
      )}
      <div
        className="relative min-w-0 flex-1 overflow-hidden [mask-image:linear-gradient(to_right,transparent,#000_20px,#000_calc(100%-32px),transparent)] motion-reduce:overflow-x-auto motion-reduce:[mask-image:none]"
      >
        <div
          className="flex w-max animate-[marquee_linear_infinite] group-hover:[animation-play-state:paused] group-focus-within:[animation-play-state:paused]"
          style={{ animationDuration: `${duration}s` }}
        >
          {renderRun(false)}
          {renderRun(true)}
        </div>
      </div>
    </section>
  )
}
