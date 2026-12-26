import { Hint } from '@/components/ui/Hint'

/** The "?" next to a Portfolio label. Opens on tap, click or Enter (a hover-only tip does nothing on a phone). */
export function InfoTip({ text, about }: { text: string; about?: string }) {
  return <Hint className="ml-1" label={about ? `About ${about}` : undefined}>{text}</Hint>
}
