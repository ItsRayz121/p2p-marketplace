import Link from 'next/link'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { TRUST_CLAIMS } from '@/lib/claims'
import { TradeStory } from './_components/TradeStory'

// Sign-in, sign-up and the rest of the account-access flow share this frame:
// on large screens a navy panel explains how a trade works next to the form; on
// phones a slim navy bar keeps the brand and the one claim that matters most.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="hidden bg-brand-navy text-white lg:flex lg:flex-col lg:justify-between lg:px-12 lg:py-10 xl:px-16">
        <Link href="/" className="flex w-fit items-center gap-2.5 rounded-lg focus-visible:outline-white">
          <BrandLogo size={36} className="h-9 w-9" />
          <span className="text-xl font-semibold tracking-tight">RupChain</span>
        </Link>

        <div className="max-w-md">
          <h2 data-rise="" style={{ '--rise-i': 0 } as React.CSSProperties} className="text-[2rem] font-semibold leading-[1.15] tracking-[-0.02em] [text-wrap:balance]">
            Trade USDT directly with verified traders
          </h2>
          <p data-rise="" style={{ '--rise-i': 1 } as React.CSSProperties} className="mt-4 text-base leading-relaxed text-white/70 [text-wrap:pretty]">
            {TRUST_CLAIMS.noCustody.text}
          </p>
          <div className="mt-8">
            <TradeStory />
          </div>
        </div>

        <ul className="flex flex-col gap-2 text-sm text-white/60">
          <li>{TRUST_CLAIMS.verifiedPosters.short}</li>
          <li>{TRUST_CLAIMS.disputes.short}</li>
        </ul>
      </aside>

      <div className="flex min-h-dvh flex-col lg:min-h-0">
        <header className="bg-brand-navy px-4 py-4 text-white lg:hidden">
          <Link href="/" className="flex w-fit items-center gap-2 rounded-lg focus-visible:outline-white">
            <BrandLogo size={30} className="h-[1.875rem] w-[1.875rem]" />
            <span className="text-lg font-semibold tracking-tight">RupChain</span>
          </Link>
          <p className="mt-2 text-sm text-white/70">{TRUST_CLAIMS.noCustody.short}. You pay each other directly.</p>
        </header>

        <main className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center sm:px-8 sm:py-12">
          <div data-rise="" style={{ '--rise-i': 0 } as React.CSSProperties} className="w-full max-w-[26rem]">
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}
