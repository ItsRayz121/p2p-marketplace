'use client'
import { useState, use, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ctmApi, apiRequest, ApiError, walletApi, marketplaceApi } from '@/lib/api'
import type { SavedDeliveryAddress } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { MethodSelect } from '@/components/ui/MethodSelect'
import { ShareListingButton } from '@/components/ui/ShareListingButton'
import { SaveAddressInline } from '@/components/ctm/SaveAddressInline'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { useAuth } from '@/hooks/useAuth'
import { PK_MOBILE_METHODS } from '@/lib/pkPaymentMethods'
import { CTM_USDT_METHOD_KINDS, ctmUsdtMethod, ctmUsdtMethodKind, ctmUsdtMethodLabel, ctmUsdtMethodLogo, type UsdtMethodKind } from '@/lib/ctmUsdtMethods'
import { Star, Plus, ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { WizardStepHeader } from '@/components/ui/WizardStep'

const TIER_COLORS: Record<string, string> = { new: 'bg-surface-alt text-text-secondary', basic: 'bg-blue-500/15 text-blue-700 dark:text-blue-300', verified: 'bg-green-500/15 text-green-700 dark:text-green-300', elite: 'bg-primary/10 text-primary' }

const METHOD_LABELS: Record<string, string> = {
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
  sadapay: 'SadaPay',
  nayapay: 'NayaPay',
  bank_transfer: 'Bank Transfer',
}

interface ResolvedPaymentMethod { id: string; type: string; label: string; ref?: string; accountName?: string }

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

interface ActivityBid {
  id: string
  pricePerUnit: string
  tokenAmount: string
  fiatAmount: string
  message?: string
  status: string
  expiresAt: string
  createdAt: string
  bidder: { id: string; username: string }
  trade?: { tradeRef: string; status: string } | null
}
interface ActivityTrade {
  tradeRef: string
  status: string
  tokenAmount: string
  pricePerUnit: string
  fiatAmount: string
  createdAt: string
  completedAt?: string | null
  buyer: { username: string }
  seller: { username: string }
}
interface MyActiveBid {
  id: string
  status: string
  expiresAt: string
  pricePerUnit: string
  tokenAmount: string
  fiatAmount: string
  trade?: { tradeRef: string; status: string } | null
}
interface ListingActivity {
  myBid?: MyActiveBid | null
  bids:   { pendingCount: number; minPrice: string | null; maxPrice: string | null; items?: ActivityBid[]; publicItems?: ActivityBid[] }
  trades: { activeCount: number; completedCount: number; lastTradePrice: string | null; lastTradeAt: string | null; items?: ActivityTrade[]; publicItems?: ActivityTrade[] }
}

interface Listing {
  id: string
  side: string
  pricePerUnit: string
  availableAmount: string
  minOrderTokens: string
  maxOrderTokens: string
  paymentMethods: string[]
  resolvedPaymentMethods: ResolvedPaymentMethod[]
  tokenDeliveryType?: string
  settlementMethod: string
  settlementNote: string
  tradeWindowMins: number
  terms: string
  status: string
  // USDT-as-payment (present only when the feature is enabled + the maker chose USDT)
  paymentCurrency?: string
  usdtPaymentMethods?: string[]
  usdtSettlementDestinations?: { method: string; address: string; label?: string }[]
  token: { id: string; name: string; symbol: string; logoUrl?: string; riskTier: string; settlementType: string; description: string; addressExample?: string }
  underReview?: boolean
  merchantProfile: { id: string; tier: string; totalCtmTrades: number; completedCtmTrades: number; ctmAvgRating: string; user: { id: string; username: string; fullName: string | null; avatarUrl: string | null; lastSeenAt?: string | null } }
}

const AWAY_AFTER_MS = 7 * 24 * 60 * 60 * 1000 // same as the listings order on the server

const DELIVERY_LABELS: Record<string, string> = {
  blockchain: 'Wallet / Blockchain',
  email: 'Email',
  username: 'Username',
}

function buyerAddressLabel(tokenDeliveryType: string | undefined, tokenName: string): string {
  if (tokenDeliveryType === 'blockchain') return `Your ${tokenName} wallet address`
  if (tokenDeliveryType === 'email') return 'Your email address (to receive the token)'
  if (tokenDeliveryType === 'username') return `Your username on the ${tokenName} platform`
  return 'Your receiving address / identifier'
}

function buyerAddressPlaceholder(tokenDeliveryType: string | undefined, tokenSymbol: string, addressExample?: string): string {
  // Prefer the admin-configured example so the user sees exactly what a valid
  // address for this token looks like.
  if (tokenDeliveryType === 'blockchain') return addressExample ? `e.g. ${addressExample}` : `0x… or your ${tokenSymbol} wallet address`
  if (tokenDeliveryType === 'email') return 'you@example.com'
  if (tokenDeliveryType === 'username') return `Your ${tokenSymbol} username`
  return addressExample ? `e.g. ${addressExample}` : 'Your receiving address'
}

/** "+ Add new payment method" affordance — opens the setup page in a new tab so
 *  the in-progress trade modal isn't lost. `href` differs for PKR vs USDT. */
function AddPaymentMethodLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer"
      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-dashed border-primary/50 text-xs font-medium text-primary hover:bg-primary/5 transition-colors">
      <Plus size={14} /> {label}
    </a>
  )
}

