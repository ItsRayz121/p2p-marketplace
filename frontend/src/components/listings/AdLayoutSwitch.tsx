'use client'
import { setAdLayout, useAdLayout } from '@/lib/adLayout'
import { cn } from '@/lib/utils'

/**
 * Swaps the look of the ads for this viewer only, in both markets. Goes last inside the filter row (`relative`): beside
 * Clear on a phone, and in the gap under the filters on wider screens, so it never pushes the ads down.
 */
export function AdLayoutSwitch({ className }: { className?: string }) {
  const legacy = useAdLayout() === 'legacy'
  return (
    <button
      type="button"
      onClick={() => setAdLayout(legacy ? 'hybrid' : 'legacy')}
      className={cn('min-h-11 rounded-lg border border-border bg-surface px-2 py-2 text-xs leading-tight text-text-secondary transition-colors hover:bg-surface-alt hover:text-text-primary sm:absolute sm:right-0 sm:top-full sm:min-h-6 sm:rounded sm:border-0 sm:bg-transparent sm:px-0 sm:py-0 sm:underline sm:underline-offset-2 sm:hover:bg-transparent', className)}
    >
      {legacy ? 'Use compact layout' : 'Revert to previous layout'}
    </button>
  )
}
