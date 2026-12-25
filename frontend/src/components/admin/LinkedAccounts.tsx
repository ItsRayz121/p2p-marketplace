'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { adminApi, type LinkedAccountGroup } from '@/lib/api'
import { fmtDateTime } from '@/lib/fmt'
import { toast } from '@/lib/toast'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { LoadingState } from '@/components/ui/LoadingState'

type Member = LinkedAccountGroup['members'][number]

const LINK_LABEL: Record<Member['link'], string> = {
  address: 'Same wallet address',
  ip: 'Same IP and name',
  name: 'Same name only, check first',
}
const isHeld = (m: Member) => m.tradingHold && !m.canWithdraw
const canHold = (m: Member) => !m.isStaff && !isHeld(m)

function Group({ group, onHold, onBlock }: {
  group: LinkedAccountGroup
  onHold: (ids: string[]) => void
  onBlock: (address: string, blocked: boolean) => void
}) {
  // A shared name alone can be a stranger, so those start unticked.
  const [picked, setPicked] = useState(() => new Set(group.members.filter((m) => canHold(m) && m.link !== 'name').map((m) => m.id)))
  const ids = group.members.filter((m) => canHold(m) && picked.has(m.id)).map((m) => m.id)
  const toggle = (id: string) => setPicked((prev) => {
    const next = new Set(prev)
    if (!next.delete(id)) next.add(id)
    return next
  })

  return (
    <li className="bg-surface border border-border rounded-xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-semibold text-text-primary">{group.members.length} account{group.members.length === 1 ? '' : 's'}</p>
        {group.members.some(canHold) && (
          <Button size="sm" variant="danger" disabled={ids.length === 0} onClick={() => onHold(ids)}>Hold selected ({ids.length})</Button>
        )}
      </div>

      {group.addresses.length > 0 && (
        <ul className="mt-3 space-y-2">
          {group.addresses.map((a) => (
            <li key={a.address} className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs text-text-secondary break-all">{a.address}</span>
              <span className="flex items-center gap-2">
                {a.blocked && <Badge variant="danger" size="sm">Blocked</Badge>}
                <Button size="sm" variant="secondary" onClick={() => onBlock(a.address, !a.blocked)}>{a.blocked ? 'Unblock' : 'Block address'}</Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <ul className="mt-3 divide-y divide-border border-t border-border">
        {group.members.map((m) => (
          <li key={m.id} className="flex items-start gap-3 py-2.5">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4"
              aria-label={`Select ${m.username ?? m.email}`}
              checked={canHold(m) && picked.has(m.id)}
              disabled={!canHold(m)}
              onChange={() => toggle(m.id)}
            />
            <div className="min-w-0 flex-1">
              <Link href={`/admin/users/${m.id}`} className="text-sm font-medium text-text-primary hover:text-primary hover:underline break-words">
                {m.fullName} · {m.username ?? m.email}
              </Link>
              <p className="text-xs text-text-muted">{LINK_LABEL[m.link]} · joined {fmtDateTime(m.createdAt)}</p>
            </div>
            <div className="flex gap-1.5 flex-wrap justify-end">
              {m.isStaff && <Badge variant="default" size="sm">Staff</Badge>}
              {m.tradingHold && <Badge variant="danger" size="sm">On hold</Badge>}
              {m.isBanned && <Badge variant="danger" size="sm">Banned</Badge>}
              {m.isSuspended && <Badge variant="warning" size="sm">Suspended</Badge>}
            </div>
          </li>
        ))}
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

  return (
    <>
      <ul className="space-y-3">
        {groups.map((g) => (
          // Remount after a hold or block so the ticks match the new state.
          <Group
            key={g.members.map((m) => `${m.id}${isHeld(m)}`).join()}
            group={g}
            onHold={setHoldIds}
            onBlock={(a, b) => void block(a, b)}
          />
        ))}
      </ul>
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
