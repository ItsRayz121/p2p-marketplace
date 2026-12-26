import type { WalletBalance } from '@/lib/api'
import { Button } from '@/components/ui/Button'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { Hint } from '@/components/ui/Hint'
import { supportMailto } from '@/lib/contact'

/** Networks RupChain can pay a withdrawal out on. */
export const PAYOUT_NETWORKS = new Set(['BEP20', 'APTOS', 'Aptos'])

const show = (v: string) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 6 })

/** What is in the user's RupChain wallet, at the top of the Wallet page on every tab. Shows nothing when it is empty. */
export function WalletBalanceRow({ balances, onWithdraw }: { balances: WalletBalance[]; onWithdraw: (b: WalletBalance) => void }) {
  const held = balances.filter((b) => Number(b.total) > 0)
  if (held.length === 0) return null
  return (
    <section aria-label="RupChain wallet" className="rounded-xl border border-border bg-surface shadow-card">
      <h2 className="flex items-center gap-1.5 px-4 pt-3 text-sm font-semibold text-text-primary">
        RupChain wallet
        <Hint title="RupChain wallet">Money held in your RupChain account, such as referral earnings and rewards. Withdraw it to your own address. Every withdrawal is reviewed before it is sent.</Hint>
      </h2>
      <ul className="divide-y divide-border">
        {held.map((b) => (
          <li key={`${b.coin}-${b.network}`} className="flex items-center gap-3 px-4 py-3">
            <EntityLogo type="token" slug={b.coin} size="sm" className="flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="break-words font-bold tabular-nums text-text-primary">{show(b.available)} {b.coin}</p>
              <p className="text-xs text-text-muted">{b.network}{Number(b.locked) > 0 ? ` · ${show(b.locked)} locked` : ''}</p>
            </div>
            {PAYOUT_NETWORKS.has(b.network ?? '') ? (
              <Button size="sm" onClick={() => onWithdraw(b)} disabled={Number(b.available) <= 0} aria-label={`Withdraw ${b.coin} on ${b.network}`}>Withdraw</Button>
            ) : (
              <a href={supportMailto(`Move my ${b.coin} from ${b.network}`)} className="text-sm font-medium text-primary hover:underline">Contact support to withdraw</a>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
