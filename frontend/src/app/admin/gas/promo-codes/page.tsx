'use client'
import { AnnounceButton } from '@/components/admin/AnnounceButton'
import { humanize } from '@/lib/fmt'
import { CopyButton } from '@/components/ui/CopyButton'
import Link from 'next/link'
import { DateField } from '@/components/ui/DateField'
import { useState, useEffect, useCallback } from 'react'
import { adminApi, type PromoCampaignRow, type PromotionsOverview } from '@/lib/api'
import { useAuthStore } from '@/store/auth.store'
import { toast } from '@/lib/toast'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import { RefreshCw, Plus, Trash2 } from 'lucide-react'
import { PromotionsNav } from '@/components/admin/promotions/PromotionsNav'
import { HBars } from '@/components/admin/charts/HBars'
import { BudgetBar } from '@/components/admin/charts/BudgetBar'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'

type PromoCode = Awaited<ReturnType<typeof adminApi.getGasPromoCodes>>[number]
/** "First 10: 90% off, next 20: 50%, then 10%". */
const offerText = (c: PromoCode) => [
  ...(c.tiers ?? []).map((t, i) => `${i === 0 ? 'First' : 'next'} ${t.maxRedemptions}: ${t.discountPct}%`),
  c.tiers?.length ? `then ${c.defaultDiscountPct}%` : `${c.defaultDiscountPct}% for everyone`,
].join(', ')
type Tier = { maxRedemptions: number; discountPct: number }

type PickedUser = { id: string; email: string; username?: string | null; fullName?: string | null }

