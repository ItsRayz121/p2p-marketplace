'use client'
import type { ListLive } from '@/lib/listLive'

const SENTENCE = {
  offline: "You're offline. Showing the last listings we loaded; they may be out of date.",
  failed: "Couldn't refresh listings. Showing the last ones we loaded; they may be out of date.",
  stale: 'These listings may be out of date.',
} as const

/**
 * Persistent, quiet status for a polled list.
 *  - A persistent screen-reader-only status region holds ONLY the fixed sentence, so it is announced
 *    when the state changes and never on a clock tick.
 *  - The visible banner repeats it (hidden from assistive tech to avoid double reading) and adds the
 *    changing "last checked" time plus a Retry button.
 *  - A healthy list shows nothing here; its "checked" time lives in the page subtitle.
 */
export function ListingsLiveStatus({ live, onRetry, retrying }: { live: ListLive; onRetry: () => void; retrying: boolean }) {
  const { state, ago } = live
  const sentence = state === 'ok' ? null : SENTENCE[state]

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">{sentence}</div>
      {sentence && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200">
          <span className="min-w-0 flex-1">
            <span aria-hidden="true">{sentence}</span>
            {ago && <span className="ml-1">(Last checked {ago}.)</span>}
          </span>
          {state !== 'offline' && (
            <button
              type="button"
              onClick={() => { if (!retrying) onRetry() }}
              aria-disabled={retrying}
              className="inline-flex min-h-11 items-center rounded-lg border border-amber-400 px-3 text-sm font-semibold hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:min-h-0 sm:py-1 dark:hover:bg-amber-900/40"
            >
              {retrying ? 'Checking…' : 'Retry'}
            </button>
          )}
        </div>
      )}
    </>
  )
}
