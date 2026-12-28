import { Hint } from '@/components/ui/Hint'
import { addressPattern } from '@/lib/addressRisk'

/** A warning icon beside a wallet address no normal wallet would have. Shows nothing for ordinary ones. */
export function AddressFlag({ address, className }: { address: string | null | undefined; className?: string }) {
  const risk = address ? addressPattern(address) : null
  if (!risk) return null
  return (
    <Hint kind="issue" title={risk.level === 'fake' ? 'Fake address' : 'Unusual address'} className={className} fix="Check the order and the account before you send anything.">
      {risk.reason}
    </Hint>
  )
}
