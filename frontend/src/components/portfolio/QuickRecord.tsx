'use client'

import { useId, useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { validateCustomAsset, type CustomAssetValue } from '@/lib/portfolio/customAsset'
import { D } from '@/lib/portfolio/engine/decimal'
import { formatQuantity } from '@/lib/portfolio/format'
import { withUsdtIdentity } from '@/lib/portfolio/usdtIdentity'
import type { Currency, PortfolioAsset, PortfolioEventInput, PortfolioPosition } from '@/lib/portfolio/types'
import { EventForm } from './EventForm'

const NEW = 'new'

/** Record a buy or sell made anywhere: which token, bought or sold, how much, at what rate, which day. */
export function QuickRecord({ assets, archived = [], positions, currency, usdtPkr, onAddAsset, onRecordEvent, onClose }: {
  assets: PortfolioAsset[]
  /** Archived tokens: typing the name of one must not start a second copy of it. */
  archived?: PortfolioAsset[]
  positions: Map<string, PortfolioPosition>
  currency: Currency
  usdtPkr?: string | null
  onAddAsset: (value: CustomAssetValue) => Promise<PortfolioAsset | void> | void
  onRecordEvent: (assetId: string, input: PortfolioEventInput) => Promise<void>
  onClose: () => void
}) {
  const uid = useId()
  const [picked, setPicked] = useState(assets[0]?.id ?? NEW)
  const [name, setName] = useState('')

  const field = 'w-full rounded-lg border border-border bg-surface text-text-primary text-base px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-primary/30'
  // "Tether" is listed as USDT, so typing it finds the USDT already in the list.
  const typed = (withUsdtIdentity({ name, symbol: null } as PortfolioAsset).name).trim().toLowerCase()
  const byName = (list: PortfolioAsset[]) => (typed ? list.find((a) => [a.name, a.symbol].some((v) => (v ?? '').trim().toLowerCase() === typed)) : undefined)
  /** The token this record belongs to. Typing the name of one already in the list uses that one. */
  const existing = picked !== NEW ? assets.find((a) => a.id === picked) : byName(assets)

  async function save(input: PortfolioEventInput) {
    let id = existing?.id
    if (!id) {
      const hidden = byName(archived)
      if (hidden) throw new Error(`${hidden.name} is archived. Restore it before adding records.`)
      const r = validateCustomAsset({ name })
      if (!r.ok) throw new Error(name.trim() ? r.errors.name ?? 'Check the token name.' : 'Enter the token name.')
      const created = await onAddAsset(r.value)
      if (!created) throw new Error('Could not add this token. Please try again.')
      id = created.id
      setPicked(id) // a retry after a failed save must not add the token twice
    }
    await onRecordEvent(id, input)
    onClose()
  }

  const warn = (input: PortfolioEventInput) => {
    if (input.type !== 'SELL') return null
    const held = (existing && positions.get(existing.id)?.quantity) || '0'
    return new D(input.quantity).gt(held)
      ? `Your records show ${formatQuantity(held)} held. Add what you bought first to see the profit or loss, or save anyway.`
      : null
  }

  return (
    <Modal isOpen onClose={onClose} size="md" title="Add record">
      <EventForm
        assetName={existing?.name ?? (name.trim() || 'a new token')}
        defaultCurrency={currency}
        usdtPkr={usdtPkr}
        onCancel={onClose}
        onSubmit={save}
        warn={warn}
        top={(
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${uid}-token`} className="text-sm font-medium text-text-primary">Token</label>
            {assets.length > 0 && (
              <select id={`${uid}-token`} value={picked} onChange={(e) => setPicked(e.target.value)} className={field}>
                {assets.map((a) => <option key={a.id} value={a.id}>{a.name}{a.symbol && a.symbol !== a.name ? ` (${a.symbol})` : ''}</option>)}
                <option value={NEW}>Another token</option>
              </select>
            )}
            {picked === NEW && (
              <input
                id={assets.length > 0 ? `${uid}-name` : `${uid}-token`} aria-label="Token name" type="text" autoComplete="off" maxLength={80}
                placeholder="Token name, for example RUBI" value={name} onChange={(e) => setName(e.target.value)} className={field}
              />
            )}
          </div>
        )}
      />
    </Modal>
  )
}
