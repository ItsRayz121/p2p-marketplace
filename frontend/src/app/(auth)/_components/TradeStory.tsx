import { Smartphone, CircleCheck, Wallet } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

// One example trade, told in the order it happens. It shows the no-custody model
// rather than claiming it: money and crypto each go straight from one trader to
// the other. Plays once on load (data-rise, globals.css); reduced motion shows it static.
const STEPS: { Icon: LucideIcon; title: string; detail: string }[] = [
  { Icon: Smartphone, title: 'Buyer pays PKR 29,100', detail: 'By JazzCash, straight to the seller' },
  { Icon: CircleCheck, title: 'Seller confirms it arrived', detail: 'In their own JazzCash account' },
  { Icon: Wallet, title: '100 USDT reaches the buyer', detail: 'Sent to their wallet, checked on-chain' },
]

export function TradeStory() {
  return (
    <figure className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
      <figcaption className="text-sm text-white/60">Example trade at PKR 291 per USDT</figcaption>
      <ol className="mt-5">
        {STEPS.map(({ Icon, title, detail }, i) => (
          <li
            key={title}
            data-rise=""
            style={{ '--rise-i': i + 2 } as React.CSSProperties}
            className="relative flex gap-4 pb-6 last:pb-0"
          >
            {/* The connector to the next step. */}
            {i < STEPS.length - 1 && (
              <span aria-hidden className="absolute left-[1.0625rem] top-10 bottom-1 w-px bg-white/15" />
            )}
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-teal/15 text-brand-teal">
              <Icon className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.75} aria-hidden />
            </span>
            <span className="pt-1">
              <span className="block text-[0.9375rem] font-medium text-white">{title}</span>
              <span className="mt-0.5 block text-sm text-white/65">{detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </figure>
  )
}
