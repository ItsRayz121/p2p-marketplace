'use client'
import { useCallback, useEffect, useState } from 'react'
import { Ban, Check, Lock, RotateCcw } from 'lucide-react'
import { FullAddress } from '@/components/ui/AddressText'
import { Hint } from '@/components/ui/Hint'
import { UserChip } from '@/components/admin/UserChip'
import { adminApi, type LinkedAccountGroup } from '@/lib/api'
import { fmtDate } from '@/lib/fmt'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { LoadingState } from '@/components/ui/LoadingState'
import { Section } from '@/components/ui/Section'

type Member = LinkedAccountGroup['members'][number]

const REASON: Record<Member['link'], string> = { address: 'Same wallet', ip: 'Same IP + name', name: 'Same name' }
const isHeld = (m: Member) => m.tradingHold && !m.canWithdraw
/** Still needs a decision: hold it, or mark it fine. */
const isOpen = (m: Member) => !m.isStaff && !m.isBanned && !m.cleared && !isHeld(m)

const iconBtn = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40'

function reasonText(m: Member, blocked: boolean): string {
  const people = (m.sharedWith ?? []).map((n) => `@${n}`).join(', ') + ((m.sharedMore ?? 0) > 0 ? ` and ${m.sharedMore} more` : '')
  if (m.link === 'name') return 'Only the full name matches an account in this group. That can be a stranger, so check first.'
  if (m.link === 'ip') return `Signed up from the same IP with the same full name${people ? ` as ${people}` : ''}.`
  return people ? `Used the same ${blocked ? 'blocked ' : ''}wallet address as ${people}.` : 'Used a blocked wallet address.'
}

function MemberRow({ m, blocked, onHold, onClear }: { m: Member; blocked: boolean; onHold: (ids: string[]) => void; onClear: (id: string, cleared: boolean) => void }) {
  const name = m.username ?? m.email
  return (
    <li className="flex items-center gap-2 py-1.5 text-sm">
      <UserChip id={m.id} name={m.username} avatarUrl={m.avatarUrl} kycLevel={m.kycLevel} className="shrink" />
      <span className="ml-auto flex shrink-0 items-center gap-0.5 whitespace-nowrap text-xs text-text-muted">
        {/* The extra badge leaves no room for the name on a phone; the hint still gives the reason. */}
        <span className={m.tradingHold && !isHeld(m) && !m.isBanned ? 'hidden sm:inline' : undefined}>{REASON[m.link]}</span>
        <Hint kind="info" title={m.fullName || 'Why this account is listed'}>
          <p>{reasonText(m, blocked)}</p>
          {m.sharedAddress && <p className="break-all font-mono text-xs">{m.sharedAddress}</p>}
          <p>Joined {fmtDate(m.createdAt)}</p>
        </Hint>
      </span>
      {/* Trading is stopped but withdrawals still work, so Hold stays available. */}
      {m.tradingHold && !isHeld(m) && !m.isBanned && <Badge variant="danger" size="sm">Trade hold</Badge>}
      {m.isSuspended && <Badge variant="warning" size="sm">Suspended</Badge>}
      {m.isStaff ? <Badge variant="default" size="sm">Staff</Badge>
        : m.isBanned ? <Badge variant="danger" size="sm">Banned</Badge>
          : isHeld(m) ? <Badge variant="danger" size="sm">On hold</Badge>
            : (
              <span className="flex shrink-0 items-center gap-1.5">
                {m.cleared ? (
                  <>
                    <Badge variant="success" size="sm">Fine</Badge>
                    <button type="button" onClick={() => onClear(m.id, false)} aria-label={`Review ${name} again`} title="Review again" className={cn(iconBtn, 'border-border text-text-muted hover:text-text-primary')}><RotateCcw className="h-4 w-4" aria-hidden /></button>
                  </>
                ) : (
                  <>
                    <button type="button" onClick={() => onHold([m.id])} aria-label={`Hold ${name}`} title="Hold" className={cn(iconBtn, 'border-danger/40 bg-danger/10 text-danger hover:bg-danger/20')}><Lock className="h-4 w-4" aria-hidden /></button>
                    <button type="button" onClick={() => onClear(m.id, true)} aria-label={`Mark ${name} as not suspicious`} title="Not suspicious" className={cn(iconBtn, 'border-success/40 bg-success/10 text-success hover:bg-success/20')}><Check className="h-4 w-4" aria-hidden /></button>
                  </>
                )}
              </span>
            )}
    </li>
  )
}

