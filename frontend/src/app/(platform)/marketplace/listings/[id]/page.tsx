'use client'
import { useState, use, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { adsApi, apiRequest, ApiError, tradesApi, walletApi } from '@/lib/api'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { traderDisplayName } from '@/lib/traderName'
import type { AdActivity, SavedDeliveryAddress } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { MethodSelect } from '@/components/ui/MethodSelect'
import { ShareListingButton } from '@/components/ui/ShareListingButton'
import { useAuth } from '@/hooks/useAuth'
import { validateAddressForNetwork, networkAssetLabel } from '@/lib/addressValidation'
import { NoKycLimitNotice } from '@/components/trade/NoKycLimitNotice'
import { WizardStepHeader } from '@/components/ui/WizardStep'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'

const METHOD_LABELS: Record<string, string> = {
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
  sadapay: 'SadaPay',
  nayapay: 'NayaPay',
  bank_transfer: 'Bank Transfer',
}

const MOBILE_TYPES = ['jazzcash', 'easypaisa', 'sadapay', 'nayapay']

const DELIVERY_LABELS: Record<string, string> = {
  wallet_blockchain: 'Wallet / Blockchain',
  Binance: 'Binance',
  OKX: 'OKX',
  Bitget: 'Bitget',
  Gate: 'Gate',
  MEXC: 'MEXC',
}

interface ResolvedPaymentMethod { id: string; type: string; label: string; ref?: string }

interface SavedPaymentMethod {
  id: string
  type: string
  displayName: string
  accountName: string
  mobileNumber?: string
  bankName?: string
  ibanNumber?: string
  accountNumber?: string
}

interface AdDetail {
  id: string
  side: string
  coin: string
  network: string
  networks?: string[]
  price: string
  availableAmount: string
  minOrder: string
  maxOrder: string
  paymentMethods: string[]
  resolvedPaymentMethods: ResolvedPaymentMethod[]
  tokenDeliveryTypes?: string[]
  settlementMethod?: string | null
  settlementDestinations?: Array<{ method: string; network: string | null; address: string }> | null
  tradeWindow: number
  terms: string
  status: string
  availability?: { online: boolean; opensAt: string | null }
  underReview?: boolean
  user: { id: string; username: string; fullName?: string | null; avatarUrl?: string | null; tradeStats?: { totalTrades: number; completedTrades: number; completionRate: string } | null }
}

type MyActiveBid = NonNullable<AdActivity['myBid']>

type BuyDestination = { method: string; network: string | null; address: string }

/** The receiving destinations a BUY ad's maker accepts (one per network/exchange).
 *  Falls back to the legacy single settlementMethod for older ads. */
function adBuyDestinations(ad: AdDetail): BuyDestination[] {
  if (ad.settlementDestinations?.length) return ad.settlementDestinations
  if (ad.settlementMethod) {
    const dts = ad.tokenDeliveryTypes ?? []
    const method = dts.find((t) => t !== 'wallet_blockchain') ?? 'wallet_blockchain'
    const network = method === 'wallet_blockchain' ? (ad.networks?.[0] ?? ad.network) : null
    return [{ method, network, address: ad.settlementMethod }]
  }
  return []
}

const destKeyOf = (d: BuyDestination) => (d.method === 'wallet_blockchain' ? `wallet_blockchain:${d.network}` : d.method)
const destLabelOf = (d: BuyDestination) => (d.method === 'wallet_blockchain' ? `Wallet · USDT ${d.network}` : d.method)

export default function AdListingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const { user } = useAuth()

  const [ad, setAd] = useState<AdDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [activity, setActivity] = useState<AdActivity | null>(null)
  const [myActiveBid, setMyActiveBid] = useState<MyActiveBid | null>(null)
  const [activeTab, setActiveTab] = useState<'bids' | 'trades'>('bids')
  const [bidActionId, setBidActionId] = useState<string | null>(null)
  const [error, setError] = useState('')

  // Bid modal (negotiate price)
  const [showBidModal, setShowBidModal] = useState(false)
  const [bidPrice, setBidPrice] = useState('')
  const [bidAmount, setBidAmount] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // Instant trade modal (at listed price)
  const [showInstantModal, setShowInstantModal] = useState(false)
  // Start-Trade wizard: which of the 3 steps is currently expanded.
  const [iwStep, setIwStep] = useState(1)
  const [instantAmount, setInstantAmount] = useState('')
  const [instantPaymentMethod, setInstantPaymentMethod] = useState('')
  const [instantDeliveryMethod, setInstantDeliveryMethod] = useState('')
  const [instantDeliveryAddress, setInstantDeliveryAddress] = useState('')
  // Buyer's chosen on-chain network when the ad offers more than one (wallet delivery).
  const [instantNetwork, setInstantNetwork] = useState('')
  // BUY ads (taker = seller): which of the maker's receiving destinations to send to,
  // and which of the maker's pay-FROM accounts will be used (shown to both).
  const [instantSendDestKey, setInstantSendDestKey] = useState('')
  const [instantBuyerPayFrom, setInstantBuyerPayFrom] = useState('')
  const [instantSubmitting, setInstantSubmitting] = useState(false)
  const [instantError, setInstantError] = useState('')

  // Confirm bid details modal
  const [showConfirmModal, setShowConfirmModal] = useState(false)
  const [confirmPaymentMethod, setConfirmPaymentMethod] = useState('')
  const [confirmDeliveryMethod, setConfirmDeliveryMethod] = useState('')
  const [confirmDeliveryAddress, setConfirmDeliveryAddress] = useState('')
  const [confirmSubmitting, setConfirmSubmitting] = useState(false)
  const [confirmError, setConfirmError] = useState('')

  // Live clock (1s) so an accepted bid's confirm window flips to an "expired"
  // state on its own the moment it lapses — no manual refresh needed. Once the
  // window is gone the bid is dead: no CTA, and the confirm modal is sealed.
  // Only ticks while a bid is actually awaiting confirmation, so the page isn't
  // re-rendering every second the rest of the time.
  const [nowTs, setNowTs] = useState(() => Date.now())
  const bidAwaitingConfirm = myActiveBid?.status === 'accepted_pending_buyer'
  useEffect(() => {
    if (!bidAwaitingConfirm) return
    setNowTs(Date.now())
    const t = setInterval(() => setNowTs(Date.now()), 1000)
    return () => clearInterval(t)
  }, [bidAwaitingConfirm])

  // Collapsible cards
  const [sellerOpen, setSellerOpen] = useState(true)
  const [paymentOpen, setPaymentOpen] = useState(true)
  const [networkOpen, setNetworkOpen] = useState(true)
  const [termsOpen, setTermsOpen] = useState(false)

  // Buyer's own saved payment methods
  const [myMethods, setMyMethods] = useState<SavedPaymentMethod[]>([])
  const [mySavedAddresses, setMySavedAddresses] = useState<SavedDeliveryAddress[]>([])

  const fetchAd = useCallback(async () => {
    try {
      const res = await adsApi.getAd(id)
      setAd(res as AdDetail)
    } catch { /* ignore */ } finally {
      setLoading(false)
    }
  }, [id])

  const fetchActivity = useCallback(async () => {
    try {
      const res = await adsApi.getAdActivity(id)
      setActivity(res)
      if (res.myBid !== undefined) setMyActiveBid(res.myBid ?? null)
    } catch { /* ignore */ }
  }, [id])

  usePolling(fetchAd, 30000)
  usePolling(fetchActivity, 60000)

  useEffect(() => {
    if (user) {
      apiRequest<SavedPaymentMethod[]>('/wallet/payment-methods').then((methods) => {
        setMyMethods(Array.isArray(methods) ? methods : [])
      }).catch(() => {})
      walletApi.getSavedAddresses().then((addrs) => {
        setMySavedAddresses(Array.isArray(addrs) ? addrs : [])
      }).catch(() => {})
    }
  }, [user])

  const handleAcceptBid = async (bidId: string) => {
    setBidActionId(bidId)
    try {
      const res = await adsApi.acceptBid(bidId)
      if (res.status === 'accepted_pending_buyer') fetchActivity()
    } catch (err: unknown) {
      setError((err as Error).message ?? 'Failed to accept bid')
    } finally {
      setBidActionId(null)
    }
  }

  const handleRejectBid = async (bidId: string) => {
    setBidActionId(bidId)
    try {
      await adsApi.rejectBid(bidId)
      fetchActivity()
    } catch (err: unknown) {
      setError((err as Error).message ?? 'Failed to reject bid')
    } finally {
      setBidActionId(null)
    }
  }

  const handlePlaceBid = async () => {
    if (!bidPrice.trim() || parseFloat(bidPrice) <= 0) { setError('Enter your bid price'); return }
    if (!bidAmount.trim() || parseFloat(bidAmount) <= 0) { setError('Enter a USDT amount'); return }
    setError('')
    setSubmitting(true)
    try {
      const bid = await adsApi.placeBid(id, { pricePerUnit: parseFloat(bidPrice), usdtAmount: parseFloat(bidAmount) })
      setMyActiveBid({ id: bid.id, status: bid.status, expiresAt: bid.expiresAt, pricePerUnit: bid.pricePerUnit, usdtAmount: bid.usdtAmount, fiatAmount: bid.fiatAmount })
      setShowBidModal(false)
      fetchActivity()
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : (err as Error).message ?? 'Failed to place bid')
    } finally {
      setSubmitting(false)
    }
  }

  const handleInstantTrade = async () => {
    if (!instantAmount.trim() || parseFloat(instantAmount) <= 0) { setIwStep(1); setInstantError('Enter USDT amount'); return }
    if (!instantPaymentMethod) { setIwStep(2); setInstantError('Select a payment method'); return }
    if (ad?.side === 'sell' && !instantDeliveryMethod) { setIwStep(3); setInstantError('Select your receiving method'); return }
    if (ad?.side === 'sell' && instantDeliveryMethod && !instantDeliveryAddress.trim()) { setIwStep(4); setInstantError('Enter your receiving address'); return }
    const offered = ad?.networks?.length ? ad.networks : (ad?.network ? [ad.network] : [])
    const isWallet = instantDeliveryMethod === 'wallet_blockchain'
    const chosenNet = isWallet ? (instantNetwork || offered[0] || '') : ''
    if (ad?.side === 'sell' && isWallet && offered.length > 1 && !instantNetwork) { setInstantError('Select which network you want to receive on'); return }
    if (ad?.side === 'sell' && instantDeliveryMethod && instantDeliveryAddress.trim()) {
      const label = isWallet ? chosenNet : instantDeliveryMethod
      const r = validateAddressForNetwork(instantDeliveryAddress.trim(), label)
      if (!r.valid) { setInstantError(r.reason ?? 'Invalid receiving address'); return }
    }
    // BUY ad (taker = seller): pick which of the maker's destinations to send to,
    // and which of the maker's pay-FROM accounts will be used.
    let buyPayload: Record<string, unknown> = {}
    if (ad?.side === 'buy') {
      const dests = adBuyDestinations(ad)
      if (dests.length === 0) { setInstantError('This listing has no receiving destination on file'); return }
      const payFroms = ad.resolvedPaymentMethods ?? []
      if (payFroms.length > 1 && !instantBuyerPayFrom) { setIwStep(3); setInstantError("Select the buyer's payment method") ; return }
      if (dests.length > 1 && !instantSendDestKey) { setIwStep(payFroms.length > 1 ? 4 : 3); setInstantError('Select where to send the USDT'); return }
      const chosen = dests.find((d) => destKeyOf(d) === instantSendDestKey) ?? dests[0]!
      buyPayload = {
        buyerDeliveryMethod: chosen.method,
        ...(chosen.method === 'wallet_blockchain' && chosen.network ? { network: chosen.network } : {}),
        ...((instantBuyerPayFrom || payFroms[0]?.id) ? { buyerPayFromMethodId: instantBuyerPayFrom || payFroms[0]!.id } : {}),
      }
    }
    setInstantError('')
    setInstantSubmitting(true)
    try {
      const trade = await tradesApi.createTrade({
        adId: id,
        amount: parseFloat(instantAmount),
        paymentMethod: instantPaymentMethod,
        ...(ad?.side === 'buy'
          ? buyPayload
          : {
              ...(isWallet && chosenNet ? { network: chosenNet } : {}),
              buyerDeliveryMethod: instantDeliveryMethod || undefined,
              buyerDeliveryAddress: instantDeliveryAddress.trim() || undefined,
            }),
      })
      router.push(`/trade/${(trade as { id: string }).id}`)
    } catch (err: unknown) {
      setInstantError(err instanceof ApiError ? err.message : (err as Error).message ?? 'Failed to start trade')
    } finally {
      setInstantSubmitting(false)
    }
  }

  const handleConfirmBidDetails = async () => {
    if (!confirmPaymentMethod) { setConfirmError('Select a payment method'); return }
    if (ad?.side === 'sell' && !confirmDeliveryMethod) { setConfirmError('Select your receiving method'); return }
    if (ad?.side === 'sell' && confirmDeliveryMethod && !confirmDeliveryAddress.trim()) { setConfirmError('Enter your receiving address'); return }
    if (ad?.side === 'sell' && confirmDeliveryMethod && confirmDeliveryAddress.trim()) {
      const label = confirmDeliveryMethod === 'wallet_blockchain' ? (ad.network ?? '') : confirmDeliveryMethod
      const r = validateAddressForNetwork(confirmDeliveryAddress.trim(), label)
      if (!r.valid) { setConfirmError(r.reason ?? 'Invalid receiving address'); return }
    }
    setConfirmError('')
    setConfirmSubmitting(true)
    try {
      const trade = await adsApi.confirmBidDetails(myActiveBid!.id, {
        paymentMethod: confirmPaymentMethod,
        ...(ad?.side === 'sell' ? { buyerUsdtAddress: `${confirmDeliveryMethod}:${confirmDeliveryAddress.trim()}` } : {}),
      })
      router.push(`/trade/${trade.id}`)
    } catch (err: unknown) {
      setConfirmError(err instanceof ApiError ? err.message : (err as Error).message ?? 'Failed to confirm details')
    } finally {
      setConfirmSubmitting(false)
    }
  }

  if (loading) return <div className="max-w-3xl mx-auto px-4 py-12 animate-pulse"><div className="bg-surface rounded-xl h-64 border border-border" /></div>
  if (!ad) return <div className="max-w-3xl mx-auto px-4 py-12 text-center text-text-muted">Listing not found.</div>

  const isMine = user?.id === ad.user.id
  const isSellAd = ad.side === 'sell'
  // An accepted bid whose completion window lapsed is DEAD — no action is possible
  // against it. Treat it as "no active bid" so the Buy/Bid actions come back
  // instead of a dead-end (E1). A genuinely in-progress trade is still guarded by
  // the backend concurrency cap, so re-showing the buttons can't double-open.
  const bidExpiredDead = myActiveBid?.status === 'accepted_pending_buyer' && new Date(myActiveBid.expiresAt).getTime() <= nowTs
  const resolvedMethods = ad.resolvedPaymentMethods ?? []
  const deliveryTypes = ad.tokenDeliveryTypes ?? []
  // Networks the ad offers for wallet delivery (multi-network). Legacy ads fall
  // back to their single network. The taker picks one at trade start.
  const offeredNetworks = ad.networks?.length ? ad.networks : [ad.network]

  // For the confirm/instant modal: if buying from sell ad, show seller's accepted payment methods
  // If selling to buy ad, show our own payment methods
  const tradePaymentMethods: ResolvedPaymentMethod[] = isSellAd
    ? resolvedMethods
    : myMethods.map((m) => {
        const ref = m.mobileNumber ?? m.accountNumber ?? m.ibanNumber
        return {
          id: m.id,
          type: m.type,
          label: m.type === 'bank_transfer' ? (m.bankName ?? 'Bank Transfer') : (METHOD_LABELS[m.type] ?? m.type),
          ...(ref ? { ref } : {}),
        }
      })

  // Start-Trade wizard step-completion (mirrors handleInstantTrade validation).
  // The flow is a 4-step ladder — each step carries exactly ONE decision, and the
  // address/destination is always the LAST step:
  //   SELL ad: 1 amount · 2 pay via · 3 how you'll receive · 4 your address
  //   BUY ad:  1 amount · 2 receive via · 3 buyer pays you from · 4 where you'll send
  // (a BUY ad with ≤1 declared pay-from account skips step 3 → a 3-step ladder).
  const iwAmt = instantAmount ? parseFloat(instantAmount) : 0
  const iwStep1Done = iwAmt > 0 && iwAmt >= Number(ad.minOrder) && iwAmt <= Math.min(Number(ad.maxOrder), Number(ad.availableAmount))
  const iwStep2Done = !!instantPaymentMethod
  const iwDests = adBuyDestinations(ad)
  const iwHasPayFromStep = !isSellAd && resolvedMethods.length > 1
  const iwStep3Done = isSellAd
    ? !!instantDeliveryMethod
    : (!iwHasPayFromStep || !!instantBuyerPayFrom)
  const iwLastStepN = isSellAd || iwHasPayFromStep ? 4 : 3
  const iwLastDone = isSellAd
    ? (!!instantDeliveryMethod && instantDeliveryAddress.trim().length > 0)
    : (iwDests.length > 0 && (iwDests.length <= 1 || !!instantSendDestKey))

  // Network-aware delivery label. Wallet delivery shows the on-chain asset+network(s)
  // ("Wallet · USDT BEP20" or "Wallet · USDT BEP20 / Aptos") so the buyer always
  // sees which network(s) they can receive on; exchange venues move off-chain so
  // they show the venue name only.
  const walletNetworksLabel = `${ad.coin} ${offeredNetworks.join(' / ')}`
  const deliveryLabelFull = (dt: string) =>
    dt === 'wallet_blockchain'
      ? `Wallet · ${walletNetworksLabel}`
      : (DELIVERY_LABELS[dt] ?? dt)

  // Wallet/on-chain first, then exchanges — each button carries its logo so the
  // two delivery families are visually distinct at a glance.
  const walletDeliveryTypes = deliveryTypes.filter((dt) => dt === 'wallet_blockchain')
  const exchangeDeliveryTypes = deliveryTypes.filter((dt) => dt !== 'wallet_blockchain')
  const deliveryLogo = (dt: string) =>
    dt === 'wallet_blockchain'
      ? { type: 'token' as const, slug: ad.coin }
      : { type: 'exchange' as const, slug: dt }
  const DeliveryMethodPicker = ({ selected, onSelect }: { selected: string; onSelect: (v: string) => void }) => (
    <div className="grid grid-cols-2 gap-2 mt-1.5">
      {[...walletDeliveryTypes, ...exchangeDeliveryTypes].map((dt) => (
        <button
          type="button"
          key={dt}
          onClick={() => onSelect(selected === dt ? '' : dt)}
          className={`inline-flex items-center justify-center gap-1.5 px-2 py-2 text-sm rounded-xl border font-semibold transition-colors ${selected === dt ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:bg-surface-alt'}`}
        >
          <EntityLogo {...deliveryLogo(dt)} size="xs" className="flex-shrink-0" />
          <span className="truncate">{deliveryLabelFull(dt)}</span>
        </button>
      ))}
    </div>
  )

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-5">

      {/* No-KYC taker headroom nudge (shown only to unverified takers while the
          feature is enabled; renders nothing otherwise). */}
      {!isMine && <NoKycLimitNotice />}

      {/* Listing header */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-6">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-4">
            <EntityLogo type="token" slug={ad.coin} size="xl" className="flex-shrink-0" />
            <div>
              <h1 className="text-xl font-bold text-text-primary">
                {isMine
                  ? (isSellAd ? 'Sell' : 'Buy')
                  : (isSellAd ? 'Buy' : 'Sell')} {ad.coin}
              </h1>
              <p className="text-text-muted text-sm">{offeredNetworks.map((n) => networkAssetLabel(n, ad.coin)).join(' · ')}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <span className={`text-xs px-2 py-1 rounded-full font-medium ${ad.status === 'active' ? 'bg-success/10 text-success' : 'bg-surface-alt text-text-muted'}`}>{ad.status.charAt(0).toUpperCase() + ad.status.slice(1)}</span>
            <ShareListingButton
              kind="usdt"
              id={id}
              title={`${ad.side === 'sell' ? 'Selling' : 'Buying'} ${ad.coin} on RupChain`}
              text={`${ad.side === 'sell' ? 'Selling' : 'Buying'} ${ad.coin} @ PKR ${Number(ad.price).toLocaleString()} · ${Number(ad.minOrder).toLocaleString()}–${Number(ad.maxOrder).toLocaleString()} ${ad.coin} on RupChain`}
              compact
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-border pt-4">
          <div>
            <p className="text-xs text-text-muted">Price</p>
            <p className="font-bold text-text-primary">PKR {Number(ad.price).toLocaleString()}</p>
          </div>
          <div>
            <p className="text-xs text-text-muted">{isSellAd ? 'Available' : 'Wanted'}</p>
            <p className="font-bold text-text-primary">{Number(ad.availableAmount).toLocaleString(undefined, { maximumFractionDigits: 3 })} {ad.coin}</p>
          </div>
          <div>
            <p className="text-xs text-text-muted">Min / Max</p>
            <p className="font-bold text-text-primary">{Number(ad.minOrder).toLocaleString()} – {Number(ad.maxOrder).toLocaleString()} {ad.coin}</p>
          </div>
          <div>
            <p className="text-xs text-text-muted">Trade window</p>
            <p className="font-bold text-text-primary">{ad.tradeWindow} min</p>
          </div>
        </div>
      </div>

      {/* Seller / Buyer card */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-5">
        <button onClick={() => setSellerOpen((o) => !o)} className="w-full flex items-center justify-between text-left mb-0">
          <h2 className="font-semibold text-text-primary">{isSellAd ? 'Seller' : 'Buyer'}</h2>
          <svg className={`w-4 h-4 text-text-muted transition-transform ${sellerOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
        {sellerOpen && (
          <div className="flex items-center gap-3 mt-3">
            <Link href={`/profile/${ad.user.username}`} className="flex-shrink-0">
              <UserAvatar name={traderDisplayName({ fullName: ad.user.fullName, username: ad.user.username })} avatarUrl={ad.user.avatarUrl} size="md" />
            </Link>
            <div>
              <Link href={`/profile/${ad.user.username}`} className="font-semibold text-text-primary hover:text-primary hover:underline">{traderDisplayName({ fullName: ad.user.fullName, username: ad.user.username })}</Link>
              {ad.user.tradeStats && (
                <p className="text-xs text-text-muted">
                  {ad.user.tradeStats.completedTrades} completed ·{' '}
                  {(() => {
                    const pct = Number(ad.user.tradeStats.completionRate) * 100
                    const color = pct >= 80 ? 'text-success' : pct >= 60 ? 'text-warning' : 'text-danger'
                    return <span className={color}>{pct.toFixed(0)}% completion</span>
                  })()}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Payment methods card */}
      {resolvedMethods.length > 0 && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <button onClick={() => setPaymentOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
            <h2 className="font-semibold text-text-primary">
              {isSellAd
                ? isMine ? 'Your Accepted Payment Methods' : 'Seller Accepted Payment Methods'
                : isMine ? 'Your Accepted Payment Methods' : 'Buyer Accepted Payment Methods'}
            </h2>
            <svg className={`w-4 h-4 text-text-muted transition-transform ${paymentOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {paymentOpen && (
            <div className="mt-3">
              <p className="text-xs text-text-muted mb-3">
                {isSellAd
                  ? isMine ? 'These are the payment methods you accept from buyers.' : 'These are the methods this seller accepts from buyers.'
                  : isMine ? 'These are the payment methods you accept from sellers.' : 'These are the methods this buyer accepts from sellers.'}
              </p>
              <div className="flex flex-wrap gap-2">
                {resolvedMethods.map((m) => (
                  <span key={m.id} className="inline-flex flex-col items-start gap-0.5 bg-surface border border-border px-3 py-1.5 rounded-xl text-sm">
                    <span className="inline-flex items-center gap-1.5">
                      <EntityLogo
                        type={MOBILE_TYPES.includes(m.type) ? 'payment_method' : 'bank'}
                        slug={m.label}
                        size="xs"
                        className="flex-shrink-0"
                      />
                      {m.label}
                    </span>
                    {m.ref && <span className="text-[11px] text-text-muted">{m.ref}</span>}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Token delivery methods card */}
      {deliveryTypes.length > 0 && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <button onClick={() => setNetworkOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
            <h2 className="font-semibold text-text-primary">USDT Delivery</h2>
            <svg className={`w-4 h-4 text-text-muted transition-transform ${networkOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {networkOpen && (
            <div className="mt-3 space-y-4">
              <p className="text-xs text-text-muted">
                {isSellAd
                  ? 'Seller can send USDT via these methods. You will select one when starting a trade.'
                  : 'Buyer accepts USDT via these methods. Select one when starting a trade.'}
              </p>
              {/* Grouped like the CTM Payment Methods card: on-chain wallet delivery
                  and exchange internal transfers are two different families, each
                  chip carrying its logo. */}
              {walletDeliveryTypes.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-1.5">Wallet / Blockchain</p>
                  <div className="grid grid-cols-2 gap-2">
                    {walletDeliveryTypes.map((dt) => (
                      <span key={dt} className="flex items-center gap-1.5 min-w-0 bg-surface border border-border px-3 py-2 rounded-xl text-sm font-medium">
                        <EntityLogo {...deliveryLogo(dt)} size="xs" className="flex-shrink-0" />
                        <span className="truncate">{deliveryLabelFull(dt)}</span>
                      </span>
                    ))}
                  </div>
                  <p className="text-xs text-text-muted mt-2">
                    {isSellAd ? 'You will receive' : 'Send'} on-chain as <span className="font-semibold text-text-secondary">{walletNetworksLabel}</span>
                    {offeredNetworks.length > 1 ? ' — pick one network when starting the trade.' : ` (${offeredNetworks[0]} network).`}
                  </p>
                </div>
              )}
              {exchangeDeliveryTypes.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-1.5">Exchange · Internal Transfer</p>
                  <div className="grid grid-cols-2 gap-2">
                    {exchangeDeliveryTypes.map((dt) => (
                      <span key={dt} className="flex items-center gap-1.5 min-w-0 bg-surface border border-border px-3 py-2 rounded-xl text-sm font-medium">
                        <EntityLogo {...deliveryLogo(dt)} size="xs" className="flex-shrink-0" />
                        <span className="truncate">{deliveryLabelFull(dt)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {ad.availability && !ad.availability.online && (
        <div role="status" className="mb-4 rounded-xl border border-border bg-surface-alt p-3 text-sm text-text-secondary">
          <span className="font-semibold text-text-primary">This trader is offline right now.</span>{' '}
          {ad.availability.opensAt ? `They are back at ${ad.availability.opensAt}. ` : ''}You can read the terms, but trades can only be started during their active hours.
        </div>
      )}

      {/* Terms */}
      {ad.terms && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <button onClick={() => setTermsOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
            <h2 className="font-semibold text-text-primary">Terms</h2>
            <svg className={`w-4 h-4 text-text-muted transition-transform ${termsOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {termsOpen && (
            <p className="text-sm text-text-muted whitespace-pre-wrap mt-3">{ad.terms}</p>
          )}
        </div>
      )}

      {/* Activity stats */}
      {activity && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <h2 className="font-semibold text-text-primary mb-3">Listing Activity</h2>
          <div className="grid grid-cols-3 gap-4 text-center">
            <div>
              <p className="text-lg font-bold text-text-primary">{activity.bids.totalCount ?? activity.bids.pendingCount}</p>
              <p className="text-xs text-text-muted">Bids</p>
            </div>
            <div>
              <p className="text-lg font-bold text-text-primary">{activity.trades.activeCount}</p>
              <p className="text-xs text-text-muted">Active Trades</p>
            </div>
            <div>
              <p className="text-lg font-bold text-text-primary">{activity.trades.completedCount}</p>
              <p className="text-xs text-text-muted">Completed</p>
            </div>
          </div>
        </div>
      )}

      {/* Owner management panel */}
      {isMine && activity && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <div className="flex gap-1 bg-surface border border-border rounded-xl p-1 w-fit mb-4">
            {(['bids', 'trades'] as const).map((t) => (
              <button key={t} onClick={() => setActiveTab(t)}
                className={`px-5 py-1.5 rounded-lg text-sm font-semibold transition-colors ${activeTab === t ? 'bg-surface-alt text-primary shadow-sm' : 'text-text-muted hover:text-text-primary'}`}>
                {t === 'bids'
                  ? `Bids (${activity.bids.totalCount ?? activity.bids.pendingCount})`
                  : `Trades (${activity.trades.activeCount + activity.trades.completedCount})`}
              </button>
            ))}
          </div>

          {activeTab === 'bids' && (
            !activity.bids.items || activity.bids.items.length === 0
              ? <p className="text-sm text-text-muted text-center py-6">No bids yet.</p>
              : <div className="space-y-3">
                  {activity.bids.items.map((bid) => {
                    const bidderName = traderDisplayName({ fullName: bid.bidder?.fullName, username: bid.bidder?.username })
                    // No bid-expiry job: an accepted bid past its window where the
                    // buyer never confirmed is effectively "timed out".
                    const expired = bid.status === 'accepted_pending_buyer' && new Date(bid.expiresAt).getTime() < Date.now()
                    return (
                      <div key={bid.id} className="flex items-start justify-between gap-3 bg-surface rounded-xl px-4 py-3 border border-border">
                        <div className="min-w-0">
                          <p className="font-semibold text-text-primary">PKR {Number(bid.pricePerUnit).toLocaleString()} / {ad.coin}</p>
                          <p className="text-xs text-text-muted mt-0.5">
                            {bid.bidder?.username
                              ? <Link href={`/profile/${bid.bidder.username}`} className="text-primary hover:underline font-medium">{bidderName}</Link>
                              : <span className="font-medium text-text-primary">{bidderName}</span>}
                            {' · '}{Number(bid.usdtAmount).toLocaleString()} {ad.coin} · PKR {Number(bid.fiatAmount).toLocaleString()} total
                          </p>
                          <p className="text-[11px] text-text-muted mt-0.5">{new Date(bid.createdAt).toLocaleString()}</p>
                          {bid.message && <p className="text-xs text-text-muted italic mt-0.5">&ldquo;{bid.message}&rdquo;</p>}
                        </div>
                        <div className="flex flex-col gap-1.5 flex-shrink-0 items-end">
                          {bid.status === 'pending' && (
                            <div className="flex gap-2">
                              <button onClick={() => handleAcceptBid(bid.id)} disabled={bidActionId === bid.id}
                                className="bg-green-600 text-white text-xs px-3 py-1.5 rounded-lg font-semibold hover:bg-green-700 disabled:opacity-60 transition-colors">
                                {bidActionId === bid.id ? '…' : 'Accept'}
                              </button>
                              <button onClick={() => handleRejectBid(bid.id)} disabled={bidActionId === bid.id}
                                className="border border-border text-xs px-3 py-1.5 rounded-lg font-medium hover:bg-surface-alt disabled:opacity-60 transition-colors">
                                Reject
                              </button>
                            </div>
                          )}
                          {bid.status === 'accepted_pending_buyer' && !expired && (
                            <span className="text-xs px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">Awaiting buyer</span>
                          )}
                          {bid.status === 'accepted_pending_buyer' && expired && (
                            <span className="text-xs px-2.5 py-1 rounded-full bg-surface-alt text-text-secondary font-medium">Expired — buyer didn&apos;t confirm</span>
                          )}
                          {bid.status === 'accepted' && (
                            <span className="text-xs px-2.5 py-1 rounded-full bg-green-500/15 text-green-700 dark:text-green-300 font-medium">Accepted</span>
                          )}
                          {bid.status === 'rejected' && (
                            <span className="text-xs px-2.5 py-1 rounded-full bg-red-500/15 text-red-700 dark:text-red-300 font-medium">Rejected</span>
                          )}
                          {bid.status === 'cancelled' && (
                            <span className="text-xs px-2.5 py-1 rounded-full bg-surface-alt text-text-secondary font-medium">Cancelled by bidder</span>
                          )}
                          {bid.trade?.id && (
                            <a href={`/trade/${bid.trade.id}`} className="text-xs text-primary hover:underline">View trade →</a>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
          )}

          {activeTab === 'trades' && (
            !activity.trades.items || activity.trades.items.length === 0
              ? <p className="text-sm text-text-muted text-center py-6">No trades yet.</p>
              : <div className="space-y-3">
                  {activity.trades.items.map((t) => (
                    <div key={t.orderRef} className="flex items-start justify-between gap-3 bg-surface rounded-xl px-4 py-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-text-primary">
                          {Number(t.amount).toLocaleString()} {ad.coin} · PKR {Number(t.fiatAmount).toLocaleString()}
                        </p>
                        <p className="text-xs text-text-muted mt-0.5">
                          {t.buyer.username} → {t.seller.username} · PKR {Number(t.price).toLocaleString()}/{ad.coin}
                        </p>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          t.status === 'crypto_released' ? 'bg-green-500/15 text-green-700 dark:text-green-300' :
                          t.status === 'cancelled'       ? 'bg-surface-alt text-text-secondary' :
                          t.status === 'disputed'        ? 'bg-surface-alt text-text-secondary'    :
                          'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        }`}>{t.status === 'disputed' ? 'under review' : t.status.replace(/_/g, ' ')}</span>
                        <p className="text-xs text-text-muted mt-1">
                          <a href={`/trade/${t.id}`} className="text-primary hover:underline">View →</a>
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
          )}
        </div>
      )}

      {/* Public activity feed (read-only, privacy-filtered) — visible to non-owners */}
      {!isMine && activity && ((activity.bids.publicItems?.length ?? 0) > 0 || (activity.trades.publicItems?.length ?? 0) > 0) && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <div className="flex gap-1 bg-surface border border-border rounded-xl p-1 w-fit mb-4">
            {(['bids', 'trades'] as const).map((t) => (
              <button key={t} onClick={() => setActiveTab(t)}
                className={`px-5 py-1.5 rounded-lg text-sm font-semibold transition-colors ${activeTab === t ? 'bg-surface-alt text-primary shadow-sm' : 'text-text-muted hover:text-text-primary'}`}>
                {t === 'bids'
                  ? `Bids (${activity.bids.publicItems?.length ?? 0})`
                  : `Trades (${activity.trades.publicItems?.length ?? 0})`}
              </button>
            ))}
          </div>

          {activeTab === 'bids' && (
            !activity.bids.publicItems || activity.bids.publicItems.length === 0
              ? <p className="text-sm text-text-muted text-center py-6">No accepted bids yet.</p>
              : <div className="space-y-3">
                  {activity.bids.publicItems.map((bid) => {
                    const bidderName = traderDisplayName({ fullName: bid.bidder?.fullName, username: bid.bidder?.username })
                    return (
                      <div key={bid.id} className="flex items-start justify-between gap-3 bg-surface rounded-xl px-4 py-3 border border-border">
                        <div className="min-w-0">
                          <p className="font-semibold text-text-primary">PKR {Number(bid.pricePerUnit).toLocaleString()} / {ad.coin}</p>
                          <p className="text-xs text-text-muted mt-0.5">
                            {bid.bidder?.username
                              ? <Link href={`/profile/${bid.bidder.username}`} className="text-primary hover:underline font-medium">{bidderName}</Link>
                              : <span className="font-medium text-text-primary">{bidderName}</span>}
                            {' · '}{Number(bid.usdtAmount).toLocaleString()} {ad.coin} · PKR {Number(bid.fiatAmount).toLocaleString()} total
                          </p>
                          <p className="text-[11px] text-text-muted mt-0.5">{new Date(bid.createdAt).toLocaleString()}</p>
                        </div>
                        <div className="flex-shrink-0">
                          <span className="text-xs px-2.5 py-1 rounded-full bg-green-500/15 text-green-700 dark:text-green-300 font-medium">Accepted</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
          )}

          {activeTab === 'trades' && (
            !activity.trades.publicItems || activity.trades.publicItems.length === 0
              ? <p className="text-sm text-text-muted text-center py-6">No completed trades yet.</p>
              : <div className="space-y-3">
                  {activity.trades.publicItems.map((t) => (
                    <div key={t.orderRef} className="flex items-start justify-between gap-3 bg-surface rounded-xl px-4 py-3 border border-border">
                      <div className="min-w-0">
                        <p className="font-semibold text-text-primary">
                          {Number(t.amount).toLocaleString()} {ad.coin} · PKR {Number(t.fiatAmount).toLocaleString()}
                        </p>
                        <p className="text-xs text-text-muted mt-0.5">
                          {t.buyer.username} → {t.seller.username} · PKR {Number(t.price).toLocaleString()}/{ad.coin}
                        </p>
                        <p className="text-[11px] text-text-muted mt-0.5">{new Date(t.createdAt).toLocaleString()}</p>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          t.status === 'crypto_released'
                            ? 'bg-green-500/15 text-green-700 dark:text-green-300'
                            : 'bg-surface-alt text-text-secondary'
                        }`}>{t.status === 'crypto_released' ? 'completed' : 'under review'}</span>
                      </div>
                    </div>
                  ))}
                </div>
          )}
        </div>
      )}

      {/* Accepted bid banner — only while the completion window is still OPEN.
          An expired accepted bid renders nothing here: the Bids tab already
          records it, and the Buy/Bid CTAs below have come back. */}
      {!isMine && myActiveBid?.status === 'accepted_pending_buyer' && !bidExpiredDead && (
        <div className="bg-amber-500/10 border border-amber-500/40 rounded-xl p-4">
          <p className="font-semibold text-amber-900 dark:text-amber-200">Your bid was accepted!</p>
          <p className="text-sm text-amber-700 dark:text-amber-300 mt-1">
            Complete your payment details to open the trade. Window expires at{' '}
            {new Date(myActiveBid.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
          </p>
          <button
            onClick={() => { setShowConfirmModal(true); setConfirmPaymentMethod(''); setConfirmDeliveryMethod(''); setConfirmDeliveryAddress(''); setConfirmError('') }}
            className="mt-3 bg-amber-600 text-white text-sm font-semibold px-4 py-2 rounded-xl hover:bg-amber-700 transition-colors"
          >
            Complete Trade Details
          </button>
        </div>
      )}

      {/* Pending bid notice */}
      {!isMine && myActiveBid?.status === 'pending' && (
        <div className="bg-blue-500/10 border border-blue-500/30 rounded-xl p-4 text-sm text-blue-800 dark:text-blue-300">
          You have a pending bid on this listing. Waiting for the owner to respond.
        </div>
      )}

      {!isMine && ad.underReview && (
        <div className="bg-surface-alt border border-border rounded-xl p-3 text-sm text-text-secondary">
          This user&apos;s account is under review, so trades may take longer than usual.
        </div>
      )}

      {error && <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}

      {/* CTA buttons — instant trade (at the listed price) + negotiate via bid.
          Both sell and buy ads get both options: "Buy USDT"/"Sell USDT" opens an
          instant trade, "Place Bid" negotiates a price. */}
      {!isMine && ad.status === 'active' && (!myActiveBid || bidExpiredDead) && (
        <div className="grid gap-3 grid-cols-2">
          <button
            onClick={() => { setShowInstantModal(true); setIwStep(1); setInstantAmount(''); setInstantPaymentMethod(''); setInstantDeliveryMethod(''); setInstantDeliveryAddress(''); setInstantError('') }}
            className={`py-3.5 rounded-xl font-bold text-white transition-colors inline-flex items-center justify-center gap-1.5 ${isSellAd ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700'}`}
          >
            {isSellAd ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}
            {isSellAd ? `Buy ${ad.coin}` : `Sell ${ad.coin}`}
          </button>
          <button
            onClick={() => { setShowBidModal(true); setBidPrice(''); setBidAmount(''); setError('') }}
            className="py-3.5 rounded-xl font-bold border-2 border-primary text-primary hover:bg-primary/5 transition-colors"
          >
            Place Bid
          </button>
        </div>
      )}

      {/* ─── Instant Trade Modal ─────────────────────────────────────────── */}
      {showInstantModal && ad && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
          <div className="bg-surface rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90dvh] overflow-y-auto border border-border shadow-card-lg">
            <div>
              <h3 className="font-bold text-lg text-text-primary">{isSellAd ? `Buy ${ad.coin}` : `Sell ${ad.coin}`}</h3>
              <p className="text-xs text-text-muted mt-0.5">Trade at the listed price of PKR {Number(ad.price).toLocaleString()}.</p>
            </div>
            {instantError && (
              <div className="bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/30 rounded-xl p-3 text-sm">
                {instantError}
                {instantError.toLowerCase().includes('active trade') && (
                  <a href="/orders" className="block mt-1.5 font-semibold underline">View your trades →</a>
                )}
              </div>
            )}

            {/* ── STEP 1 — Amount ── */}
            <WizardStepHeader
              n={1}
              title={isSellAd ? `How many ${ad.coin} to buy` : `How many ${ad.coin} to sell`}
              subtitle={iwStep1Done ? `${iwAmt.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${ad.coin}` : `At PKR ${Number(ad.price).toLocaleString()}`}
              done={iwStep1Done}
              open={iwStep === 1}
              onClick={() => setIwStep(1)}
            />
            {iwStep === 1 && (
            <div className="space-y-3">
            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">
                {isSellAd ? `How many ${ad.coin} do you want to buy?` : `How many ${ad.coin} will you sell?`}
              </label>
              <div className="relative">
                <input type="number" min={Number(ad.minOrder)} max={Math.min(Number(ad.maxOrder), Number(ad.availableAmount))} step="0.000001"
                  placeholder={`${Number(ad.minOrder).toLocaleString()} – ${Number(ad.maxOrder).toLocaleString()}`}
                  value={instantAmount} onChange={(e) => setInstantAmount(e.target.value)}
                  className="w-full border border-border rounded-xl pl-3 pr-16 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted text-sm">{ad.coin}</span>
              </div>
              {instantAmount && (
                <p className="text-xs text-text-muted mt-1">
                  Total: PKR {(parseFloat(instantAmount || '0') * Number(ad.price)).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </p>
              )}
            </div>
            <button type="button" disabled={!iwStep1Done} onClick={() => setIwStep(2)}
              className="w-full bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50">
              Continue
            </button>
            </div>
            )}

            {/* ── STEP 2 — Payment method ── */}
            {(() => {
              const sel = tradePaymentMethods.find((m) => m.id === instantPaymentMethod)
              const logo = sel
                ? { type: (MOBILE_TYPES.includes(sel.type) ? 'payment_method' : 'bank') as 'payment_method' | 'bank', slug: sel.label }
                : undefined
              return (
                <WizardStepHeader
                  n={2}
                  title={isSellAd ? "How you'll pay" : "How you'll receive payment"}
                  subtitle={sel ? `${sel.label}${sel.ref ? ` · ${sel.ref}` : ''}` : 'Choose a payment account'}
                  {...(logo ? { subtitleLogo: logo } : {})}
                  done={iwStep2Done}
                  open={iwStep === 2}
                  onClick={() => iwStep1Done && setIwStep(2)}
                />
              )
            })()}
            {iwStep === 2 && (
            <div className="space-y-3">
            {/* Payment method */}
            <div>
              {/* Label + an inline "Add payment method" affordance on the SAME line
                  (only for your own receiving accounts). */}
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-sm font-medium text-text-primary">
                  {isSellAd ? "Pay via (seller's accepted methods)" : 'Receive payment via (your account)'}
                </label>
                {!isSellAd && (
                  <Link href="/wallet#payment-methods" className="text-xs text-primary font-medium hover:underline whitespace-nowrap flex-shrink-0">+ Add payment method</Link>
                )}
              </div>
              {tradePaymentMethods.length === 0 ? (
                <div className="border border-border rounded-xl p-4 text-center">
                  <p className="text-sm text-text-muted mb-2">
                    {isSellAd ? "This seller hasn't listed a payment method." : "You haven't set up a payment account to receive PKR yet."}
                  </p>
                  {!isSellAd && (
                    <Link href="/wallet#payment-methods" className="text-sm text-primary font-medium hover:underline">Set up a payment method →</Link>
                  )}
                </div>
              ) : (
                // >2 collapses into a dropdown; each row shows the account number
                // beneath the method name — both for YOUR accounts and the
                // seller's (so the payer knows exactly which account to pay to).
                <MethodSelect
                  options={tradePaymentMethods.map((m) => ({
                    id: m.id,
                    label: m.label,
                    ...(m.ref ? { sublabel: m.ref } : {}),
                    logo: { type: MOBILE_TYPES.includes(m.type) ? 'payment_method' as const : 'bank' as const, slug: m.label },
                  }))}
                  value={instantPaymentMethod}
                  onChange={setInstantPaymentMethod}
                  placeholder={isSellAd ? "Select the seller's method…" : 'Select your receiving account…'}
                />
              )}
            </div>
            <button type="button" disabled={!iwStep2Done} onClick={() => setIwStep(3)}
              className="w-full bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50">
              Continue
            </button>
            </div>
            )}

            {/* ── STEPS 3 & 4 (SELL ad) — receive method, then address LAST ── */}
            {isSellAd && (
              <>
                {(() => {
                  const logo = instantDeliveryMethod ? deliveryLogo(instantDeliveryMethod) : undefined
                  return (
                    <WizardStepHeader
                      n={3}
                      title={`How you'll receive ${ad.coin}`}
                      subtitle={instantDeliveryMethod ? deliveryLabelFull(instantDeliveryMethod) : "Choose the seller's delivery method"}
                      {...(logo ? { subtitleLogo: logo } : {})}
                      done={iwStep3Done}
                      open={iwStep === 3}
                      onClick={() => iwStep1Done && iwStep2Done && setIwStep(3)}
                    />
                  )
                })()}
                {iwStep === 3 && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-medium text-text-primary mb-0.5">How will you receive {ad.coin}?</label>
                    <p className="text-xs text-text-muted mb-1">Choose one from the seller&apos;s available methods.</p>
                    <DeliveryMethodPicker selected={instantDeliveryMethod} onSelect={(v) => { setInstantDeliveryMethod(v); setInstantDeliveryAddress(''); setInstantNetwork('') }} />
                    {instantDeliveryMethod === 'wallet_blockchain' && offeredNetworks.length > 1 && (
                      <div className="mt-2">
                        <p className="text-xs text-text-muted mb-1.5">Which network do you want to receive on?</p>
                        <div className="flex flex-wrap gap-2">
                          {offeredNetworks.map((n) => (
                            <button key={n} type="button" onClick={() => { setInstantNetwork(n); setInstantDeliveryAddress('') }}
                              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${instantNetwork === n ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:bg-surface-alt'}`}>
                              {networkAssetLabel(n, ad.coin)}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <button type="button" disabled={!iwStep3Done} onClick={() => setIwStep(4)}
                    className="w-full bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50">
                    Continue
                  </button>
                </div>
                )}

                <WizardStepHeader
                  n={4}
                  title={instantDeliveryMethod && instantDeliveryMethod !== 'wallet_blockchain' ? `Your ${instantDeliveryMethod} UID` : 'Your receiving address'}
                  subtitle={iwLastDone ? 'Ready to start' : `Where the seller sends your ${ad.coin}`}
                  done={iwLastDone}
                  open={iwStep === 4}
                  onClick={() => iwStep1Done && iwStep2Done && iwStep3Done && setIwStep(4)}
                />
                {iwStep === 4 && (() => {
                  const isWallet = instantDeliveryMethod === 'wallet_blockchain'
                  const effNet = isWallet ? (instantNetwork || offeredNetworks[0]) : instantDeliveryMethod
                  const matching = mySavedAddresses.filter((a) => a.network === effNet)
                  return (
                    <div className="space-y-2">
                      {matching.length > 0 && (
                        <div>
                          <p className="text-xs text-text-muted mb-1.5">Your saved addresses — tap to fill:</p>
                          <div className="flex flex-wrap gap-2">
                            {matching.map((a) => (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => setInstantDeliveryAddress(a.address)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${
                                  instantDeliveryAddress === a.address
                                    ? 'border-primary bg-primary text-white'
                                    : 'border-border bg-surface text-text-primary hover:border-primary/50'
                                }`}
                              >
                                {a.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      <input type="text"
                        placeholder={isWallet ? `${effNet} address (0x…)` : `Your ${instantDeliveryMethod} UID`}
                        value={instantDeliveryAddress} onChange={(e) => setInstantDeliveryAddress(e.target.value)}
                        className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                      />
                      {/* On-chain wallet → validate format. Exchange/internal transfer →
                          no format enforcement (justified by the transfer screenshot). */}
                      {isWallet ? (() => {
                        const t = instantDeliveryAddress.trim()
                        if (!t || !effNet) return null
                        const r = validateAddressForNetwork(t, effNet)
                        return r.valid
                          ? <p className="text-xs text-green-600 dark:text-green-400 flex items-center gap-1"><svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>Valid {effNet} address</p>
                          : <p className="text-xs text-danger">{r.reason}</p>
                      })() : (
                        <p className="text-xs text-text-muted">The seller sends to this {instantDeliveryMethod} account and attaches a transfer screenshot as proof.</p>
                      )}
                    </div>
                  )
                })()}
              </>
            )}

            {/* ── STEPS 3 & 4 (BUY ad) — buyer's pay-from account, then the send
                destination LAST. With ≤1 declared pay-from account the ladder is
                3 steps and the destination is step 3. ── */}
            {!isSellAd && (
              <>
                {iwHasPayFromStep && (() => {
                  const sel = resolvedMethods.find((m) => m.id === instantBuyerPayFrom)
                  const logo = sel ? { type: (MOBILE_TYPES.includes(sel.type) ? 'payment_method' : 'bank') as 'payment_method' | 'bank', slug: sel.label } : undefined
                  return (
                    <>
                      <WizardStepHeader
                        n={3}
                        title="Buyer will pay you via"
                        subtitle={sel ? `${sel.label}${sel.ref ? ` · ${sel.ref}` : ''}` : "Pick one of the buyer's accounts"}
                        {...(logo ? { subtitleLogo: logo } : {})}
                        done={iwStep3Done}
                        open={iwStep === 3}
                        onClick={() => iwStep1Done && iwStep2Done && setIwStep(3)}
                      />
                      {iwStep === 3 && (
                      <div className="space-y-3">
                        <div>
                          <label className="block text-sm font-medium text-text-primary mb-0.5">Buyer will pay you via</label>
                          <p className="text-xs text-text-muted mb-1.5">Pick one of the buyer&apos;s accounts — they&apos;ll send PKR from it.</p>
                          {resolvedMethods.length > 2 ? (
                            <MethodSelect
                              options={resolvedMethods.map((m) => ({
                                id: m.id,
                                label: m.label,
                                ...(m.ref ? { sublabel: m.ref } : {}),
                                logo: { type: MOBILE_TYPES.includes(m.type) ? 'payment_method' as const : 'bank' as const, slug: m.label },
                              }))}
                              value={instantBuyerPayFrom}
                              onChange={setInstantBuyerPayFrom}
                              placeholder="Select the buyer's account…"
                            />
                          ) : (
                            <div className="space-y-2">
                              {resolvedMethods.map((m) => (
                                <button type="button" key={m.id} onClick={() => setInstantBuyerPayFrom(instantBuyerPayFrom === m.id ? '' : m.id)}
                                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-colors ${instantBuyerPayFrom === m.id ? 'border-primary bg-primary/5' : 'border-border bg-surface hover:bg-surface-alt'}`}>
                                  <EntityLogo type={MOBILE_TYPES.includes(m.type) ? 'payment_method' : 'bank'} slug={m.label} size="sm" className="flex-shrink-0" />
                                  <span className="min-w-0">
                                    <span className="block text-sm font-medium text-text-primary">{m.label}</span>
                                    {m.ref && <span className="block text-xs text-text-muted">{m.ref}</span>}
                                  </span>
                                  <div className={`ml-auto w-5 h-5 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${instantBuyerPayFrom === m.id ? 'border-primary bg-primary' : 'border-border'}`}>{instantBuyerPayFrom === m.id && <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 12 12"><path d="M2 6l3 3 5-5" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}</div>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <button type="button" disabled={!iwStep3Done} onClick={() => setIwStep(4)}
                          className="w-full bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50">
                          Continue
                        </button>
                      </div>
                      )}
                    </>
                  )
                })()}

                <WizardStepHeader
                  n={iwLastStepN}
                  title={`Where you'll send ${ad.coin}`}
                  subtitle={iwLastDone ? 'Ready to start' : "The buyer's receiving method"}
                  done={iwLastDone}
                  open={iwStep === iwLastStepN}
                  onClick={() => iwStep1Done && iwStep2Done && iwStep3Done && setIwStep(iwLastStepN)}
                />
                {iwStep === iwLastStepN && iwDests.length > 0 && (
                  <div>
                    <label className="block text-sm font-medium text-text-primary mb-0.5">Where will you send {ad.coin}?</label>
                    <p className="text-xs text-text-muted mb-1.5">{iwDests.length > 1 ? "Choose one of the buyer's receiving methods." : "The buyer's receiving method."}</p>
                    {iwDests.length > 2 ? (
                      // Long receiving-method list collapses into a dropdown; the
                      // destination address shows as the sublabel of each option.
                      <MethodSelect
                        options={iwDests.map((d) => ({
                          id: destKeyOf(d),
                          label: destLabelOf(d),
                          sublabel: d.address,
                          logo: d.method === 'wallet_blockchain' ? { type: 'token' as const, slug: 'USDT' } : { type: 'exchange' as const, slug: d.method },
                        }))}
                        value={instantSendDestKey}
                        onChange={setInstantSendDestKey}
                        placeholder="Select where you'll send USDT…"
                      />
                    ) : (
                      <div className="space-y-2">
                        {iwDests.map((d) => {
                          const key = destKeyOf(d)
                          const selected = iwDests.length === 1 || instantSendDestKey === key
                          return (
                            <button type="button" key={key} onClick={() => setInstantSendDestKey(key)}
                              className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-colors ${selected ? 'border-primary bg-primary/5' : 'border-border bg-surface hover:bg-surface-alt'}`}>
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-text-primary">{destLabelOf(d)}</p>
                                <p className="text-xs text-text-muted font-mono break-all">{d.address}</p>
                              </div>
                              {iwDests.length > 1 && <span className={`w-5 h-5 rounded-full border-2 flex-shrink-0 flex items-center justify-center ${selected ? 'border-primary bg-primary' : 'border-border'}`}>{selected && <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 12 12"><path d="M2 6l3 3 5-5" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}</span>}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="flex gap-3">
              <button onClick={() => setShowInstantModal(false)} className="flex-1 border border-border py-2.5 rounded-xl text-sm font-medium text-text-primary hover:bg-surface transition-colors">Cancel</button>
              <button onClick={handleInstantTrade} disabled={instantSubmitting}
                className={`flex-1 text-white py-2.5 rounded-xl text-sm font-semibold disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-1.5 ${isSellAd ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700'}`}>
                {!instantSubmitting && (isSellAd ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />)}
                {instantSubmitting ? 'Opening…' : isSellAd ? `Buy ${ad.coin}` : `Sell ${ad.coin}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Bid Modal ───────────────────────────────────────────────────── */}
      {showBidModal && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
          <div className="bg-surface rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90dvh] overflow-y-auto border border-border shadow-card-lg">
            <div>
              <h3 className="font-bold text-lg text-text-primary">Place a Bid</h3>
              <p className="text-xs text-text-muted mt-0.5">Offer your own price. The owner has 30 minutes to accept or reject.</p>
            </div>
            {error && <div className="bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/30 rounded-xl p-3 text-sm">{error}</div>}

            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">Your bid price per {ad.coin} (PKR)</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted text-sm">PKR</span>
                <input type="number" min={0} step="0.01"
                  placeholder={`Listed at ${Number(ad.price).toLocaleString()}`}
                  value={bidPrice} onChange={(e) => setBidPrice(e.target.value)}
                  className="w-full border border-border rounded-xl pl-12 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <p className="text-xs text-text-muted mt-1">Listed price: PKR {Number(ad.price).toLocaleString()}</p>
            </div>

            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">
                {isSellAd ? `How many ${ad.coin} do you want?` : `How many ${ad.coin} will you sell?`}
              </label>
              <div className="relative">
                <input type="number" min={Number(ad.minOrder)} max={Math.min(Number(ad.maxOrder), Number(ad.availableAmount))} step="0.000001"
                  placeholder={`${Number(ad.minOrder).toLocaleString()} – ${Number(ad.maxOrder).toLocaleString()}`}
                  value={bidAmount} onChange={(e) => setBidAmount(e.target.value)}
                  className="w-full border border-border rounded-xl pl-3 pr-16 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted text-sm">{ad.coin}</span>
              </div>
            </div>

            {bidPrice && bidAmount && (() => {
              const total = parseFloat(bidPrice) * parseFloat(bidAmount)
              return (
                <div className="bg-surface rounded-xl border border-border p-4 space-y-2 text-sm">
                  <p className="font-semibold text-text-primary mb-2">Bid Summary</p>
                  <div className="flex justify-between"><span className="text-text-muted">Your bid price</span><span className="font-medium">PKR {parseFloat(bidPrice).toLocaleString(undefined, { maximumFractionDigits: 2 })}</span></div>
                  <div className="flex justify-between"><span className="text-text-muted">Amount</span><span className="font-medium">{parseFloat(bidAmount).toLocaleString(undefined, { maximumFractionDigits: 3 })} {ad.coin}</span></div>
                  <div className="flex justify-between border-t border-border pt-2 font-semibold">
                    <span className="text-text-muted">{isSellAd ? 'Total payable' : 'Total you receive'}</span>
                    <span>PKR {total.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                  </div>
                </div>
              )
            })()}

            <p className="text-xs text-text-muted bg-blue-500/10 border border-blue-100 rounded-xl px-3 py-2">
              Payment details and delivery address will be collected after the owner accepts your bid.
            </p>

            <div className="flex gap-3">
              <button onClick={() => setShowBidModal(false)} className="flex-1 border border-border py-2.5 rounded-xl text-sm font-medium hover:bg-surface transition-colors">Cancel</button>
              <button onClick={handlePlaceBid} disabled={submitting} className="flex-1 bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 disabled:opacity-60 transition-colors">
                {submitting ? 'Placing…' : 'Place Bid'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── Confirm Bid Details Modal ───────────────────────────────────── */}
      {/* Once the confirm window lapses (even while this modal is open) the whole
          form is sealed and replaced by a dead-end "expired" state — no payment
          details can be submitted against an expired bid. */}
      {showConfirmModal && myActiveBid && (
        new Date(myActiveBid.expiresAt).getTime() <= nowTs ? (
          <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
            <div className="bg-surface rounded-2xl w-full max-w-md p-6 space-y-4 border border-border shadow-card-lg">
              <div>
                <h3 className="font-bold text-lg text-text-primary">Trade window expired</h3>
                <p className="text-sm text-text-muted mt-1">
                  Your bid was accepted, but the window to complete the payment details has passed.
                  This bid has expired and no further action is possible. Place a new bid if you still want to trade.
                </p>
              </div>
              <button onClick={() => setShowConfirmModal(false)} className="w-full bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors">
                Close
              </button>
            </div>
          </div>
        ) : (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
          <div className="bg-surface rounded-2xl w-full max-w-md p-6 space-y-4 max-h-[90dvh] overflow-y-auto border border-border shadow-card-lg">
            <div>
              <h3 className="font-bold text-lg text-text-primary">Complete Trade Details</h3>
              <p className="text-xs text-text-muted mt-0.5">Your bid was accepted. Provide payment details to open the trade.</p>
            </div>

            <div className="bg-surface rounded-xl border border-border p-4 space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-text-muted">Bid price</span><span className="font-medium">PKR {Number(myActiveBid.pricePerUnit).toLocaleString()}/{ad.coin}</span></div>
              <div className="flex justify-between"><span className="text-text-muted">Amount</span><span className="font-medium">{Number(myActiveBid.usdtAmount).toLocaleString()} {ad.coin}</span></div>
              <div className="flex justify-between border-t border-border pt-1 font-semibold">
                <span className="text-text-muted">{isSellAd ? 'Total payable' : 'Total you receive'}</span>
                <span>PKR {Number(myActiveBid.fiatAmount).toLocaleString()}</span>
              </div>
            </div>

            {confirmError && (
              <div className="bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/30 rounded-xl p-3 text-sm">
                {confirmError}
                {confirmError.toLowerCase().includes('active trade') && (
                  <a href="/orders" className="block mt-1.5 font-semibold underline">View your trades →</a>
                )}
              </div>
            )}

            {/* Payment method */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-sm font-medium text-text-primary">
                  {isSellAd ? "Select seller's payment account to send PKR to" : 'Choose where you receive PKR'}
                </label>
                {!isSellAd && (
                  <Link href="/wallet#payment-methods" className="text-xs text-primary font-medium hover:underline whitespace-nowrap flex-shrink-0">+ Add payment method</Link>
                )}
              </div>
              {tradePaymentMethods.length === 0 ? (
                <div className="border border-border rounded-xl p-4 text-center">
                  <p className="text-sm text-text-muted mb-2">
                    {isSellAd ? "This seller hasn't listed a payment method." : "You haven't set up a payment account to receive PKR yet."}
                  </p>
                  {!isSellAd && (
                    <Link href="/wallet#payment-methods" className="text-sm text-primary font-medium hover:underline">Set up a payment method →</Link>
                  )}
                </div>
              ) : (
                <MethodSelect
                  options={tradePaymentMethods.map((m) => ({
                    id: m.id,
                    label: m.label,
                    ...(m.ref ? { sublabel: m.ref } : {}),
                    logo: { type: MOBILE_TYPES.includes(m.type) ? 'payment_method' as const : 'bank' as const, slug: m.label },
                  }))}
                  value={confirmPaymentMethod}
                  onChange={setConfirmPaymentMethod}
                  placeholder={isSellAd ? "Select the seller's method…" : 'Select your receiving account…'}
                />
              )}
            </div>

            {/* Delivery method — only when buying (receiving USDT) */}
            {isSellAd && deliveryTypes.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-text-primary mb-0.5">How will you receive {ad.coin}?</label>
                <p className="text-xs text-text-muted mb-1">Choose one from the seller&apos;s available methods.</p>
                <DeliveryMethodPicker selected={confirmDeliveryMethod} onSelect={(v) => { setConfirmDeliveryMethod(v); setConfirmDeliveryAddress('') }} />
                {confirmDeliveryMethod && (
                  <div className="mt-2">
                    {(() => {
                      const matchNetwork = confirmDeliveryMethod === 'wallet_blockchain' ? [ad.network] : [confirmDeliveryMethod]
                      const matching = mySavedAddresses.filter((a) => matchNetwork.includes(a.network))
                      if (matching.length === 0) return null
                      return (
                        <div className="mb-2">
                          <p className="text-xs text-text-muted mb-1.5">Your saved addresses — tap to fill:</p>
                          <div className="flex flex-wrap gap-2">
                            {matching.map((a) => (
                              <button key={a.id} type="button" onClick={() => setConfirmDeliveryAddress(a.address)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${confirmDeliveryAddress === a.address ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:border-primary/50'}`}>
                                {a.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )
                    })()}
                    <input type="text"
                      placeholder={confirmDeliveryMethod === 'wallet_blockchain' ? `${ad.network} address (0x…)` : `Your ${confirmDeliveryMethod} UID`}
                      value={confirmDeliveryAddress} onChange={(e) => setConfirmDeliveryAddress(e.target.value)}
                      className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                    />
                    {confirmDeliveryMethod === 'wallet_blockchain' ? (() => {
                      const label = ad.network ?? ''
                      const t = confirmDeliveryAddress.trim()
                      if (!t || !label) return null
                      const r = validateAddressForNetwork(t, label)
                      return r.valid
                        ? <p className="text-xs text-green-600 dark:text-green-400 mt-1 flex items-center gap-1"><svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>Valid {ad.network} address</p>
                        : <p className="text-xs text-danger mt-1">{r.reason}</p>
                    })() : (
                      <p className="text-xs text-text-muted mt-1">The seller sends to this {confirmDeliveryMethod} account and attaches a transfer screenshot as proof.</p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex gap-3">
              <button onClick={() => setShowConfirmModal(false)} className="flex-1 border border-border py-2.5 rounded-xl text-sm font-medium hover:bg-surface transition-colors">Cancel</button>
              <button onClick={handleConfirmBidDetails} disabled={confirmSubmitting} className="flex-1 bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 disabled:opacity-60 transition-colors">
                {confirmSubmitting ? 'Opening Trade…' : 'Open Trade'}
              </button>
            </div>
          </div>
        </div>
        )
      )}
    </div>
  )
}
