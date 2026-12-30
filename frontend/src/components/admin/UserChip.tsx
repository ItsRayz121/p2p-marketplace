import Link from 'next/link'
import { BadgeCheck, Crown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { UserAvatar } from '@/components/ui/UserAvatar'

/** A person in an admin list: photo (or initials) and a name that opens their profile. */
export function UserChip({ id, name, avatarUrl, className, plain = false, kycLevel }: {
  id?: string | null
  name: string | null | undefined
  avatarUrl?: string | null
  className?: string
  /** Leave the photo out where two people share a line. */
  plain?: boolean
  /** Shows one icon after the name: a tick for basic KYC, a crown for enhanced. Nothing when not verified. */
  kycLevel?: string | null
}) {
  const text = name || (id ? `user ${id.slice(-6)}` : 'Guest')
  const inner = (
    <>
      {!plain && <UserAvatar name={text} avatarUrl={avatarUrl} size="mini" />}
      <span className="truncate">{text}</span>
      {kycLevel === 'basic' && <span title="KYC verified" className="shrink-0"><BadgeCheck role="img" aria-label="KYC verified" className="h-4 w-4 text-success" /></span>}
      {kycLevel === 'enhanced' && <span title="Enhanced KYC verified" className="shrink-0"><Crown role="img" aria-label="Enhanced KYC verified" className="h-4 w-4 text-warning" /></span>}
    </>
  )
  const cls = cn('inline-flex min-w-0 max-w-full items-center gap-1.5 align-middle font-medium', className)
  return id
    ? <Link href={`/admin/users/${id}`} className={cn(cls, 'text-primary hover:underline')}>{inner}</Link>
    : <span className={cn(cls, 'text-text-primary')}>{inner}</span>
}