export default function ListingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  // Guests can browse this listing; trading needs an account. Send them to sign in
  // before they fill in a form they can't submit, and bring them back here after.
  const goSignIn = () => router.push(`/login?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`)
  const { user } = useAuth()
  const [listing, setListing] = useState<Listing | null>(null)
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [showBidModal, setShowBidModal] = useState(false)
  const [paymentMethodId, setPaymentMethodId] = useState('')            // SELL listing: which seller account to pay TO
  const [buyerFromMethodId, setBuyerFromMethodId] = useState('')         // SELL listing: which buyer account to pay FROM (informational)
  const [paymentMethodIds, setPaymentMethodIds] = useState<string[]>([]) // BUY listing: seller picks multiple own accounts
  const [acceptedBuyerMethodIds, setAcceptedBuyerMethodIds] = useState<string[]>([]) // BUY listing: which of the buyer's pay-from accounts the seller accepts
  const [buyerSettlementId, setBuyerSettlementId] = useState('')
  const [tokenAmount, setTokenAmount] = useState('')
  // Start-Trade wizard: which of the 3 steps is currently expanded.
  const [wizStep, setWizStep] = useState(1)
  // Which payment rail the taker is using in the trade modal ('pkr' | 'usdt').
  const [rail, setRail] = useState<'pkr' | 'usdt'>('pkr')
  // USDT-as-payment selection
  const [usdtMethod, setUsdtMethod] = useState('')
  const [usdtKind, setUsdtKind] = useState<UsdtMethodKind | null>(null) // active method group (Wallet/Blockchain vs Exchange)
  const [usdtAddress, setUsdtAddress] = useState('') // BUY listing: taker's USDT receiving address
  // SELL listing: the taker PAYS USDT — their OWN sending account for the chosen
  // method (their Binance UID when paying Binance, their BEP20 address when paying
  // BEP20, …). A Binance internal transfer can only come from a Binance account,
  // so the sending account must always match the method.
  const [usdtFromAddress, setUsdtFromAddress] = useState('')
  // Platform USDT buy/sell rate (PKR per USDT) — buy and sell carry a real
  // spread, so this listing's own price is converted with the rate matching
  // its own side, not a blended average (see ctm/page.tsx listing cards).
  const [usdtRates, setUsdtRates] = useState<{ buyRatePkr: number | null; sellRatePkr: number | null }>({ buyRatePkr: null, sellRatePkr: null })
  const [bidPrice, setBidPrice] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  // Seller's own payment methods — needed when taking a BUY listing
  const [myMethods, setMyMethods] = useState<ResolvedPaymentMethod[]>([])
  // Saved CTM-token receiving addresses the buyer can reuse instead of re-typing.
  const [savedAddresses, setSavedAddresses] = useState<SavedDeliveryAddress[]>([])
  // Activity hub
  const [activity, setActivity] = useState<ListingActivity | null>(null)
  const [myActiveBid, setMyActiveBid] = useState<MyActiveBid | null>(null)
  const [activeTab, setActiveTab] = useState<'bids' | 'trades'>('bids')
  const [bidActionId, setBidActionId] = useState<string | null>(null)
  // Confirm bid details modal (shown after merchant accepts bid with no payment info)
  const [showConfirmBidModal, setShowConfirmBidModal] = useState(false)
  const [confirmPaymentMethodId, setConfirmPaymentMethodId] = useState('')
  const [confirmBuyerFromMethodId, setConfirmBuyerFromMethodId] = useState('')
  const [confirmPaymentMethodIds, setConfirmPaymentMethodIds] = useState<string[]>([])
  const [confirmAcceptedBuyerMethodIds, setConfirmAcceptedBuyerMethodIds] = useState<string[]>([])
  const [confirmBuyerSettlementId, setConfirmBuyerSettlementId] = useState('')
  const [confirmMessage, setConfirmMessage] = useState('')
  const [confirmSubmitting, setConfirmSubmitting] = useState(false)
  const [confirmError, setConfirmError] = useState('')
  // Collapsible cards
  const [merchantOpen, setMerchantOpen] = useState(true)
  const [paymentOpen, setPaymentOpen] = useState(true)
  // Payment Methods panel starts collapsed — it's reference info (which rails the
  // taker can pick from), so it stays out of the way until opened.
  const [payFromOpen, setPayFromOpen] = useState(false)
  const [deliveryOpen, setDeliveryOpen] = useState(true)
  const [termsOpen, setTermsOpen] = useState(false)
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

  const fetchListing = async () => {
    try {
      const res = await ctmApi.getListing(id)
      setListing(res as Listing)
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }

  usePolling(fetchListing, 30000)

  const fetchActivity = useCallback(async () => {
    try {
      const res = await ctmApi.getListingActivity(id)
      const act = res as ListingActivity
      setActivity(act)
      if (act.myBid) setMyActiveBid(act.myBid)
      else if (act.myBid === null) setMyActiveBid(null)
    } catch { /* ignore */ }
  }, [id])

  usePolling(fetchActivity, 60000)

  const handleAcceptBid = async (bidId: string) => {
    setBidActionId(bidId)
    try {
      const res = await ctmApi.acceptListingBid(bidId)
      if (res.status === 'accepted_pending_buyer') {
        fetchActivity()
      } else if (res.tradeRef) {
        router.push(`/ctm/trade/${res.tradeRef}`)
      }
    } catch (err: unknown) {
      setError((err as Error).message ?? 'Failed to accept bid')
      setBidActionId(null)
    }
  }

  const handleRejectBid = async (bidId: string) => {
    setBidActionId(bidId)
    try {
      await ctmApi.rejectListingBid(bidId)
      fetchActivity()
    } catch (err: unknown) {
      setError((err as Error).message ?? 'Failed to reject bid')
    } finally {
      setBidActionId(null)
    }
  }

  // Always load the current user's own saved payment methods:
  // BUY listings: user is the seller-taker, picks their own receiving account
  // SELL listings: user is the buyer, picks which of their accounts they'll pay from
  useEffect(() => {
    if (user) {
      apiRequest<SavedPaymentMethod[]>('/wallet/payment-methods').then((methods) => {
        const resolved: ResolvedPaymentMethod[] = (Array.isArray(methods) ? methods : []).map((m) => ({
          id: m.id,
          type: m.type,
          label: m.type === 'bank_transfer' ? (m.bankName ?? 'Bank Transfer') : (METHOD_LABELS[m.type] ?? m.type),
          // The account's own identifier so the taker can recognise it's THEIR
          // account (A7): mobile number for wallets, account no. / IBAN for banks.
          ref: m.mobileNumber ?? m.accountNumber ?? m.ibanNumber ?? undefined,
          accountName: m.accountName,
        }))
        setMyMethods(resolved)
      }).catch(() => {})
      walletApi.getSavedAddresses().then((addrs) => {
        setSavedAddresses(Array.isArray(addrs) ? addrs : [])
      }).catch(() => {})
    }
  }, [user])

  // Fetch the per-token market estimate so the price header can show a USDT value
  // alongside PKR (same source as the marketplace cards).
  useEffect(() => {
    if (!listing) return
    marketplaceApi.getMarketRatesSummary().then((res) => {
      setUsdtRates({ buyRatePkr: res.usdt.buyRatePkr, sellRatePkr: res.usdt.sellRatePkr })
    }).catch(() => {})
  }, [listing?.token.symbol]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleStartTrade = async () => {
    // This page is public; acting on it needs an account. Come back here after signing in.
    if (!user) { goSignIn(); return }
    // The taker picks the rail. USDT only when the taker chose the USDT rail on a
    // listing that offers it; otherwise the trade settles in PKR.
    const railUsdt = rail === 'usdt'
    // Amount first — it's Step 1, so surface it before the later steps.
    if (!tokenAmount.trim() || parseFloat(tokenAmount) <= 0) { setWizStep(1); setError('Enter a token amount'); return }
    if (railUsdt) {
      if (!usdtMethod) { setWizStep(2); setError('Select a USDT payment method'); return }
      // BUY listing (maker pays USDT): the taker (seller) supplies their receiving address.
      if (isBuyListing && !usdtAddress.trim()) { setWizStep(2); setError('Enter your USDT receiving address / UID'); return }
      // SELL listing (taker pays USDT): the taker must give their OWN sending
      // account for the SAME method — a Binance transfer can only come from a
      // Binance account, a BEP20 payment only from a BEP20 wallet.
      if (!isBuyListing && !usdtFromAddress.trim()) { setWizStep(2); setError(`Enter your ${ctmUsdtMethodLabel(usdtMethod)} you'll send from`); return }
    } else {
      if (isBuyListing && paymentMethodIds.length === 0) { setWizStep(2); setError('Select at least one payment receiving account'); return }
      if (isBuyListing && acceptedBuyerMethodIds.length === 0) { setWizStep(3); setError("Select at least one of the buyer's accounts you'll accept payment from"); return }
      if (!isBuyListing && !paymentMethodId) { setWizStep(2); setError('Select a payment method'); return }
    }
    // SELL listings: buyer must provide their token receiving address (the LAST
    // step — 4 on the PKR rail, 3 on the USDT rail).
    if (listing?.side === 'sell' && !buyerSettlementId.trim()) {
      setWizStep(railUsdt ? 3 : 4); setError('Enter your token receiving address'); return
    }
    setError('')
    setSubmitting(true)
    try {
      if (!listing) return
      const res = await ctmApi.startListingTrade(id, {
        // BUY listing: seller provides multiple receiving accounts; SELL listing: buyer picks one seller account
        paymentMethod: railUsdt || isBuyListing ? undefined : paymentMethodId,
        paymentMethods: !railUsdt && isBuyListing ? paymentMethodIds : undefined,
        // For SELL listings: buyer provides their address. For BUY listings: address is on the listing.
        buyerSettlementId: listing.side === 'sell' ? (buyerSettlementId.trim() || undefined) : undefined,
        // For SELL listings: snapshot which of the buyer's accounts they'll pay FROM
        buyerPaymentMethodId: !railUsdt && !isBuyListing && buyerFromMethodId ? buyerFromMethodId : undefined,
        // For BUY listings: restrict which of the buyer's pay-from accounts the seller accepts
        acceptedBuyerPaymentMethodIds: !railUsdt && isBuyListing ? acceptedBuyerMethodIds : undefined,
        tokenAmount: parseFloat(tokenAmount),
        // USDT rail: chosen method + (BUY) the taker's receiving address
        // + (SELL) the taker's OWN sending account for that method.
        usdtMethod: railUsdt ? usdtMethod : undefined,
        usdtAddress: railUsdt && isBuyListing ? usdtAddress.trim() : undefined,
        usdtFromAddress: railUsdt && !isBuyListing ? usdtFromAddress.trim() : undefined,
      })
      router.push(`/ctm/trade/${res.tradeRef}`)
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError((err as Error).message ?? 'Failed to start trade. Please try again.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handlePlaceBid = async () => {
    // This page is public; acting on it needs an account. Come back here after signing in.
    if (!user) { goSignIn(); return }
    if (!bidPrice.trim() || parseFloat(bidPrice) <= 0) { setError('Enter your bid price'); return }
    if (!tokenAmount.trim() || parseFloat(tokenAmount) <= 0) { setError('Enter a token amount'); return }
    setError('')
    setSubmitting(true)
    try {
      const bid = await ctmApi.placeListingBid(id, {
        pricePerUnit: parseFloat(bidPrice),
        tokenAmount: parseFloat(tokenAmount),
      })
      setMyActiveBid(bid as MyActiveBid)
      setShowBidModal(false)
      fetchActivity()
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError((err as Error).message ?? 'Failed to place bid. Please try again.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleConfirmBidDetails = async () => {
    if (!myActiveBid || !listing) return
    const isBuy = listing.side === 'buy'
    if (isBuy && confirmPaymentMethodIds.length === 0) { setConfirmError('Select at least one payment receiving account'); return }
    if (isBuy && confirmAcceptedBuyerMethodIds.length === 0) { setConfirmError("Select at least one of the buyer's accounts you'll accept payment from"); return }
    if (!isBuy && !confirmPaymentMethodId) { setConfirmError('Select a payment method'); return }
    if (!isBuy && !confirmBuyerSettlementId.trim()) { setConfirmError('Enter your token receiving address'); return }
    setConfirmError('')
    setConfirmSubmitting(true)
    try {
      const trade = await ctmApi.confirmBidDetails(myActiveBid.id, {
        paymentMethod: isBuy ? undefined : confirmPaymentMethodId,
        paymentMethods: isBuy ? confirmPaymentMethodIds : undefined,
        buyerSettlementId: !isBuy ? (confirmBuyerSettlementId.trim() || undefined) : undefined,
        buyerPaymentMethodId: !isBuy && confirmBuyerFromMethodId ? confirmBuyerFromMethodId : undefined,
        acceptedBuyerPaymentMethodIds: isBuy ? confirmAcceptedBuyerMethodIds : undefined,
        message: confirmMessage.trim() || undefined,
      })
      router.push(`/ctm/trade/${trade.tradeRef}`)
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setConfirmError(err.message)
      } else {
        setConfirmError((err as Error).message ?? 'Failed to confirm details. Please try again.')
      }
    } finally {
      setConfirmSubmitting(false)
    }
  }

  if (loading) return <div className="max-w-3xl mx-auto px-4 py-12 animate-pulse"><div className="bg-surface rounded-xl h-64 border border-border" /></div>
  if (!listing) return <div className="max-w-3xl mx-auto px-4 py-12 text-center text-text-muted">Listing not found.</div>

  const isMine = user?.id === listing.merchantProfile.user.id
  const isBuyListing = listing.side === 'buy'
  const usdtOffered = listing.usdtPaymentMethods ?? []
  const usdtDestFor = (m: string) => (listing.usdtSettlementDestinations ?? []).find((d) => d.method === m)?.address ?? ''
  const resolvedMethods = listing.resolvedPaymentMethods ?? listing.paymentMethods.map((m) => ({
    id: m,
    type: PK_MOBILE_METHODS.includes(m) ? m : 'bank_transfer',
    label: m,
  }))
  // A listing can now offer PKR account(s) and/or USDT method(s) at once; the taker
  // picks a rail at trade time. Presence of each rail drives the UI (not a single
  // listing-level currency).
  const hasUsdt = usdtOffered.length > 0
  const hasPkr = resolvedMethods.length > 0
  // USDT methods split into the two familiar groups for display.
  const usdtWallet = usdtOffered.filter((m) => ctmUsdtMethodKind(m) === 'wallet')
  const usdtExchange = usdtOffered.filter((m) => ctmUsdtMethodKind(m) === 'exchange')
  // Per-token USDT estimate for the price header — this listing's own PKR
  // price divided by the platform rate matching its own side (see ctm/page.tsx
  // listing cards for the same direction-matching rule).
  const matchingUsdtRatePkr = listing.side === 'sell' ? usdtRates.sellRatePkr : usdtRates.buyRatePkr
  const usdtPerToken = matchingUsdtRatePkr ? Number(listing.pricePerUnit) / matchingUsdtRatePkr : null

  // BUY listings (lister=BUYER, taker=SELLER):
  //   taker picks their own payment receiving account (buyer will send PKR here)
  // SELL listings (lister=SELLER, taker=BUYER):
  //   show all seller's accepted methods; buyer picks which account to send payment to
  const modalPaymentMethods: ResolvedPaymentMethod[] = isBuyListing
    ? myMethods       // taker is seller, selects their own receiving account
    : resolvedMethods // taker is buyer, picks from all seller's accepted accounts

  // Start-Trade wizard step-completion (mirrors handleStartTrade validation so the
  // accordion never lets a step "complete" without its required field).
  // A SELL listing on the PKR rail is a FOUR-step ladder — each step is exactly one
  // decision, with the taker's receiving address always LAST:
  //   1 amount · 2 seller's account · 3 your pay-from account · 4 your address
  // The USDT rail (no PKR pay-from) and BUY listings stay three steps.
  const wizTokenAmt = tokenAmount ? parseFloat(tokenAmount) : 0
  const wizMinT = Number(listing.minOrderTokens)
  const wizMaxT = Math.min(Number(listing.maxOrderTokens), Number(listing.availableAmount))
  const wizStep1Done = wizTokenAmt > 0 && wizTokenAmt >= wizMinT && wizTokenAmt <= wizMaxT
  const wizStep2Done = rail === 'usdt'
    ? (!!usdtMethod && (isBuyListing ? usdtAddress.trim().length > 0 : usdtFromAddress.trim().length > 0))
    : (isBuyListing ? paymentMethodIds.length > 0 : !!paymentMethodId)
  const sellPkrRail = !isBuyListing && rail === 'pkr'
  // Pay-from is its own step only on the SELL/PKR path; a taker with no saved
  // accounts can still continue (the step shows an "Add account" affordance).
  const wizPayFromDone = !sellPkrRail || myMethods.length === 0 || !!buyerFromMethodId
  const wizLastStep = sellPkrRail ? 4 : 3
  const wizFinalDone = isBuyListing
    ? (rail === 'usdt' ? true : acceptedBuyerMethodIds.length > 0)
    : buyerSettlementId.trim().length > 0

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-5">
      {/* Listing header */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-5">
        {/* Top row: title (upper-left) + status & share (upper-right) on one line,
            so the empty band under the title is gone and the divider sits higher. */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <EntityLogo type="token" slug={listing.token.symbol} size="lg" logoUrl={listing.token.logoUrl} className="flex-shrink-0" />
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-text-primary leading-tight truncate">
                {isMine
                  ? listing.side === 'sell' ? 'Sell' : 'Buy'
                  : listing.side === 'sell' ? 'Buy' : 'Sell'} {listing.token.name}
              </h1>
              <p className="text-text-muted text-sm truncate">{listing.token.symbol} · {listing.token.settlementType}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <span className={`text-xs px-2 py-1 rounded-full font-medium ${listing.status === 'active' ? 'bg-green-500/15 text-green-700 dark:text-green-300' : 'bg-surface-alt text-text-secondary'}`}>{listing.status.charAt(0).toUpperCase() + listing.status.slice(1)}</span>
            <ShareListingButton
              kind="ctm"
              id={id}
              title={`${listing.side === 'sell' ? 'Selling' : 'Buying'} ${listing.token.symbol} on RupChain`}
              text={`${listing.side === 'sell' ? 'Selling' : 'Buying'} ${listing.token.name} (${listing.token.symbol}) @ PKR ${Number(listing.pricePerUnit).toLocaleString()} · ${Number(listing.minOrderTokens).toLocaleString()}–${Number(listing.maxOrderTokens).toLocaleString()} ${listing.token.symbol} on RupChain`}
              compact
            />
          </div>
        </div>

        {/* Price / amounts — two tidy lines: (Price + Wanted) then (Min/Max +
            Window). "per {symbol}" caption dropped; divider pulled up under the title. */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border mt-4 pt-4">
          <div>
            <p className="text-xs text-text-muted">Price</p>
            {/* PKR headline with the USDT equivalent stacked cleanly on its own line
                below it (no "·"/"≈" clutter squeezing the row). */}
            <p className="font-bold text-text-primary">PKR {Number(listing.pricePerUnit).toLocaleString()}</p>
            {usdtPerToken !== null && (
              <p className="text-primary text-sm font-semibold mt-0.5">{usdtPerToken.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })} USDT</p>
            )}
          </div>
          <div>
            <p className="text-xs text-text-muted">{listing.side === 'buy' ? 'Wanted' : 'Available'}</p>
            <p className="font-bold text-text-primary">{Number(listing.availableAmount).toLocaleString()} {listing.token.symbol}</p>
          </div>
          <div>
            <p className="text-xs text-text-muted">Min / Max</p>
            <p className="font-bold text-text-primary">{Number(listing.minOrderTokens).toLocaleString()} – {Number(listing.maxOrderTokens).toLocaleString()} {listing.token.symbol}</p>
          </div>
          <div>
            <p className="text-xs text-text-muted">Trade window</p>
            <p className="font-bold text-text-primary">{listing.tradeWindowMins} min</p>
          </div>
        </div>
      </div>

      {/* Merchant card */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-5">
        <button onClick={() => setMerchantOpen((o) => !o)} className="w-full flex items-center justify-between text-left mb-0">
          <h2 className="font-semibold text-text-primary">Merchant</h2>
          <svg className={`w-4 h-4 text-text-muted transition-transform ${merchantOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
        {merchantOpen && (
          <Link
            href={`/profile/${encodeURIComponent(listing.merchantProfile.user.username)}`}
            className="flex items-center gap-3 mt-3 group"
          >
            <UserAvatar
              name={listing.merchantProfile.user.fullName || listing.merchantProfile.user.username}
              avatarUrl={listing.merchantProfile.user.avatarUrl}
              size="md"
            />
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-text-primary group-hover:text-primary group-hover:underline transition-colors">{listing.merchantProfile.user.fullName || listing.merchantProfile.user.username}</span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${TIER_COLORS[listing.merchantProfile.tier] ?? 'bg-surface-alt text-text-secondary'}`}>{listing.merchantProfile.tier}</span>
              </div>
              <p className="text-xs text-text-muted">@{listing.merchantProfile.user.username}</p>
              <p className="text-xs text-text-muted flex items-center gap-1">{listing.merchantProfile.completedCtmTrades} completed · <Star size={10} className="text-warning fill-warning" />{Number(listing.merchantProfile.ctmAvgRating).toFixed(1)}</p>
            </div>
          </Link>
        )}
      </div>

      {!isMine && listing.merchantProfile.user.lastSeenAt !== undefined
        && Date.now() - new Date(listing.merchantProfile.user.lastSeenAt ?? 0).getTime() > AWAY_AFTER_MS && (
        <div role="note" className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-text-primary">
          This trader hasn’t been online for over a week. Don’t send money or tokens until they reply to you.
        </div>
      )}

      {/* BUY listing: the maker is the BUYER — show their token receiving address so
          the seller-taker knows where to send tokens (applies to any payment rail). */}
      {isBuyListing && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <button onClick={() => setPaymentOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
            <h2 className="font-semibold text-text-primary">
              {isMine ? 'Your Token Receiving Address' : "Buyer's Token Receiving Address"}
            </h2>
            <svg className={`w-4 h-4 text-text-muted transition-transform ${paymentOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {paymentOpen && (
            <div className="mt-3">
              <p className="text-xs text-text-muted mb-3">
                {isMine
                  ? 'Sellers will send tokens to this address after you confirm payment.'
                  : 'Send tokens to this address after the buyer confirms payment.'}
              </p>
              {listing.settlementMethod ? (
                <p className="text-sm font-mono bg-surface border border-border rounded-lg px-3 py-2 break-all text-text-primary">
                  {listing.settlementMethod}
                </p>
              ) : (
                <p className="text-sm text-text-muted italic">No receiving address provided.</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Payment Methods — a listing can offer PKR account(s) and/or USDT method(s);
          the taker picks one rail when they trade. */}
      {(hasPkr || hasUsdt) && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <button onClick={() => setPayFromOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
            <h2 className="font-semibold text-text-primary">Payment Methods</h2>
            <svg className={`w-4 h-4 text-text-muted transition-transform ${payFromOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {payFromOpen && (
            <div className="mt-3 space-y-4">
              <p className="text-xs text-text-muted">
                {isBuyListing
                  ? (isMine ? 'How you will pay the seller. They pick one when trading.' : 'The buyer will pay you via one of these — you pick which when you trade.')
                  : (isMine ? 'How buyers can pay you. They pick one when trading.' : 'Pay the seller via one of these — you pick which when you trade.')}
              </p>

              {/* PKR rail */}
              {hasPkr && (
                <div>
                  <p className="text-xs font-semibold text-text-secondary mb-1.5">PKR</p>
                  <div className="grid grid-cols-2 gap-2">
                    {resolvedMethods.map((m) => (
                      <span key={m.id} className="flex flex-col items-start gap-0.5 min-w-0 bg-surface border border-border px-3 py-2 rounded-xl text-sm">
                        <span className="flex items-center gap-1.5 min-w-0 w-full">
                          <EntityLogo type={m.type === 'bank_transfer' ? 'bank' : 'payment_method'} slug={m.label} size="xs" className="flex-shrink-0" />
                          <span className="truncate">{m.label}</span>
                        </span>
                        {m.ref && <span className="text-[11px] text-text-muted truncate w-full">{m.ref}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* USDT — Wallet / Blockchain */}
              {usdtWallet.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-text-secondary mb-1.5">USDT · Wallet / Blockchain</p>
                  <div className="grid grid-cols-2 gap-2">
                    {usdtWallet.map((m) => (
                      <span key={m} className="flex items-center gap-1.5 min-w-0 bg-surface border border-border px-3 py-2 rounded-xl text-sm font-medium">
                        <EntityLogo {...ctmUsdtMethodLogo(m)} size="xs" className="flex-shrink-0" />
                        <span className="truncate">{ctmUsdtMethodLabel(m)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* USDT — Exchange */}
              {usdtExchange.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-text-secondary mb-1.5">USDT · Exchange</p>
                  <div className="grid grid-cols-2 gap-2">
                    {usdtExchange.map((m) => (
                      <span key={m} className="flex items-center gap-1.5 min-w-0 bg-surface border border-border px-3 py-2 rounded-xl text-sm font-medium">
                        <EntityLogo type="exchange" slug={m} size="xs" className="flex-shrink-0" />
                        <span className="truncate">{ctmUsdtMethodLabel(m)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Delivery method */}
      {listing.tokenDeliveryType && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <button onClick={() => setDeliveryOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
            <h2 className="font-semibold text-text-primary">Token Delivery Method</h2>
            <svg className={`w-4 h-4 text-text-muted transition-transform ${deliveryOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {deliveryOpen && (
            <p className="text-sm text-text-muted mt-3">
              {listing.side === 'sell'
                ? isMine
                  ? `You will send tokens to the buyer via ${DELIVERY_LABELS[listing.tokenDeliveryType] ?? listing.tokenDeliveryType}`
                  : `Seller will send tokens to you via ${DELIVERY_LABELS[listing.tokenDeliveryType] ?? listing.tokenDeliveryType}`
                : isMine
                  ? `Sellers will send tokens to your address via ${DELIVERY_LABELS[listing.tokenDeliveryType] ?? listing.tokenDeliveryType}`
                  : `Send tokens to the buyer's address via ${DELIVERY_LABELS[listing.tokenDeliveryType] ?? listing.tokenDeliveryType}`}
            </p>
          )}
        </div>
      )}

      {/* Terms */}
      {listing.terms && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <button onClick={() => setTermsOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
            <h2 className="font-semibold text-text-primary">Terms</h2>
            <svg className={`w-4 h-4 text-text-muted transition-transform ${termsOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {termsOpen && (
            <p className="text-sm text-text-muted whitespace-pre-wrap mt-3">{listing.terms}</p>
          )}
        </div>
      )}

      {/* Activity stats bar — public */}
      {activity && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <h2 className="font-semibold text-text-primary mb-3">Listing Activity</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
            <div>
              <p className="text-lg font-bold text-text-primary">{activity.bids.pendingCount}</p>
              <p className="text-xs text-text-muted">Pending Bids</p>
            </div>
            {activity.bids.pendingCount > 0 && activity.bids.minPrice && (
              <div>
                <p className="text-lg font-bold text-text-primary">
                  PKR {Number(activity.bids.minPrice).toLocaleString()}–{Number(activity.bids.maxPrice!).toLocaleString()}
                </p>
                <p className="text-xs text-text-muted">Bid Price Range</p>
              </div>
            )}
            <div>
              <p className="text-lg font-bold text-text-primary">{activity.trades.activeCount}</p>
              <p className="text-xs text-text-muted">Active Trades</p>
            </div>
            <div>
              <p className="text-lg font-bold text-text-primary">{activity.trades.completedCount}</p>
              <p className="text-xs text-text-muted">Completed</p>
            </div>
            {activity.trades.lastTradePrice && (
              <div>
                <p className="text-lg font-bold text-text-primary">PKR {Number(activity.trades.lastTradePrice).toLocaleString()}</p>
                <p className="text-xs text-text-muted">Last Trade Price</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Owner management panel — tabbed bids + trades */}
      {isMine && activity && (
        <div className="bg-surface shadow-card border border-border rounded-xl p-5">
          <div className="flex gap-1 bg-surface border border-border rounded-xl p-1 w-fit mb-4">
            {(['bids', 'trades'] as const).map((t) => (
              <button key={t} onClick={() => setActiveTab(t)}
                className={`px-5 py-1.5 rounded-lg text-sm font-semibold transition-colors ${activeTab === t ? 'bg-surface text-primary shadow-card' : 'text-text-muted hover:text-text-primary'}`}>
                {t === 'bids'
                  ? `Bids (${activity.bids.items?.length ?? activity.bids.pendingCount})`
                  : `Trades (${activity.trades.activeCount + activity.trades.completedCount})`}
              </button>
            ))}
          </div>

          {activeTab === 'bids' && (
            !activity.bids.items || activity.bids.items.length === 0
              ? <p className="text-sm text-text-muted text-center py-6">No bids yet.</p>
              : <div className="space-y-3">
                  {activity.bids.items.map((bid) => (
                    <div key={bid.id} className="flex items-start justify-between gap-3 bg-surface rounded-xl px-4 py-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-text-primary">PKR {Number(bid.pricePerUnit).toLocaleString()} / {listing.token.symbol}</p>
                        <p className="text-xs text-text-muted mt-0.5">
                          {bid.bidder.username} · {Number(bid.tokenAmount).toLocaleString()} {listing.token.symbol} · PKR {Number(bid.fiatAmount).toLocaleString()} total
                        </p>
                        {bid.message && <p className="text-xs text-text-muted italic mt-0.5">&ldquo;{bid.message}&rdquo;</p>}
                      </div>
                      <div className="flex flex-col gap-1.5 flex-shrink-0 items-end">
                        {bid.status === 'accepted_pending_buyer' ? (
                          <span className="text-xs px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-800 dark:text-amber-300 font-medium">Awaiting buyer</span>
                        ) : bid.status === 'accepted' ? (
                          <>
                            <span className="text-xs px-3 py-1.5 rounded-lg bg-green-500/15 text-green-700 dark:text-green-300 font-medium">Accepted ✓</span>
                            {bid.trade?.tradeRef && (
                              <a href={`/ctm/trade/${bid.trade.tradeRef}`} className="text-xs text-primary hover:underline">View trade →</a>
                            )}
                          </>
                        ) : (
                          <div className="flex gap-2">
                            <button onClick={() => handleAcceptBid(bid.id)} disabled={bidActionId === bid.id}
                              className="bg-green-600 text-white text-xs px-3 py-1.5 rounded-lg font-semibold hover:bg-green-700 disabled:opacity-60 transition-colors">
                              {bidActionId === bid.id ? '…' : 'Accept'}
                            </button>
                            <button onClick={() => handleRejectBid(bid.id)} disabled={bidActionId === bid.id}
                              className="border border-border text-xs px-3 py-1.5 rounded-lg font-medium hover:bg-surface disabled:opacity-60 transition-colors">
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
          )}

          {activeTab === 'trades' && (
            !activity.trades.items || activity.trades.items.length === 0
              ? <p className="text-sm text-text-muted text-center py-6">No trades yet.</p>
              : <div className="space-y-3">
                  {activity.trades.items.map((t) => (
                    <div key={t.tradeRef} className="flex items-start justify-between gap-3 bg-surface rounded-xl px-4 py-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-text-primary">
                          {Number(t.tokenAmount).toLocaleString()} {listing.token.symbol} · PKR {Number(t.fiatAmount).toLocaleString()}
                        </p>
                        <p className="text-xs text-text-muted mt-0.5">
                          {t.buyer.username} → {t.seller.username} · PKR {Number(t.pricePerUnit).toLocaleString()}/{listing.token.symbol}
                        </p>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          t.status === 'completed'  ? 'bg-green-500/15 text-green-700 dark:text-green-300' :
                          t.status === 'cancelled'  ? 'bg-surface-alt text-text-secondary' :
                          t.status === 'disputed'   ? 'bg-surface-alt text-text-secondary' :
                          'bg-blue-500/15 text-blue-700 dark:text-blue-300'
                        }`}>{t.status === 'disputed' ? 'under review' : t.status.replace(/_/g, ' ')}</span>
                        <p className="text-xs text-text-muted mt-1">
                          <a href={`/ctm/trade/${t.tradeRef}`} className="text-primary hover:underline">View →</a>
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
                className={`px-5 py-1.5 rounded-lg text-sm font-semibold transition-colors ${activeTab === t ? 'bg-surface text-primary shadow-card' : 'text-text-muted hover:text-text-primary'}`}>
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
                  {activity.bids.publicItems.map((bid) => (
                    <div key={bid.id} className="flex items-start justify-between gap-3 bg-surface rounded-xl px-4 py-3 border border-border">
                      <div className="min-w-0">
                        <p className="font-semibold text-text-primary">PKR {Number(bid.pricePerUnit).toLocaleString()} / {listing.token.symbol}</p>
                        <p className="text-xs text-text-muted mt-0.5">
                          {bid.bidder?.username
                            ? <Link href={`/profile/${bid.bidder.username}`} className="text-primary hover:underline font-medium">{bid.bidder.username}</Link>
                            : <span className="font-medium text-text-primary">Trader</span>}
                          {' · '}{Number(bid.tokenAmount).toLocaleString()} {listing.token.symbol} · PKR {Number(bid.fiatAmount).toLocaleString()} total
                        </p>
                        <p className="text-[11px] text-text-muted mt-0.5">{new Date(bid.createdAt).toLocaleString()}</p>
                      </div>
                      <div className="flex-shrink-0">
                        <span className="text-xs px-2.5 py-1 rounded-full bg-green-500/15 text-green-700 dark:text-green-300 font-medium">Accepted</span>
                      </div>
                    </div>
                  ))}
                </div>
          )}

          {activeTab === 'trades' && (
            !activity.trades.publicItems || activity.trades.publicItems.length === 0
              ? <p className="text-sm text-text-muted text-center py-6">No completed trades yet.</p>
              : <div className="space-y-3">
                  {activity.trades.publicItems.map((t) => (
                    <div key={t.tradeRef} className="flex items-start justify-between gap-3 bg-surface rounded-xl px-4 py-3 border border-border">
                      <div className="min-w-0">
                        <p className="font-semibold text-text-primary">
                          {Number(t.tokenAmount).toLocaleString()} {listing.token.symbol} · PKR {Number(t.fiatAmount).toLocaleString()}
                        </p>
                        <p className="text-xs text-text-muted mt-0.5">
                          {t.buyer.username} → {t.seller.username} · PKR {Number(t.pricePerUnit).toLocaleString()}/{listing.token.symbol}
                        </p>
                        <p className="text-[11px] text-text-muted mt-0.5">{new Date(t.createdAt).toLocaleString()}</p>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          t.status === 'completed'
                            ? 'bg-green-500/15 text-green-700 dark:text-green-300'
                            : 'bg-surface-alt text-text-secondary'
                        }`}>{t.status === 'completed' ? 'completed' : 'under review'}</span>
                      </div>
                    </div>
                  ))}
                </div>
          )}
        </div>
      )}

      {/* Complete Trade banner — ONLY while the completion window is still open.
          Once the window lapses the bid is dead: nothing renders here (the Bids
          tab keeps the record) and the Buy/Bid CTAs below come back. */}
      {!isMine && myActiveBid?.status === 'accepted_pending_buyer' &&
        new Date(myActiveBid.expiresAt).getTime() > nowTs && (
          <div className="bg-amber-500/10 border border-amber-500/40 rounded-xl p-4">
            <p className="font-semibold text-amber-900 dark:text-amber-200">Your bid was accepted!</p>
            <p className="text-sm text-amber-700 dark:text-amber-300 mt-1">
              Complete your payment details to open the trade. The window expires at{' '}
              {new Date(myActiveBid.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
            </p>
            <button
              onClick={() => { setShowConfirmBidModal(true); setConfirmPaymentMethodId(''); setConfirmBuyerFromMethodId(''); setConfirmPaymentMethodIds([]); setConfirmAcceptedBuyerMethodIds(resolvedMethods.map((m) => m.id)); setConfirmBuyerSettlementId(''); setConfirmMessage(''); setConfirmError('') }}
              className="mt-3 bg-amber-600 text-white text-sm font-semibold px-4 py-2 rounded-xl hover:bg-amber-700 transition-colors"
            >
              Complete Trade Details
            </button>
          </div>
      )}

      {!isMine && listing.underReview && (
        <div className="bg-surface-alt border border-border rounded-xl p-3 text-sm text-text-secondary">
          This user&apos;s account is under review, so trades may take longer than usual.
        </div>
      )}

      {/* CTA — also shown when an accepted bid's window has lapsed (E1): a dead
          bid must not trap the user; the backend cap still prevents double-opening. */}
      {!isMine && listing.status === 'active' && (!myActiveBid || (myActiveBid.status === 'accepted_pending_buyer' && new Date(myActiveBid.expiresAt).getTime() <= nowTs)) && (
        <div className="flex gap-3">
          <button
            onClick={() => { if (!user) { goSignIn(); return } setShowModal(true); setWizStep(1); setRail(hasPkr ? 'pkr' : 'usdt'); setPaymentMethodId(''); setBuyerFromMethodId(''); setPaymentMethodIds([]); setAcceptedBuyerMethodIds([]); setUsdtMethod(''); setUsdtKind(null); setUsdtAddress(''); setUsdtFromAddress(''); setTokenAmount(''); setError('') }}
            className={`flex-1 py-3.5 rounded-xl font-bold text-white transition-colors inline-flex items-center justify-center gap-1.5 ${listing.side === 'sell' ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700'}`}
          >
            {listing.side === 'sell' ? <ArrowDownLeft size={17} /> : <ArrowUpRight size={17} />}
            {listing.side === 'sell' ? `Buy ${listing.token.symbol}` : `Sell ${listing.token.symbol}`}
          </button>
          {/* Bidding uses the PKR payment flow — available whenever a PKR rail is offered. */}
          {hasPkr && (
            <button
              onClick={() => { if (!user) { goSignIn(); return } setShowBidModal(true); setTokenAmount(''); setBidPrice(''); setError('') }}
              className="flex-1 py-3.5 rounded-xl font-bold border-2 border-primary text-primary hover:bg-primary/5 transition-colors"
            >
              Bid
            </button>
          )}
        </div>
      )}
      {/* Pending bid notice */}
      {!isMine && myActiveBid?.status === 'pending' && (
        <div className="bg-blue-500/10 border border-blue-500/30 rounded-xl p-4 text-sm text-blue-800 dark:text-blue-300">
          You have a pending bid on this listing. Waiting for the merchant to respond.
        </div>
      )}
      {/* Accepted bid → trade notice — only while the trade still NEEDS attention
          (open or disputed). Completed/cancelled trades render nothing here: the
          Bids/Trades tabs already record them, and a stale banner must never
          follow the user around after the trade is settled. */}
      {!isMine && myActiveBid?.status === 'accepted' && myActiveBid.trade?.tradeRef && (() => {
        const ts = myActiveBid.trade.status
        if (ts === 'completed' || ts === 'cancelled') return null
        const disputed = ts === 'disputed'
        const tone = disputed
          ? 'bg-red-500/10 border-red-500/30 text-red-800 dark:text-red-300'
          : 'bg-green-500/10 border-green-500/30 text-green-800 dark:text-green-300'
        const message = disputed
          ? 'Your bid was accepted and this trade is under dispute.'
          : 'Your bid was accepted and the trade is open.'
        return (
          <div className={`border rounded-xl p-4 text-sm flex items-center justify-between gap-3 ${tone}`}>
            <span>{message}</span>
            <a href={`/ctm/trade/${myActiveBid.trade.tradeRef}`} className="font-semibold text-primary hover:underline whitespace-nowrap">{disputed ? 'View trade →' : 'Go to trade →'}</a>
          </div>
        )
      })()}

      {/* Trade modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
          <div className="bg-surface rounded-xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-lg text-text-primary">Start Trade</h3>
            {error && (
              <div className="bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/30 rounded-xl p-3 text-sm">
                {error}
                {error.toLowerCase().includes('active trade') && (
                  <a href="/ctm/my-trades" className="block mt-1.5 font-semibold underline">View your trades →</a>
                )}
              </div>
            )}

            {/* ── STEP 1 — Amount ── */}
            <WizardStepHeader
              n={1}
              title={isBuyListing ? `How many ${listing.token.symbol} to sell` : `How many ${listing.token.symbol} to buy`}
              subtitle={wizStep1Done ? `${wizTokenAmt.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${listing.token.symbol}` : 'Amount & order summary'}
              done={wizStep1Done}
              open={wizStep === 1}
              onClick={() => setWizStep(1)}
            />
            {wizStep === 1 && (
            <div className="space-y-3">
            {/* Token-quantity input */}
            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">
                {isBuyListing
                  ? `How many ${listing.token.symbol} will you send to the buyer?`
                  : `How many ${listing.token.symbol} do you want to buy?`}
              </label>
              <div className="relative">
                <input
                  type="number"
                  min={Number(listing.minOrderTokens)}
                  max={Math.min(Number(listing.maxOrderTokens), Number(listing.availableAmount))}
                  step="0.000001"
                  placeholder={`${Number(listing.minOrderTokens).toLocaleString()} – ${Number(listing.maxOrderTokens).toLocaleString()}`}
                  value={tokenAmount}
                  onChange={(e) => setTokenAmount(e.target.value)}
                  className="w-full border border-border rounded-xl pl-3 pr-16 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted text-sm">{listing.token.symbol}</span>
              </div>
              <p className="text-xs text-text-muted mt-1">
                Min {Number(listing.minOrderTokens).toLocaleString()} · Max {Number(listing.maxOrderTokens).toLocaleString()} {listing.token.symbol}
              </p>
            </div>

            {/* Order summary */}
            {(() => {
              const tokenAmt = tokenAmount ? parseFloat(tokenAmount) : 0
              const price = Number(listing.pricePerUnit)
              const totalPkr = tokenAmt * price
              return (
                <div className="bg-surface rounded-xl border border-border p-4 space-y-2 text-sm">
                  <p className="font-semibold text-text-primary mb-2">Order Summary</p>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Price per {listing.token.symbol}</span>
                    <span className="font-medium text-text-primary">PKR {price.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Token amount</span>
                    <span className="font-medium text-text-primary">{tokenAmt > 0 ? tokenAmt.toLocaleString(undefined, { maximumFractionDigits: 3 }) : '—'} {listing.token.symbol}</span>
                  </div>
                  <div className="flex justify-between gap-2 border-t border-border pt-2 font-semibold">
                    <span className="text-text-muted whitespace-nowrap">{isBuyListing ? 'Total you receive (PKR)' : 'Total payable'}</span>
                    <span className="text-text-primary whitespace-nowrap">PKR {totalPkr.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                  </div>
                  {/* USDT equivalent — always shown so someone who thinks in USDT
                      can read the value even on the PKR rail. ONE line per side:
                      "USDT 3.121" sits directly under "PKR 880" (currency-first,
                      never wrapping onto a second line). */}
                  {usdtPerToken !== null && tokenAmt > 0 && (
                    <div className="flex justify-between gap-2 text-primary font-semibold">
                      <span className="whitespace-nowrap">{isBuyListing ? 'Total you receive (USDT)' : (rail === 'usdt' ? 'In USDT' : '≈ In USDT')}</span>
                      <span className="whitespace-nowrap">USDT {(tokenAmt * usdtPerToken).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })}</span>
                    </div>
                  )}
                </div>
              )
            })()}
            <button type="button" disabled={!wizStep1Done} onClick={() => setWizStep(2)}
              className="w-full bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50">
              Continue
            </button>
            </div>
            )}

            {/* ── STEP 2 — Payment method (your side) ── */}
            <WizardStepHeader
              n={2}
              title={isBuyListing ? "How you'll receive payment" : "How you'll pay"}
              subtitle={rail === 'usdt'
                ? (usdtMethod
                  ? `${ctmUsdtMethodLabel(usdtMethod)}${(isBuyListing ? usdtAddress : usdtFromAddress).trim() ? ` · ${(isBuyListing ? usdtAddress : usdtFromAddress).trim()}` : ''}`
                  : 'Choose USDT method')
                : (isBuyListing
                  ? (paymentMethodIds.length ? `${paymentMethodIds.length} account(s)` : 'Choose account(s)')
                  : (() => {
                      const sel = modalPaymentMethods.find((m) => m.id === paymentMethodId)
                      return sel ? `${sel.label}${sel.ref ? ` · ${sel.ref}` : ''}` : "Choose seller's account"
                    })())}
              done={wizStep2Done}
              open={wizStep === 2}
              onClick={() => wizStep1Done && setWizStep(2)}
            />
            {wizStep === 2 && (
            <div className="space-y-3">

            {/* Payment rail — shown only when the listing offers both PKR and USDT.
                The taker picks how they'll pay/receive for this trade. */}
            {hasPkr && hasUsdt && (
              <div>
                <label className="block text-sm font-medium text-text-primary mb-1.5">{isBuyListing ? 'Receive payment in' : 'Pay in'}</label>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    { key: 'pkr' as const, label: 'PKR' },
                    { key: 'usdt' as const, label: 'USDT' },
                  ]).map((r) => (
                    <button type="button" key={r.key}
                      onClick={() => setRail(r.key)}
                      className={`py-2.5 rounded-xl border font-semibold text-sm transition-colors ${rail === r.key ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:border-primary/50'}`}>
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* USDT payment method — when the taker is on the USDT rail. */}
            {rail === 'usdt' && (
              <div>
                <label className="block text-sm font-medium text-text-primary mb-0.5">USDT payment method *</label>
                <p className="text-xs text-text-muted mb-2">
                  {isBuyListing
                    ? 'Choose how the buyer will pay you in USDT, then enter your receiving address / UID.'
                    : 'Choose how you will pay the seller in USDT.'}
                </p>

                {/* Group the offered methods into Wallet/Blockchain vs
                    Internal/Exchange, matching the wallet delivery-address flow.
                    The group toggle only shows groups that the listing offers. */}
                {(() => {
                  const offeredKinds = CTM_USDT_METHOD_KINDS.filter((k) => usdtOffered.some((m) => ctmUsdtMethodKind(m) === k.key))
                  const activeKind = usdtKind ?? offeredKinds[0]?.key ?? 'wallet'
                  const shown = usdtOffered.filter((m) => ctmUsdtMethodKind(m) === activeKind)
                  return (
                    <>
                      {offeredKinds.length > 1 && (
                        <div className="grid grid-cols-2 gap-2 mb-2">
                          {offeredKinds.map((k) => (
                            <button type="button" key={k.key}
                              onClick={() => {
                                setUsdtKind(k.key)
                                // Dropping a pick from the other group avoids submitting a hidden method.
                                if (usdtMethod && ctmUsdtMethodKind(usdtMethod) !== k.key) { setUsdtMethod(''); setUsdtAddress(''); setUsdtFromAddress('') }
                              }}
                              className={`px-3 py-2 rounded-lg border text-xs font-medium text-center transition-colors ${activeKind === k.key ? 'border-primary bg-primary/5 text-primary' : 'border-border bg-surface text-text-primary hover:border-primary/50'}`}>
                              {k.label}
                            </button>
                          ))}
                        </div>
                      )}
                      {/* Even 2-column grid so every method button is the same size
                          (no ragged/overflowing rows). */}
                      <div className="grid grid-cols-2 gap-2">
                        {shown.map((m) => (
                          <button type="button" key={m}
                            onClick={() => {
                              if (m !== usdtMethod) {
                                // Method changed → the own-account box must match the NEW
                                // method: auto-fill from the saved address book
                                // (network === method) or clear it.
                                const saved = savedAddresses.find((a) => a.network === m)?.address ?? ''
                                if (isBuyListing) setUsdtAddress(saved)
                                else setUsdtFromAddress(saved)
                              }
                              setUsdtMethod(m)
                            }}
                            className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-sm font-medium text-center transition-colors ${usdtMethod === m ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-text-primary'}`}>
                            <EntityLogo {...ctmUsdtMethodLogo(m)} size="xs" className="flex-shrink-0" />
                            {ctmUsdtMethodLabel(m)}
                            {usdtMethod === m && <span className="ml-0.5 text-xs">✓</span>}
                          </button>
                        ))}
                      </div>
                    </>
                  )
                })()}
                {/* SELL listing: show the maker's receive address for the chosen method */}
                {!isBuyListing && usdtMethod && usdtDestFor(usdtMethod) && (
                  <div className="mt-2">
                    <p className="text-xs text-text-muted mb-1">Send USDT ({usdtMethod}) to the seller at:</p>
                    <p className="text-xs font-mono bg-surface border border-border rounded-lg px-3 py-2 break-all text-text-primary">{usdtDestFor(usdtMethod)}</p>
                  </div>
                )}
                {/* SELL listing: the taker PAYS USDT — they must give their OWN
                    sending account for the SAME method (a Binance transfer can
                    only come from a Binance account; a BEP20 payment only from a
                    BEP20 wallet). Shown to the seller so they know exactly where
                    the payment will come from. */}
                {!isBuyListing && usdtMethod && (() => {
                  const isWalletKind = ctmUsdtMethodKind(usdtMethod) === 'wallet'
                  const matching = savedAddresses.filter((a) => a.network === usdtMethod)
                  return (
                    <div className="mt-3">
                      <label className="block text-sm font-medium text-text-primary mb-0.5">
                        Your {ctmUsdtMethodLabel(usdtMethod)} {isWalletKind ? 'sending address' : ''} (you&apos;ll send from) *
                      </label>
                      <p className="text-xs text-text-muted mb-1.5">
                        {isWalletKind
                          ? `Must be a ${usdtMethod} wallet address — the seller will expect the payment from it.`
                          : `Must be your ${ctmUsdtMethodLabel(usdtMethod)} — the seller will expect the transfer from it.`}
                      </p>
                      {matching.length > 0 ? (
                        <div className="mb-1.5">
                          <p className="text-xs text-text-muted mb-1">Your saved {ctmUsdtMethodLabel(usdtMethod)} — tap to select:</p>
                          <div className="flex flex-wrap gap-2">
                            {matching.map((a) => (
                              <button key={a.id} type="button" onClick={() => setUsdtFromAddress(a.address)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${usdtFromAddress === a.address ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:border-primary/50'}`}>
                                {a.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-text-muted bg-yellow-500/10 border border-yellow-500/30 rounded-lg px-3 py-2 mb-1.5">
                          No saved {ctmUsdtMethodLabel(usdtMethod)} on file — enter it below and save it for one-tap reuse next time.
                        </p>
                      )}
                      <input
                        type="text"
                        placeholder={ctmUsdtMethod(usdtMethod)?.placeholder ?? `Your ${usdtMethod} account / UID`}
                        value={usdtFromAddress}
                        onChange={(e) => setUsdtFromAddress(e.target.value)}
                        className="w-full border border-border rounded-xl px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
                      />
                      <SaveAddressInline
                        address={usdtFromAddress}
                        coin="USDT"
                        network={usdtMethod}
                        noun={ctmUsdtMethodLabel(usdtMethod)}
                        saved={savedAddresses}
                        onSaved={(a) => setSavedAddresses((prev) => [a, ...prev])}
                      />
                    </div>
                  )
                })()}
                {/* BUY listing: taker (seller) enters their own USDT receiving address —
                    for the SAME method the buyer pays with, with tap-fill from the
                    saved address book (network === method). */}
                {isBuyListing && usdtMethod && (() => {
                  const matching = savedAddresses.filter((a) => a.network === usdtMethod)
                  return (
                    <div className="mt-2">
                      {matching.length > 0 ? (
                        <div className="mb-1.5">
                          <p className="text-xs text-text-muted mb-1">Your saved {ctmUsdtMethodLabel(usdtMethod)} — tap to select:</p>
                          <div className="flex flex-wrap gap-2">
                            {matching.map((a) => (
                              <button key={a.id} type="button" onClick={() => setUsdtAddress(a.address)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${usdtAddress === a.address ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:border-primary/50'}`}>
                                {a.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-text-muted bg-yellow-500/10 border border-yellow-500/30 rounded-lg px-3 py-2 mb-1.5">
                          No saved {ctmUsdtMethodLabel(usdtMethod)} on file — enter it below and save it for one-tap reuse next time.
                        </p>
                      )}
                      <input
                        type="text"
                        // Use the method's own placeholder so an exchange rail asks for a
                        // UID (e.g. "Your Gate.io UID") and only a wallet rail asks for an
                        // address — an exchange transfer is UID-based, never an address.
                        placeholder={ctmUsdtMethod(usdtMethod)?.placeholder ?? `Your ${usdtMethod} receiving UID`}
                        value={usdtAddress}
                        onChange={(e) => setUsdtAddress(e.target.value)}
                        className="w-full border border-border rounded-xl px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
                      />
                      <SaveAddressInline
                        address={usdtAddress}
                        coin="USDT"
                        network={usdtMethod}
                        noun={ctmUsdtMethodLabel(usdtMethod)}
                        saved={savedAddresses}
                        onSaved={(a) => setSavedAddresses((prev) => [a, ...prev])}
                      />
                    </div>
                  )
                })()}
              </div>
            )}

            {/* Payment method selection (PKR) */}
            {rail === 'pkr' && (
            <div>
              <label className="block text-sm font-medium text-text-primary mb-0.5">
                {isBuyListing
                  ? 'Choose where you want to receive payment for this trade'
                  : "Select the seller's payment account you'll send payment to"}
              </label>
              {isBuyListing && (
                <p className="text-xs text-text-muted mb-2">Select all accounts you&apos;re happy to receive payment to — buyer will choose one.</p>
              )}
              {isBuyListing && myMethods.length === 0 && (
                <p className="text-xs text-text-muted bg-yellow-500/10 border border-yellow-500/30 rounded-lg px-3 py-2">
                  No saved payment accounts found. <a href="/wallet#payment-methods" className="text-primary underline">Add one →</a>
                </p>
              )}
              {/* SELL flow is single-select → dropdown when the seller has >2 saved
                  accounts. BUY flow is multi-select ("all accounts you'll accept"),
                  which stays as chips since a dropdown can't express "pick several". */}
              {isBuyListing ? (
                <div className="flex flex-wrap gap-2 items-start">
                  {modalPaymentMethods.map((m) => {
                    const isSelected = paymentMethodIds.includes(m.id)
                    return (
                      <button
                        type="button"
                        key={m.id}
                        onClick={() => setPaymentMethodIds((prev) => prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id])}
                        className={`inline-flex flex-col items-start gap-0.5 px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors ${isSelected ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-text-primary'}`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <EntityLogo type={m.type === 'bank_transfer' ? 'bank' : 'payment_method'} slug={m.label} size="xs" className="flex-shrink-0" />
                          {m.label}
                          {isSelected && <span className="ml-0.5 text-xs">✓</span>}
                        </span>
                        {/* A7: show the account's own number/UID so the taker recognises it's THEIRS. */}
                        {m.ref && <span className="text-[11px] font-normal text-text-muted">{m.ref}</span>}
                      </button>
                    )
                  })}
                  {/* A5: quick add — opens the payment-methods page in a new tab. */}
                  <AddPaymentMethodLink href="/wallet#payment-methods" label="Add account" />
                </div>
              ) : (
                <MethodSelect
                  options={modalPaymentMethods.map((m) => ({ id: m.id, label: m.label, ...(m.ref ? { sublabel: m.ref } : {}), logo: { type: m.type === 'bank_transfer' ? 'bank' : 'payment_method', slug: m.label } }))}
                  value={paymentMethodId}
                  onChange={setPaymentMethodId}
                  placeholder="Select the seller's payment account…"
                />
              )}
            </div>
            )}
            <button type="button" disabled={!wizStep2Done} onClick={() => setWizStep(3)}
              className="w-full bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50">
              Continue
            </button>
            </div>
            )}

            {/* ── STEP 3 (SELL + PKR) — YOUR pay-from account, its own step ── */}
            {sellPkrRail && (() => {
              const picked = myMethods.find((m) => m.id === buyerFromMethodId)
              const logo = picked ? { type: (picked.type === 'bank_transfer' ? 'bank' : 'payment_method') as 'bank' | 'payment_method', slug: picked.label } : undefined
              return (
                <>
                  <WizardStepHeader
                    n={3}
                    title="Your payment account"
                    subtitle={picked ? `${picked.label}${picked.ref ? ` · ${picked.ref}` : ''}` : "Account you'll pay from"}
                    {...(logo ? { subtitleLogo: logo } : {})}
                    done={wizPayFromDone && (wizStep > 3 || !!buyerFromMethodId)}
                    open={wizStep === 3}
                    onClick={() => wizStep1Done && wizStep2Done && setWizStep(3)}
                  />
                  {wizStep === 3 && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-sm font-medium text-text-primary mb-0.5">
                        Your payment account (you&apos;ll pay from)
                      </label>
                      <p className="text-xs text-text-muted mb-2">
                        Select which of your accounts you&apos;ll send payment from — this lets the seller know where to expect it.
                      </p>
                      {myMethods.length === 0 && (
                        <p className="text-xs text-text-muted bg-yellow-500/10 border border-yellow-500/30 rounded-lg px-3 py-2 mb-2">
                          No saved payment accounts found. Add one so the seller knows where your payment comes from.
                        </p>
                      )}
                      {/* Each option carries its own number/IBAN inline (same box,
                          number under the name) so the taker instantly recognises
                          which of THEIR accounts it is. */}
                      <MethodSelect
                        options={myMethods.map((m) => ({
                          id: m.id,
                          label: m.label,
                          ...(m.ref ? { sublabel: m.ref } : {}),
                          logo: { type: m.type === 'bank_transfer' ? 'bank' : 'payment_method', slug: m.label },
                        }))}
                        value={buyerFromMethodId}
                        onChange={setBuyerFromMethodId}
                        placeholder="Select the account you'll pay from…"
                      />
                      <div className="mt-2"><AddPaymentMethodLink href="/wallet#payment-methods" label="Add account" /></div>
                    </div>
                    <button type="button" disabled={!wizPayFromDone} onClick={() => setWizStep(4)}
                      className="w-full bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50">
                      Continue
                    </button>
                  </div>
                  )}
                </>
              )
            })()}

            {/* ── LAST STEP — buyer's receiving address (SELL) / accepted accounts (BUY) ── */}
            <WizardStepHeader
              n={wizLastStep}
              title={isBuyListing ? "Accounts you'll accept from the buyer" : `Your ${listing.token.symbol} receiving address`}
              subtitle={wizFinalDone ? 'Ready to start' : (isBuyListing ? 'Pick accepted account(s)' : 'Where the seller sends your tokens')}
              done={wizFinalDone}
              open={wizStep === wizLastStep}
              onClick={() => wizStep1Done && wizStep2Done && wizPayFromDone && setWizStep(wizLastStep)}
            />
            {wizStep === wizLastStep && (
            <div className="space-y-3">

            {/* BUY + USDT rail has no extra field here — confirm and start. */}
            {isBuyListing && rail === 'usdt' && (
              <p className="text-sm text-text-muted bg-surface border border-border rounded-xl px-3 py-2.5">
                Your USDT receiving details are set. Review the summary above, then start the trade.
              </p>
            )}

            {/* BUY listing: show the buyer's declared pay-from accounts so the seller
                can pick which one(s) they'll accept payment from. */}
            {rail === 'pkr' && isBuyListing && resolvedMethods.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-text-primary mb-0.5">
                  Which of the buyer&apos;s accounts will you accept payment from?
                </label>
                <p className="text-xs text-text-muted mb-2">Select one or more — the buyer will only be able to pay you from an account you accept.</p>
                <div className="flex flex-wrap gap-2">
                  {resolvedMethods.map((m) => {
                    const sel = acceptedBuyerMethodIds.includes(m.id)
                    return (
                      <button type="button" key={m.id}
                        onClick={() => setAcceptedBuyerMethodIds((prev) => prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id])}
                        className={`inline-flex flex-col items-start gap-0.5 px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors ${sel ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-text-primary'}`}>
                        <span className="inline-flex items-center gap-1.5">
                          <EntityLogo type={m.type === 'bank_transfer' ? 'bank' : 'payment_method'} slug={m.label} size="xs" className="flex-shrink-0" />
                          {m.label}
                          {sel && <span className="ml-0.5 text-xs">✓</span>}
                        </span>
                        {/* The buyer's account number inside the SAME chip so the seller
                            knows exactly which account payment will come from. */}
                        {m.ref && <span className="text-[11px] font-normal text-text-muted">{m.ref}</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Buyer's token receiving address — only for SELL listings (buyer receives tokens) */}
            {!isBuyListing && (
              <div>
                <label className="block text-sm font-medium text-text-primary mb-1.5">
                  {buyerAddressLabel(listing.tokenDeliveryType, listing.token.name)}
                </label>
                {(() => {
                  const matching = savedAddresses.filter((a) => a.network === 'CTM' && a.coin === listing.token.symbol)
                  if (matching.length === 0) return null
                  return (
                    <div className="mb-2">
                      <p className="text-xs text-text-muted mb-1.5">Your saved {listing.token.symbol} addresses — tap to fill:</p>
                      <div className="flex flex-wrap gap-2">
                        {matching.map((a) => (
                          <button key={a.id} type="button" onClick={() => setBuyerSettlementId(a.address)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${buyerSettlementId === a.address ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:border-primary/50'}`}>
                            {a.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })()}
                <input
                  type={listing.tokenDeliveryType === 'email' ? 'email' : 'text'}
                  placeholder={buyerAddressPlaceholder(listing.tokenDeliveryType, listing.token.symbol, listing.token.addressExample)}
                  value={buyerSettlementId}
                  onChange={(e) => setBuyerSettlementId(e.target.value)}
                  className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <SaveAddressInline address={buyerSettlementId} coin={listing.token.symbol} saved={savedAddresses} onSaved={(a) => setSavedAddresses((prev) => [a, ...prev])} />
                <p className="mt-1 text-xs text-text-muted">The seller will send tokens here after your payment is confirmed.{savedAddresses.some((a) => a.network === 'CTM' && a.coin === listing.token.symbol) ? '' : ' Save it above to reuse it next time.'}</p>
              </div>
            )}

            {/* Transfer instructions */}
            {listing.settlementNote && (
              <div className="bg-surface rounded-xl p-3 text-sm">
                <p className="font-medium text-text-primary mb-1">Instructions from merchant:</p>
                <p className="text-text-muted">{listing.settlementNote}</p>
              </div>
            )}
            </div>
            )}

            <div className="flex gap-3">
              <button onClick={() => setShowModal(false)} className="flex-1 border border-border py-2.5 rounded-xl text-sm font-medium text-text-primary hover:bg-surface transition-colors">Cancel</button>
              <button onClick={handleStartTrade} disabled={submitting || !wizStep1Done || !wizStep2Done || !wizPayFromDone || !wizFinalDone} className="flex-1 bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-60">
                {submitting ? 'Starting…' : 'Start Trade'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bid modal */}
      {showBidModal && listing && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
          <div className="bg-surface rounded-xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div>
              <h3 className="font-bold text-lg text-text-primary">Place a Bid</h3>
              <p className="text-xs text-text-muted mt-0.5">Offer your own price. The merchant has 30 minutes to accept or reject.</p>
            </div>
            {error && (
              <div className="bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/30 rounded-xl p-3 text-sm">
                {error}
                {error.toLowerCase().includes('active trade') && (
                  <a href="/ctm/my-trades" className="block mt-1.5 font-semibold underline">View your trades →</a>
                )}
              </div>
            )}

            {/* Bid price */}
            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">
                Your bid price per {listing.token.symbol} (PKR)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted text-sm">PKR</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  placeholder={`Listed at ${Number(listing.pricePerUnit).toLocaleString()}`}
                  value={bidPrice}
                  onChange={(e) => setBidPrice(e.target.value)}
                  className="w-full border border-border rounded-xl pl-12 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <p className="text-xs text-text-muted mt-1">Listed price: PKR {Number(listing.pricePerUnit).toLocaleString()}</p>
            </div>

            {/* Token amount */}
            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">
                {isBuyListing
                  ? `How many ${listing.token.symbol} will you send?`
                  : `How many ${listing.token.symbol} do you want?`}
              </label>
              <div className="relative">
                <input
                  type="number"
                  min={Number(listing.minOrderTokens)}
                  max={Math.min(Number(listing.maxOrderTokens), Number(listing.availableAmount))}
                  step="0.000001"
                  placeholder={`${Number(listing.minOrderTokens).toLocaleString()} – ${Number(listing.maxOrderTokens).toLocaleString()}`}
                  value={tokenAmount}
                  onChange={(e) => setTokenAmount(e.target.value)}
                  className="w-full border border-border rounded-xl pl-3 pr-16 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted text-sm">{listing.token.symbol}</span>
              </div>
            </div>

            {/* Bid summary */}
            {bidPrice && tokenAmount && (() => {
              const price = parseFloat(bidPrice)
              const amount = parseFloat(tokenAmount)
              const total = price * amount
              return (
                <div className="bg-surface rounded-xl border border-border p-4 space-y-2 text-sm">
                  <p className="font-semibold text-text-primary mb-2">Bid Summary</p>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Your bid price</span>
                    <span className="font-medium text-text-primary">PKR {price.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-text-muted">Token amount</span>
                    <span className="font-medium text-text-primary">{amount.toLocaleString(undefined, { maximumFractionDigits: 3 })} {listing.token.symbol}</span>
                  </div>
                  <div className="flex justify-between gap-2 border-t border-border pt-2 font-semibold">
                    <span className="text-text-muted whitespace-nowrap">{isBuyListing ? 'Total you receive (PKR)' : 'Total payable'}</span>
                    <span className="text-text-primary whitespace-nowrap">PKR {total.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                  </div>
                  {/* USDT equivalent (reference, from the platform USDT rate) — one
                      line, "USDT x.xxx" aligned under "PKR x,xxx". */}
                  {usdtPerToken !== null && amount > 0 && (
                    <div className="flex justify-between gap-2 text-primary font-semibold">
                      <span className="whitespace-nowrap">{isBuyListing ? 'Total you receive (USDT)' : '≈ In USDT'}</span>
                      <span className="whitespace-nowrap">USDT {(amount * usdtPerToken).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })}</span>
                    </div>
                  )}
                </div>
              )
            })()}

            <p className="text-xs text-text-muted bg-blue-500/10 border border-blue-100 rounded-xl px-3 py-2">
              Payment details and your wallet address will be collected after the merchant accepts your bid.
            </p>

            <div className="flex gap-3">
              <button onClick={() => setShowBidModal(false)} className="flex-1 border border-border py-2.5 rounded-xl text-sm font-medium text-text-primary hover:bg-surface transition-colors">Cancel</button>
              <button onClick={handlePlaceBid} disabled={submitting} className="flex-1 bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-60">
                {submitting ? 'Placing…' : 'Place Bid'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Complete Bid Details modal — shown after merchant accepts bid. Once the
          confirm window lapses (even while this modal is open) the whole form is
          sealed and replaced by a dead-end "expired" state — no payment details
          can be submitted against an expired bid. */}
      {showConfirmBidModal && listing && myActiveBid && (
        new Date(myActiveBid.expiresAt).getTime() <= nowTs ? (
          <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
            <div className="bg-surface rounded-xl w-full max-w-md p-6 space-y-4">
              <div>
                <h3 className="font-bold text-lg text-text-primary">Trade window expired</h3>
                <p className="text-sm text-text-muted mt-1">
                  Your bid was accepted, but the window to complete the payment details has passed.
                  This bid has expired and no further action is possible. Place a new bid if you still want to trade.
                </p>
              </div>
              <button onClick={() => setShowConfirmBidModal(false)} className="w-full bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors">
                Close
              </button>
            </div>
          </div>
        ) : (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50 p-4">
          <div className="bg-surface rounded-xl w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div>
              <h3 className="font-bold text-lg text-text-primary">Complete Trade Details</h3>
              <p className="text-xs text-text-muted mt-0.5">Your bid was accepted. Provide payment details to open the trade.</p>
            </div>

            {/* Bid recap */}
            <div className="bg-surface rounded-xl border border-border p-4 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-text-muted">Bid price</span>
                <span className="font-medium text-text-primary">PKR {Number(myActiveBid.pricePerUnit).toLocaleString()}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Amount</span>
                <span className="font-medium text-text-primary">{Number(myActiveBid.tokenAmount).toLocaleString()} {listing.token.symbol}</span>
              </div>
              <div className="flex justify-between border-t border-border pt-1 font-semibold">
                <span className="text-text-muted">{isBuyListing ? 'Total you receive' : 'Total payable'}</span>
                <span className="text-text-primary">PKR {Number(myActiveBid.fiatAmount).toLocaleString()}</span>
              </div>
            </div>

            {confirmError && (
              <div className="bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/30 rounded-xl p-3 text-sm">
                {confirmError}
                {confirmError.toLowerCase().includes('active trade') && (
                  <a href="/ctm/my-trades" className="block mt-1.5 font-semibold underline">View your trades →</a>
                )}
              </div>
            )}

            {/* Payment method selection */}
            <div>
              <label className="block text-sm font-medium text-text-primary mb-0.5">
                {isBuyListing ? 'Choose where you want to receive payment' : "Select the seller's payment account you'll send to"}
              </label>
              {isBuyListing && myMethods.length === 0 && (
                <p className="text-xs text-text-muted bg-yellow-500/10 border border-yellow-500/30 rounded-lg px-3 py-2">
                  No saved payment accounts. <a href="/wallet#payment-methods" className="text-primary underline">Add one →</a>
                </p>
              )}
              <div className="flex flex-wrap gap-2 mt-1.5">
                {modalPaymentMethods.map((m) => {
                  const isSelected = isBuyListing ? confirmPaymentMethodIds.includes(m.id) : confirmPaymentMethodId === m.id
                  return (
                    <button type="button" key={m.id}
                      onClick={() => {
                        if (isBuyListing) {
                          setConfirmPaymentMethodIds((prev) => prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id])
                        } else {
                          setConfirmPaymentMethodId(m.id)
                        }
                      }}
                      className={`inline-flex flex-col items-start gap-0.5 px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors ${isSelected ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-text-primary'}`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <EntityLogo type={m.type === 'bank_transfer' ? 'bank' : 'payment_method'} slug={m.label} size="xs" className="flex-shrink-0" />
                        {m.label}
                        {isSelected && <span className="ml-0.5 text-xs">✓</span>}
                      </span>
                      {/* The account's own number/UID inside the SAME chip so the
                          taker recognises which account it is. */}
                      {m.ref && <span className="text-[11px] font-normal text-text-muted">{m.ref}</span>}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* BUY listing: seller picks which of the buyer's pay-from accounts to accept */}
            {isBuyListing && resolvedMethods.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-text-primary mb-0.5">
                  Which of the buyer&apos;s accounts will you accept payment from?
                </label>
                <p className="text-xs text-text-muted mb-2">Select one or more — the buyer will only be able to pay you from an account you accept.</p>
                <div className="flex flex-wrap gap-2">
                  {resolvedMethods.map((m) => {
                    const sel = confirmAcceptedBuyerMethodIds.includes(m.id)
                    return (
                      <button type="button" key={m.id}
                        onClick={() => setConfirmAcceptedBuyerMethodIds((prev) => prev.includes(m.id) ? prev.filter((x) => x !== m.id) : [...prev, m.id])}
                        className={`inline-flex flex-col items-start gap-0.5 px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors ${sel ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-text-primary'}`}>
                        <span className="inline-flex items-center gap-1.5">
                          <EntityLogo type={m.type === 'bank_transfer' ? 'bank' : 'payment_method'} slug={m.label} size="xs" className="flex-shrink-0" />
                          {m.label}
                          {sel && <span className="ml-0.5 text-xs">✓</span>}
                        </span>
                        {m.ref && <span className="text-[11px] font-normal text-text-muted">{m.ref}</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* SELL listing: buyer's "pay from" account */}
            {!isBuyListing && myMethods.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-text-primary mb-1.5">Your payment account (you&apos;ll pay from)</label>
                <div className="flex flex-wrap gap-2">
                  {myMethods.map((m) => (
                    <button type="button" key={m.id}
                      onClick={() => setConfirmBuyerFromMethodId(prev => prev === m.id ? '' : m.id)}
                      className={`inline-flex flex-col items-start gap-0.5 px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors ${confirmBuyerFromMethodId === m.id ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-text-primary'}`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <EntityLogo type={m.type === 'bank_transfer' ? 'bank' : 'payment_method'} slug={m.label} size="xs" className="flex-shrink-0" />
                        {m.label}
                        {confirmBuyerFromMethodId === m.id && <span className="ml-0.5 text-xs">✓</span>}
                      </span>
                      {m.ref && <span className="text-[11px] font-normal text-text-muted">{m.ref}</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* SELL listing: token receiving address */}
            {!isBuyListing && (
              <div>
                <label className="block text-sm font-medium text-text-primary mb-1.5">
                  {buyerAddressLabel(listing.tokenDeliveryType, listing.token.name)}
                </label>
                {(() => {
                  const matching = savedAddresses.filter((a) => a.network === 'CTM' && a.coin === listing.token.symbol)
                  if (matching.length === 0) return null
                  return (
                    <div className="mb-2">
                      <p className="text-xs text-text-muted mb-1.5">Your saved {listing.token.symbol} addresses — tap to fill:</p>
                      <div className="flex flex-wrap gap-2">
                        {matching.map((a) => (
                          <button key={a.id} type="button" onClick={() => setConfirmBuyerSettlementId(a.address)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors ${confirmBuyerSettlementId === a.address ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:border-primary/50'}`}>
                            {a.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })()}
                <input
                  type={listing.tokenDeliveryType === 'email' ? 'email' : 'text'}
                  placeholder={buyerAddressPlaceholder(listing.tokenDeliveryType, listing.token.symbol, listing.token.addressExample)}
                  value={confirmBuyerSettlementId}
                  onChange={(e) => setConfirmBuyerSettlementId(e.target.value)}
                  className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <SaveAddressInline address={confirmBuyerSettlementId} coin={listing.token.symbol} saved={savedAddresses} onSaved={(a) => setSavedAddresses((prev) => [a, ...prev])} />
              </div>
            )}

            {/* Optional message */}
            <div>
              <label className="block text-sm font-medium text-text-primary mb-1.5">Message to merchant (optional)</label>
              <textarea
                placeholder="e.g. I can transact within 20 minutes"
                value={confirmMessage}
                onChange={(e) => setConfirmMessage(e.target.value)}
                maxLength={300}
                rows={2}
                className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none"
              />
            </div>

            <div className="flex gap-3">
              <button onClick={() => setShowConfirmBidModal(false)} className="flex-1 border border-border py-2.5 rounded-xl text-sm font-medium text-text-primary hover:bg-surface transition-colors">Cancel</button>
              <button onClick={handleConfirmBidDetails} disabled={confirmSubmitting} className="flex-1 bg-primary text-white py-2.5 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors disabled:opacity-60">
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
