import Link from 'next/link'
import { cn } from '@/lib/utils'
import { UserAvatar } from '@/components/ui/UserAvatar'

/** A person in an admin list: photo (or initials) and a name that opens their profile. */
export function UserChip({ id, name, avatarUrl, className, plain = false }: {
  id?: string | null
  name: string | null | undefined
  avatarUrl?: string | null
  className?: string
  /** Leave the photo out where two people share a line. */
  plain?: boolean
}) {
  const text = name || (id ? `user ${id.slice(-6)}` : 'Guest')
  const inner = (
    <>
      {!plain && <UserAvatar name={text} avatarUrl={avatarUrl} size="mini" />}
      <span className="truncate">{text}</span>
    </>
  )
  const cls = cn('inline-flex min-w-0 max-w-full items-center gap-1.5 align-middle font-medium', className)
  return id
    ? <Link href={`/admin/users/${id}`} className={cn(cls, 'text-primary hover:underline')}>{inner}</Link>
    : <span className={cn(cls, 'text-text-primary')}>{inner}</span>
}
