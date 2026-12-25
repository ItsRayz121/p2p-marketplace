import type { Metadata } from 'next'
import { buildMeta } from '@/lib/metadata'
import GasChrome from './_components/GasChrome'

export const metadata: Metadata = buildMeta(
  'Crypto Gas Fees — Top Up Any Blockchain',
  'Buy gas fees for TRON, BNB Chain, Ethereum, Solana, and 10+ blockchains. Pay with USDT or local payment methods.',
  '/gas',
)

export default function GasLayout({ children }: { children: React.ReactNode }) {
  return <GasChrome>{children}</GasChrome>
}
