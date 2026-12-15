import Link from 'next/link'
import { CommunityChannels } from '@/components/layout/CommunityChannels'
import { StaticPageNav } from '@/components/ui/StaticPageNav'
import { buildMeta } from '@/lib/metadata'
import { Hint } from '@/components/ui/Hint'
import { SUPPORT_EMAIL, supportMailto } from '@/lib/contact'

export const metadata = buildMeta(
  'RupChain Community — Telegram & WhatsApp',
  'Join the RupChain community: chat with traders on Telegram, follow official announcements, and get news on our WhatsApp channel.',
  '/community',
)

export default function CommunityPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 py-10 pb-16 space-y-6">
      <StaticPageNav />

      <div className="space-y-2 text-center">
        <h1 className="inline-flex items-center gap-1.5 text-3xl font-black text-text-primary">
          Join the community
          <Hint title="Our channels">Connect with fellow traders, follow official updates and get help fast. Pick the channel that suits you.</Hint>
        </h1>
      </div>

      <CommunityChannels />

      {/* Safety note: important for a crypto community */}
      <p className="flex items-center justify-center gap-1 text-xs text-text-muted">
        <span className="font-semibold text-warning">Stay safe:</span> staff never DM you first.
        <Hint kind="info" title="Stay safe">
          RupChain staff will never DM you first asking for your password, 2FA code, seed phrase or payment. These are our only official channels. Anyone else claiming to be RupChain is a scam.
        </Hint>
      </p>

      <div className="text-center text-sm text-text-muted">
        Prefer to reach us directly?{' '}
        <Link href="/help" className="text-primary hover:underline">Help Centre</Link>
        {' '}·{' '}
        <a href={supportMailto('RupChain Support')} className="text-primary hover:underline">{SUPPORT_EMAIL}</a>
      </div>
    </div>
  )
}
