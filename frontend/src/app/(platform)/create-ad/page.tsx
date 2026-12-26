'use client'
import { MakerGuard } from '@/components/maker/MakerGuard'
import { useState, useEffect, useCallback, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { adsApi, marketplaceApi, apiRequest, savedTermsApi, walletApi } from '@/lib/api'
import type { CreateAdPayload, UpdateAdPayload, SavedTerms, SavedDeliveryAddress } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { AccountRow, AddressRows, PkrAccountRows, shortValue, usdtRowLogo, type SavedPaymentMethod } from '@/components/listings/AccountRows'
import { Hint, LabelWithHint } from '@/components/ui/Hint'
import { CTM_USDT_METHODS } from '@/lib/ctmUsdtMethods'
import { validateAddressForNetwork } from '@/lib/addressValidation'

// ─── Constants ────────────────────────────────────────────────────────────────

// Every way to receive USDT, in one list: two blockchains (stored as wallet delivery + network) and the exchanges
// (stored as their own delivery type, with no network).
const WALLET_DELIVERY = 'wallet_blockchain'
const DELIVERY_ROWS = CTM_USDT_METHODS.map((m) => ({
  value: m.value,
  kind: m.kind,
  title: m.kind === 'wallet' ? m.label : m.value,
  placeholder: m.placeholder,
  key: m.kind === 'wallet' ? `${WALLET_DELIVERY}:${m.value}` : m.value,
}))
const EXCHANGE_VALUES = CTM_USDT_METHODS.filter((m) => m.kind === 'exchange').map((m) => m.value)

/** Whether an ad with this delivery offers the given row. */
const offers = (f: { tokenDeliveryTypes: string[]; networks: string[] }, value: string) =>
  EXCHANGE_VALUES.includes(value)
    ? f.tokenDeliveryTypes.includes(value)
    : f.tokenDeliveryTypes.includes(WALLET_DELIVERY) && f.networks.includes(value)

// One receiving destination per offered network (wallet) + per selected exchange.
// Key is stable so the maker's typed address survives re-renders.
function destinationSpecs(tokenDeliveryTypes: string[], networks: string[]): Array<{ key: string; method: string; network: string | null; label: string; placeholder: string }> {
  const specs: Array<{ key: string; method: string; network: string | null; label: string; placeholder: string }> = []
  if (tokenDeliveryTypes.includes('wallet_blockchain')) {
    for (const net of networks) specs.push({ key: `wallet_blockchain:${net}`, method: 'wallet_blockchain', network: net, label: `Your ${net} wallet address`, placeholder: `${net} address (0x…)` })
  }
  for (const t of tokenDeliveryTypes) {
    if (EXCHANGE_VALUES.includes(t)) specs.push({ key: t, method: t, network: null, label: `Your ${t} UID`, placeholder: `Your ${t} UID` })
  }
  return specs
}

const SOURCE_LABELS: Record<string, string> = {
  coingecko: 'CoinGecko', kraken: 'Kraken', bybit: 'Bybit', binance: 'Binance',
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface FormState {
  side: 'buy' | 'sell'
  network: string
  networks: string[]
  priceType: 'fixed' | 'float'
  fixedPrice: string
  floatOffset: string
  minAmount: string
  maxAmount: string
  availableAmount: string
  paymentMethods: string[]
  tokenDeliveryTypes: string[]
  settlementMethod: string
  tradeWindow: number
  terms: string
}

const defaultForm: FormState = {
  side: 'sell',
  network: 'BEP20',
  networks: ['BEP20'],
  priceType: 'fixed',
  fixedPrice: '',
  floatOffset: '0',
  minAmount: '',
  maxAmount: '',
  availableAmount: '',
  paymentMethods: [],
  tokenDeliveryTypes: [],
  settlementMethod: '',
  tradeWindow: 15,
  terms: '',
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function validate(form: FormState, settlementByKey: Record<string, string> = {}, isEdit = false): Record<string, string> {
  const e: Record<string, string> = {}
  if (form.priceType === 'fixed' && !form.fixedPrice) e.fixedPrice = 'Enter a price'
  if (form.priceType === 'fixed' && form.fixedPrice && parseFloat(form.fixedPrice) <= 0) e.fixedPrice = 'Price must be positive'
  if (!form.minAmount) e.minAmount = 'Enter minimum order'
  if (!form.maxAmount) e.maxAmount = 'Enter maximum order'
  if (form.minAmount && form.maxAmount && parseFloat(form.minAmount) >= parseFloat(form.maxAmount))
    e.maxAmount = 'Max must be greater than min'
  if (!form.availableAmount) e.availableAmount = form.side === 'sell' ? 'Enter total amount' : 'Enter total amount you want to buy'
  if (form.side === 'sell' && form.paymentMethods.length === 0) e.paymentMethods = 'Select at least one payment method'
  if (form.side === 'buy' && form.paymentMethods.length === 0) e.paymentMethods = 'Select at least one account you will pay from'
  // Side, delivery and receiving addresses stay as posted, so an edit does not check them again.
  if (isEdit) return e
  if (form.tokenDeliveryTypes.length === 0) e.tokenDeliveryTypes = 'Select at least one delivery method'
  // Buy ads: require AND format-validate a receiving address for EVERY selected
  // delivery method (one per offered network + one per exchange), so a multi-method
  // ad has a real destination for each option the seller can pick.
  if (form.side === 'buy' && form.tokenDeliveryTypes.length > 0) {
    const specs = destinationSpecs(form.tokenDeliveryTypes, form.networks)
    for (const s of specs) {
      const val = (settlementByKey[s.key] ?? '').trim()
      if (!val) { e.settlementMethod = 'Add an address or UID for every method you selected'; break }
      const label = s.method === WALLET_DELIVERY ? (s.network ?? '') : s.method
      const r = validateAddressForNetwork(val, label)
      if (!r.valid) { e.settlementMethod = r.reason ?? 'Invalid receiving address'; break }
    }
  }
  return e
}

// ─── Page ─────────────────────────────────────────────────────────────────────

function CreateListingPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const editId = searchParams.get('edit')
  const { user } = useAuth()

  const [form, setForm] = useState<FormState>(defaultForm)
  const [savedMethods, setSavedMethods] = useState<SavedPaymentMethod[]>([])
  // Saved delivery addresses (wallets + exchange UIDs) the maker can reuse as the
  // buy-ad receiving address instead of re-typing.
  const [savedAddresses, setSavedAddresses] = useState<SavedDeliveryAddress[]>([])
  // Reusable terms templates the maker has saved; used to insert into the Terms box.
  const [savedTerms, setSavedTerms] = useState<SavedTerms[]>([])
  const [showSaveTerms, setShowSaveTerms] = useState(false)
  const [termsLabel, setTermsLabel] = useState('')
  const [savingTerms, setSavingTerms] = useState(false)
  // Amount left when the ad was opened for editing; null until it loads.
  const [loadedAmount, setLoadedAmount] = useState<string | null>(null)
  const [loadingInit, setLoadingInit] = useState(true)
  const [marketRate, setMarketRate] = useState(0)
  const [marketRateSource, setMarketRateSource] = useState('')
  const [rateLoading, setRateLoading] = useState(false)
  const [usdtInsight, setUsdtInsight] = useState<{ avg: number | null; buyAvg: number | null; sellAvg: number | null; marginPct: number; sampleSize: number } | null>(null)
  // BUY ads: one receiving address per delivery destination, keyed by destinationSpecs key.
  const [settlementByKey, setSettlementByKey] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')

  useEffect(() => {
    const init = async () => {
      const [methodsRes, termsRes, addrRes] = await Promise.all([
        apiRequest<SavedPaymentMethod[]>('/wallet/payment-methods').catch(() => null),
        savedTermsApi.getAll().catch(() => [] as SavedTerms[]),
        walletApi.getSavedAddresses().catch(() => [] as SavedDeliveryAddress[]),
        editId
          ? adsApi.getAd(editId, true).then((ad) => {
              const deliveryTypes = ad.tokenDeliveryTypes ?? []
              setLoadedAmount(ad.availableAmount)
              setForm({
                side: ad.side as 'buy' | 'sell',
                network: ad.network ?? 'BEP20',
                networks: ad.networks?.length ? ad.networks : [ad.network ?? 'BEP20'],
                priceType: (ad.priceType ?? 'fixed') as 'fixed' | 'float',
                fixedPrice: ad.price,
                floatOffset: ad.floatOffset ?? '0',
                minAmount: ad.minOrder,
                maxAmount: ad.maxOrder,
                availableAmount: ad.availableAmount,
                paymentMethods: ad.paymentMethods,
                tokenDeliveryTypes: deliveryTypes,
                settlementMethod: ad.settlementMethod ?? '',
                tradeWindow: ad.tradeWindow ?? 45,
                terms: ad.terms ?? '',
              })
              // Populate per-destination addresses from the ad's stored destinations,
              // falling back to the legacy single settlementMethod across all keys.
              const dests = ((ad as { settlementDestinations?: Array<{ method: string; network: string | null; address: string }> | null }).settlementDestinations) ?? []
              const byKey: Record<string, string> = {}
              for (const d of dests) {
                const key = d.method === 'wallet_blockchain' ? `wallet_blockchain:${d.network}` : d.method
                byKey[key] = d.address
              }
              if (Object.keys(byKey).length === 0 && ad.settlementMethod) {
                const nets = ad.networks?.length ? ad.networks : [ad.network ?? 'BEP20']
                for (const s of destinationSpecs(deliveryTypes, nets)) byKey[s.key] = ad.settlementMethod
              }
              setSettlementByKey(byKey)
            }).catch(() => {})
          : Promise.resolve(),
      ])
      setSavedMethods(Array.isArray(methodsRes) ? methodsRes : [])
      // An account removed since the ad was posted has no row to untick, so it is dropped here.
      if (editId && Array.isArray(methodsRes)) {
        const owned = new Set(methodsRes.map((m) => m.id))
        setForm((f) => ({ ...f, paymentMethods: f.paymentMethods.filter((id) => owned.has(id)) }))
      }
      setSavedTerms(Array.isArray(termsRes) ? termsRes : [])
      setSavedAddresses(Array.isArray(addrRes) ? addrRes : [])
      setLoadingInit(false)
    }
    init()
  }, [editId])

  const fetchRate = useCallback(async () => {
    setRateLoading(true)
    try {
      const r = await marketplaceApi.getRate('USDT')
      setMarketRate(r.rate)
      setMarketRateSource(r.source ?? '')
    } catch { setMarketRate(0) } finally { setRateLoading(false) }
    try { setUsdtInsight(await marketplaceApi.getUsdtInsight()) } catch { /* non-critical */ }
  }, [])

  useEffect(() => { fetchRate() }, [fetchRate])

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: '' }))
  }

  /** Offer or drop one blockchain or exchange. */
  function setDelivery(value: string, on: boolean) {
    setForm((f) => {
      if (offers(f, value) === on) return f
      if (EXCHANGE_VALUES.includes(value)) {
        return { ...f, tokenDeliveryTypes: on ? [...f.tokenDeliveryTypes, value] : f.tokenDeliveryTypes.filter((v) => v !== value) }
      }
      // `networks` keeps its default while no blockchain is offered, because every ad must carry one.
      const current = f.tokenDeliveryTypes.includes(WALLET_DELIVERY) ? f.networks : []
      const networks = on ? [...current, value] : current.filter((n) => n !== value)
      const others = f.tokenDeliveryTypes.filter((v) => v !== WALLET_DELIVERY)
      return networks.length > 0
        ? { ...f, networks, network: networks[0]!, tokenDeliveryTypes: [WALLET_DELIVERY, ...others] }
        : { ...f, tokenDeliveryTypes: others }
    })
    setErrors((e) => ({ ...e, tokenDeliveryTypes: '', settlementMethod: '' }))
  }

  function toggleMethod(id: string) {
    set('paymentMethods', form.paymentMethods.includes(id)
      ? form.paymentMethods.filter((x) => x !== id)
      : [...form.paymentMethods, id])
  }

  function insertSavedTerms(id: string) {
    const t = savedTerms.find((x) => x.id === id)
    if (t) set('terms', t.body)
  }

  async function handleSaveTerms() {
    const body = form.terms.trim()
    const label = termsLabel.trim()
    if (!body || !label) return
    setSavingTerms(true)
    try {
      const created = await savedTermsApi.add({ label, body })
      setSavedTerms((prev) => [created, ...prev])
      setShowSaveTerms(false)
      setTermsLabel('')
    } catch {
      /* surfaced via the inline button staying open; non-blocking for ad creation */
    } finally {
      setSavingTerms(false)
    }
  }

  async function handleDeleteSavedTerms(id: string) {
    setSavedTerms((prev) => prev.filter((x) => x.id !== id))
    try {
      await savedTermsApi.remove(id)
    } catch {
      /* best-effort; list refreshes on next load */
    }
  }

  const calculatedPrice = marketRate > 0 && form.priceType === 'float'
    ? (marketRate * (1 + parseFloat(form.floatOffset || '0') / 100)).toFixed(2)
    : null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs = validate(form, settlementByKey, !!editId)
    if (Object.keys(errs).length > 0) { setErrors(errs); return }
    setSubmitting(true)
    setSubmitError('')

    const price = form.priceType === 'fixed'
      ? parseFloat(form.fixedPrice)
      : parseFloat(calculatedPrice ?? form.fixedPrice)

    try {
      if (editId) {
        const payload: UpdateAdPayload = {
          price,
          floatOffset: parseFloat(form.floatOffset || '0'),
          minOrder: parseFloat(form.minAmount),
          maxOrder: parseFloat(form.maxAmount),
          // Only when changed: a trade may have opened since this page loaded, and the old figure would undo that.
          availableAmount: Number(form.availableAmount) !== Number(loadedAmount) ? parseFloat(form.availableAmount) : undefined,
          paymentMethods: form.paymentMethods,
          tradeWindow: form.tradeWindow,
          terms: form.terms,
        }
        await adsApi.updateAd(editId, payload)
      } else {
        // Build one destination per selected method (buy ads). Primary = first.
        const destinations = form.side === 'buy'
          ? destinationSpecs(form.tokenDeliveryTypes, form.networks)
              .map((s) => ({ method: s.method, network: s.network, address: (settlementByKey[s.key] ?? '').trim() }))
              .filter((d) => d.address)
          : []
        const primaryAddress = destinations[0]?.address ?? form.settlementMethod.trim()
        const payload: CreateAdPayload = {
          side: form.side,
          coin: 'USDT',
          network: form.networks[0] ?? form.network,
          networks: form.networks,
          priceType: form.priceType,
          price,
          floatOffset: parseFloat(form.floatOffset || '0'),
          ...(form.availableAmount ? { totalAmount: parseFloat(form.availableAmount) } : {}),
          minOrder: parseFloat(form.minAmount),
          maxOrder: parseFloat(form.maxAmount),
          paymentMethods: form.paymentMethods,
          tokenDeliveryTypes: form.tokenDeliveryTypes,
          ...(primaryAddress ? { settlementMethod: primaryAddress } : {}),
          ...(destinations.length ? { settlementDestinations: destinations } : {}),
          tradeWindow: form.tradeWindow,
          terms: form.terms,
        }
        await adsApi.createAd(payload)
      }
      router.push('/my-ads')
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save listing')
    } finally {
      setSubmitting(false)
    }
  }

  if (loadingInit) return <div className="max-w-2xl mx-auto px-4 py-12 text-center text-text-muted">Loading…</div>

  if (editId && loadedAmount === null) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-text-primary mb-3">Listing not found</h1>
        <p className="text-text-muted mb-6">We couldn&apos;t load this listing to edit. It may have been removed.</p>
        <a href="/my-ads" className="bg-primary text-white px-5 py-2.5 rounded-lg font-semibold">Back to My Ads</a>
      </div>
    )
  }

  if (user?.kycStatus !== 'approved') {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-text-primary mb-3">KYC Required</h1>
        <p className="text-text-muted mb-6">Complete KYC verification to create USDT listings.</p>
        <a href="/kyc" className="bg-primary text-white px-5 py-2.5 rounded-lg font-semibold">Complete KYC</a>
      </div>
    )
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <h1 className="mb-6 flex items-center gap-2 text-2xl font-bold text-text-primary">
        {editId ? 'Edit Listing' : 'Create Listing'}
        {editId && (
          <Hint title="What can be changed">
            <p>The side, price type, delivery methods and receiving addresses stay as posted. Everything else can be changed.</p>
            <p>A new price only applies to new trades.</p>
          </Hint>
        )}
      </h1>

      <form onSubmit={handleSubmit} className="space-y-5">
        {submitError && <div className="bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 rounded-xl p-3 text-sm">{submitError}</div>}

        {/* Side: fixed once posted */}
        {editId ? (
          <AccountRow logo={{ type: 'token', slug: 'USDT' }} title={form.side === 'sell' ? 'Selling USDT' : 'Buying USDT'} selected={false} />
        ) : (
        <div>
          <label className="block text-sm font-medium text-text-primary mb-1.5">I want to *</label>
          <div className="flex gap-3">
            {(['sell', 'buy'] as const).map((s) => (
              <button type="button" key={s} onClick={() => set('side', s)}
                className={`flex-1 py-2.5 rounded-xl border font-semibold text-sm transition-colors ${form.side === s ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:bg-surface-alt'}`}>
                {s === 'sell' ? 'Sell USDT' : 'Buy USDT'}
              </button>
            ))}
          </div>
        </div>
        )}

        {/* Price */}
        <div>
          <label className="block text-sm font-medium text-text-primary mb-1.5">Price type *</label>
          <div className="flex gap-3 mb-3">
            {([
              { value: 'fixed', label: 'Fixed Price' },
              { value: 'float', label: 'Float (Market %)' },
            ] as const).filter((pt) => !editId || pt.value === form.priceType).map((pt) => (
              <button type="button" key={pt.value} onClick={() => set('priceType', pt.value)}
                className={`flex-1 py-2.5 rounded-xl border font-semibold text-sm transition-colors ${form.priceType === pt.value ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:bg-surface-alt'}`}>
                {pt.label}
              </button>
            ))}
          </div>

          {/* Market insight (our own USDT marketplace) — mirrors the CTM box so
              makers price competitively and inside the allowed margin band. */}
          {usdtInsight && usdtInsight.avg != null && (
            <div className="mb-4 rounded-xl border border-primary/30 bg-primary/5 p-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold text-text-muted">Market Insight · USDT</span>
                <span className="text-[11px] text-text-muted">from listings</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <p className="text-[10px] text-text-muted">Avg</p>
                  <p className="text-sm font-bold text-text-primary">PKR {usdtInsight.avg.toLocaleString()}</p>
                </div>
                <div>
                  <p className="text-[10px] text-text-muted">Buy avg</p>
                  <p className="text-sm font-bold text-green-600 dark:text-green-400">{usdtInsight.buyAvg != null ? `PKR ${usdtInsight.buyAvg.toLocaleString()}` : '—'}</p>
                </div>
                <div>
                  <p className="text-[10px] text-text-muted">Sell avg</p>
                  <p className="text-sm font-bold text-blue-600 dark:text-blue-400">{usdtInsight.sellAvg != null ? `PKR ${usdtInsight.sellAvg.toLocaleString()}` : '—'}</p>
                </div>
              </div>
              {usdtInsight.marginPct > 0 && (
                <p className="mt-2 text-[11px] text-text-muted text-center">
                  Allowed price range: PKR {(usdtInsight.avg * (1 - usdtInsight.marginPct / 100)).toFixed(2)}–{(usdtInsight.avg * (1 + usdtInsight.marginPct / 100)).toFixed(2)} per USDT (±{usdtInsight.marginPct}%)
                </p>
              )}
            </div>
          )}

          {form.priceType === 'fixed' && (
            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">Price per USDT (PKR) *</label>
              <input type="number" min="0" step="0.01"
                placeholder={marketRate > 0 ? `Market rate: ${marketRate.toLocaleString()}` : 'Enter price'}
                value={form.fixedPrice} onChange={(e) => set('fixedPrice', e.target.value)}
                className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              {errors.fixedPrice && <p className="text-sm text-danger mt-1">{errors.fixedPrice}</p>}
              {marketRate > 0 && (
                <p className="text-xs text-text-muted mt-1">
                  Market rate: PKR {marketRate.toLocaleString()}
                  {marketRateSource ? ` · via ${SOURCE_LABELS[marketRateSource] ?? marketRateSource}` : ''}
                </p>
              )}
            </div>
          )}

          {form.priceType === 'float' && (
            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">Offset from market rate (%)</label>
              <input type="number" step="0.01"
                placeholder="e.g. 2 for +2% above market"
                value={form.floatOffset} onChange={(e) => set('floatOffset', e.target.value)}
                className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
              <div className="mt-2 bg-surface border border-border rounded-xl p-3 text-sm">
                <p className="text-text-muted">
                  Market rate: {rateLoading ? '…' : `PKR ${marketRate.toLocaleString()}`}
                  {marketRateSource ? ` · via ${SOURCE_LABELS[marketRateSource] ?? marketRateSource}` : ''}
                </p>
                {calculatedPrice && (
                  <p className="font-bold text-text-primary mt-0.5">Your price: PKR {parseFloat(calculatedPrice).toLocaleString()}</p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Amounts */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-text-primary mb-1.5">Min order (USDT) *</label>
            <input type="number" min="0" step="0.000001" value={form.minAmount} onChange={(e) => set('minAmount', e.target.value)}
              className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            {form.minAmount && form.fixedPrice && (
              <p className="mt-1 text-xs text-text-muted">≈ PKR {(parseFloat(form.minAmount) * parseFloat(form.fixedPrice)).toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>
            )}
            {errors.minAmount && <p className="text-sm text-danger mt-1">{errors.minAmount}</p>}
          </div>
          <div>
            <label className="block text-sm font-medium text-text-primary mb-1.5">Max order (USDT) *</label>
            <input type="number" min="0" step="0.000001" value={form.maxAmount} onChange={(e) => set('maxAmount', e.target.value)}
              className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
            {form.maxAmount && form.fixedPrice && (
              <p className="mt-1 text-xs text-text-muted">≈ PKR {(parseFloat(form.maxAmount) * parseFloat(form.fixedPrice)).toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>
            )}
            {errors.maxAmount && <p className="text-sm text-danger mt-1">{errors.maxAmount}</p>}
          </div>
        </div>

        {/* Total amount */}
        <div>
          <label className="block text-sm font-medium text-text-primary mb-1.5">
            {editId ? 'Amount left (USDT) *' : form.side === 'sell' ? 'Total available amount (USDT) *' : 'Total USDT you want to buy *'}
          </label>
          <input type="number" min="0" step="0.000001" value={form.availableAmount} onChange={(e) => set('availableAmount', e.target.value)}
            placeholder={form.side === 'sell' ? 'Total USDT you are offering in this listing' : 'Total USDT you wish to purchase'}
            className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
          {errors.availableAmount && <p className="text-sm text-danger mt-1">{errors.availableAmount}</p>}
        </div>

        {/* How the USDT moves: every blockchain and exchange as a row. A buyer also gives the address for each. */}
        <div>
          <LabelWithHint className="mb-1.5 text-sm font-medium text-text-primary" hint={
            <Hint title="USDT methods">
              {form.side === 'sell'
                ? 'How you can send the USDT. The buyer picks one of these and gives their address when the trade opens.'
                : 'Where you receive the USDT. The seller picks one of these when the trade opens.'}
            </Hint>
          }>USDT methods *</LabelWithHint>
          {form.side === 'buy' ? (
            <div className="space-y-2">
              {DELIVERY_ROWS.filter((r) => !editId || offers(form, r.value)).map((r) => {
                const value = settlementByKey[r.key] ?? ''
                const selected = offers(form, r.value)
                if (editId) return <AccountRow key={r.key} logo={usdtRowLogo(r.value, r.kind)} title={r.title} detail={value ? shortValue(value) : undefined} copyValue={value} selected={false} />
                const check = selected && value.trim() ? validateAddressForNetwork(value.trim(), r.value) : null
                return (
                  <AddressRows
                    key={r.key}
                    logo={usdtRowLogo(r.value, r.kind)}
                    title={r.title}
                    network={r.value}
                    coin="USDT"
                    noun={r.kind === 'wallet' ? 'address' : 'UID'}
                    placeholder={r.placeholder}
                    value={value}
                    selected={selected}
                    saved={savedAddresses}
                    problem={check && !check.valid ? (check.reason ?? 'Invalid address') : null}
                    onUse={(address) => { setDelivery(r.value, true); setSettlementByKey((m) => ({ ...m, [r.key]: address })) }}
                    onClear={() => { setDelivery(r.value, false); setSettlementByKey((m) => ({ ...m, [r.key]: '' })) }}
                    onSaved={(a) => setSavedAddresses((prev) => [a, ...prev])}
                  />
                )
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DELIVERY_ROWS.filter((r) => !editId || offers(form, r.value)).map((r) => (
                <AccountRow key={r.key} logo={usdtRowLogo(r.value, r.kind)} title={r.title} selected={!editId && offers(form, r.value)} onToggle={editId ? undefined : () => setDelivery(r.value, !offers(form, r.value))} />
              ))}
            </div>
          )}
          {(errors.tokenDeliveryTypes || errors.settlementMethod) && <p className="text-sm text-danger mt-1">{errors.tokenDeliveryTypes || errors.settlementMethod}</p>}
        </div>

        {/* PKR accounts: a seller is paid here, a buyer pays from here. */}
        <div>
          <LabelWithHint className="mb-1.5 text-sm font-medium text-text-primary" hint={
            <Hint title="PKR accounts">
              {form.side === 'sell'
                ? 'Buyers can pay you into the accounts you select.'
                : 'The accounts you will pay from. The seller sees them in the trade, and shares their own account when it opens.'}
            </Hint>
          }>PKR accounts *</LabelWithHint>
          <PkrAccountRows methods={savedMethods} selected={form.paymentMethods} onToggle={toggleMethod} />
          {errors.paymentMethods && <p className="text-sm text-danger mt-1">{errors.paymentMethods}</p>}
        </div>

        {/* Trade window */}
        <div>
          <label className="block text-sm font-medium text-text-primary mb-1.5">Trade window</label>
          <select value={form.tradeWindow} onChange={(e) => set('tradeWindow', parseInt(e.target.value))}
            className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-surface focus:outline-none focus:ring-2 focus:ring-primary/30">
            {[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}
          </select>
        </div>

        {/* Terms */}
        <div>
          <div className="flex items-center justify-between mb-1.5 gap-2">
            <label className="block text-sm font-medium text-text-primary">Terms (optional)</label>
            {savedTerms.length > 0 && (
              <select
                value=""
                onChange={(e) => { if (e.target.value) insertSavedTerms(e.target.value) }}
                className="text-xs border border-border rounded-lg px-2 py-1 bg-surface text-text-secondary focus:outline-none focus:ring-2 focus:ring-primary/30 max-w-[55%]"
              >
                <option value="">Insert saved terms…</option>
                {savedTerms.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            )}
          </div>
          <textarea rows={3}
            placeholder="Any additional terms, e.g. Only transfer from your own account. No third-party payments."
            value={form.terms} onChange={(e) => set('terms', e.target.value)}
            className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />

          {/* Save-as-template control */}
          {form.terms.trim() && !showSaveTerms && (
            <button type="button" onClick={() => setShowSaveTerms(true)}
              className="mt-1.5 text-xs font-medium text-primary hover:underline">
              + Save these terms for reuse
            </button>
          )}
          {showSaveTerms && (
            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                value={termsLabel}
                onChange={(e) => setTermsLabel(e.target.value)}
                placeholder="Template name (e.g. My standard terms)"
                maxLength={60}
                className="flex-1 border border-border rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              <button type="button" onClick={handleSaveTerms} disabled={savingTerms || !termsLabel.trim()}
                className="px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-semibold hover:bg-primary/90 transition-colors disabled:opacity-60">
                {savingTerms ? 'Saving…' : 'Save'}
              </button>
              <button type="button" onClick={() => { setShowSaveTerms(false); setTermsLabel('') }}
                className="px-2 py-1.5 text-xs text-text-muted hover:text-text-primary">
                Cancel
              </button>
            </div>
          )}

          {/* Manage saved templates */}
          {savedTerms.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {savedTerms.map((t) => (
                <span key={t.id} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] text-text-secondary">
                  {t.label}
                  <button type="button" onClick={() => handleDeleteSavedTerms(t.id)}
                    aria-label={`Delete ${t.label}`}
                    className="text-text-muted hover:text-danger leading-none">×</button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex gap-3 pt-1">
          <button type="button" onClick={() => router.push('/my-ads')} disabled={submitting}
            className="flex-1 border border-border py-3 rounded-xl text-sm font-medium text-text-primary hover:bg-surface transition-colors disabled:opacity-60">
            Cancel
          </button>
          <button type="submit" disabled={submitting}
            className="flex-1 bg-primary text-white py-3 rounded-xl font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-60">
            {submitting ? 'Saving…' : editId ? 'Save Changes' : 'Create Listing'}
          </button>
        </div>
      </form>
    </div>
  )
}

export default function CreateListingPage() {
  return (
    <MakerGuard>
      <Suspense fallback={<div className="max-w-2xl mx-auto px-4 py-12 text-center text-text-muted">Loading…</div>}>
        <CreateListingPageContent />
      </Suspense>
    </MakerGuard>
  )
}
