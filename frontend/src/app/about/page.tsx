import { CreditCard, Coins, ShieldCheck, BadgeDollarSign, BadgeCheck, Lock, Fuel, CheckCircle } from 'lucide-react'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { TRUST_CLAIMS } from '@/lib/claims'
import { supportMailto } from '@/lib/contact'
import { StaticPageNav } from '@/components/ui/StaticPageNav'
import { buildMeta } from '@/lib/metadata'

export const metadata = buildMeta(
  'About RupChain — P2P Crypto Marketplace',
  'RupChain is a peer-to-peer crypto marketplace: USDT trades with KYC-verified ad posters, local payment methods, community tokens and a multi-chain gas station. RupChain never holds your money.',
  '/about',
)

const FEATURES = [
  { Icon: Lock,            title: TRUST_CLAIMS.noCustody.title,       desc: TRUST_CLAIMS.noCustody.text },
  { Icon: BadgeCheck,      title: TRUST_CLAIMS.verifiedPosters.title, desc: TRUST_CLAIMS.verifiedPosters.text },
  { Icon: ShieldCheck,     title: TRUST_CLAIMS.onChain.title,         desc: TRUST_CLAIMS.onChain.text },
  { Icon: BadgeDollarSign, title: TRUST_CLAIMS.noFee.title,           desc: TRUST_CLAIMS.noFee.text },
  { Icon: CreditCard,      title: 'Local payments',                   desc: 'Pay and get paid with JazzCash, Easypaisa or bank transfer.' },
  { Icon: Coins,           title: 'Community tokens',                 desc: 'Trade BKR, SIDRA and other community tokens with verified traders.' },
  { Icon: Fuel,            title: 'Gas top-ups',                      desc: 'Top up gas on supported chains and pay in PKR with JazzCash or Easypaisa.' },
]

export default function AboutPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 py-10 pb-16 space-y-10">
      <StaticPageNav />
      {/* Hero */}
      <div className="text-center space-y-3">
        <BrandLogo size={64} className="w-16 h-16 mx-auto" />
        <h1 className="text-3xl font-black text-text-primary">About RupChain</h1>
        <p className="text-text-muted text-base max-w-xl mx-auto">
          A peer-to-peer crypto marketplace for USDT, community tokens and gas top-ups, where traders pay each other directly.
        </p>
      </div>

      {/* Mission */}
      <section className="bg-surface shadow-card border border-border rounded-2xl p-6 space-y-3">
        <h2 className="text-xl font-bold text-text-primary">Our Mission</h2>
        <p className="text-text-muted leading-relaxed">
          RupChain exists to give everyone access to the global crypto economy. We believe financial freedom shouldn&apos;t
          be limited by geography. By connecting buyers and sellers directly, we remove intermediaries, reduce costs, and
          put control back in your hands.
        </p>
      </section>

      {/* Why RupChain */}
      <section>
        <h2 className="text-xl font-bold text-text-primary mb-4">Why RupChain?</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {FEATURES.map(({ Icon, title, desc }) => (
            <div key={title} className="bg-surface shadow-card border border-border rounded-xl p-4 space-y-2">
              <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">
                <Icon size={18} className="text-primary" />
              </div>
              <h3 className="text-sm font-bold text-text-primary">{title}</h3>
              <p className="text-sm text-text-muted">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Security */}
      <section className="bg-surface shadow-card border border-border rounded-2xl p-6 space-y-4">
        <h2 className="text-xl font-bold text-text-primary">How we keep trades honest</h2>
        <div className="space-y-3">
          {[
            { label: 'No custody', desc: TRUST_CLAIMS.noCustody.text },
            { label: 'KYC for ad posters', desc: TRUST_CLAIMS.verifiedPosters.text },
            { label: 'Dispute resolution', desc: TRUST_CLAIMS.disputes.text },
            { label: 'Two-factor authentication', desc: 'Protect your account with a code from an authenticator app.' },
            { label: 'ID data encryption', desc: 'Sensitive identity documents are encrypted and stored securely.' },
          ].map((item) => (
            <div key={item.label} className="flex items-start gap-3">
              <div className="w-5 h-5 rounded-full bg-success/10 text-success flex items-center justify-center flex-shrink-0 mt-0.5">
                <CheckCircle size={12} className="text-success" />
              </div>
              <div>
                <p className="text-sm font-semibold text-text-primary">{item.label}</p>
                <p className="text-sm text-text-muted">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Contact */}
      <section className="bg-primary/5 border border-primary/20 rounded-2xl p-6 text-center space-y-3">
        <h2 className="text-xl font-bold text-text-primary">Get in Touch</h2>
        <p className="text-sm text-text-muted">Have questions or need support? We&apos;re here to help.</p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <a
            href={supportMailto('RupChain Support')}
            className="inline-flex items-center justify-center gap-2 bg-primary text-white px-4 py-2.5 rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors"
          >
            Email Support
          </a>
          <span className="inline-flex items-center justify-center gap-2 bg-surface border border-border text-text-muted px-4 py-2.5 rounded-lg text-sm font-medium cursor-not-allowed">
            Telegram — Coming soon
          </span>
        </div>
        <p className="text-xs text-text-muted">More channels coming soon: WhatsApp · Telegram · Facebook · X · Instagram</p>
      </section>
    </div>
  )
}