/** Searchable single-user picker; stores the chosen user's ID (the API also accepts email / username). */
function UserPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<PickedUser[]>([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [picked, setPicked] = useState<PickedUser | null>(null)

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setResults([]); return }
    setLoading(true)
    const t = setTimeout(async () => {
      try {
        const r = await adminApi.getUsers({ search: term, limit: 8 })
        setResults(r.users as unknown as PickedUser[])
      } catch { setResults([]) } finally { setLoading(false) }
    }, 300)
    return () => clearTimeout(t)
  }, [q])

  if (value && picked) {
    return (
      <div className="mt-1 flex w-full sm:w-80 items-center justify-between gap-2 rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm font-normal">
        <span className="min-w-0 truncate">{picked.fullName || picked.username || picked.email}<span className="ml-1 text-xs text-text-muted">{picked.email}</span></span>
        <button type="button" onClick={() => { setPicked(null); onChange(''); setQ('') }} aria-label="Clear user" className="text-text-muted hover:text-danger text-xs font-semibold">Clear</button>
      </div>
    )
  }
  return (
    <div className="relative mt-1 w-full sm:w-80">
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Search name, email, username or ID"
        autoCapitalize="none" autoCorrect="off"
        className="w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm font-normal"
      />
      {open && q.trim().length >= 2 && (
        <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-border bg-surface shadow-lg">
          {loading && <p className="px-3 py-2 text-xs font-normal text-text-muted">Searching…</p>}
          {!loading && results.length === 0 && <p className="px-3 py-2 text-xs font-normal text-text-muted">No users found</p>}
          {results.map((u) => (
            <button
              key={u.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { setPicked(u); onChange(u.id); setOpen(false) }}
              className="block w-full px-3 py-2 text-left text-sm font-normal hover:bg-muted"
            >
              <span className="block truncate">{u.fullName || u.username || u.email}</span>
              <span className="block truncate text-xs text-text-muted">{u.email}{u.username ? ` · @${u.username}` : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const blankForm = () => ({
  code: '',
  ownerLabel: '',
  tiers: [{ maxRedemptions: 10, discountPct: 90 }] as Tier[],
  defaultDiscountPct: 10,
  marginBudgetUsdt: 50,
  perUserLimit: 1,
  minOrderUsd: 0,
  expiresAt: '',
  allowedUser: '',
})

function fmt(n: number): string { return `$${n.toFixed(2)}` }
const usd = (n: number | null | undefined) => (n == null ? 'Not tracked' : `${n < 0 ? '−' : ''}$${Math.abs(n).toFixed(2)}`)
type SortKey = 'newest' | 'redemptions' | 'net' | 'budget'
type Redemption = Awaited<ReturnType<typeof adminApi.getGasPromoRedemptions>>[number]

export default function GasPromoCodesPage() {
  const isSuperAdmin = useAuthStore((s) => s.user?.role === 'super_admin')

  const [codes, setCodes] = useState<PromoCode[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState(blankForm())
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [overview, setOverview] = useState<PromotionsOverview | null>(null)
  const [days, setDays] = useState<7 | 30 | 90 | 'all'>(30)
  const [sort, setSort] = useState<SortKey>('newest')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'expired' | 'disabled'>('all')
  const [query, setQuery] = useState('')
  const [drill, setDrill] = useState<{ code: string; rows: Redemption[] | null } | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      setCodes(await adminApi.getGasPromoCodes())
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load promo codes')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // Performance numbers come from the shared promotions report (read-only).
  useEffect(() => {
    let off = false
    adminApi.getPromotionsOverview(days).then((o) => { if (!off) setOverview(o) }).catch(() => { if (!off) setOverview(null) })
    return () => { off = true }
  }, [days])

  async function openRedemptions(c: PromoCode) {
    setDrill({ code: c.code, rows: null })
    try { setDrill({ code: c.code, rows: await adminApi.getGasPromoRedemptions(c.id) }) }
    catch { setDrill({ code: c.code, rows: [] }); toast.error('Could not load redemptions') }
  }

  function setTier(i: number, patch: Partial<Tier>) {
    setForm((f) => ({ ...f, tiers: f.tiers.map((t, idx) => idx === i ? { ...t, ...patch } : t) }))
  }
  function addTier() { setForm((f) => ({ ...f, tiers: [...f.tiers, { maxRedemptions: 10, discountPct: 50 }] })) }
  function removeTier(i: number) { setForm((f) => ({ ...f, tiers: f.tiers.filter((_, idx) => idx !== i) })) }

  async function create() {
    if (!form.code.trim() || !form.ownerLabel.trim()) { toast.error('Code and owner are required'); return }
    if (form.code.trim().length < 2) { toast.error('Code must be at least 2 characters'); return }
    // Number inputs can be blank / fractional on mobile keyboards — validate before the API does.
    const tiers = form.tiers.filter((t) => Number(t.maxRedemptions) > 0)
    if (tiers.some((t) => !Number.isInteger(Number(t.maxRedemptions)) || !(Number(t.discountPct) >= 0 && Number(t.discountPct) <= 100))) {
      toast.error('Tier users must be a whole number and discount between 0 and 100'); return
    }
    if (!(Number(form.marginBudgetUsdt) > 0)) { toast.error('Margin budget must be greater than 0'); return }
    if (!Number.isInteger(Number(form.perUserLimit)) || Number(form.perUserLimit) < 1) { toast.error('Per-user limit must be a whole number, 1 or more'); return }
    const expires = form.expiresAt ? new Date(form.expiresAt) : null
    if (expires && Number.isNaN(expires.getTime())) { toast.error('Pick a complete expiry date and time, or clear it'); return }
    setSaving(true)
    try {
      await adminApi.createGasPromoCode({
        code: form.code.trim().toUpperCase(),
        ownerLabel: form.ownerLabel.trim(),
        tiers: tiers.map((t) => ({ maxRedemptions: Number(t.maxRedemptions), discountPct: Number(t.discountPct) })),
        defaultDiscountPct: Number(form.defaultDiscountPct) || 0,
        marginBudgetUsdt: Number(form.marginBudgetUsdt),
        perUserLimit: Number(form.perUserLimit),
        minOrderUsd: Number(form.minOrderUsd) || 0,
        ...(expires ? { expiresAt: expires.toISOString() } : {}),
        ...(form.allowedUser.trim() ? { allowedUser: form.allowedUser.trim() } : {}),
      })
      toast.success(`Promo code ${form.code.toUpperCase()} created`)
      setForm(blankForm()); setShowCreate(false)
      void load()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to create code')
    } finally {
      setSaving(false)
    }
  }

  async function toggleActive(c: PromoCode) {
    setBusyId(c.id)
    try {
      await adminApi.updateGasPromoCode(c.id, { isActive: !c.isActive })
      toast.success(`${c.code} ${c.isActive ? 'disabled' : 'enabled'}`)
      void load()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to update code')
    } finally {
      setBusyId(null)
    }
  }

  async function bumpBudget(c: PromoCode) {
    const raw = window.prompt(`New total margin budget (USDT) for ${c.code}. Currently ${fmt(c.marginBudgetUsdt)} (spent ${fmt(c.marginSpentUsdt)}).`, String(c.marginBudgetUsdt))
    if (raw == null) return
    const next = Number(raw)
    if (!(next > 0)) { toast.error('Budget must be a positive number'); return }
    setBusyId(c.id)
    try {
      await adminApi.updateGasPromoCode(c.id, { marginBudgetUsdt: next })
      toast.success(`${c.code} budget updated`)
      void load()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to update budget')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start gap-3">
        <PageHeader className="flex-1 min-w-0"
          title="Promo Codes"
          hint={<Hint title="Promo Codes">Promo codes give a margin-only discount — a code can never reduce a payment below the base gas cost. Active only when the <code>gas_promo_enabled</code> flag is ON.</Hint>}
        />
        <Button size="sm" variant="ghost" onClick={() => void load()} aria-label="Refresh"><RefreshCw className="w-4 h-4" /></Button>
        {isSuperAdmin && (
          <Button size="sm" variant="primary" onClick={() => setShowCreate((v) => !v)}>
            <Plus className="w-4 h-4 mr-1" />New Code
          </Button>
        )}
      </div>

      <PromotionsNav active="promo" />

      {/* Dashboard strip — read-only reporting over the same records */}
      {overview && (() => {
        const pr = overview.programs.promo_code
        const rows = overview.campaigns.filter((c) => c.program === 'promo_code')
        const ranked = rows.filter((c) => !c.insufficientData && c.netContributionUsdt != null).sort((a, b) => (b.netContributionUsdt ?? 0) - (a.netContributionUsdt ?? 0))
        const lowData = rows.filter((c) => c.insufficientData).length
        return (
          <section className="space-y-4" aria-label="Promo code performance">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-text-primary">Performance</h2>
              <div role="group" aria-label="Date range" className="inline-flex rounded-lg border border-border p-0.5 text-xs">
                {([7, 30, 90, 'all'] as const).map((d) => (
                  <button key={String(d)} type="button" aria-pressed={days === d} onClick={() => setDays(d)}
                    className={`rounded-md px-2.5 py-1 font-medium ${days === d ? 'bg-primary text-white' : 'text-text-secondary hover:bg-surface-alt'}`}>
                    {d === 'all' ? 'All time' : `${d}d`}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 md:gap-3 xl:grid-cols-6">
              {([
                ['Codes', String(pr.total), `${pr.active} active · ${pr.expired} expired · ${pr.disabled} disabled`],
                ['Redemptions', String(pr.redemptions), `${pr.uniqueRedeemers ?? 0} unique redeemers`],
                ['Completed', String(pr.completedOrders), `${pr.refundedOrders} refunded / reversed`],
                ['Cost', usd(pr.rewardCostUsdt), 'Discount given on delivered orders'],
                ['Gross margin', usd(pr.grossMarginUsdt), 'Before discount · payment volume excluded'],
                ['Net', usd(pr.netContributionUsdt), 'Margin − discount − affiliate commission'],
              ] as const).map(([k, v, sub]) => (
                <div key={k} className="rounded-xl border border-border bg-surface p-2.5 shadow-card sm:p-3.5">
                  <p className="text-[11px] font-medium text-text-muted">{k} <span className="sm:hidden"><Hint title={k}>{sub}</Hint></span></p>
                  <p className="mt-1 text-base font-bold tabular-nums text-text-primary sm:text-xl">{v}</p>
                  <p className="mt-0.5 hidden text-[11px] text-text-muted sm:block">{sub}</p>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-border bg-surface p-4 shadow-card">
              <h3 className="text-sm font-semibold text-text-primary">Who performed best and least <Hint title="How codes are ranked">Ranked by net contribution (USD) · {days === 'all' ? 'all time' : `last ${days} days`}. Codes under {overview.minSample} redemptions are not ranked{lowData ? ` (${lowData} code${lowData === 1 ? '' : 's'} have low data)` : ''}. Attribution shows use of a code, not that it caused the sale.</Hint>{ranked.length === 0 && <span className="ml-2 text-xs font-normal text-text-muted">Not enough data yet</span>}</h3>
              {ranked.length > 0 && <div className="mt-2"><HBars
                data={ranked.map((c: PromoCampaignRow) => ({ id: c.id, label: c.name, sublabel: c.label ?? undefined, value: c.netContributionUsdt, note: `${c.redemptions} redemptions · ${c.completedOrders} completed orders` }))}
                format={usd}
                onSelect={(id) => { const c = codes?.find((x) => x.id === id); if (c) void openRedemptions(c) }}
                emptyText="Not enough data yet."
              /></div>}
            </div>
          </section>
        )
      })()}

      {showCreate && isSuperAdmin && (
        <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-text-primary">Code
              <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="ALI90" className="mt-1 w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm uppercase" />
            </label>
            <label className="text-xs font-semibold text-text-primary">Owner / Campaign
              <input value={form.ownerLabel} onChange={(e) => setForm({ ...form, ownerLabel: e.target.value })} placeholder="Influencer Ali" className="mt-1 w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm" />
            </label>
          </div>

          <div>
            <p className="text-xs font-semibold text-text-primary mb-1">Discount tiers (consumed first-come)</p>
            <div className="space-y-2">
              {form.tiers.map((t, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-xs text-text-muted">First</span>
                  <input type="number" min={1} value={t.maxRedemptions} onChange={(e) => setTier(i, { maxRedemptions: Number(e.target.value) })} className="w-20 rounded-lg border border-border bg-surface-alt px-2 py-1.5" />
                  <span className="text-xs text-text-muted">users get</span>
                  <input type="number" min={0} max={100} value={t.discountPct} onChange={(e) => setTier(i, { discountPct: Number(e.target.value) })} className="w-20 rounded-lg border border-border bg-surface-alt px-2 py-1.5" />
                  <span className="text-xs text-text-muted">% off fee</span>
                  <button onClick={() => removeTier(i)} className="ml-auto p-1.5 rounded hover:bg-danger/10 text-danger"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </div>
            <button onClick={addTier} className="mt-2 text-xs font-semibold text-primary">+ Add tier</button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="text-xs font-semibold text-text-primary">Everyone else %
              <input type="number" min={0} max={100} value={form.defaultDiscountPct} onChange={(e) => setForm({ ...form, defaultDiscountPct: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm" />
            </label>
            <label className="text-xs font-semibold text-text-primary">Margin budget $
              <input type="number" min={0} value={form.marginBudgetUsdt} onChange={(e) => setForm({ ...form, marginBudgetUsdt: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm" />
            </label>
            <label className="text-xs font-semibold text-text-primary">Per-user limit
              <input type="number" min={1} value={form.perUserLimit} onChange={(e) => setForm({ ...form, perUserLimit: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm" />
            </label>
            <label className="text-xs font-semibold text-text-primary">Min order $
              <input type="number" min={0} value={form.minOrderUsd} onChange={(e) => setForm({ ...form, minOrderUsd: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-border bg-surface-alt px-3 py-2 text-sm" />
            </label>
          </div>
          <label className="text-xs font-semibold text-text-primary block">Expires (optional)
            <DateField type="datetime-local" label="No end date" value={form.expiresAt} onChange={(v) => setForm({ ...form, expiresAt: v })} className="mt-1 font-normal sm:w-64" />
          </label>

          <div className="text-xs font-semibold text-text-primary">
            Restrict to one user (optional)
            <UserPicker value={form.allowedUser} onChange={(v) => setForm({ ...form, allowedUser: v })} />
            <span className="mt-1 block font-normal text-text-muted">Search by name, email, username or ID, then pick the user. Only they can redeem the code. Use per-user limit for 1 or 2 uses, and Expires for the deadline.</span>
          </div>

          <div className="flex gap-2">
            <Button size="sm" variant="primary" onClick={create} disabled={saving}>{saving ? 'Creating…' : 'Create Code'}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setShowCreate(false); setForm(blankForm()) }}>Cancel</Button>
          </div>
        </div>
      )}

      {loading && <LoadingState message="Loading promo codes..." />}
      {error && !loading && <ErrorState description={error} onRetry={load} />}

      {!loading && !error && codes && codes.length === 0 && (
        <div className="rounded-xl border border-border bg-surface p-8 text-center text-sm text-text-muted">No promo codes yet.</div>
      )}

      {!loading && !error && codes && codes.length > 0 && (() => {
        const stats = new Map((overview?.campaigns ?? []).filter((c) => c.program === 'promo_code').map((c) => [c.id, c]))
        const stateOf = (c: PromoCode) => (!c.isActive ? 'disabled' : c.expiresAt && new Date(c.expiresAt).getTime() < Date.now() ? 'expired' : 'active')
        const shown = codes
          .filter((c) => (statusFilter === 'all' || stateOf(c) === statusFilter) && (!query || c.code.includes(query.toUpperCase()) || c.ownerLabel.toLowerCase().includes(query.toLowerCase())))
          .sort((a, b) =>
            sort === 'redemptions' ? (stats.get(b.id)?.redemptions ?? 0) - (stats.get(a.id)?.redemptions ?? 0)
            : sort === 'net' ? (stats.get(b.id)?.netContributionUsdt ?? -Infinity) - (stats.get(a.id)?.netContributionUsdt ?? -Infinity)
            : sort === 'budget' ? (b.marginSpentUsdt / (b.marginBudgetUsdt || 1)) - (a.marginSpentUsdt / (a.marginBudgetUsdt || 1))
            : 0)
        return (
        <>
        <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search code or owner…" aria-label="Search codes"
            className="col-span-2 w-full sm:w-60 rounded-lg border border-border bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} aria-label="Status"
            className="rounded-lg border border-border bg-surface px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary">
            <option value="all">All statuses</option><option value="active">Active</option><option value="expired">Expired</option><option value="disabled">Disabled</option>
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort"
            className="rounded-lg border border-border bg-surface px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary">
            <option value="newest">Newest first</option><option value="redemptions">Most redemptions</option><option value="net">Highest net contribution</option><option value="budget">Most budget used</option>
          </select>
          <span className="text-xs text-text-muted">{shown.length} of {codes.length}</span>
        </div>
        <div className="space-y-3">
          {shown.map((c) => {
            const st = stats.get(c.id)
            const expired = c.expiresAt ? new Date(c.expiresAt).getTime() < Date.now() : false
            return (
              <div key={c.id} className="rounded-xl border border-border bg-surface p-3 shadow-card sm:p-4">
                <div className="sm:flex sm:items-start sm:gap-3">
                  <div className="min-w-0 sm:flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      <span className="font-mono font-bold text-text-primary">{c.code}</span>
                      <CopyButton size="sm" text={c.code} label="Copy code" />
                      <Badge size="sm" variant={!c.isActive ? 'default' : expired ? 'warning' : 'success'}>
                        {!c.isActive ? 'Disabled' : expired ? 'Expired' : 'Active'}
                      </Badge>
                      <span className="ml-auto text-xs font-medium text-primary sm:ml-2">{offerText(c)}</span>
                    </div>
                    {(c.ownerLabel.toUpperCase() !== c.code || c.allowedUserId) && (
                      <p className="mt-0.5 text-xs text-text-muted">
                        {c.ownerLabel.toUpperCase() !== c.code && c.ownerLabel}
                        {c.allowedUserId && <span className="ml-1.5">Only for <Link href={`/admin/users/${c.allowedUserId}`} className="font-medium text-primary hover:underline">{c.allowedUserLabel}</Link></span>}
                      </p>
                    )}
                  </div>
                  <div className="mt-2 flex gap-2 sm:mt-0 [&>button]:max-sm:flex-1">
                    <Button size="sm" variant="secondary" onClick={() => void openRedemptions(c)}>Redemptions</Button>
                    {c.isActive && !c.allowedUserId && <AnnounceButton compact source={`promo:${c.id}`} name={c.code} />}
                    {isSuperAdmin && (
                      <>
                        <Button size="sm" variant="secondary" onClick={() => bumpBudget(c)} disabled={busyId === c.id}>Budget</Button>
                        <Button size="sm" variant={c.isActive ? 'secondary' : 'primary'} onClick={() => toggleActive(c)} disabled={busyId === c.id}>
                          {c.isActive ? 'Disable' : 'Enable'}
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-2 sm:flex sm:items-end sm:gap-6">
                  <div className="sm:w-56"><BudgetBar spent={c.marginSpentUsdt} budget={c.marginBudgetUsdt} format={fmt} /></div>
                  <div className="mt-1.5 grid flex-1 grid-cols-5 gap-x-2 text-[11px] sm:mt-0 sm:text-xs">
                    {([
                      ['Used', String(c.totalRedemptions)],
                      ['Completed', st ? String(st.completedOrders) : '—'],
                      ['Net', st ? usd(st.netContributionUsdt) : '—'],
                      ['Per user', String(c.perUserLimit)],
                      ['Min order', c.minOrderUsd > 0 ? fmt(c.minOrderUsd) : '—'],
                    ] as const).map(([k, v]) => (
                      <div key={k}><p className="whitespace-nowrap text-text-muted">{k}</p><p className={`font-semibold ${k === 'Net' && (st?.netContributionUsdt ?? 0) < 0 ? 'text-danger' : 'text-text-primary'}`}>{v}</p></div>
                    ))}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
        </>
        )
      })()}

      <Modal isOpen={!!drill} onClose={() => setDrill(null)} title={drill ? `Redemptions — ${drill.code}` : ''} size="lg">
        {!drill?.rows ? (
          <LoadingState message="Loading redemptions..." />
        ) : drill.rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-text-muted">No redemptions yet.</p>
        ) : (
          <div className="max-h-[60vh] overflow-auto">
            <table className="rec w-full text-xs">
              <thead className="text-left text-text-muted"><tr><th className="py-2 pr-3">When</th><th className="pr-3">Order</th><th className="pr-3">Status</th><th className="pr-3 text-right">Discount</th><th className="text-right">Margin</th></tr></thead>
              <tbody className="divide-y divide-border">
                {drill.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="r-5 r-bare r-end r-second py-2 pr-3 whitespace-nowrap">{new Date(r.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                    <td className="r-7 r-bare r-first pr-3 font-mono">{r.order ? <Link href={`/admin/gas/orders/${r.order.orderRef}`} className="text-primary hover:underline">{r.order.orderRef}</Link> : '—'}</td>
                    <td data-label="Status" className="r-6 pr-3">{r.order ? humanize(r.order.status) : '—'}</td>
                    <td data-label="Discount" className="pr-3 text-right tabular-nums">{fmt(Number(r.discountUsdt))}</td>
                    <td data-label="Margin" className="text-right tabular-nums">{fmt(Number(r.marginUsdt))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-text-muted">Latest 200 redemptions. Statuses other than delivered are not counted as reward cost.</p>
          </div>
        )}
      </Modal>
    </div>
  )
}
