import { Suspense } from 'react'
import Link from 'next/link'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { TRUST_CLAIMS } from '@/lib/claims'
import { DesktopShowcase, DesktopShowcaseFallback, MobileShowcase, MobileShowcaseFallback } from './_components/AuthShowcase'

// Sign-in, sign-up and the rest of the account-access flow share this frame.
// Large screens: a navy panel lays out everything one account opens up (USDT
// P2P, community tokens, gas on every chain with its fee) beside the form.
// Phones: the same three things as one line each above the form.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="hidden bg-brand-navy text-white lg:flex lg:flex-col lg:justify-between lg:gap-8 lg:px-12 lg:py-10 xl:px-16">
        <Link href="/" className="flex w-fit items-center gap-2.5 rounded-lg focus-visible:outline-white">
          <BrandLogo size={36} className="h-9 w-9" />
          <span className="text-xl font-semibold tracking-tight">RupChain</span>
        </Link>

        <div className="max-w-xl">
          <h2 data-rise="" style={{ '--rise-i': 0 } as React.CSSProperties} className="text-[2.25rem] font-semibold leading-[1.12] tracking-[-0.025em] [text-wrap:balance]">
            One account for USDT, community tokens and gas
          </h2>
          <p data-rise="" style={{ '--rise-i': 1 } as React.CSSProperties} className="mt-3.5 text-base leading-relaxed text-white/70 [text-wrap:pretty]">
            Buy and sell crypto directly with verified traders, trade the community tokens you hold, and top up gas on any chain we support.
          </p>
          <div data-rise="" style={{ '--rise-i': 2 } as React.CSSProperties} className="mt-7">
            <Suspense fallback={<DesktopShowcaseFallback />}>
              <DesktopShowcase />
            </Suspense>
          </div>
        </div>

        <ul className="flex flex-wrap gap-x-6 gap-y-1.5 text-sm text-white/60">
          <li>{TRUST_CLAIMS.verifiedPosters.short}</li>
          <li>{TRUST_CLAIMS.onChain.short}</li>
          <li>{TRUST_CLAIMS.disputes.short}</li>
        </ul>
      </aside>

      <div className="flex min-h-dvh flex-col bg-brand-navy lg:min-h-0 lg:bg-canvas">
        <header className="px-5 pb-6 pt-5 text-white lg:hidden">
          <Link href="/" className="flex w-fit items-center gap-2 rounded-lg focus-visible:outline-white">
            <BrandLogo size={30} className="h-[1.875rem] w-[1.875rem]" />
            <span className="text-lg font-semibold tracking-tight">RupChain</span>
          </Link>
          <p className="mt-5 text-[1.5rem] font-semibold leading-[1.15] tracking-[-0.02em] [text-wrap:balance]">
            One account for USDT, community tokens and gas
          </p>
          <Suspense fallback={<MobileShowcaseFallback />}>
            <MobileShowcase />
          </Suspense>
        </header>

        <main className="flex flex-1 items-start justify-center rounded-t-[1.25rem] bg-canvas px-4 py-8 sm:items-center sm:px-8 sm:py-12 lg:rounded-none">
          <div data-rise="" style={{ '--rise-i': 0 } as React.CSSProperties} className="w-full max-w-[26rem]">
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}
