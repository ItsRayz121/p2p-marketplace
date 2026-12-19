// Shared display helpers for CTM token pages.

export const RISK_COLORS: Record<string, string> = {
  low: 'bg-green-500/15 text-green-800 dark:text-green-300',
  medium: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300',
  high: 'bg-orange-500/15 text-orange-800 dark:text-orange-300',
  extreme: 'bg-red-500/15 text-red-800 dark:text-red-300',
}

const SETTLEMENT_LABEL: Record<string, string> = {
  MANUAL: 'Manual',
  ON_CHAIN: 'On-chain',
  HYBRID: 'Hybrid',
}

/** Short settlement label (matches the token list filter), never the raw enum. */
export function settlementShort(type?: string): string {
  return (type && SETTLEMENT_LABEL[type]) ?? 'Manual'
}
