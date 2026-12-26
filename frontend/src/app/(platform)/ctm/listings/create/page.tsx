'use client'
import { MakerGuard } from '@/components/maker/MakerGuard'
import { useState, useEffect, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ctmApi, marketplaceApi, apiRequest, savedTermsApi, walletApi } from '@/lib/api'
import type { SavedTerms, SavedDeliveryAddress } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { AccountRow, AddressRows, PkrAccountRows, shortValue, usdtRowLogo, type SavedPaymentMethod } from '@/components/listings/AccountRows'
import { Hint, LabelWithHint } from '@/components/ui/Hint'
import { TokenSelect } from '@/components/ctm/TokenSelect'
import { MarketInsightWidget } from '@/components/ctm/MarketInsightWidget'
import { CTM_USDT_METHODS, pickableUsdtMethods } from '@/lib/ctmUsdtMethods'

interface CtmToken { id: string; name: string; symbol: string; logoUrl?: string; settlementType: string; addressExample?: string; addressRegex?: string }

// Shape of a listing loaded for editing (subset of getListingById we prefill from).
interface EditListing {
  id: string
  side: 'buy' | 'sell'
  pricePerUnit: string
  totalAmount: string
  minOrderTokens: string
  maxOrderTokens: string
  tokenDeliveryType?: string | null
  settlementMethod?: string | null
  paymentMethods: string[]
  tradeWindowMins?: number
  terms?: string | null
  usdtPaymentMethods?: string[] | null
  usdtSettlementDestinations?: { method: string; address: string; label?: string }[] | null
  token: { id: string; name: string; symbol: string; logoUrl?: string }
}

function CreateListingInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const editId = searchParams.get('edit')
  const isEdit = !!editId
  const { user } = useAuth()
  const [tokens, setTokens] = useState<CtmToken[]>([])
  // Read-only context shown when editing (token/side/delivery are fixed once posted).
  const [editListing, setEditListing] = useState<EditListing | null>(null)
  const [savedMethods, setSavedMethods] = useState<SavedPaymentMethod[]>([])
  const [savedAddresses, setSavedAddresses] = useState<SavedDeliveryAddress[]>([])
  const [savedTerms, setSavedTerms] = useState<SavedTerms[]>([])
  const [showSaveTerms, setShowSaveTerms] = useState(false)
  const [termsLabel, setTermsLabel] = useState('')
  const [savingTerms, setSavingTerms] = useState(false)
  const [loadingInit, setLoadingInit] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const [form, setForm] = useState({
    tokenId: '',
    side: 'sell' as 'buy' | 'sell',
    pricePerUnit: '',
    totalAmount: '',
    minOrderTokens: '',
    maxOrderTokens: '',
    tokenDeliveryType: '' as 'blockchain' | 'email' | 'username' | '',
    settlementMethod: '',
    paymentMethods: [] as string[],
    tradeWindowMins: 45,
    terms: '',
    proofInstructions: '',
  })

  // USDT-as-payment (gated on /ctm/config → usdtPaymentEnabled). Kept OUT of the
  // main `form` object so nothing USDT-related is ever sent while the feature is
  // off — the create body only includes these when a USDT method is selected.
  const [usdtEnabled, setUsdtEnabled] = useState(false)
  const [usdtMethods, setUsdtMethods] = useState<string[]>([])
  const [usdtDests, setUsdtDests] = useState<Record<string, string>>({})
  // Buy side: a receiving address row is chosen, or its box is open.
  const [addressOpen, setAddressOpen] = useState(false)
  // Platform USDT rate (PKR per USDT), for the USDT estimates.
  const [usdtPkr, setUsdtPkr] = useState<number | null>(null)

  useEffect(() => {
    marketplaceApi.getMarketRatesSummary().then((r) => setUsdtPkr(r.usdt.ratePkr ?? r.usdt.sellRatePkr)).catch(() => {})
  }, [])

  useEffect(() => {
    const init = async () => {
      try {
        const [tokensRes, methodsRes, termsRes, addrRes, cfgRes, listingRes] = await Promise.all([
          ctmApi.getTokens({ limit: 100 }),
          apiRequest<SavedPaymentMethod[]>('/wallet/payment-methods'),
          savedTermsApi.getAll().catch(() => [] as SavedTerms[]),
          walletApi.getSavedAddresses().catch(() => [] as SavedDeliveryAddress[]),
          ctmApi.getCtmConfig().catch(() => ({ usdtPaymentEnabled: false })),
          editId ? ctmApi.getListing(editId, true).catch(() => null) : Promise.resolve(null),
        ])
        setTokens((tokensRes as { tokens: CtmToken[] }).tokens ?? [])
        setSavedMethods(Array.isArray(methodsRes) ? methodsRes : [])
        setSavedTerms(Array.isArray(termsRes) ? termsRes : [])
        setSavedAddresses(Array.isArray(addrRes) ? addrRes : [])
        setUsdtEnabled(!!cfgRes?.usdtPaymentEnabled)

        // Edit mode: prefill every editable field from the existing listing. Token,
        // side and delivery method are shown read-only below (fixed once posted).
        if (listingRes) {
          const l = listingRes as EditListing
          setEditListing(l)
          const deliveryType = (l.tokenDeliveryType ?? '') as 'blockchain' | 'email' | 'username' | ''
          // Only prefill PKR methods the maker STILL owns — a method deleted since the
          // listing was posted would otherwise stay silently selected and make the
          // backend's ownership check reject the whole edit (even a lone price change).
          const ownedIds = new Set((Array.isArray(methodsRes) ? methodsRes : []).map((m) => m.id))
          setForm((f) => ({
            ...f,
            tokenId: l.token.id,
            side: l.side,
            pricePerUnit: String(l.pricePerUnit ?? ''),
            totalAmount: String(l.totalAmount ?? ''),
            minOrderTokens: String(l.minOrderTokens ?? ''),
            maxOrderTokens: String(l.maxOrderTokens ?? ''),
            tokenDeliveryType: deliveryType,
            paymentMethods: (Array.isArray(l.paymentMethods) ? l.paymentMethods : []).filter((id) => ownedIds.has(id)),
            tradeWindowMins: l.tradeWindowMins ?? 45,
            terms: l.terms ?? '',
            settlementMethod: l.settlementMethod ?? '',
          }))
          const methods = pickableUsdtMethods(l.usdtPaymentMethods)
          setUsdtMethods(methods)
          const dests = Array.isArray(l.usdtSettlementDestinations) ? l.usdtSettlementDestinations : []
          const destMap: Record<string, string> = {}
          for (const d of dests) if (d?.method) destMap[d.method] = d.address ?? ''
          setUsdtDests(destMap)
        }
      } finally {
        setLoadingInit(false)
      }
    }
    init()
  }, [editId])

  // Auto-fill each selected USDT method's receive box from a matching saved address
  // (network === method value). Runs only when the method set or the saved-address
  // list changes, and only fills BLANK boxes — so a maker who has saved an address
  // never has to re-tap it, and a box they deliberately cleared/typed is left alone.
  // This is what stops the "Add a USDT receiving address/UID" error from firing for
  // methods the maker already has on file.
  useEffect(() => {
    if (savedAddresses.length === 0 || usdtMethods.length === 0) return
    setUsdtDests((prev) => {
      let changed = false
      const next = { ...prev }
      for (const m of usdtMethods) {
        if (!(next[m] ?? '').trim()) {
          const match = savedAddresses.find((a) => a.network === m)
          if (match) { next[m] = match.address; changed = true }
        }
      }
      return changed ? next : prev
    })
  }, [usdtMethods, savedAddresses])

  // A listing can offer PKR account(s) and/or USDT method(s) together; the taker
  // picks one rail at trade time. USDT groups are only offered when the feature is on.
  const hasUsdt = usdtEnabled && usdtMethods.length > 0

  /** What a number of tokens costs at the typed price, in PKR and USDT. */
  function orderValue(tokensText: string): string | null {
    const pkr = parseFloat(tokensText) * parseFloat(form.pricePerUnit)
    if (!Number.isFinite(pkr)) return null
    const usdt = usdtPkr ? pkr / usdtPkr : null
    return `≈ PKR ${pkr.toLocaleString('en-US', { maximumFractionDigits: 2 })}${usdt !== null ? ` · ${usdt.toLocaleString('en-US', { maximumFractionDigits: usdt < 1 ? 4 : 2 })} USDT` : ''}`
  }

  function toggleUsdtMethod(value: string) {
    setUsdtMethods((prev) => (prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]))
  }

  function selectUsdtAddress(method: string, address: string) {
    setUsdtMethods((prev) => (prev.includes(method) ? prev : [...prev, method]))
    setUsdtDests((d) => ({ ...d, [method]: address }))
  }

  function clearUsdtMethod(method: string) {
    setUsdtMethods((prev) => prev.filter((v) => v !== method))
    setUsdtDests((d) => ({ ...d, [method]: '' }))
  }

  function togglePaymentMethod(id: string) {
    setForm((f) => ({
      ...f,
      paymentMethods: f.paymentMethods.includes(id)
        ? f.paymentMethods.filter((x) => x !== id)
        : [...f.paymentMethods, id],
    }))
  }

  function insertSavedTerms(id: string) {
    const t = savedTerms.find((x) => x.id === id)
    if (t) setForm((f) => ({ ...f, terms: t.body }))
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
      /* non-blocking for listing creation */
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!form.tokenId) { setError('Please select a token'); return }
    // Payment rails: at least one of PKR account(s) or USDT method(s) is required.
    // Both may be offered together — the taker chooses one at trade time.
    const hasPkr = form.paymentMethods.length > 0
    if (!hasPkr && !hasUsdt) {
      setError(form.side === 'sell'
        ? 'Select at least one PKR account or USDT method'
        : 'Select at least one PKR account or USDT method to pay with')
      return
    }
    // On a SELL listing the maker receives USDT, so each selected USDT method needs
    // a receiving address / UID.
    if (hasUsdt && form.side === 'sell') {
      const missing = usdtMethods.some((m) => !(usdtDests[m] ?? '').trim())
      if (missing) { setError('Add a USDT receiving address/UID for each selected method'); return }
    }
    // Delivery method + the buy-side receiving address are fixed once a listing is
    // posted, so they're read-only in edit mode — skip their (re-)validation there.
    if (!isEdit && !form.tokenDeliveryType) { setError('Please select how you will deliver tokens'); return }
    if (!isEdit && form.side === 'buy' && !form.settlementMethod.trim()) {
      setError('Enter your token receiving address so sellers know where to send tokens'); return
    }
    // Validate the receiving address format up-front for blockchain delivery, so an
    // invalid address (e.g. a phone number) can't create the ad. Mirrors the backend
    // guardrail; a malformed/absent pattern fails open (backend re-checks anyway).
    if (!isEdit && form.side === 'buy' && form.tokenDeliveryType === 'blockchain') {
      const tok = tokens.find((t) => t.id === form.tokenId)
      const addr = form.settlementMethod.trim()
      if (tok?.addressRegex) {
        let re: RegExp | null = null
        try { re = new RegExp(tok.addressRegex) } catch { re = null }
        if (re && !re.test(addr)) {
          setError(`That doesn't look like a valid ${tok.symbol} address.${tok.addressExample ? ` Example: ${tok.addressExample}` : ''}`)
          return
        }
      }
    }

    setSubmitting(true)
    try {
      if (isEdit && editId) {
        // Send only the fields the backend allows changing. Price is omitted unless
        // it actually changed (the backend 409s on any price field while trades are
        // active). Total amount is likewise sent only on change.
        await ctmApi.updateListing(editId, {
          ...(editListing && parseFloat(form.pricePerUnit) !== parseFloat(editListing.pricePerUnit) ? { pricePerUnit: parseFloat(form.pricePerUnit) } : {}),
          minOrderTokens: parseFloat(form.minOrderTokens),
          maxOrderTokens: parseFloat(form.maxOrderTokens),
          ...(editListing && parseFloat(form.totalAmount) !== parseFloat(editListing.totalAmount) ? { totalAmount: parseFloat(form.totalAmount) } : {}),
          tradeWindowMins: form.tradeWindowMins,
          terms: form.terms.trim(),
          paymentMethods: form.paymentMethods,
          ...(usdtEnabled
            ? {
                usdtPaymentMethods: usdtMethods,
                usdtSettlementDestinations: usdtMethods
                  .map((m) => ({ method: m, address: (usdtDests[m] ?? '').trim(), label: m }))
                  .filter((d) => d.address),
              }
            : {}),
        })
        router.push('/my-ads?tab=ctm')
        return
      }
      const res = await ctmApi.createListing({
        ...form,
        settlementType: 'MANUAL',
        tokenDeliveryType: form.tokenDeliveryType as 'blockchain' | 'email' | 'username',
        pricePerUnit: parseFloat(form.pricePerUnit),
        totalAmount: parseFloat(form.totalAmount),
        minOrderTokens: parseFloat(form.minOrderTokens),
        maxOrderTokens: parseFloat(form.maxOrderTokens),
        ...(form.side === 'buy' ? { settlementMethod: form.settlementMethod, paymentMethods: form.paymentMethods } : {}),
        // USDT rails — sent whenever the maker selected any USDT method. The backend
        // derives paymentCurrency (USDT only when there is no PKR rail; hybrid stays PKR).
        ...(hasUsdt
          ? {
              usdtPaymentMethods: usdtMethods,
              usdtSettlementDestinations: usdtMethods
                .map((m) => ({ method: m, address: (usdtDests[m] ?? '').trim(), label: m }))
                .filter((d) => d.address),
            }
          : {}),
      })
      router.push(`/ctm/listings/${(res as { id: string }).id}`)
    } catch (err: unknown) {
      setError((err as Error).message ?? 'Failed to create listing')
    } finally {
      setSubmitting(false)
    }
  }

  if (loadingInit) return <div className="max-w-2xl mx-auto px-4 py-12 text-center text-text-muted">Loading…</div>

  // Edit mode but the listing couldn't be loaded (not found, not yours, network) —
  // don't render a half-blank form ("Selling undefined"); send the user back.
  if (isEdit && !editListing) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-text-primary mb-3">Listing not found</h1>
        <p className="text-text-muted mb-6">We couldn’t load this listing to edit. It may have been removed.</p>
        <a href="/my-ads?tab=ctm" className="bg-primary text-white px-5 py-2.5 rounded-lg font-semibold">Back to My Ads</a>
      </div>
    )
  }

  if (user?.kycStatus !== 'approved') {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-text-primary mb-3">KYC Required</h1>
        <p className="text-text-muted mb-6">Complete KYC verification to create CTM listings.</p>
        <a href="/kyc" className="bg-primary text-white px-5 py-2.5 rounded-lg font-semibold">Complete KYC</a>
      </div>
    )
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <h1 className="mb-6 flex items-center gap-2 text-2xl font-bold text-text-primary">
        {isEdit ? 'Edit Listing' : 'Create Listing'}
        {isEdit && (
          <Hint title="What can be changed">
            <p>The token, side and delivery method stay as posted. Everything else can be changed.</p>
            <p>A new price only applies to new trades.</p>
          </Hint>
        )}
      </h1>

      <form onSubmit={handleSubmit} className="space-y-5">
        {error && <div className="bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 rounded-xl p-3 text-sm">{error}</div>}

        {isEdit ? (
          /* Read-only token + side summary (fixed once posted) */
          <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-alt/40 px-4 py-3">
            {editListing && <EntityLogo type="token" slug={editListing.token.symbol} size="md" logoUrl={editListing.token.logoUrl} />}
            <div className="min-w-0">
              <p className="font-semibold text-text-primary truncate">
                {form.side === 'sell' ? 'Selling' : 'Buying'} {editListing?.token.name} <span className="text-text-muted font-normal">({editListing?.token.symbol})</span>
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Token */}
            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">Token *</label>
              <TokenSelect tokens={tokens} value={form.tokenId} onChange={(id) => { setAddressOpen(false); setForm((f) => ({ ...f, tokenId: id, settlementMethod: f.tokenDeliveryType === 'blockchain' ? '' : f.settlementMethod })) }} placeholder="Select a token" />
            </div>

            {/* Side */}
            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">I want to *</label>
              <div className="flex gap-3">
                {(['sell', 'buy'] as const).map((s) => (
                  <button type="button" key={s} onClick={() => setForm((f) => ({ ...f, side: s }))}
                    className={`flex-1 py-2.5 rounded-xl border font-semibold text-sm transition-colors ${form.side === s ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:bg-surface'}`}>
                    {s === 'sell' ? 'Sell Tokens' : 'Buy Tokens'}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {/* Market insight */}
        {form.tokenId && (() => {
          const tok = tokens.find((t) => t.id === form.tokenId)
          return tok ? (
            <MarketInsightWidget tokenId={form.tokenId} tokenSymbol={tok.symbol} side={form.side} />
          ) : null
        })()}

        {/* Price & Amount */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-text-primary mb-1.5">Price (PKR) *</label>
            <input type="number" min="0" step="0.01" value={form.pricePerUnit} onChange={(e) => setForm((f) => ({ ...f, pricePerUnit: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" required />
          </div>
          <div>
            <label className="flex items-center gap-1.5 text-sm font-medium text-text-primary mb-1.5">
              Total tokens *
              {isEdit && <Hint title="Total amount">It can&apos;t go below what is already in open trades.</Hint>}
            </label>
            <input type="number" min="0" step="0.000001" value={form.totalAmount} onChange={(e) => setForm((f) => ({ ...f, totalAmount: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" required />
          </div>
        </div>

        {/* Order limits (token quantity) */}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-text-primary mb-1.5">Min per order *</label>
            <input type="number" min="0" step="0.000001" value={form.minOrderTokens} onChange={(e) => setForm((f) => ({ ...f, minOrderTokens: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" required />
            {orderValue(form.minOrderTokens) && <p className="mt-1 text-xs text-text-muted">{orderValue(form.minOrderTokens)}</p>}
          </div>
          <div>
            <label className="block text-sm font-medium text-text-primary mb-1.5">Max per order *</label>
            <input type="number" min="0" step="0.000001" value={form.maxOrderTokens} onChange={(e) => setForm((f) => ({ ...f, maxOrderTokens: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" required />
            {orderValue(form.maxOrderTokens) && <p className="mt-1 text-xs text-text-muted">{orderValue(form.maxOrderTokens)}</p>}
          </div>
        </div>

        {/* Token delivery method */}
        <div>
          <label className="block text-sm font-medium text-text-primary mb-1.5">Token Delivery Method *</label>
          {/* Read-only delivery summary in edit mode — the method is fixed once posted. */}
          {isEdit && (
            <div className="rounded-xl border border-border bg-surface-alt/40 px-4 py-2.5 text-sm font-medium text-text-primary">
              {form.tokenDeliveryType === 'blockchain' ? 'Wallet / Blockchain'
                : form.tokenDeliveryType === 'email' ? 'Internal Transfer · Email'
                : form.tokenDeliveryType === 'username' ? 'Internal Transfer · Username'
                : '—'}
            </div>
          )}
          {!isEdit && (() => {
            const isInternal = form.tokenDeliveryType === 'email' || form.tokenDeliveryType === 'username'
            return (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => { setAddressOpen(false); setForm((f) => ({ ...f, tokenDeliveryType: 'blockchain', settlementMethod: '' })) }}
                    className={`py-2.5 text-xs rounded-xl border font-semibold transition-colors ${form.tokenDeliveryType === 'blockchain' ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:bg-surface'}`}
                  >
                    Wallet / Blockchain
                  </button>
                  <button
                    type="button"
                    // Internal Transfer groups Email + Username — pick a default sub-type
                    // (email) when first selected; the sub-toggle below switches between them.
                    onClick={() => setForm((f) => ({ ...f, tokenDeliveryType: isInternal ? f.tokenDeliveryType : 'email', settlementMethod: isInternal ? f.settlementMethod : '' }))}
                    className={`py-2.5 text-xs rounded-xl border font-semibold transition-colors ${isInternal ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:bg-surface'}`}
                  >
                    Internal Transfer
                  </button>
                </div>

                {/* Internal Transfer sub-type: Email vs Username */}
                {isInternal && (
                  <div className="mt-2">
                    <div className="inline-flex rounded-lg border border-border bg-surface p-1 gap-1">
                      {([
                        { value: 'email', label: 'Email' },
                        { value: 'username', label: 'Username' },
                      ] as const).map((s) => (
                        <button
                          type="button"
                          key={s.value}
                          onClick={() => setForm((f) => ({ ...f, tokenDeliveryType: s.value, settlementMethod: '' }))}
                          className={`px-4 py-1.5 text-xs rounded-md font-semibold transition-colors ${form.tokenDeliveryType === s.value ? 'bg-primary text-white' : 'text-text-secondary hover:text-text-primary'}`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )
          })()}

          {/* Only a buyer gives an address here; a seller gets it from the buyer when the trade starts. */}
          {form.side === 'buy' && form.tokenDeliveryType && (() => {
            const tok = tokens.find((t) => t.id === form.tokenId) ?? editListing?.token
            const example = tokens.find((t) => t.id === form.tokenId)?.addressExample
            const label = form.tokenDeliveryType === 'blockchain' ? 'Your token receiving wallet address'
              : form.tokenDeliveryType === 'email' ? 'Your email address' : 'Your username'
            const logo = { type: 'token' as const, slug: tok?.symbol ?? '?', logoUrl: tok?.logoUrl }
            return (
              <div className="mt-3">
                <label className="block text-sm font-medium text-text-primary mb-1.5">{label}</label>
                {isEdit ? (
                  <AccountRow logo={logo} title={tok?.symbol ?? 'Token'} detail={form.settlementMethod ? shortValue(form.settlementMethod) : '—'} copyValue={form.settlementMethod} selected={false} />
                ) : form.tokenDeliveryType === 'blockchain' ? (tok && (
                  <AddressRows
                    key={tok.id}
                    logo={logo}
                    title={tok.symbol}
                    network="CTM"
                    coin={tok.symbol}
                    noun="address"
                    placeholder={example ? `e.g. ${example}` : '0x… or your token wallet address'}
                    value={form.settlementMethod}
                    selected={addressOpen}
                    saved={savedAddresses}
                    onUse={(address) => { setAddressOpen(true); setForm((f) => ({ ...f, settlementMethod: address })) }}
                    onClear={() => { setAddressOpen(false); setForm((f) => ({ ...f, settlementMethod: '' })) }}
                    onSaved={(a) => setSavedAddresses((prev) => [a, ...prev])}
                  />
                )) : (
                  <input
                    type={form.tokenDeliveryType === 'email' ? 'email' : 'text'}
                    placeholder={form.tokenDeliveryType === 'email' ? 'you@example.com' : 'Your username'}
                    value={form.settlementMethod}
                    onChange={(e) => setForm((f) => ({ ...f, settlementMethod: e.target.value }))}
                    className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                )}
              </div>
            )
          })()}
        </div>

        {/* USDT methods: an optional way to pay, beside or instead of PKR. */}
        {usdtEnabled && (
          <div>
            <LabelWithHint className="mb-1.5 text-sm font-medium text-text-primary" hint={
              <Hint title="USDT methods">
                {form.side === 'sell' ? 'Buyers can pay you in USDT at these addresses.' : 'You can pay the seller in USDT with these.'} Choose PKR, USDT or both. The other person picks one when the trade opens.
              </Hint>
            }>USDT methods {form.paymentMethods.length > 0 ? '(optional)' : ''}</LabelWithHint>
            {form.side === 'sell' ? (
              <div className="space-y-2">
                {CTM_USDT_METHODS.map((o) => (
                  <AddressRows
                    key={o.value}
                    logo={usdtRowLogo(o.value, o.kind)}
                    title={o.kind === 'wallet' ? o.label : o.value}
                    network={o.value}
                    coin="USDT"
                    noun={o.kind === 'wallet' ? 'address' : 'UID'}
                    placeholder={o.placeholder}
                    value={usdtDests[o.value] ?? ''}
                    selected={usdtMethods.includes(o.value)}
                    saved={savedAddresses}
                    onUse={(address) => selectUsdtAddress(o.value, address)}
                    onClear={() => clearUsdtMethod(o.value)}
                    onSaved={(a) => setSavedAddresses((prev) => [a, ...prev])}
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {CTM_USDT_METHODS.map((o) => (
                  <AccountRow key={o.value} logo={usdtRowLogo(o.value, o.kind)} title={o.kind === 'wallet' ? o.label : o.value} selected={usdtMethods.includes(o.value)} onToggle={() => toggleUsdtMethod(o.value)} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* PKR accounts: a seller is paid here, a buyer pays from here. At least one PKR or USDT method is needed. */}
        <div>
          <LabelWithHint className="mb-1.5 text-sm font-medium text-text-primary" hint={
            <Hint title="PKR accounts">
              {form.side === 'sell'
                ? 'Buyers can pay you into the accounts you select.'
                : 'The accounts you will pay from. The seller sees them in the trade, and shares their own account when it opens.'}
            </Hint>
          }>PKR accounts {hasUsdt ? '(optional)' : ''}</LabelWithHint>
          <PkrAccountRows methods={savedMethods} selected={form.paymentMethods} onToggle={togglePaymentMethod} />
        </div>

        {/* Trade window */}
        <div>
          <label className="block text-sm font-medium text-text-primary mb-1.5">Trade window (minutes)</label>
          <select value={form.tradeWindowMins} onChange={(e) => setForm((f) => ({ ...f, tradeWindowMins: parseInt(e.target.value) }))} className="w-full border border-border rounded-xl px-3 py-2.5 text-sm bg-surface focus:outline-none">
            {[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}
          </select>
        </div>

        {/* Terms — saveable & reusable templates (same as USDT marketplace) */}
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
          <textarea rows={3} placeholder="Any additional terms for this listing, e.g. Only transfer from your own account."
            value={form.terms} onChange={(e) => setForm((f) => ({ ...f, terms: e.target.value }))}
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
          {isEdit && (
            <button type="button" onClick={() => router.push('/my-ads?tab=ctm')} disabled={submitting}
              className="flex-1 border border-border py-3 rounded-xl text-sm font-medium text-text-primary hover:bg-surface transition-colors disabled:opacity-60">
              Cancel
            </button>
          )}
          <button type="submit" disabled={submitting} className="flex-1 bg-primary text-white py-3 rounded-xl font-semibold text-sm hover:bg-primary/90 transition-colors disabled:opacity-60">
            {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Create Listing'}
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
        <CreateListingInner />
      </Suspense>
    </MakerGuard>
  )
}
