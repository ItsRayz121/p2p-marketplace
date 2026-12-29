'use client'
import { setAdLayout, useAdLayout } from '@/lib/adLayout'

/** Swaps the look of the ads for this viewer only, in both markets. Lives in the "More options" menu of the filter bar. */
export function AdLayoutSwitch({ onDone }: { onDone?: () => void }) {
  const legacy = useAdLayout() === 'legacy'
  return (
    <button
      autoFocus // the menu is drawn at the end of the page, so Tab would not reach it
      type="button"
      onClick={() => { setAdLayout(legacy ? 'hybrid' : 'legacy'); onDone?.() }}
      className="flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm text-text-primary hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40"
    >
      {legacy ? 'Use compact layout' : 'Revert to previous layout'}
    </button>
  )
}
