import Link from 'next/link'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { CommunityIconLinks } from '@/components/layout/CommunityChannels'
import { SUPPORT_EMAIL } from '@/lib/contact'
import { TrustBox } from '@/components/marketing/TrustBox'

export default function Footer() {
  return (
    <footer className="bg-surface border-t border-border">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-8 sm:pt-16">
        <div className="grid grid-cols-2 gap-x-8 gap-y-10 sm:grid-cols-4 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">

          {/* Brand */}
          <div className="col-span-2 sm:col-span-1">
            <Link href="/" className="flex items-center gap-2 mb-3">
              <BrandLogo size={32} className="w-8 h-8" />
              <span className="text-lg font-semibold tracking-[-0.01em] text-text-primary">RupChain</span>
            </Link>
            <p className="max-w-xs text-sm text-text-secondary leading-relaxed">
              A peer-to-peer crypto marketplace for buying and selling USDT with local payment methods
            </p>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="mt-3 inline-block py-1 text-sm text-text-secondary underline decoration-border-strong underline-offset-4 hover:text-text-primary">
              {SUPPORT_EMAIL}
            </a>
            <CommunityIconLinks className="mt-4" />
          </div>

          {/* Products */}
          <div>
            <h3 className="mb-4 text-sm font-semibold text-text-primary">Products</h3>
            <nav className="space-y-1 sm:space-y-2">
              <FooterLink href="/marketplace">USDT marketplace</FooterLink>
              <FooterLink href="/ctm">Community tokens</FooterLink>
              <FooterLink href="/gas">Gas top-ups</FooterLink>
              <FooterLink href="/markets/usdt">USDT to PKR price</FooterLink>
              <FooterLink href="/markets">Token markets</FooterLink>
              <FooterLink href="/fees">Fee schedule</FooterLink>
              <FooterLink href="/tracker">Portfolio tracker</FooterLink>
            </nav>
          </div>

          {/* Account */}
          <div>
            <h3 className="mb-4 text-sm font-semibold text-text-primary">Account</h3>
            <nav className="space-y-1 sm:space-y-2">
              <FooterLink href="/register">Create account</FooterLink>
              <FooterLink href="/login">Log in</FooterLink>
              <FooterLink href="/kyc">Identity verification</FooterLink>
              <FooterLink href="/referral">Referral program</FooterLink>
              <FooterLink href="/leaderboard">Leaderboard</FooterLink>
              <FooterLink href="/levels">Trader levels</FooterLink>
            </nav>
          </div>

          {/* Company */}
          <div>
            <h3 className="mb-4 text-sm font-semibold text-text-primary">Company</h3>
            <nav className="space-y-1 sm:space-y-2">
              <FooterLink href="/about">About</FooterLink>
              <FooterLink href="/community">Community</FooterLink>
              <FooterLink href="/help">Help center</FooterLink>
              <FooterLink href="/terms">Terms of service</FooterLink>
              <FooterLink href="/privacy">Privacy policy</FooterLink>
            </nav>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-4 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-text-muted">
            &copy; {new Date().getFullYear()} RupChain. All rights reserved.
          </p>
          <div className="w-full max-w-[220px]">
            <TrustBox variant="reviewCollector" />
          </div>
        </div>
        <div className="mt-4">
          <p className="max-w-2xl text-xs leading-relaxed text-text-muted">
            Crypto trading involves risk. Only trade what you can afford to lose.
            RupChain does not provide financial advice.
          </p>
          <p className="mt-2 text-xs text-text-muted">
            USD/PKR exchange rate:{' '}
            <a
              href="https://www.exchangerate-api.com"
              target="_blank"
              rel="noopener noreferrer"
              className="underline-offset-2 hover:text-text-secondary hover:underline"
            >
              Rates By Exchange Rate API
            </a>
          </p>
        </div>
      </div>
    </footer>
  )
}

function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="block py-1.5 text-sm text-text-secondary transition-colors duration-150 hover:text-text-primary sm:py-0.5">
      {children}
    </Link>
  )
}