function Group({ group, onHold, onClear, onBlock }: {
  group: LinkedAccountGroup
  onHold: (ids: string[]) => void
  onClear: (id: string, cleared: boolean) => void
  onBlock: (address: string, blocked: boolean) => void
}) {
  // A shared name alone can be a stranger, so "Hold all" leaves those out.
  const strong = group.members.filter((m) => isOpen(m) && m.link !== 'name').map((m) => m.id)

  return (
    <li className="rounded-xl border border-border bg-surface p-3 sm:p-4">
      <div className="flex min-h-[36px] items-center justify-between gap-3">
        <p className="text-sm font-semibold text-text-primary">{group.members.length} account{group.members.length === 1 ? '' : 's'}</p>
        {strong.length > 1 && <Button size="sm" variant="danger" onClick={() => onHold(strong)}>Hold {strong.length}</Button>}
      </div>

      {group.addresses.map((a) => (
        <div key={a.address} className="mt-1 flex items-center gap-1">
          <FullAddress value={a.address} label="wallet address" className={a.blocked ? 'text-danger' : 'text-text-primary'} />
          <button
            type="button"
            onClick={() => onBlock(a.address, !a.blocked)}
            aria-pressed={a.blocked}
            aria-label={a.blocked ? 'Address is blocked. Unblock it' : 'Block this address'}
            title={a.blocked ? 'Blocked. Tap to unblock' : 'Block address'}
            className={cn(iconBtn, a.blocked ? 'border-danger bg-danger text-white' : 'border-border text-text-muted hover:border-danger/40 hover:text-danger')}
          >
            <Ban className="h-4 w-4" aria-hidden />
          </button>
        </div>
      ))}

      <ul className="mt-2 divide-y divide-border border-t border-border">
        {group.members.map((m) => <MemberRow key={m.id} m={m} blocked={group.addresses.some((a) => a.blocked && a.address === m.sharedAddress)} onHold={onHold} onClear={onClear} />)}
      </ul>
    </li>
  )
}

/** Accounts that look like one person, inside the admin Scammer List. */
export function LinkedAccounts({ onHeld }: { onHeld: () => void }) {
  const [groups, setGroups] = useState<LinkedAccountGroup[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [holdIds, setHoldIds] = useState<string[] | null>(null)

  const load = useCallback(async () => {
    try {
      setGroups(await adminApi.getLinkedAccounts())
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load linked accounts')
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const hold = async () => {
    if (!holdIds) return
    try {
      const { held } = await adminApi.holdLinkedAccounts(holdIds)
      toast.success(`${held} account${held === 1 ? '' : 's'} on hold`, 'They cannot trade, post ads or withdraw.')
      onHeld()
      await load()
    } catch (err) {
      toast.error('Hold failed', err instanceof Error ? err.message : 'Please try again')
    } finally {
      setHoldIds(null)
    }
  }

  const clear = async (id: string, cleared: boolean) => {
    const mark = (value: boolean) => setGroups((prev) => prev?.map((g) => ({ ...g, members: g.members.map((m) => (m.id === id ? { ...m, cleared: value } : m)) })) ?? prev)
    mark(cleared)
    try {
      await adminApi.setLinkCleared(id, cleared)
      toast.success(cleared ? 'Marked as fine' : 'Back in review')
      onHeld()
      // The list holds a limited number of groups: once these are all decided, bring in the next ones.
      if (cleared && !groups?.some((g) => g.members.some((m) => m.id !== id && isOpen(m)))) await load()
    } catch (err) {
      mark(!cleared)
      toast.error('Not saved', err instanceof Error ? err.message : 'Please try again')
    }
  }

  const block = async (address: string, blocked: boolean) => {
    try {
      await adminApi.setPayoutAddressBlocked(address, blocked)
      toast.success(blocked ? 'Address blocked' : 'Address unblocked')
      await load()
    } catch (err) {
      toast.error('Not saved', err instanceof Error ? err.message : 'Please try again')
    }
  }

  if (error && !groups) return <ErrorState title={error} onRetry={load} />
  if (!groups) return <LoadingState message="Looking for linked accounts..." />
  if (groups.length === 0) return <EmptyState title="No linked accounts" description="No accounts share a wallet address, or an IP and name." />

  const open = groups.filter((g) => g.members.some(isOpen))
  const done = groups.filter((g) => !g.members.some(isOpen))
  const list = (rows: LinkedAccountGroup[]) => rows.map((g) => (
    <Group key={g.members.map((m) => m.id).join()} group={g} onHold={setHoldIds} onClear={(id, c) => void clear(id, c)} onBlock={(a, b) => void block(a, b)} />
  ))

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
        <span className="inline-flex items-center gap-1"><Lock className="h-3.5 w-3.5 text-danger" aria-hidden />Hold</span>
        <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5 text-success" aria-hidden />Not suspicious</span>
        <span className="inline-flex items-center gap-1"><Ban className="h-3.5 w-3.5" aria-hidden />Block address</span>
        <Hint title="What these do">
          <p>Hold: no trading, ads or withdrawals. They can still log in and contact support.</p>
          <p>Not suspicious: remembered, so this account is not suggested again.</p>
          <p>Block address: no gas or withdrawal can be sent to it.</p>
        </Hint>
      </div>
      {open.length > 0 ? <ul className="space-y-3">{list(open)}</ul> : <EmptyState title="Nothing left to review" description="Every linked account is on hold or marked as fine." />}
      {done.length > 0 && (
        <Section title={`Reviewed (${done.length})`} className="mt-3">
          <ul className="space-y-3 p-3">{list(done)}</ul>
        </Section>
      )}
      <ConfirmModal
        isOpen={holdIds !== null}
        onClose={() => setHoldIds(null)}
        onConfirm={hold}
        title={`Hold ${holdIds?.length ?? 0} account${holdIds?.length === 1 ? '' : 's'}?`}
        description="They will not be able to trade, post ads or withdraw. They can still log in and contact support. You can release each one from its user page."
        confirmLabel="Hold accounts"
        confirmVariant="danger"
      />
    </>
  )
}
