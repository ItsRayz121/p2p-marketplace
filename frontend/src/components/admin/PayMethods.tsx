import { Hint } from '@/components/ui/Hint'

/** The first payment method, with the rest behind an info icon. */
export function PayMethods({ names }: { names: string[] | null | undefined }) {
  const list = [...new Set(names ?? [])]
  if (list.length === 0) return <span className="text-text-muted">—</span>
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1">
      <span className="truncate">{list[0]}</span>
      {list.length > 1 && <Hint kind="info" title="Payment methods">{list.join(', ')}</Hint>}
    </span>
  )
}
