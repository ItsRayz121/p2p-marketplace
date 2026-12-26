'use client'
import { useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { CopyButton } from '@/components/ui/CopyButton'
import { SaveAddressInline } from '@/components/ctm/SaveAddressInline'
import type { SavedDeliveryAddress } from '@/lib/api'
import type { EntityType } from '@/lib/logoRegistry'

// The rows used on the CTM and USDT listing forms to choose accounts and addresses: logo, name, shortened value, tick.

export interface RowLogo { type: EntityType; slug: string; logoUrl?: string | null }

/** Wallet rows carry their blockchain's mark, so BEP20 and Aptos can be told apart. */
export const usdtRowLogo = (value: string, kind: 'wallet' | 'exchange'): RowLogo => ({ type: kind === 'wallet' ? 'chain' : 'exchange', slug: value })

/** An email stays readable only in full, so it is never shortened. */
const isLong = (value: string) => value.length > 16 && !value.includes('@')

/** "PK50UNIL0109…4521" is unreadable in full, so long values show their first and last characters. */
export const shortValue = (value: string) => (isLong(value) ? `${value.slice(0, 6)}…${value.slice(-4)}` : value)

function Tick({ on }: { on: boolean }) {
  return (
    <span className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-primary bg-primary' : 'border-border'}`} aria-hidden>
      {on && <svg className="h-3 w-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 12 12"><path d="M2 6l3 3 5-5" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    </span>
  )
}

export function AccountRow({ logo, title, detail, copyValue, selected, onToggle, onEdit, editIcon = 'edit', editLabel }: {
  logo: RowLogo
  title: string
  detail?: string
  /** Full value behind a shortened `detail`; a copy button is shown for long ones only. */
  copyValue?: string
  selected: boolean
  /** Left out for a row that only shows a value. */
  onToggle?: () => void
  onEdit?: () => void
  editIcon?: 'edit' | 'add'
  editLabel?: string
}) {
  const EditIcon = editIcon === 'add' ? Plus : Pencil
  const body = (
    <>
      <EntityLogo {...logo} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-text-primary">{title}</span>
        {detail && <span className="block truncate text-xs text-text-muted">{detail}</span>}
      </span>
    </>
  )
  return (
    <div className={`flex items-center rounded-xl border transition-colors ${selected ? 'border-primary bg-primary/5' : 'border-border bg-surface hover:bg-surface-alt'}`}>
      {onToggle
        ? <button type="button" aria-pressed={selected} onClick={onToggle} className="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 rounded-xl py-2 pl-3 text-left">{body}</button>
        : <div className="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 py-2 pl-3">{body}</div>}
      {copyValue && isLong(copyValue) && <CopyButton text={copyValue} label={`Copy ${title}`} className="h-9 w-9 flex-shrink-0" />}
      {onEdit && (
        <button type="button" onClick={onEdit} aria-label={editLabel} title={editLabel} className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md text-text-muted hover:text-primary">
          <EditIcon size={16} aria-hidden />
        </button>
      )}
      {onToggle
        ? <button type="button" tabIndex={-1} aria-hidden onClick={onToggle} className="flex h-11 flex-shrink-0 items-center pl-1.5 pr-3"><Tick on={selected} /></button>
        : <span className="pr-3" />}
    </div>
  )
}

/**
 * Where the maker receives coins for one method: a row per saved address, plus the one in use when it is not saved.
 * Tapping a row uses it; the pencil (or plus, when there is none yet) opens a box to type another.
 */
export function AddressRows({ logo, title, network, coin, noun, placeholder, value, selected, saved, problem, onUse, onClear, onSaved }: {
  logo: RowLogo
  title: string
  /** Key of this method in the saved address book: BEP20, Binance, or CTM for a community token. */
  network: string
  coin: string
  /** "address" or "UID". */
  noun: string
  placeholder: string
  value: string
  selected: boolean
  saved: SavedDeliveryAddress[]
  /** What is wrong with the typed value, if anything. */
  problem?: string | null
  onUse: (address: string) => void
  onClear: () => void
  onSaved: (a: SavedDeliveryAddress) => void
}) {
  const [typing, setTyping] = useState(false)
  const current = value.trim()
  // The same address can be saved twice under different labels; one row is enough.
  const mine = saved
    .filter((a) => a.network === network && (network !== 'CTM' || a.coin === coin))
    .filter((a, i, all) => all.findIndex((b) => b.address === a.address) === i)
  const rows = [
    ...mine.map((a) => ({ address: a.address, detail: `${a.label} · ${shortValue(a.address)}` })),
    ...(selected && !typing && current && !mine.some((a) => a.address === current) ? [{ address: current, detail: shortValue(current) }] : []),
  ]
  const open = selected && (typing || !current)
  return (
    <div className="space-y-2">
      {rows.map((r) => {
        const on = selected && current === r.address
        return (
          <AccountRow
            key={r.address}
            logo={logo}
            title={title}
            detail={r.detail}
            copyValue={r.address}
            selected={on}
            onToggle={() => { setTyping(false); if (on) onClear(); else onUse(r.address) }}
            onEdit={() => { onUse(r.address); setTyping(!(on && typing)) }}
            editLabel={`Use another ${title} ${noun}`}
          />
        )
      })}
      {rows.length === 0 && (
        <AccountRow
          logo={logo}
          title={title}
          detail={selected ? undefined : `Add your ${noun}`}
          selected={selected}
          onToggle={() => { if (selected) onClear(); else onUse('') }}
          onEdit={selected ? undefined : () => onUse('')}
          editIcon="add"
          editLabel={`Add your ${title} ${noun}`}
        />
      )}
      {open && (
        <div>
          <input
            type="text"
            aria-label={`${title} ${noun}`}
            placeholder={placeholder}
            value={value}
            onFocus={() => setTyping(true)}
            onChange={(e) => onUse(e.target.value)}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          {problem && <p className="mt-1 text-sm text-danger">{problem}</p>}
          {!problem && <SaveAddressInline address={value} coin={coin} network={network} noun={`${title} ${noun}`} saved={saved} onSaved={(a) => { onSaved(a); setTyping(false) }} />}
        </div>
      )}
      {!open && selected && problem && <p className="text-sm text-danger">{problem}</p>}
    </div>
  )
}

export interface SavedPaymentMethod {
  id: string
  type: string
  displayName: string
  accountName: string
  mobileNumber?: string
  bankName?: string
  ibanNumber?: string
  accountNumber?: string
}

const METHOD_LABELS: Record<string, string> = { jazzcash: 'JazzCash', easypaisa: 'Easypaisa', sadapay: 'SadaPay', nayapay: 'NayaPay' }

/** The maker's saved PKR accounts as rows. */
export function PkrAccountRows({ methods, selected, onToggle }: { methods: SavedPaymentMethod[]; selected: string[]; onToggle: (id: string) => void }) {
  if (methods.length === 0) {
    return (
      <a href="/wallet#payment-methods" className="flex min-h-[52px] items-center justify-center gap-1.5 rounded-xl border border-border text-sm font-medium text-primary hover:bg-surface-alt">
        <Plus size={16} aria-hidden /> Add a PKR account
      </a>
    )
  }
  return (
    <div className="space-y-2">
      {methods.map((m) => {
        const bank = m.type === 'bank_transfer'
        const title = bank ? (m.bankName ?? 'Bank Transfer') : (METHOD_LABELS[m.type] ?? m.type)
        const number = m.mobileNumber ?? m.ibanNumber ?? m.accountNumber ?? ''
        return (
          <AccountRow
            key={m.id}
            logo={{ type: bank ? 'bank' : 'payment_method', slug: bank ? (m.bankName ?? 'bank') : title }}
            title={title}
            detail={[m.accountName, shortValue(number)].filter(Boolean).join(' · ')}
            copyValue={number}
            selected={selected.includes(m.id)}
            onToggle={() => onToggle(m.id)}
          />
        )
      })}
    </div>
  )
}
