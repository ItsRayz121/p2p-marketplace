import { Badge } from '@/components/ui/Badge'
import type { GasChain } from '@/lib/api'
import { ChainLogo, CAT_LABELS } from './GasPrimitives'

/** One blockchain in the gas grid. The gas page puts it in a button, the homepage in a link. */
export const GAS_TILE_GRID = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4'
export const GAS_TILE = 'flex h-full min-h-[136px] flex-col items-center justify-center gap-2 rounded-xl border p-4 text-center transition-colors duration-150'
export const GAS_TILE_IDLE = 'border-border bg-surface hover:border-border-strong hover:bg-surface-alt/60'
export const GAS_TILE_OFF = 'opacity-50 cursor-not-allowed border-border bg-surface'

export const isGasChainOff = (chain: GasChain) => !chain.isActive || !chain.orderable

export function GasChainTileBody({ chain }: { chain: GasChain }) {
  const category = CAT_LABELS[chain.category] ?? chain.category
  const badge = chain.badge
    ? { label: chain.badge.label, variant: chain.badge.color === 'green' ? 'success' as const : chain.badge.color === 'yellow' ? 'warning' as const : 'default' as const }
    : chain.isAvailable
    ? { label: 'Active', variant: 'success' as const }
    : { label: 'Setup', variant: 'default' as const }
  return (
    <>
      <ChainLogo chain={chain} />
      <div className="min-w-0 w-full">
        <p className="truncate text-sm font-semibold text-text-primary">{chain.name}</p>
        <p className="truncate text-xs text-text-muted">
          {chain.symbol}
          {category && !chain.name.toLowerCase().includes(category.split(' ')[0].toLowerCase()) && <> · on {category}</>}
        </p>
      </div>
      <Badge variant={badge.variant} size="sm">{badge.label}</Badge>
    </>
  )
}
