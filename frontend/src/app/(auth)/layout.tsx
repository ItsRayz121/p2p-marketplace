import { Suspense } from 'react'
import Link from 'next/link'
import { ShieldCheck } from 'lucide-react'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { TRUST_CLAIMS } from '@/lib/claims'
import { ShowcaseRows, ShowcaseRowsFallback } from './_components/AuthShowcase'

const TRUST = [TRUST_CLAIMS.noCustody.short, TRUST_CLAIMS.verifiedPosters.short, TRUST_CLAIMS.disputes.short]

// Sign-in, sign-up and the rest of the account-access flow share this frame.
// Large screens: a navy panel pinned to the viewport height sits beside the
// form, and the form is centred in the visible screen, so every sign-in option
// shows at once without scrolling. Phones: the form comes first on a clean page,
// with the same demo of what the account does underneath it.
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="hidden bg-brand-navy text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:justify-between lg:gap-6 lg:overflow-y-auto lg:px-12 lg:py-10 xl:px-16 [@media(max-height:720px)]:lg:py-6">
        <Link href="/" className="flex w-fit items-center gap-2.5 rounded-lg focus-visible:outline-white">
          <BrandLogo size={34} className="h-[2.125rem] w-[2.125rem]" />
          <span className="text-lg font-semibold tracking-tight">RupChain</span>
        </Link>

        <div className="max-w-[28rem]">
          <h2 data-rise="" style={{ '--rise-i': 0 } as React.CSSProperties} className="text-[2rem] font-semibold leading-[1.15] tracking-[-0.025em] [text-wrap:balance] xl:text-[2.25rem]">
            One account for USDT, community tokens and gas
          </h2>
          <p data-rise="" style={{ '--rise-i': 1 } as React.CSSProperties} className="mt-3 text-[0.9375rem] leading-relaxed text-white/65 [text-wrap:pretty] [@media(max-height:880px)]:hidden">
            Trade directly with verified people, hold the tokens your community uses, and never get stuck without gas.
          </p>
          <div data-rise="" style={{ '--rise-i': 2 } as React.CSSProperties} className="mt-6">
            <Suspense fallback={<ShowcaseRowsFallback tone="dark" />}>
              <ShowcaseRows tone="dark" />
            </Suspense>
          </div>
        </div>

        <ul className="flex flex-col gap-2 text-sm text-white/60 [@media(max-height:940px)]:hidden">
          {TRUST.map((claim) => (
            <li key={claim} className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-brand-teal" strokeWidth={1.75} aria-hidden />
              {claim}
            </li>
          ))}
        </ul>
      </aside>

      <div className="flex min-h-dvh flex-col">
        <header className="flex items-center px-5 pt-5 sm:px-8 lg:hidden">
          <Link href="/" className="flex w-fit items-center gap-2 rounded-lg">
            <BrandLogo size={30} className="h-[1.875rem] w-[1.875rem]" />
            <span className="text-lg font-semibold tracking-tight text-text-primary">RupChain</span>
          </Link>
        </header>

        <main className="flex flex-1 justify-center px-5 pb-10 pt-10 sm:items-center sm:px-8 sm:py-12">
          <div data-rise="" style={{ '--rise-i': 0 } as React.CSSProperties} className="w-full max-w-[25rem]">
            {children}

            <section aria-label="What your account includes" className="mt-10 lg:hidden">
              <Suspense fallback={<ShowcaseRowsFallback tone="light" />}>
                <ShowcaseRows tone="light" />
              </Suspense>
            </section>
          </div>
        </main>

        <footer className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 px-5 pb-6 text-[0.8125rem] text-text-muted sm:justify-between sm:px-8">
          <span>© {new Date().getFullYear()} RupChain</span>
          <nav className="flex gap-5" aria-label="Legal">
            <Link href="/terms" className="hover:text-text-primary">Terms</Link>
            <Link href="/privacy" className="hover:text-text-primary">Privacy</Link>
            <Link href="/help" className="hover:text-text-primary">Help</Link>
          </nav>
        </footer>
      </div>
    </div>
  )
}
