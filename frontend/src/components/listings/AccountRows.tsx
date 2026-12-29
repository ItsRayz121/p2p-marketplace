'use client'
import { useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { FullAddress } from '@/components/ui/AddressText'
import { CopyButton } from '@/components/ui/CopyButton'
import { SaveAddressInline } from '@/components/ctm/SaveAddressInline'
import type { SavedDeliveryAddress } from '@/lib/api'
import type { EntityType } from '@/lib/logoRegistry'

// The rows used on the CTM and USDT listing forms to choose accounts and addresses: logo, name, full value, tick.

export interface RowLogo { type: EntityType; slug: string; logoUrl?: string | null }

/** Wallet rows carry their blockchain's mark, so BEP20 and Aptos can be told apart. */
export const usdtRowLogo = (value: string, kind: 'wallet' | 'exchange'): RowLogo => ({ type: kind === 'wallet' ? 'chain' : 'exchange', slug: value })

/** Worth a copy button: too long to type by hand. */
const isLong = (value: string) => value.length > 16

function Tick({ on }: { on: boolean }) {
  return (
    <span className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-primary bg-primary' : 'border-border'}`} aria-hidden>
      {on && <svg className="h-3 w-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 12 12"><path d="M2 6l3 3 5-5" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    </span>
  )
}

/**
 * One account: logo, name and whose it is on the first line, the whole number or address on the second.
 * The number is never cut; a long one gets smaller instead.
 */
export function AccountRow({ logo, title, note, detail, value, selected, onToggle, onEdit, editIcon = 'edit', editLabel }: {
  logo: RowLogo
  title: string
  /** Account holder, or the label of a saved address. */
  note?: string
  /** Short text shown when there is no value yet. */
  detail?: string
  value?: string
  selected: boolean
  /** Left out for a row that only shows a value. */
  onToggle?: () => void
  onEdit?: () => void
  editIcon?: 'edit' | 'add'
  editLabel?: string
}) {
  const EditIcon = editIcon === 'add' ? Plus : Pencil
  return (
    <div className={`relative rounded-xl border px-3 py-2 transition-colors ${selected ? 'border-primary bg-primary/5' : 'border-border bg-surface hover:bg-surface-alt'}`}>
      {/* The whole row is the button; the icons sit above it. */}
      {onToggle && <button type="button" aria-pressed={selected} aria-label={[title, note, value ?? detail].filter(Boolean).join(' ')} onClick={onToggle} className="absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40" />}
      <div className="pointer-events-none relative flex min-h-[36px] items-center gap-2.5">
        <EntityLogo {...logo} size="sm" />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="break-words text-sm font-medium text-text-primary">{title}</span>
          {note && <span className="break-words text-xs text-text-muted"> · {note}</span>}
          {!value && detail && <span className="block text-xs text-text-muted">{detail}</span>}
        </span>
        {value && isLong(value) && <CopyButton text={value} label={`Copy ${title}`} className="pointer-events-auto h-9 w-8 flex-shrink-0" />}
        {onEdit && (
          <button type="button" onClick={onEdit} aria-label={editLabel} title={editLabel} className="pointer-events-auto flex h-9 w-8 flex-shrink-0 items-center justify-center rounded-md text-text-muted hover:text-primary">
            <EditIcon size={16} aria-hidden />
          </button>
        )}
        {onToggle && <Tick on={selected} />}
      </div>
      {value && <div className="pointer-events-none relative text-text-secondary"><FullAddress value={value} copy={false} max={13} /></div>}
    </div>
  )
}

/** An accepted method on a listing page: the name, and under it the number when the viewer may see it. */
export function MethodChip({ logo, label, value }: { logo: RowLogo; label: string; value?: string | null }) {
  return (
    <span className="block min-w-0 rounded-xl border border-border bg-surface px-3 py-2">
      <span className="flex items-center gap-1.5 text-sm font-medium leading-tight text-text-primary">
        <EntityLogo {...logo} size="xs" className="flex-shrink-0" />
        <span className="min-w-0 break-words">{label}</span>
      </span>
      {value && <FullAddress value={value} label={label} copy={false} className="mt-0.5 text-text-muted" />}
    </span>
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
    ...mine.map((a) => ({ address: a.address, label: a.label })),
    ...(selected && !typing && current && !mine.some((a) => a.address === current) ? [{ address: current, label: undefined }] : []),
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
            note={r.label}
            value={r.address}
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
            note={m.accountName}
            value={number}
            selected={selected.includes(m.id)}
            onToggle={() => onToggle(m.id)}
          />
        )
      })}
    </div>
  )
}
