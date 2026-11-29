import type { Metadata } from 'next'
import { buildMeta } from '@/lib/metadata'

export const metadata: Metadata = buildMeta(
  'USDT Marketplace — Buy & Sell USDT P2P',
  'Buy and sell USDT with KYC-verified traders. Pay directly with JazzCash, Easypaisa or bank transfer. RupChain never holds your money, and P2P trades are fee-free.',
  '/marketplace',
)

export default function MarketplaceLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
