import type { Metadata } from 'next'
import { buildMeta } from '@/lib/metadata'

export const metadata: Metadata = buildMeta(
  'Buy & Sell Community Tokens — RUBI, SIDRA and More',
  'Buy and sell community tokens like RUBI and SIDRA with USDT, directly with KYC-verified traders, with a real dispute team if a trade goes wrong.',
  '/ctm',
)

export default function CtmLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
