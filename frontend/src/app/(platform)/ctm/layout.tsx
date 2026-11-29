import type { Metadata } from 'next'
import { buildMeta } from '@/lib/metadata'

export const metadata: Metadata = buildMeta(
  'Community Token Market — Trade Community Tokens P2P',
  'Buy and sell community tokens like BKR and SIDRA directly with KYC-verified traders, with a real dispute team if a trade goes wrong.',
  '/ctm',
)

export default function CtmLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
