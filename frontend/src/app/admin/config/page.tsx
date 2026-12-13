'use client'
import { useState, useCallback, useEffect, useRef } from 'react'
import { adminApi } from '@/lib/api'
import { useAdminLogoUpload } from '@/hooks/useAdminLogoUpload'
import { useAuthStore } from '@/store/auth.store'
import { useRouter } from 'next/navigation'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/Button'
import { TimezoneSelect } from '@/components/ui/TimezoneSelect'
import { fmtDateTime } from '@/lib/fmt'
import { Badge } from '@/components/ui/Badge'
import { Section } from '@/components/ui/Section'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'
import { FieldGrid } from '@/components/ui/SettingRow'

type ConfigRow = { id: string; key: string; value: string; updatedAt: string }

// ── Pakistani banks list ──────────────────────────────────────────────────────
const PK_BANKS = [
  'HBL — Habib Bank Limited',
  'MCB — Muslim Commercial Bank',
  'UBL — United Bank Limited',
  'Allied Bank',
  'Bank Alfalah',
  'Meezan Bank (Islamic)',
  'National Bank of Pakistan (NBP)',
  'Standard Chartered Pakistan',
  'Askari Bank',
  'Faysal Bank',
  'JS Bank',
  'Bank of Punjab',
  'Silk Bank',
  'Soneri Bank',
  'Summit Bank',
  'Other',
]

// Open gas orders a user may hold at once, per trader rank. Fallbacks mirror the backend
// defaults in rankPerks.service.ts (DEFAULT_GAS_OPEN_ORDERS).
const GAS_LIMIT_RANKS = [
  { badge: 'new', label: 'Bronze', fallback: 3 },
  { badge: 'active', label: 'Silver', fallback: 4 },
  { badge: 'trusted', label: 'Gold', fallback: 4 },
  { badge: 'top', label: 'Diamond', fallback: 5 },
  { badge: 'elite', label: 'Elite', fallback: 5 },
] as const
const gasLimitKey = (badge: string) => `rank_gas_open_orders_${badge}`

// ── Keys handled by structured panels (hidden from raw table) ─────────────────
const STRUCTURED_KEYS = new Set([
  ...GAS_LIMIT_RANKS.map((r) => gasLimitKey(r.badge)),
  'gas_pkr_jazzcash_name', 'gas_pkr_jazzcash_number', 'gas_pkr_jazzcash_logo',
  'gas_pkr_easypaisa_name', 'gas_pkr_easypaisa_number', 'gas_pkr_easypaisa_logo',
  'gas_pkr_nayapay_name', 'gas_pkr_nayapay_number', 'gas_pkr_nayapay_logo',
  'gas_pkr_sadapay_name', 'gas_pkr_sadapay_number', 'gas_pkr_sadapay_logo',
  'gas_pkr_bank_name', 'gas_pkr_bank_account_name', 'gas_pkr_bank_iban',
  'gas_pkr_bank_account_number', 'gas_pkr_bank_logo',
  'gas_usdt_bep20_address', 'gas_usdt_aptos_address',
  'gas_bep20_logo_url', 'gas_aptos_logo_url',
  'gas_pkr_jazzcash_enabled', 'gas_pkr_easypaisa_enabled', 'gas_pkr_nayapay_enabled', 'gas_pkr_sadapay_enabled', 'gas_pkr_bank_enabled',
  'gas_usdt_bep20_enabled', 'gas_usdt_aptos_enabled',
  'home_offers_mode', 'home_pinned_ad_ids',
  'noncustodial_p2p_enabled', 'noncustodial_max_order_usdt_l1', 'noncustodial_max_order_usdt_l2',
  'noncustodial_l1_max_ads', 'noncustodial_l1_max_ads_ctm',
  'maker_bond_enabled', 'maker_bond_ratio_pct', 'maker_bond_min_usdt',
  'gas_promo_enabled', 'gas_referral_enabled', 'gas_giveaway_enabled', 'gas_free_grant_enabled', 'gas_free_code_enabled', 'promo_giveaway_enabled',
  'usdt_price_margin_pct', 'ctm_price_margin_pct',
  'usdt_bid_margin_pct', 'ctm_bid_margin_pct',
  'max_concurrent_trades', 'max_concurrent_trades_with_dispute', 'trade_limit_bypass_user_ids',
  // New / beta feature flags (see "New & Beta Features" panel)
  'ctm_usdt_payment_enabled', 'messaging_inbox_enabled', 'admin_email_notifs_enabled',
  'taker_first_settlement_enabled', 'nokyc_taker_enabled',
  'nokyc_max_per_trade_pkr', 'nokyc_max_daily_pkr', 'nokyc_rolling_ceiling_pkr', 'nokyc_max_open_trades',
  'trade_proof_reject_enabled', 'trade_proof_reject_max', 'trade_buyer_cancel_after_pay_minutes',
  'channels_enabled', 'channels_max_per_user', 'channels_max_members', 'voice_messages_enabled',
  // Hours & level-2 affiliates (see "Hours & Level-2 Affiliates" panel)
  'active_hours_enabled', 'platform_timezone',
  'manual_verify_offline_enabled', 'manual_verify_offline_start', 'manual_verify_offline_end', 'manual_verify_offline_message',
  'gas_referral_l2_enabled', 'gas_referral_l2_pct',
  'share_reward_enabled', 'share_reward_test_emails', 'share_reward_min_pct', 'share_reward_max_pct', 'share_reward_x_handle', 'share_reward_window_hours', 'gas_manual_payment_window_minutes', 'gas_manual_review_window_hours', 'airdrop_test_emails',
  // Media retention (see "Media Retention & Storage" panel)
  'media_retention_enabled', 'media_retention_days', 'media_retention_last_run',
])

const SENSITIVE_PATTERNS = ['private_key', 'secret', 'password', 'token', 'api_key']
function isSensitive(key: string) { return SENSITIVE_PATTERNS.some((p) => key.toLowerCase().includes(p)) }
function maskValue(v: string) { return v.length <= 6 ? '••••••' : v.slice(0, 3) + '•'.repeat(Math.min(v.length - 6, 16)) + v.slice(-3) }

function isNonDirectImageUrl(url: string): boolean {
  if (!url) return false
  try {
    const u = new URL(url)
    const blocked = ['drive.google.com', 'share.google.com', 'docs.google.com']
    if (blocked.some((h) => u.hostname === h || u.hostname.endsWith('.' + h))) return true
    const exts = ['.png', '.jpg', '.jpeg', '.svg', '.webp', '.gif']
    const trusted = ['res.cloudinary.com', 'githubusercontent.com', 'cryptologos.cc', 'icons8.com']
    return !exts.some((e) => u.pathname.toLowerCase().endsWith(e)) && !trusted.some((h) => u.hostname.includes(h))
  } catch { return false }
}

// ── Shared logo upload field (same as Gas Chains) ─────────────────────────────
function LogoUploadField({ logoUrl, onLogoUrlChange }: { logoUrl: string; onLogoUrlChange: (url: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const { upload, uploading, error: uploadError } = useAdminLogoUpload()
  const [imgError, setImgError] = useState(false)
  const urlWarn = isNonDirectImageUrl(logoUrl)

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setImgError(false)
    try { const url = await upload(file); onLogoUrlChange(url) } catch { /* error shown via uploadError */ }
    e.target.value = ''
  }

  return (
    <div className="space-y-2">
      <label className="text-xs font-medium text-text-muted block">Logo</label>

      {logoUrl && !imgError && (
        <div className="flex items-center gap-3 p-2 bg-surface rounded-lg border border-border">
          <img loading="lazy" decoding="async" src={logoUrl} alt="Logo preview" className="w-10 h-10 rounded-full object-contain border border-border" onError={() => setImgError(true)} />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-text-muted truncate">{logoUrl}</p>
          </div>
          <button type="button" onClick={() => { onLogoUrlChange(''); setImgError(false) }} className="text-danger text-xs hover:underline flex-shrink-0">Remove</button>
        </div>
      )}
      {logoUrl && imgError && (
        <div className="flex items-center gap-2 px-3 py-2 bg-danger/10 border border-danger/20 rounded-lg text-danger text-xs">
          <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          Image failed to load — URL may be broken or blocked by CORS.
        </div>
      )}
      {uploadError && <p className="text-xs text-danger">{uploadError}</p>}

      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={handleFile} />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        disabled={uploading}
        className="w-full py-2 border-2 border-dashed border-border rounded-lg text-sm text-text-muted hover:border-primary hover:text-primary transition-colors disabled:opacity-50"
      >
        {uploading ? 'Uploading...' : logoUrl ? 'Replace with upload (PNG/JPG/SVG/WebP · max 2MB)' : 'Upload logo (PNG/JPG/SVG/WebP · max 2MB)'}
      </button>

      <div>
        <label className="text-xs font-medium text-text-muted block mb-1">Or paste direct image URL</label>
        <input
          type="url"
          placeholder="https://example.com/logo.png"
          value={logoUrl}
          onChange={(e) => { onLogoUrlChange(e.target.value); setImgError(false) }}
          className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        />
        {urlWarn && <p className="text-xs text-warning mt-1">Warning: this URL does not look like a direct image link. Use a CDN URL or upload the file instead.</p>}
      </div>
    </div>
  )
}

// ── Accordion wrapper ─────────────────────────────────────────────────────────
function Accordion({ title, subtitle, open, onToggle, children, badge, hint }: {
  title: string; subtitle?: string; open: boolean; onToggle: () => void
  children: React.ReactNode; badge?: React.ReactNode; hint?: React.ReactNode
}) {
  return (
    <Section title={title} summary={subtitle} badge={badge} hint={hint} open={open} onToggle={onToggle}>
      {children}
    </Section>
  )
}

// ── Sub-section header ────────────────────────────────────────────────────────
function SubSection({ label }: { label: string }) {
  return <p className="text-xs font-semibold text-text-muted uppercase tracking-wider px-1 pt-2">{label}</p>
}

// ── Field row ─────────────────────────────────────────────────────────────────
// Label (+ ? icon for the explanation) above its control, so several small inputs
// can sit side by side in a FieldGrid.
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    // flex column + mt-auto: in a grid row, inputs line up even when one label wraps.
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="text-sm font-medium text-text-primary">
        {label}
        {hint && <Hint className="ml-1.5" title={label}>{hint}</Hint>}
      </p>
      <div className="mt-auto">{children}</div>
    </div>
  )
}

const inputCls = 'w-full px-3 py-2 border border-border rounded-lg text-sm text-text-primary bg-surface focus:outline-none focus:ring-2 focus:ring-primary placeholder:text-text-muted'
const selectCls = inputCls + ' cursor-pointer'

function MethodBadge({ configured }: { configured: boolean }) {
  return configured
    ? <Badge variant="success" size="sm">Configured</Badge>
    : <Badge variant="outline" size="sm">Not set</Badge>
}

// ── Provider card wrapper ─────────────────────────────────────────────────────
function ProviderCard({ icon, label, configured, visibility, children }: {
  icon: React.ReactNode; label: string; configured: boolean
  /** Show/hide switch: hidden methods disappear from the gas checkout but keep their saved details. */
  visibility?: { visible: boolean; busy: boolean; onToggle: () => void }
  children: React.ReactNode
}) {
  return (
    <div className={`rounded-xl border border-border p-4 space-y-4 ${visibility && !visibility.visible ? 'bg-surface-alt/50' : ''}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {icon}
          <span className="font-semibold text-text-primary">{label}</span>
        </div>
        <div className="flex items-center gap-3">
          {visibility && (
            <button
              type="button"
              role="switch"
              aria-checked={visibility.visible}
              aria-label={`${visibility.visible ? 'Hide' : 'Show'} ${label} on the website`}
              title={visibility.visible ? 'Visible on website — click to hide' : 'Hidden from website — click to show'}
              disabled={visibility.busy}
              onClick={visibility.onToggle}
              className="flex items-center gap-2 text-xs font-medium text-text-secondary disabled:opacity-50"
            >
              <span className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full transition-colors ${visibility.visible ? 'bg-primary' : 'bg-border'}`}>
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${visibility.visible ? 'left-[18px]' : 'left-0.5'}`} />
              </span>
              {visibility.visible ? 'Visible' : 'Hidden'}
            </button>
          )}
          <MethodBadge configured={configured} />
        </div>
      </div>
      {children}
    </div>
  )
}

export default function ConfigPage() {
  const { user } = useAuthStore()
  const router = useRouter()
  const [rows, setRows] = useState<ConfigRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [walletOpen, setWalletOpen] = useState(false) // Phase 9: collapsed by default like other sections
  const [emiOpen, setEmiOpen] = useState(false)
  const [bankOpen, setBankOpen] = useState(false)
  const [cryptoOpen, setCryptoOpen] = useState(false)
  const [offersOpen, setOffersOpen] = useState(false)
  const [advOpen, setAdvOpen] = useState(false)
  const [ncOpen, setNcOpen] = useState(false)
  const [mktOpen, setMktOpen] = useState(false)
  const [pricingOpen, setPricingOpen] = useState(false)

  // ── Pricing guardrails ───────────────────────────────────────────────────────
  const [usdtMargin, setUsdtMargin] = useState('5')
  const [ctmMargin, setCtmMargin] = useState('5')
  const [usdtBidMargin, setUsdtBidMargin] = useState('10')
  const [ctmBidMargin, setCtmBidMargin] = useState('10')
  const [marginSaving, setMarginSaving] = useState(false)

  // ── Trade limits (concurrency) ────────────────────────────────────────────────
  const [limitsOpen, setLimitsOpen] = useState(false)
  const [maxConcurrent, setMaxConcurrent] = useState('3')
  const [maxConcurrentDispute, setMaxConcurrentDispute] = useState('1')
  const [bypassUserIds, setBypassUserIds] = useState('')
  const [limitsSaving, setLimitsSaving] = useState(false)

  // ── Gas order limits (open orders per user, by trader rank) ──────────────────
  const [gasLimitsOpen, setGasLimitsOpen] = useState(false)
  const [gasLimits, setGasLimits] = useState<Record<string, string>>(
    () => Object.fromEntries(GAS_LIMIT_RANKS.map((r) => [r.badge, String(r.fallback)])),
  )
  const [gasLimitsSaving, setGasLimitsSaving] = useState(false)

  // ── Non-Custodial P2P ────────────────────────────────────────────────────────
  const [ncEnabled, setNcEnabled] = useState(false)
  const [ncMaxOrderL1, setNcMaxOrderL1] = useState('50')
  const [ncMaxOrderL2, setNcMaxOrderL2] = useState('500')
  const [ncL1AdsUsdt, setNcL1AdsUsdt] = useState('1')
  const [ncL1AdsCtm, setNcL1AdsCtm] = useState('2')
  const [ncSaving, setNcSaving] = useState(false)
  // Maker collateral bond (Phase 5)
  const [bondEnabled, setBondEnabled] = useState(false)
  const [bondRatioPct, setBondRatioPct] = useState('10')
  const [bondMinUsdt, setBondMinUsdt] = useState('0')

  // ── Availability & verification hours ───────────────────────────────────────
  const [hoursOpen, setHoursOpen] = useState(false)
  const [hoursSaving, setHoursSaving] = useState(false)
  const [activeHoursOn, setActiveHoursOn] = useState(true)
  const [platformTz, setPlatformTz] = useState('Asia/Karachi')
  const [mvOffEnabled, setMvOffEnabled] = useState(false)
  const [mvOffStart, setMvOffStart] = useState('02:00')
  const [mvOffEnd, setMvOffEnd] = useState('09:00')
  const [mvOffMessage, setMvOffMessage] = useState('')
  const [l2Enabled, setL2Enabled] = useState(false)
  const [l2Pct, setL2Pct] = useState('10')
  const [shareEnabled, setShareEnabled] = useState(true)
  const [shareEmails, setShareEmails] = useState('fazalelahi057@gmail.com')
  const [shareMin, setShareMin] = useState('20')
  const [shareMax, setShareMax] = useState('50')
  const [shareHandle, setShareHandle] = useState('')
  const [shareWindow, setShareWindow] = useState('1')
  const [manualPayMin, setManualPayMin] = useState('30')
  const [manualReviewHrs, setManualReviewHrs] = useState('24')
  const [airdropEmails, setAirdropEmails] = useState('fazalelahi057@gmail.com')

  // ── Marketing & Growth (gas promo / referral / giveaway / free-gas flags) ────
  const [promoFlag, setPromoFlag] = useState(false)
  const [referralFlag, setReferralFlag] = useState(false)
  const [affiliateFlag, setAffiliateFlag] = useState(false)
  const [giveawayFlag, setGiveawayFlag] = useState(false)
  const [freeGrantFlag, setFreeGrantFlag] = useState(false)
  const [freeCodeFlag, setFreeCodeFlag] = useState(false)
  const [promoGiveawayFlag, setPromoGiveawayFlag] = useState(false)
  const [mktSaving, setMktSaving] = useState(false)

  // ── New & Beta Features (recently shipped, flag-gated OFF by default) ─────────
  const [betaOpen, setBetaOpen] = useState(false)
  const [ctmUsdtFlag, setCtmUsdtFlag] = useState(false)
  const [messagingFlag, setMessagingFlag] = useState(false)
  const [adminEmailFlag, setAdminEmailFlag] = useState(false)
  const [takerFirstFlag, setTakerFirstFlag] = useState(false)
  const [nokycFlag, setNokycFlag] = useState(false)
  const [nokycPerTrade, setNokycPerTrade] = useState('20000')
  const [nokycDaily, setNokycDaily] = useState('60000')
  const [nokycCeiling, setNokycCeiling] = useState('150000')
  const [nokycMaxOpen, setNokycMaxOpen] = useState('1')
  const [proofRejectFlag, setProofRejectFlag] = useState(true)
  const [proofRejectMax, setProofRejectMax] = useState('2')
  const [buyerCancelAfterPayMin, setBuyerCancelAfterPayMin] = useState('0')
  const [channelsFlag, setChannelsFlag] = useState(true)
  const [voiceFlag, setVoiceFlag] = useState(true)
  const [channelsMaxPerUser, setChannelsMaxPerUser] = useState('5')
  const [channelsMaxMembers, setChannelsMaxMembers] = useState('10000')
  const [betaSaving, setBetaSaving] = useState(false)

  // ── Media Retention & Storage ─────────────────────────────────────────────────
  const [mediaOpen, setMediaOpen] = useState(false)
  const [mediaEnabled, setMediaEnabled] = useState(false)
  const [mediaDays, setMediaDays] = useState('30')
  const [mediaSaving, setMediaSaving] = useState(false)
  const [mediaRunning, setMediaRunning] = useState(false)
  const [mediaLastRun, setMediaLastRun] = useState<{ at: string; deleted: number; scanned: number; days: number; forced?: boolean } | null>(null)

  // ── Homepage Top Offers ─────────────────────────────────────────────────────
  const [offersMode, setOffersMode] = useState<'top' | 'latest' | 'pinned'>('top')
  const [pinnedAdIds, setPinnedAdIds] = useState('')
  const [offersSaving, setOffersSaving] = useState(false)

  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  function showToast(msg: string, ok = true) { setToast({ msg, ok }); setTimeout(() => setToast(null), 4000) }

  // ── JazzCash ──────────────────────────────────────────────────────────────
  const [jcName, setJcName]     = useState('')
  const [jcNumber, setJcNumber] = useState('')
  const [jcLogo, setJcLogo]     = useState('')
  const [jcSaving, setJcSaving] = useState(false)

  // ── Easypaisa ─────────────────────────────────────────────────────────────
  const [epName, setEpName]     = useState('')
  const [epNumber, setEpNumber] = useState('')
  const [epLogo, setEpLogo]     = useState('')
  const [epSaving, setEpSaving] = useState(false)

  // ── Nayapay ───────────────────────────────────────────────────────────────
  const [npName, setNpName]     = useState('')
  const [npNumber, setNpNumber] = useState('')
  const [npLogo, setNpLogo]     = useState('')
  const [npSaving, setNpSaving] = useState(false)

  // ── Sadapay ───────────────────────────────────────────────────────────────
  const [spName, setSpName]     = useState('')
  const [spNumber, setSpNumber] = useState('')
  const [spLogo, setSpLogo]     = useState('')
  const [spSaving, setSpSaving] = useState(false)

  // ── Bank Transfer ─────────────────────────────────────────────────────────
  const [bkName, setBkName]       = useState('')
  const [bkAccName, setBkAccName] = useState('')
  const [bkIban, setBkIban]       = useState('')
  const [bkAccNo, setBkAccNo]     = useState('')
  const [bkLogo, setBkLogo]       = useState('')
  const [bkSaving, setBkSaving]   = useState(false)

  // ── Crypto ────────────────────────────────────────────────────────────────
  const [bep20Addr, setBep20Addr] = useState('')
  const [aptosAddr, setAptosAddr] = useState('')
  const [bep20Logo, setBep20Logo] = useState('')
  const [aptosLogo, setAptosLogo] = useState('')
  const [cryptoSaving, setCryptoSaving] = useState(false)

  // ── Raw table edit ────────────────────────────────────────────────────────
  const [editKey, setEditKey]       = useState<string | null>(null)
  const [editValue, setEditValue]   = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [showSensitive, setShowSensitive] = useState<Record<string, boolean>>({})
  const [visBusy, setVisBusy] = useState<string | null>(null)

  useEffect(() => {
    if (user && user.role !== 'super_admin') router.replace('/admin')
  }, [user, router])

  const fetchConfig = useCallback(async () => {
    setLoading(true)
    try {
      const data = await adminApi.getConfig()
      const arr: ConfigRow[] = Array.isArray(data) ? data : []
      setRows(arr)
      const m: Record<string, string> = {}
      arr.forEach((r) => { m[r.key] = r.value })
      setJcName(m['gas_pkr_jazzcash_name']        ?? '')
      setJcNumber(m['gas_pkr_jazzcash_number']     ?? '')
      setJcLogo(m['gas_pkr_jazzcash_logo']         ?? '')
      setEpName(m['gas_pkr_easypaisa_name']        ?? '')
      setEpNumber(m['gas_pkr_easypaisa_number']    ?? '')
      setEpLogo(m['gas_pkr_easypaisa_logo']        ?? '')
      setNpName(m['gas_pkr_nayapay_name']          ?? '')
      setNpNumber(m['gas_pkr_nayapay_number']      ?? '')
      setNpLogo(m['gas_pkr_nayapay_logo']          ?? '')
      setSpName(m['gas_pkr_sadapay_name']          ?? '')
      setSpNumber(m['gas_pkr_sadapay_number']      ?? '')
      setSpLogo(m['gas_pkr_sadapay_logo']          ?? '')
      setBkName(m['gas_pkr_bank_name']             ?? '')
      setBkAccName(m['gas_pkr_bank_account_name']  ?? '')
      setBkIban(m['gas_pkr_bank_iban']             ?? '')
      setBkAccNo(m['gas_pkr_bank_account_number']  ?? '')
      setBkLogo(m['gas_pkr_bank_logo']             ?? '')
      setBep20Addr(m['gas_usdt_bep20_address']     ?? '')
      setAptosAddr(m['gas_usdt_aptos_address']     ?? '')
      setBep20Logo(m['gas_bep20_logo_url']         ?? '')
      setAptosLogo(m['gas_aptos_logo_url']         ?? '')
      {
        const mode = (m['home_offers_mode'] ?? 'top').trim().toLowerCase()
        setOffersMode((['top', 'latest', 'pinned'].includes(mode) ? mode : 'top') as 'top' | 'latest' | 'pinned')
      }
      setPinnedAdIds(m['home_pinned_ad_ids'] ?? '')
      setNcEnabled(m['noncustodial_p2p_enabled'] === 'true')
      setNcMaxOrderL1(m['noncustodial_max_order_usdt_l1'] ?? '50')
      setNcMaxOrderL2(m['noncustodial_max_order_usdt_l2'] ?? '500')
      setNcL1AdsUsdt(m['noncustodial_l1_max_ads'] ?? '1')
      setNcL1AdsCtm(m['noncustodial_l1_max_ads_ctm'] ?? '2')
      setBondEnabled(m['maker_bond_enabled'] === 'true')
      setBondRatioPct(m['maker_bond_ratio_pct'] ?? '10')
      setBondMinUsdt(m['maker_bond_min_usdt'] ?? '0')
      setActiveHoursOn(m['active_hours_enabled'] !== 'false') // default ON
      setPlatformTz(m['platform_timezone'] || 'Asia/Karachi')
      setMvOffEnabled(m['manual_verify_offline_enabled'] === 'true')
      setMvOffStart(m['manual_verify_offline_start'] || '02:00')
      setMvOffEnd(m['manual_verify_offline_end'] || '09:00')
      setMvOffMessage(m['manual_verify_offline_message'] ?? '')
      setL2Enabled(m['gas_referral_l2_enabled'] === 'true')
      setL2Pct(m['gas_referral_l2_pct'] ?? '10')
      setShareEnabled(m['share_reward_enabled'] !== 'false') // default ON
      setShareEmails(m['share_reward_test_emails'] || 'fazalelahi057@gmail.com')
      setShareMin(m['share_reward_min_pct'] ?? '20')
      setShareMax(m['share_reward_max_pct'] ?? '50')
      setShareHandle(m['share_reward_x_handle'] ?? '')
      setShareWindow(m['share_reward_window_hours'] ?? '1')
      setManualPayMin(m['gas_manual_payment_window_minutes'] ?? '30')
      setManualReviewHrs(m['gas_manual_review_window_hours'] ?? '24')
      setAirdropEmails(m['airdrop_test_emails'] || 'fazalelahi057@gmail.com')
      setPromoFlag(m['gas_promo_enabled'] === 'true')
      setReferralFlag(m['gas_referral_enabled'] === 'true')
      setAffiliateFlag(m['gas_affiliate_enabled'] === 'true')
      setGiveawayFlag(m['gas_giveaway_enabled'] === 'true')
      setPromoGiveawayFlag(m['promo_giveaway_enabled'] === 'true')
      setFreeGrantFlag(m['gas_free_grant_enabled'] === 'true')
      setFreeCodeFlag(m['gas_free_code_enabled'] === 'true')
      setCtmUsdtFlag(m['ctm_usdt_payment_enabled'] === 'true')
      setMessagingFlag(m['messaging_inbox_enabled'] === 'true')
      setAdminEmailFlag(m['admin_email_notifs_enabled'] === 'true')
      setTakerFirstFlag(m['taker_first_settlement_enabled'] === 'true')
      setNokycFlag(m['nokyc_taker_enabled'] === 'true')
      setNokycPerTrade(m['nokyc_max_per_trade_pkr'] ?? '20000')
      setNokycDaily(m['nokyc_max_daily_pkr'] ?? '60000')
      setNokycCeiling(m['nokyc_rolling_ceiling_pkr'] ?? '150000')
      setNokycMaxOpen(m['nokyc_max_open_trades'] ?? '1')
      setProofRejectFlag(m['trade_proof_reject_enabled'] !== 'false') // default ON
      setProofRejectMax(m['trade_proof_reject_max'] ?? '2')
      setBuyerCancelAfterPayMin(m['trade_buyer_cancel_after_pay_minutes'] ?? '0')
      setChannelsFlag(m['channels_enabled'] !== 'false') // default ON
      setVoiceFlag(m['voice_messages_enabled'] !== 'false') // default ON
      setChannelsMaxPerUser(m['channels_max_per_user'] ?? '5')
      setChannelsMaxMembers(m['channels_max_members'] ?? '10000')
      setUsdtMargin(m['usdt_price_margin_pct'] ?? '5')
      setCtmMargin(m['ctm_price_margin_pct'] ?? '5')
      setUsdtBidMargin(m['usdt_bid_margin_pct'] ?? '10')
      setCtmBidMargin(m['ctm_bid_margin_pct'] ?? '10')
      setMaxConcurrent(m['max_concurrent_trades'] ?? '8')
      setGasLimits(Object.fromEntries(GAS_LIMIT_RANKS.map((r) => [r.badge, m[gasLimitKey(r.badge)] ?? String(r.fallback)])))
      setMaxConcurrentDispute(m['max_concurrent_trades_with_dispute'] ?? '2')
      setBypassUserIds(m['trade_limit_bypass_user_ids'] ?? '')
      setMediaEnabled(m['media_retention_enabled'] === 'true')
      setMediaDays(m['media_retention_days'] ?? '30')
      try { setMediaLastRun(m['media_retention_last_run'] ? JSON.parse(m['media_retention_last_run']) : null) } catch { setMediaLastRun(null) }
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load config')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { fetchConfig() }, [fetchConfig])

  function applyRows(updates: Array<{ key: string; value: string; updatedAt: string }>) {
    setRows((prev) => {
      const next = [...prev]
      for (const u of updates) {
        const idx = next.findIndex((r) => r.key === u.key)
        if (idx >= 0) next[idx] = { ...next[idx]!, value: u.value, updatedAt: u.updatedAt }
        else next.push({ id: u.key, key: u.key, value: u.value, updatedAt: u.updatedAt })
      }
      return next
    })
  }

  async function saveKeys(pairs: Array<{ key: string; value: string }>) {
    const results = await Promise.all(pairs.map((p) => adminApi.updateConfig(p)))
    applyRows(results.map((r, i) => ({ key: pairs[i]!.key, value: pairs[i]!.value, updatedAt: r.updatedAt })))
  }

  // Hide/show a payment method on the gas checkout. Saves instantly; saved details are kept.
  async function toggleVisibility(flagKey: string, label: string, nextVisible: boolean) {
    setVisBusy(flagKey)
    try {
      await saveKeys([{ key: flagKey, value: nextVisible ? 'true' : 'false' }])
      showToast(`${label} is now ${nextVisible ? 'visible' : 'hidden'} on the website.`)
    } catch { showToast(`Failed to update ${label} visibility.`, false) }
    finally { setVisBusy(null) }
  }

  async function saveJazzCash() {
    setJcSaving(true)
    try {
      await saveKeys([
        { key: 'gas_pkr_jazzcash_name',   value: jcName.trim() },
        { key: 'gas_pkr_jazzcash_number', value: jcNumber.trim() },
        { key: 'gas_pkr_jazzcash_logo',   value: jcLogo.trim() },
      ])
      showToast('JazzCash details saved.')
    } catch { showToast('Failed to save JazzCash details.', false) }
    finally { setJcSaving(false) }
  }

  async function saveEasypaisa() {
    setEpSaving(true)
    try {
      await saveKeys([
        { key: 'gas_pkr_easypaisa_name',   value: epName.trim() },
        { key: 'gas_pkr_easypaisa_number', value: epNumber.trim() },
        { key: 'gas_pkr_easypaisa_logo',   value: epLogo.trim() },
      ])
      showToast('Easypaisa details saved.')
    } catch { showToast('Failed to save Easypaisa details.', false) }
    finally { setEpSaving(false) }
  }

  async function saveNayapay() {
    setNpSaving(true)
    try {
      await saveKeys([
        { key: 'gas_pkr_nayapay_name',   value: npName.trim() },
        { key: 'gas_pkr_nayapay_number', value: npNumber.trim() },
        { key: 'gas_pkr_nayapay_logo',   value: npLogo.trim() },
      ])
      showToast('Nayapay details saved.')
    } catch { showToast('Failed to save Nayapay details.', false) }
    finally { setNpSaving(false) }
  }

  async function saveSadapay() {
    setSpSaving(true)
    try {
      await saveKeys([
        { key: 'gas_pkr_sadapay_name',   value: spName.trim() },
        { key: 'gas_pkr_sadapay_number', value: spNumber.trim() },
        { key: 'gas_pkr_sadapay_logo',   value: spLogo.trim() },
      ])
      showToast('Sadapay details saved.')
    } catch { showToast('Failed to save Sadapay details.', false) }
    finally { setSpSaving(false) }
  }

  async function saveBank() {
    setBkSaving(true)
    try {
      await saveKeys([
        { key: 'gas_pkr_bank_name',           value: bkName.trim() },
        { key: 'gas_pkr_bank_account_name',   value: bkAccName.trim() },
        { key: 'gas_pkr_bank_iban',           value: bkIban.trim().toUpperCase() },
        { key: 'gas_pkr_bank_account_number', value: bkAccNo.trim() },
        { key: 'gas_pkr_bank_logo',           value: bkLogo.trim() },
      ])
      showToast('Bank transfer details saved.')
    } catch { showToast('Failed to save bank details.', false) }
    finally { setBkSaving(false) }
  }

  async function saveCrypto() {
    setCryptoSaving(true)
    try {
      const pairs: Array<{ key: string; value: string }> = []
      if (bep20Addr.trim()) pairs.push({ key: 'gas_usdt_bep20_address', value: bep20Addr.trim() })
      if (aptosAddr.trim()) pairs.push({ key: 'gas_usdt_aptos_address', value: aptosAddr.trim() })
      if (bep20Logo.trim()) pairs.push({ key: 'gas_bep20_logo_url',      value: bep20Logo.trim() })
      if (aptosLogo.trim()) pairs.push({ key: 'gas_aptos_logo_url',      value: aptosLogo.trim() })
      if (pairs.length === 0) { showToast('Enter at least one address.', false); return }
      await saveKeys(pairs)
      showToast('Crypto deposit addresses saved.')
    } catch { showToast('Failed to save crypto addresses.', false) }
    finally { setCryptoSaving(false) }
  }

  async function saveOffers() {
    setOffersSaving(true)
    try {
      await saveKeys([
        { key: 'home_offers_mode', value: offersMode },
        { key: 'home_pinned_ad_ids', value: pinnedAdIds.trim() },
      ])
      showToast('Homepage Top Offers settings saved. Changes appear within ~2 minutes.')
    } catch { showToast('Failed to save Top Offers settings.', false) }
    finally { setOffersSaving(false) }
  }

  async function saveNonCustodial() {
    setNcSaving(true)
    try {
      await saveKeys([
        { key: 'noncustodial_p2p_enabled', value: ncEnabled ? 'true' : 'false' },
        { key: 'noncustodial_max_order_usdt_l1', value: String(parseFloat(ncMaxOrderL1) || 50) },
        { key: 'noncustodial_max_order_usdt_l2', value: String(Math.max(parseFloat(ncMaxOrderL2) || 0, 0)) },
        { key: 'noncustodial_l1_max_ads', value: String(parseInt(ncL1AdsUsdt, 10) || 1) },
        { key: 'noncustodial_l1_max_ads_ctm', value: String(parseInt(ncL1AdsCtm, 10) || 2) },
        { key: 'maker_bond_enabled', value: bondEnabled ? 'true' : 'false' },
        { key: 'maker_bond_ratio_pct', value: String(Math.max(parseFloat(bondRatioPct) || 0, 0)) },
        { key: 'maker_bond_min_usdt', value: String(Math.max(parseFloat(bondMinUsdt) || 0, 0)) },
      ])
      showToast(ncEnabled ? 'Non-custodial mode is ON.' : 'Non-custodial mode is OFF.')
    } catch { showToast('Failed to save non-custodial settings.', false) }
    finally { setNcSaving(false) }
  }

  async function saveHours() {
    setHoursSaving(true)
    try {
      await saveKeys([
        { key: 'active_hours_enabled', value: activeHoursOn ? 'true' : 'false' },
        { key: 'platform_timezone', value: platformTz.trim() || 'Asia/Karachi' },
        { key: 'manual_verify_offline_enabled', value: mvOffEnabled ? 'true' : 'false' },
        { key: 'manual_verify_offline_start', value: mvOffStart },
        { key: 'manual_verify_offline_end', value: mvOffEnd },
        { key: 'manual_verify_offline_message', value: mvOffMessage.trim() },
        { key: 'gas_referral_l2_enabled', value: l2Enabled ? 'true' : 'false' },
        { key: 'gas_referral_l2_pct', value: String(Math.min(Math.max(parseFloat(l2Pct) || 0, 0), 100)) },
        { key: 'share_reward_enabled', value: shareEnabled ? 'true' : 'false' },
        { key: 'share_reward_test_emails', value: shareEmails.trim() || 'fazalelahi057@gmail.com' },
        { key: 'share_reward_min_pct', value: String(Math.min(Math.max(parseFloat(shareMin) || 20, 1), 100)) },
        { key: 'share_reward_max_pct', value: String(Math.min(Math.max(parseFloat(shareMax) || 50, 1), 100)) },
        { key: 'share_reward_window_hours', value: String(Math.min(Math.max(parseFloat(shareWindow) || 1, 0.25), 720)) },
        { key: 'gas_manual_payment_window_minutes', value: String(Math.min(Math.max(parseInt(manualPayMin, 10) || 30, 5), 120)) },
        { key: 'gas_manual_review_window_hours', value: String(Math.min(Math.max(parseInt(manualReviewHrs, 10) || 24, 1), 168)) },
        { key: 'share_reward_x_handle', value: shareHandle.trim().replace(/^@/, '') },
        { key: 'airdrop_test_emails', value: airdropEmails.trim() || 'fazalelahi057@gmail.com' },
      ])
      showToast('Hours & level-2 settings saved. Takes effect within ~1 minute.')
    } catch { showToast('Failed to save hours settings.', false) }
    finally { setHoursSaving(false) }
  }

  async function saveMarketing() {
    setMktSaving(true)
    try {
      await saveKeys([
        { key: 'gas_promo_enabled', value: promoFlag ? 'true' : 'false' },
        { key: 'gas_referral_enabled', value: referralFlag ? 'true' : 'false' },
        { key: 'gas_affiliate_enabled', value: affiliateFlag ? 'true' : 'false' },
        { key: 'gas_giveaway_enabled', value: giveawayFlag ? 'true' : 'false' },
        { key: 'gas_free_grant_enabled', value: freeGrantFlag ? 'true' : 'false' },
        { key: 'gas_free_code_enabled', value: freeCodeFlag ? 'true' : 'false' },
        { key: 'promo_giveaway_enabled', value: promoGiveawayFlag ? 'true' : 'false' },
      ])
      showToast('Marketing & Growth settings saved. Takes effect within ~15s.')
    } catch { showToast('Failed to save marketing settings.', false) }
    finally { setMktSaving(false) }
  }

  async function saveBeta() {
    setBetaSaving(true)
    try {
      await saveKeys([
        { key: 'ctm_usdt_payment_enabled', value: ctmUsdtFlag ? 'true' : 'false' },
        { key: 'messaging_inbox_enabled', value: messagingFlag ? 'true' : 'false' },
        { key: 'admin_email_notifs_enabled', value: adminEmailFlag ? 'true' : 'false' },
        { key: 'taker_first_settlement_enabled', value: takerFirstFlag ? 'true' : 'false' },
        { key: 'nokyc_taker_enabled', value: nokycFlag ? 'true' : 'false' },
        { key: 'nokyc_max_per_trade_pkr', value: String(Math.max(parseFloat(nokycPerTrade) || 0, 0)) },
        { key: 'nokyc_max_daily_pkr', value: String(Math.max(parseFloat(nokycDaily) || 0, 0)) },
        { key: 'nokyc_rolling_ceiling_pkr', value: String(Math.max(parseFloat(nokycCeiling) || 0, 0)) },
        { key: 'nokyc_max_open_trades', value: String(Math.max(parseInt(nokycMaxOpen, 10) || 0, 0)) },
        { key: 'trade_proof_reject_enabled', value: proofRejectFlag ? 'true' : 'false' },
        { key: 'trade_proof_reject_max', value: String(Math.max(parseInt(proofRejectMax, 10) || 0, 1)) },
        { key: 'trade_buyer_cancel_after_pay_minutes', value: String(Math.max(parseInt(buyerCancelAfterPayMin, 10) || 0, 0)) },
        { key: 'channels_enabled', value: channelsFlag ? 'true' : 'false' },
        { key: 'voice_messages_enabled', value: voiceFlag ? 'true' : 'false' },
        { key: 'channels_max_per_user', value: String(Math.max(parseInt(channelsMaxPerUser, 10) || 0, 1)) },
        { key: 'channels_max_members', value: String(Math.max(parseInt(channelsMaxMembers, 10) || 0, 1)) },
      ])
      showToast('Feature settings saved. Takes effect within ~15s.')
    } catch { showToast('Failed to save feature settings.', false) }
    finally { setBetaSaving(false) }
  }

  async function savePricing() {
    setMarginSaving(true)
    try {
      await saveKeys([
        { key: 'usdt_price_margin_pct', value: String(Math.max(parseFloat(usdtMargin) || 0, 0)) },
        { key: 'ctm_price_margin_pct', value: String(Math.max(parseFloat(ctmMargin) || 0, 0)) },
        { key: 'usdt_bid_margin_pct', value: String(Math.max(parseFloat(usdtBidMargin) || 0, 0)) },
        { key: 'ctm_bid_margin_pct', value: String(Math.max(parseFloat(ctmBidMargin) || 0, 0)) },
      ])
      showToast('Pricing guardrails saved.')
    } catch { showToast('Failed to save pricing guardrails.', false) }
    finally { setMarginSaving(false) }
  }

  async function saveLimits() {
    setLimitsSaving(true)
    try {
      await saveKeys([
        { key: 'max_concurrent_trades', value: String(Math.max(parseInt(maxConcurrent, 10) || 0, 0)) },
        { key: 'max_concurrent_trades_with_dispute', value: String(Math.max(parseInt(maxConcurrentDispute, 10) || 0, 0)) },
        { key: 'trade_limit_bypass_user_ids', value: bypassUserIds.split(',').map((s) => s.trim()).filter(Boolean).join(',') },
      ])
      showToast('Trade limits saved.')
    } catch { showToast('Failed to save trade limits.', false) }
    finally { setLimitsSaving(false) }
  }

  async function saveGasLimits() {
    setGasLimitsSaving(true)
    try {
      // The backend clamps to 1–50; mirror that so the form shows what is stored.
      const clean = GAS_LIMIT_RANKS.map((r) => ({
        key: gasLimitKey(r.badge),
        value: String(Math.min(50, Math.max(parseInt(gasLimits[r.badge] ?? '', 10) || r.fallback, 1))),
      }))
      await saveKeys(clean)
      setGasLimits(Object.fromEntries(GAS_LIMIT_RANKS.map((r, i) => [r.badge, clean[i]!.value])))
      showToast('Gas order limits saved.')
    } catch { showToast('Failed to save gas order limits.', false) }
    finally { setGasLimitsSaving(false) }
  }

  async function saveMediaRetention() {
    setMediaSaving(true)
    try {
      const days = Math.max(parseInt(mediaDays, 10) || 0, 1)
      await saveKeys([
        { key: 'media_retention_enabled', value: mediaEnabled ? 'true' : 'false' },
        { key: 'media_retention_days', value: String(days) },
      ])
      setMediaDays(String(days))
      showToast(mediaEnabled ? `Auto-purge is ON — trade media older than ${days} days will be deleted daily.` : 'Auto-purge is OFF.')
    } catch { showToast('Failed to save media retention settings.', false) }
    finally { setMediaSaving(false) }
  }

  async function runMediaRetentionNow() {
    if (!window.confirm(`Purge trade media (payment proofs + trade-chat images) for settled trades older than ${Math.max(parseInt(mediaDays, 10) || 0, 1)} days now?\n\nKYC and support-chat media are never touched. This cannot be undone.`)) return
    setMediaRunning(true)
    try {
      const res = await adminApi.runMediaRetention()
      if (res) {
        setMediaLastRun({ at: new Date().toISOString(), deleted: res.deleted, scanned: res.scanned, days: res.days, forced: true })
        showToast(`Purge complete — ${res.deleted} image(s) deleted across ${res.scanned} record(s).`)
      } else {
        showToast('Purge ran but returned no result.', false)
      }
    } catch (e) { showToast(e instanceof Error ? e.message : 'Purge failed.', false) }
    finally { setMediaRunning(false) }
  }

  async function saveEdit(key: string) {
    setEditSaving(true)
    try {
      const updated = await adminApi.updateConfig({ key, value: editValue })
      applyRows([{ key, value: editValue, updatedAt: updated.updatedAt }])
      showToast(`"${key}" updated.`)
      setEditKey(null)
    } catch { showToast('Failed to save.', false) }
    finally { setEditSaving(false) }
  }

  if (user?.role !== 'super_admin') return null
  if (loading) return <LoadingState message="Loading configuration..." />
  if (error && rows.length === 0) return <ErrorState title={error} onRetry={fetchConfig} />

  const cfgMap: Record<string, string> = {}
  rows.forEach((r) => { cfgMap[r.key] = r.value })

  const jcConfigured  = !!(cfgMap['gas_pkr_jazzcash_name'] && cfgMap['gas_pkr_jazzcash_number'])
  const epConfigured  = !!(cfgMap['gas_pkr_easypaisa_name'] && cfgMap['gas_pkr_easypaisa_number'])
  const npConfigured  = !!(cfgMap['gas_pkr_nayapay_name'] && cfgMap['gas_pkr_nayapay_number'])
  const spConfigured  = !!(cfgMap['gas_pkr_sadapay_name'] && cfgMap['gas_pkr_sadapay_number'])
  const bkConfigured  = !!(cfgMap['gas_pkr_bank_name'] && cfgMap['gas_pkr_bank_account_name'])
  const bep20Set      = !!cfgMap['gas_usdt_bep20_address']
  const aptosSet      = !!cfgMap['gas_usdt_aptos_address']

  const vis = (flagKey: string, label: string) => {
    const visible = cfgMap[flagKey] !== 'false'
    return { visible, busy: visBusy === flagKey, onToggle: () => toggleVisibility(flagKey, label, !visible) }
  }

  const otherRows = rows.filter((r) => !STRUCTURED_KEYS.has(r.key))

  return (
    <div className="space-y-4 max-w-3xl">
      <PageHeader
        title="Platform Configuration"
        subtitle={<>Super admin only</>}
      />

      {toast && (
        <div className={`px-4 py-3 rounded-xl text-sm ${toast.ok ? 'bg-success/10 border border-success/20 text-success' : 'bg-danger/10 border border-danger/20 text-danger'}`}>
          {toast.msg}
        </div>
      )}

      {/* ══ Non-Custodial P2P ═════════════════════════════════════════════════ */}
      <Accordion
        title="Non-Custodial P2P"
        subtitle="Master switch for non-custodial mode (identity, KYC tiers, verified-receipt, caps)"
        open={ncOpen}
        onToggle={() => setNcOpen((v) => !v)}
        badge={ncEnabled ? <Badge variant="success" size="sm">ON</Badge> : <Badge variant="outline" size="sm">OFF</Badge>}
      >
        <div className="p-5 space-y-5">
          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={ncEnabled} onChange={(e) => setNcEnabled(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Enable non-custodial mode
                <Hint className="ml-1.5" title="Non-custodial mode">Turns on the whole non-custodial system: CNIC-name identity + privacy, KYC tiers (L1 trades / L1 gets 1 ad / L2 unlimited ads), verified-receipt, release-window escalation, concurrency + anti-griefing, payment-name match, and the order cap. Reversible instantly — untick to return to current behavior.</Hint>
              </p>
              <p className="text-xs text-text-muted mt-0.5">Reversible instantly: untick to switch back.</p>
            </div>
          </label>

          <FieldGrid cols={3}>
            <Field label="L1 max order (USDT)" hint="Per-order cap for Level-1 users — USDT-equivalent, applies to USDT + CTM">
              <input className={inputCls} type="number" min="1" value={ncMaxOrderL1} onChange={(e) => setNcMaxOrderL1(e.target.value)} placeholder="50" />
            </Field>
            <Field label="L2 max order (USDT)" hint="Per-order cap for Level-2 users (recommended 300–500). 0 = unlimited">
              <input className={inputCls} type="number" min="0" value={ncMaxOrderL2} onChange={(e) => setNcMaxOrderL2(e.target.value)} placeholder="500" />
            </Field>
            <Field label="Level-1 ads — USDT" hint="Active USDT ads a Level-1 user may keep">
              <input className={inputCls} type="number" min="0" value={ncL1AdsUsdt} onChange={(e) => setNcL1AdsUsdt(e.target.value)} placeholder="1" />
            </Field>
            <Field label="Level-1 ads — CTM" hint="Active CTM listings a Level-1 user may keep">
              <input className={inputCls} type="number" min="0" value={ncL1AdsCtm} onChange={(e) => setNcL1AdsCtm(e.target.value)} placeholder="2" />
            </Field>
          </FieldGrid>

          {/* ── Maker collateral bond (Phase 5) ── */}
          <div className="border-t border-border pt-3 mt-1">
            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input type="checkbox" checked={bondEnabled} onChange={(e) => setBondEnabled(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
              <div>
                <span className="text-sm font-medium text-text-primary">Maker collateral bond</span>
                <Hint className="ml-1.5" title="Maker collateral bond">When ON, opening a trade locks a USDT bond from the maker&apos;s deposited balance. It releases on a clean close and is seized 100% to the victim if the maker loses a dispute. Requires deposits to be funded.</Hint>
              </div>
            </label>
          </div>

          <FieldGrid cols={2}>
            <Field label="Bond ratio (%)" hint="Bond locked per trade as % of trade size (10 = $1 bond per $10 trade)">
              <input className={inputCls} type="number" min="0" step="0.1" value={bondRatioPct} onChange={(e) => setBondRatioPct(e.target.value)} placeholder="10" />
            </Field>
            <Field label="Bond minimum (USDT)" hint="Floor per bond regardless of ratio. 0 = no minimum">
              <input className={inputCls} type="number" min="0" step="0.01" value={bondMinUsdt} onChange={(e) => setBondMinUsdt(e.target.value)} placeholder="0" />
            </Field>
          </FieldGrid>

          <div className="flex justify-end">
            <Button size="sm" loading={ncSaving} onClick={saveNonCustodial}>Save Non-Custodial Settings</Button>
          </div>
        </div>
      </Accordion>

      {/* ══ Availability & verification hours ═════════════════════════════════ */}
      <Accordion
        title="Hours & Level-2 Affiliates"
        subtitle="Trader active hours, your manual-verification (sleeping) hours, and the second affiliate level"
        open={hoursOpen}
        onToggle={() => setHoursOpen((v) => !v)}
        badge={mvOffEnabled ? <Badge variant="success" size="sm">Offline window ON</Badge> : <Badge variant="outline" size="sm">Offline window OFF</Badge>}
      >
        <div className="p-5 space-y-4">
          <Field label="Platform timezone" hint="Pick from every timezone. All hours below, and any user without their own timezone, use this.">
            <TimezoneSelect value={platformTz} onChange={setPlatformTz} />
          </Field>

          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={activeHoursOn} onChange={(e) => setActiveHoursOn(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Trader active hours
                <Hint className="ml-1.5" title="Trader active hours">
                  <p>Lets each trade creator / affiliate set their own hours in Settings → Profile. Outside them their ads stay visible as &ldquo;Offline, back at …&rdquo; and new trades are blocked. Turning this OFF ignores everyone&apos;s hours.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: active_hours_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          <div className="border-t border-border pt-3 space-y-3">
            <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
              <input type="checkbox" checked={mvOffEnabled} onChange={(e) => setMvOffEnabled(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
              <div>
                <p className="text-sm font-medium text-text-primary">
                  Manual verification offline window
                  <Hint className="ml-1.5" title="Manual verification offline window">
                    <p>During these hours PKR and exchange payment screens warn users that proofs won&apos;t be checked until you are back, and recommend paying by blockchain (auto-verified). Users can still submit — nothing is blocked.</p>
                    <p className="font-mono text-xs text-text-muted">Setting: manual_verify_offline_enabled</p>
                  </Hint>
                </p>
              </div>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <FieldGrid cols={2}>
                <Field label="Pay + upload window (minutes)" hint="PKR / exchange orders expire for good if no proof is uploaded in this time. 30 recommended (5 to 120)">
                  <input className={inputCls} type="number" min="5" max="120" value={manualPayMin} onChange={(e) => setManualPayMin(e.target.value)} />
                </Field>
                <Field label="Review window after upload (hours)" hint="Once proof is uploaded the order stays open this long for you to verify it, even while you are offline">
                  <input className={inputCls} type="number" min="1" max="168" value={manualReviewHrs} onChange={(e) => setManualReviewHrs(e.target.value)} />
                </Field>
              </FieldGrid>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Offline from" hint="Platform timezone">
                <input className={inputCls} type="time" value={mvOffStart} onChange={(e) => setMvOffStart(e.target.value)} />
              </Field>
              <Field label="Back online at" hint="Platform timezone">
                <input className={inputCls} type="time" value={mvOffEnd} onChange={(e) => setMvOffEnd(e.target.value)} />
              </Field>
            </div>
            <Field label="Custom message (optional)" hint="Leave blank for the default text">
              <input className={inputCls} maxLength={300} value={mvOffMessage} onChange={(e) => setMvOffMessage(e.target.value)} placeholder="Manual verification is offline until 9 AM…" />
            </Field>
          </div>

          <div className="border-t border-border pt-3 space-y-3">
            <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
              <input type="checkbox" checked={l2Enabled} onChange={(e) => setL2Enabled(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
              <div>
                <p className="text-sm font-medium text-text-primary">
                  Two-level affiliate commission
                  <Hint className="ml-1.5" title="Two-level affiliate commission">
                    <p>The person who referred a referrer also earns a share of the same order&apos;s margin. Level 1 + level 2 are capped at the margin the platform actually kept, so it can never pay out more than it earned. Needs Referrals ON.</p>
                    <p className="font-mono text-xs text-text-muted">Setting: gas_referral_l2_enabled</p>
                  </Hint>
                </p>
              </div>
            </label>
            <Field label="Level-2 commission (%)" hint="% of the order's gross margin paid to the level-2 referrer (level 1 keeps its own link percentage)">
              <input className={inputCls} type="number" min="0" max="100" step="0.1" value={l2Pct} onChange={(e) => setL2Pct(e.target.value)} placeholder="10" />
            </Field>
          </div>

          <div className="border-t border-border pt-3 space-y-3">
            <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
              <input type="checkbox" checked={shareEnabled} onChange={(e) => setShareEnabled(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
              <div>
                <p className="text-sm font-medium text-text-primary">
                  Share &amp; Earn (X post)
                  <Hint className="ml-1.5" title="Share  Earn (X post)">
                    <p>After a delivered gas order the user can post on X and submit the link. You approve it in Gas → Share &amp; Earn, which draws a random fee discount for their next gas order (margin only).</p>
                    <p className="font-mono text-xs text-text-muted">Setting: share_reward_enabled</p>
                  </Hint>
                </p>
              </div>
            </label>
            <Field label="Visible to (emails)" hint="Comma-separated test accounts. Type * to open it to everyone.">
              <input className={inputCls} value={shareEmails} onChange={(e) => setShareEmails(e.target.value)} placeholder="fazalelahi057@gmail.com" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <FieldGrid cols={2}>
                <Field label="Minimum discount (%)" hint="Most rewards land near this">
                  <input className={inputCls} type="number" min="1" max="100" value={shareMin} onChange={(e) => setShareMin(e.target.value)} />
                </Field>
                <Field label="Maximum discount (%)" hint="Rare: about 3% of draws land within 2 points of it">
                  <input className={inputCls} type="number" min="1" max="100" value={shareMax} onChange={(e) => setShareMax(e.target.value)} />
                </Field>
              </FieldGrid>
            </div>
            <Field label="Offer window (hours)" hint="How long after delivery the share offer (and its countdown) stays open">
              <input className={inputCls} type="number" min="0.25" step="0.25" max="720" value={shareWindow} onChange={(e) => setShareWindow(e.target.value)} />
            </Field>
            <Field label="Our X handle (optional)" hint="Tagged at the end of the suggested post, without the @">
              <input className={inputCls} value={shareHandle} onChange={(e) => setShareHandle(e.target.value)} placeholder="RupChain" />
            </Field>
          </div>

          <div className="border-t border-border pt-3 space-y-3">
            <Field label="Airdrop & Tasks visible to (emails)" hint="Comma-separated test accounts that see the Airdrop tab, check-in and tasks while the global airdrop_enabled switch is OFF. Turning that switch ON opens it to everyone.">
              <input className={inputCls} value={airdropEmails} onChange={(e) => setAirdropEmails(e.target.value)} placeholder="fazalelahi057@gmail.com" />
            </Field>
          </div>

          <div className="flex justify-end">
            <Button size="sm" loading={hoursSaving} onClick={saveHours}>Save Hours, Level-2 &amp; Share</Button>
          </div>
        </div>
      </Accordion>

      {/* ══ Marketing & Growth ════════════════════════════════════════════════ */}
      <Accordion hint={<Hint title="About this section">Each switch is OFF by default. Turning one ON activates that feature platform-wide; turning it OFF instantly disables it. Discounts &amp; rewards only ever come from the platform margin — never the base gas cost.</Hint>}
        title="Marketing & Growth"
        subtitle="Master switches for gas promo codes, referrals, giveaways and admin free-gas"
        open={mktOpen}
        onToggle={() => setMktOpen((v) => !v)}
        badge={
          (promoFlag || referralFlag || giveawayFlag || freeGrantFlag || freeCodeFlag || promoGiveawayFlag)
            ? <Badge variant="success" size="sm">{[promoFlag, referralFlag, giveawayFlag, freeGrantFlag, freeCodeFlag, promoGiveawayFlag].filter(Boolean).length} ON</Badge>
            : <Badge variant="outline" size="sm">All OFF</Badge>
        }
      >
        <div className="p-5 space-y-4">

          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={promoFlag} onChange={(e) => setPromoFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Promo codes
                <Hint className="ml-1.5" title="Promo codes">
                  <p>Shows the &ldquo;Have a promo code?&rdquo; field on the gas payment screens and lets codes from Marketing → Promo Codes apply a margin discount.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: gas_promo_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={referralFlag} onChange={(e) => setReferralFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Referrals
                <Hint className="ml-1.5" title="Referrals">
                  <p>Activates the user Referral page: referral codes, binding, margin-share accrual and withdrawals.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: gas_referral_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={affiliateFlag} onChange={(e) => setAffiliateFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Custom links &amp; affiliate
                <Hint className="ml-1.5" title="Custom links  affiliate">
                  <p>Adds self-service custom referral links (standard 10% friend discount + 10% commission), the buyer auto-discount at gas checkout, and the &ldquo;Become an affiliate&rdquo; application. Needs Referrals ON too.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: gas_affiliate_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={giveawayFlag} onChange={(e) => setGiveawayFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Giveaways
                <Hint className="ml-1.5" title="Giveaways">
                  <p>Lets users enter KOL giveaway campaigns and lets admins draw winners (Marketing → Giveaways). Campaigns can be created while OFF, but entry &amp; draw are blocked until ON.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: gas_giveaway_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 cursor-pointer hover:bg-amber-500/10 transition-colors">
            <input type="checkbox" checked={freeCodeFlag} onChange={(e) => setFreeCodeFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                KOL free-gas codes
                <Hint kind="issue" className="ml-1.5" title="KOL free-gas codes">
                  <p>Self-serve codes (Marketing → Free-Gas Codes) that waive the ENTIRE order cost — real on-chain funds at the platform&apos;s expense — for one restricted token/chain, capped by a slot count and a USDT budget you set per code. Applies instantly at checkout, no admin draw needed.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: gas_free_code_enabled</p>
                </Hint>
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">Spends real platform funds.</p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={promoGiveawayFlag} onChange={(e) => setPromoGiveawayFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Community giveaways
                <Hint className="ml-1.5" title="Community giveaways">
                  <p>Lets approved affiliates (and admins) create task-gated address-collection giveaways from the Referral page. Off-platform reward only — no platform funds are used. Admin oversight at Marketing → Community Giveaways.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: promo_giveaway_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 cursor-pointer hover:bg-amber-500/10 transition-colors">
            <input type="checkbox" checked={freeGrantFlag} onChange={(e) => setFreeGrantFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Admin free-gas delivery
                <Hint kind="issue" className="ml-1.5" title="Admin free-gas delivery">
                  <p>Sends <b>real on-chain funds at the platform&apos;s expense</b>. Enables Marketing → Free Gas and giveaway draws. Only turn ON when you intend to sponsor users.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: gas_free_grant_enabled</p>
                </Hint>
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">Spends real platform funds.</p>
            </div>
          </label>

          <div className="flex justify-end">
            <Button size="sm" loading={mktSaving} onClick={saveMarketing}>Save Marketing Settings</Button>
          </div>
        </div>
      </Accordion>

      {/* ══ New & Beta Features ═══════════════════════════════════════════════ */}
      <Accordion hint={<Hint title="About this section">Each switch is OFF by default. Turning one ON activates that feature platform-wide and takes effect within ~15s; turning it OFF instantly disables it. Run staging QA before enabling anything that moves funds.</Hint>}
        title="New & Beta Features"
        subtitle="Recently shipped features — each OFF by default until you enable it here"
        open={betaOpen}
        onToggle={() => setBetaOpen((v) => !v)}
        badge={
          (ctmUsdtFlag || messagingFlag || adminEmailFlag || takerFirstFlag || nokycFlag)
            ? <Badge variant="success" size="sm">{[ctmUsdtFlag, messagingFlag, adminEmailFlag, takerFirstFlag, nokycFlag].filter(Boolean).length} ON</Badge>
            : <Badge variant="outline" size="sm">All OFF</Badge>
        }
      >
        <div className="p-5 space-y-4">

          {/* CTM USDT-as-payment */}
          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={ctmUsdtFlag} onChange={(e) => setCtmUsdtFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                CTM USDT-as-payment
                <Hint className="ml-1.5" title="CTM USDT-as-payment">
                  <p>Adds USDT as an <span className="font-semibold">extra</span> payment option on Community Token Market listings — it does <span className="font-semibold">not</span> remove PKR. When creating a listing the maker picks one currency: PKR (bank/wallet) <span className="font-semibold">or</span> USDT (on-chain BEP20/Aptos, or an exchange transfer). Code path is ready — QA a full SELL + BUY USDT trade on staging before enabling in production.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: ctm_usdt_payment_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          {/* Messaging inbox */}
          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={messagingFlag} onChange={(e) => setMessagingFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Messaging inbox
                <Hint className="ml-1.5" title="Messaging inbox">
                  <p>Reveals the persistent counterparty Messaging inbox (dropdown + pages) and starts writing per-pair chat threads / trade episodes. Users can also find and message each other by username with no shared trade required — either side can block/report from the thread.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: messaging_inbox_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          {/* Admin email notifications */}
          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={adminEmailFlag} onChange={(e) => setAdminEmailFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Admin email notifications
                <Hint className="ml-1.5" title="Admin email notifications">
                  <p>Also emails critical admin alerts (withdrawal failures, reverted txs, unattributed deposits) to <span className="font-mono">ADMIN_ALERT_EMAIL</span>, on top of the in-app bell, web push and Telegram DM. Only payloads marked email-eligible ever send.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: admin_email_notifs_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          {/* Taker-first settlement — code interlock lifted 2026-07-07; this flag is now live */}
          <label className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 cursor-pointer hover:bg-amber-500/10 transition-colors">
            <input type="checkbox" checked={takerFirstFlag} onChange={(e) => setTakerFirstFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Taker-sends-first settlement
                <Hint kind="issue" className="ml-1.5" title="Taker-sends-first settlement">
                  <p><b>Moves real money and is LIVE.</b> On a BUY ad the taker (crypto seller) transfers their crypto FIRST, then the merchant pays fiat (SELL ads are unchanged). Both markets are code-ready (<span className="font-mono">TAKER_FIRST_MARKET_READY</span> = true for USDT &amp; CTM), so turning this ON reorders every new BUY-ad trade immediately. Run one small buy-ad trade right after enabling to confirm the flow.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: taker_first_settlement_enabled</p>
                </Hint>
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">Moves real money and is live.</p>
            </div>
          </label>

          {/* No-KYC taker */}
          <label className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 cursor-pointer hover:bg-amber-500/10 transition-colors">
            <input type="checkbox" checked={nokycFlag} onChange={(e) => setNokycFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                No-KYC taker access
                <Hint kind="issue" className="ml-1.5" title="No-KYC taker access">
                  <p>Lets an un-verified user TAKE trades (respond to someone else&apos;s ad) without KYC, subject to the PKR limits below. Creating an ad still always requires approved KYC. Applies to both USDT &amp; CTM.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: nokyc_taker_enabled</p>
                </Hint>
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">Lets unverified users take trades.</p>
            </div>
          </label>

          {nokycFlag && (
            <div className="rounded-xl border border-border p-4 space-y-4">
              <SubSection label="No-KYC limits (PKR)" />
              <FieldGrid cols={3}>
                <Field label="Max per trade" hint="Single-trade ceiling for an un-verified taker (default 20,000).">
                  <input className={inputCls} type="number" min="0" value={nokycPerTrade} onChange={(e) => setNokycPerTrade(e.target.value)} placeholder="20000" />
                </Field>
                <Field label="Max per day" hint="Rolling 24h volume ceiling (default 60,000).">
                  <input className={inputCls} type="number" min="0" value={nokycDaily} onChange={(e) => setNokycDaily(e.target.value)} placeholder="60000" />
                </Field>
                <Field label="Lifetime ceiling" hint="Total no-KYC volume before KYC is forced (default 150,000).">
                  <input className={inputCls} type="number" min="0" value={nokycCeiling} onChange={(e) => setNokycCeiling(e.target.value)} placeholder="150000" />
                </Field>
                <Field label="Max open trades" hint="Simultaneous open trades an un-verified taker may hold (default 1).">
                  <input className={inputCls} type="number" min="0" value={nokycMaxOpen} onChange={(e) => setNokycMaxOpen(e.target.value)} placeholder="1" />
                </Field>
              </FieldGrid>
            </div>
          )}

          {/* Seller "payment not received" / reject-proof — defaults ON */}
          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={proofRejectFlag} onChange={(e) => setProofRejectFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Seller &ldquo;Payment not received&rdquo; <Badge variant="success" size="sm">default ON</Badge>
                <Hint className="ml-1.5" title="Seller Payment not received">
                  <p>Lets a seller bounce the buyer&apos;s payment proof back to the unpaid step with a written reason (fake screenshot, wrong amount, wrong account, not received) instead of confirming or opening a full dispute. The buyer then re-uploads or disputes. Applies to USDT &amp; CTM, classic flow. Turn OFF to hide the button (sellers fall back to confirm-or-dispute).</p>
                  <p className="font-mono text-xs text-text-muted">Setting: trade_proof_reject_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          {proofRejectFlag && (
            <div className="rounded-xl border border-border p-4">
              <Field label="Max rejections before auto-dispute" hint="After this many rejections on one trade, the next rejection opens a dispute instead of bouncing again (default 2). Stops a seller stonewalling a buyer who really paid.">
                <input className={inputCls} type="number" min="1" value={proofRejectMax} onChange={(e) => setProofRejectMax(e.target.value)} placeholder="2" />
              </Field>
            </div>
          )}

          {/* Buyer cancel-after-pay grace window */}
          <div className="rounded-xl border border-border p-4">
            <Field
              label="Buyer cancel-after-payment window (minutes)"
              hint="0 (default) = once the buyer marks a trade paid, they can't cancel — only dispute. Set to e.g. 10 to let the buyer self-cancel a trade they marked paid but didn't actually send, starting that many minutes after upload. The seller can never cancel after the buyer has paid. Applies to USDT & CTM."
            >
              <input className={inputCls} type="number" min="0" value={buyerCancelAfterPayMin} onChange={(e) => setBuyerCancelAfterPayMin(e.target.value)} placeholder="0" />
            </Field>
          </div>

          {/* Channels (Telegram-style broadcast tab) — defaults ON */}
          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={channelsFlag} onChange={(e) => setChannelsFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Channels tab <Badge variant="success" size="sm">default ON</Badge>
                <Hint className="ml-1.5" title="Channels tab">
                  <p>Telegram-style broadcast Channels alongside Messages — users create text-only channels, discover public ones, or join private ones via invite link. Turn OFF to hide the tab and reject writes (existing channels/messages are kept, not deleted).</p>
                  <p className="font-mono text-xs text-text-muted">Setting: channels_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          {/* Voice messages (DMs + channels) — defaults ON */}
          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={voiceFlag} onChange={(e) => setVoiceFlag(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Voice messages <Badge variant="success" size="sm">default ON</Badge>
                <Hint className="ml-1.5" title="Voice messages">
                  <p>Record-and-send voice notes in Messages (60s) and Channels (2 min). Turn OFF to hide the mic and reject new voice uploads and voice posts — voice notes already sent stay playable until the retention sweep removes them.</p>
                  <p className="font-mono text-xs text-text-muted">Setting: voice_messages_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          {channelsFlag && (
            <div className="rounded-xl border border-border p-4 space-y-4">
              <SubSection label="Channel caps" />
              <FieldGrid cols={2}>
                <Field label="Max channels owned per user" hint="How many channels a single user may create/own at once (default 5).">
                  <input className={inputCls} type="number" min="1" value={channelsMaxPerUser} onChange={(e) => setChannelsMaxPerUser(e.target.value)} placeholder="5" />
                </Field>
                <Field label="Max members per channel" hint="Hard cap on subscribers a single channel can accumulate (default 10,000).">
                  <input className={inputCls} type="number" min="1" value={channelsMaxMembers} onChange={(e) => setChannelsMaxMembers(e.target.value)} placeholder="10000" />
                </Field>
              </FieldGrid>
            </div>
          )}

          <div className="flex justify-end">
            <Button size="sm" loading={betaSaving} onClick={saveBeta}>Save Feature Settings</Button>
          </div>
        </div>
      </Accordion>

      {/* ══ Media Retention & Storage ═════════════════════════════════════════ */}
      <Accordion hint={<Hint title="About this section">Payment proofs + trade-chat images are only useful while an order is live or could still be disputed/refunded. When ON, a daily sweep deletes that media across <strong>every payment-proof surface</strong> — USDT marketplace, CTM marketplace, gas orders (CryptoGasPies) and instant-buy — for orders in a <strong>settled state</strong> older than the window below. It <strong>never</strong> touches an order with an <strong>open dispute or pending refund</strong>, and it <strong>never</strong> touches <strong>KYC documents</strong>, <strong> admin uploads (logos)</strong> or support-chat images. Cloudinary charges nothing per delete, so this is pure storage saving.</Hint>}
        title="Media Retention & Storage"
        subtitle="Auto-delete old trade images to reclaim Cloudinary storage (KYC is never touched)"
        open={mediaOpen}
        onToggle={() => setMediaOpen((v) => !v)}
        badge={mediaEnabled ? <Badge variant="success" size="sm">ON · {mediaDays || '30'}d</Badge> : <Badge variant="outline" size="sm">OFF</Badge>}
      >
        <div className="p-5 space-y-5">

          <label className="flex items-start gap-3 rounded-xl border border-border p-3 cursor-pointer hover:bg-surface/40 transition-colors">
            <input type="checkbox" checked={mediaEnabled} onChange={(e) => setMediaEnabled(e.target.checked)} className="mt-0.5 accent-primary w-4 h-4" />
            <div>
              <p className="text-sm font-medium text-text-primary">
                Enable daily auto-purge
                <Hint className="ml-1.5" title="Enable daily auto-purge">
                  <p>OFF by default. Turning it on schedules a daily purge; turning it off stops future purges (already-deleted images are gone).</p>
                  <p className="font-mono text-xs text-text-muted">Setting: media_retention_enabled</p>
                </Hint>
              </p>
            </div>
          </label>

          <Field label="Retention window (days)" hint="Delete trade media this many days AFTER a trade settles. Recommended ≥30 to protect the dispute window.">
            <input className={inputCls} type="number" min="1" value={mediaDays} onChange={(e) => setMediaDays(e.target.value)} placeholder="30" />
          </Field>

          {mediaLastRun && (
            <div className="rounded-xl border border-border bg-surface/50 p-3 text-xs text-text-muted">
              <span className="font-semibold text-text-primary">Last run:</span> {fmtDateTime(mediaLastRun.at)} · deleted <strong>{mediaLastRun.deleted}</strong> image(s) across {mediaLastRun.scanned} record(s) (window {mediaLastRun.days}d{mediaLastRun.forced ? ', manual' : ''}).
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="secondary" loading={mediaRunning} onClick={runMediaRetentionNow}>Run purge now</Button>
            <Button size="sm" loading={mediaSaving} onClick={saveMediaRetention}>Save Retention Settings</Button>
          </div>
        </div>
      </Accordion>

      {/* ══ Pricing Guardrails ════════════════════════════════════════════════ */}
      <Accordion hint={<Hint title="About this section">New / edited listings must price within ±X% of <strong>our own marketplace</strong> average (USDT: average of active USDT ads · CTM: average of that token&apos;s listings). This blocks deceptive off-market prices. Set to <strong>0</strong> to disable a guardrail. When a coin/token has no listings yet, the first listings set the market and are not restricted.</Hint>}
        title="Pricing Guardrails"
        subtitle="Max % a listing's price may deviate from the marketplace average (anti-scam)"
        open={pricingOpen}
        onToggle={() => setPricingOpen((v) => !v)}
        badge={<Badge variant="success" size="sm">±{usdtMargin || '5'}% / ±{ctmMargin || '5'}%</Badge>}
      >
        <div className="p-5 space-y-5">
          <FieldGrid cols={2}>
            <Field label="USDT margin (%)" hint="e.g. 5 = a USDT ad must be within ±5% of the marketplace average. 0 = off.">
              <input className={inputCls} type="number" min="0" step="0.5" value={usdtMargin} onChange={(e) => setUsdtMargin(e.target.value)} placeholder="5" />
            </Field>
            <Field label="CTM token margin (%)" hint="e.g. 5 = a token listing must be within ±5% of that token's average. 0 = off.">
              <input className={inputCls} type="number" min="0" step="0.5" value={ctmMargin} onChange={(e) => setCtmMargin(e.target.value)} placeholder="5" />
            </Field>
          </FieldGrid>
          <p className="text-xs text-text-muted pt-1">
            Bid bands (anti-scam)
            <Hint className="ml-1.5" title="Bid bands">A bid must price within ±X% of the <strong>listed price</strong> of the ad/listing it targets, so a wildly off bid can&apos;t be used to bait a maker. Set to <strong>0</strong> to disable.</Hint>
          </p>
          <FieldGrid cols={2}>
            <Field label="USDT bid margin (%)" hint="e.g. 10 = a USDT bid must be within ±10% of the ad's listed price. 0 = off.">
              <input className={inputCls} type="number" min="0" step="0.5" value={usdtBidMargin} onChange={(e) => setUsdtBidMargin(e.target.value)} placeholder="10" />
            </Field>
            <Field label="CTM bid margin (%)" hint="e.g. 10 = a token bid must be within ±10% of the listing's price. 0 = off.">
              <input className={inputCls} type="number" min="0" step="0.5" value={ctmBidMargin} onChange={(e) => setCtmBidMargin(e.target.value)} placeholder="10" />
            </Field>
          </FieldGrid>
          <div className="flex justify-end">
            <Button size="sm" loading={marginSaving} onClick={savePricing}>Save Pricing Guardrails</Button>
          </div>
        </div>
      </Accordion>

      {/* ══ Trade Limits ══════════════════════════════════════════════════════ */}
      <Accordion hint={<Hint title="About this section">Caps how many in-progress trades a user can be part of at once (buyer OR seller, USDT + CTM combined). This stops one person collecting payment from several counterparties without delivering. Checked for <strong>both</strong> parties when a trade opens. Set to <strong>0</strong> for unlimited.</Hint>}
        title="Trade Limits"
        subtitle="Max simultaneous active trades per user (anti-scam concurrency cap)"
        open={limitsOpen}
        onToggle={() => setLimitsOpen((v) => !v)}
        badge={<Badge variant="success" size="sm">{maxConcurrent || '3'} / {maxConcurrentDispute || '1'}</Badge>}
      >
        <div className="p-5 space-y-5">
          <FieldGrid cols={2}>
            <Field label="Max active trades" hint="Normal cap per user (recommended 3). 0 = unlimited.">
              <input className={inputCls} type="number" min="0" value={maxConcurrent} onChange={(e) => setMaxConcurrent(e.target.value)} placeholder="3" />
            </Field>
            <Field label="Max with open dispute" hint="Reduced cap while a user has an unresolved dispute (recommended 1). 0 = unlimited.">
              <input className={inputCls} type="number" min="0" value={maxConcurrentDispute} onChange={(e) => setMaxConcurrentDispute(e.target.value)} placeholder="1" />
            </Field>
          </FieldGrid>
          <div className="border-t border-border pt-4">
            <Field label="Cap-exempt accounts" hint="Test / staff accounts that bypass the cap entirely. Comma-separated usernames or user IDs. Leave blank for none. Real users stay capped.">
              <input className={inputCls} value={bypassUserIds} onChange={(e) => setBypassUserIds(e.target.value)} placeholder="awazedil223, test_seller, …" />
            </Field>
            <p className="text-xs text-warning mt-2">For testing only — exempt accounts can hold unlimited simultaneous trades. Clear this list before launch.</p>
          </div>
          <div className="flex justify-end">
            <Button size="sm" loading={limitsSaving} onClick={saveLimits}>Save Trade Limits</Button>
          </div>
        </div>
      </Accordion>

      {/* ══ Gas Order Limits ══════════════════════════════════════════════════ */}
      <Accordion hint={<Hint title="About this section">Counts orders that are unpaid, paid and awaiting delivery, or being sent. Delivered, expired, cancelled and refunded orders free up a slot. Higher trader ranks can hold more at once. Guests are not affected (they have per-IP and daily-spend limits). Allowed range is 1–50.</Hint>}
        title="Gas Order Limits"
        subtitle="How many gas orders a signed-in user can have in progress at once, by rank"
        open={gasLimitsOpen}
        onToggle={() => setGasLimitsOpen((v) => !v)}
        badge={<Badge variant="success" size="sm">{GAS_LIMIT_RANKS.map((r) => gasLimits[r.badge] || r.fallback).join(' / ')}</Badge>}
      >
        <div className="p-5 space-y-5">
          {GAS_LIMIT_RANKS.map((r) => (
            <Field key={r.badge} label={`${r.label} (max open orders)`} hint={`Default ${r.fallback}.`}>
              <input
                className={inputCls}
                type="number"
                min="1"
                max="50"
                value={gasLimits[r.badge] ?? ''}
                onChange={(e) => setGasLimits((prev) => ({ ...prev, [r.badge]: e.target.value }))}
                placeholder={String(r.fallback)}
              />
            </Field>
          ))}
          <div className="flex justify-end">
            <Button size="sm" loading={gasLimitsSaving} onClick={saveGasLimits}>Save Gas Order Limits</Button>
          </div>
        </div>
      </Accordion>

      {/* ══ Branchless Wallets ════════════════════════════════════════════════ */}
      <Accordion
        title="Branchless Wallets"
        subtitle="Mobile wallet accounts shown to PKR customers (JazzCash, Easypaisa)"
        open={walletOpen}
        onToggle={() => setWalletOpen((v) => !v)}
        badge={(jcConfigured || epConfigured) ? <Badge variant="success" size="sm">Active</Badge> : <Badge variant="outline" size="sm">None set</Badge>}
      >
        <div className="p-5 space-y-6">

          {/* JazzCash */}
          <ProviderCard
            label="JazzCash"
            configured={jcConfigured}
            visibility={vis('gas_pkr_jazzcash_enabled', 'JazzCash')}
            icon={<div className="w-8 h-8 rounded-lg bg-[#CC0000]/10 flex items-center justify-center text-sm font-bold text-[#CC0000]">JC</div>}
          >
            <LogoUploadField logoUrl={jcLogo} onLogoUrlChange={setJcLogo} />
            <Field label="Account Name" hint="Full name on the JazzCash account">
              <input className={inputCls} placeholder="e.g. Muhammad Fazal Elahi" value={jcName} onChange={(e) => setJcName(e.target.value)} />
            </Field>
            <Field label="Account / Payment Number" hint="Registered JazzCash number (03XXXXXXXXX)">
              <input className={inputCls} placeholder="e.g. 03001234567" value={jcNumber} onChange={(e) => setJcNumber(e.target.value)} />
            </Field>
            <div className="flex justify-end">
              <Button size="sm" loading={jcSaving} onClick={saveJazzCash}>Save JazzCash</Button>
            </div>
          </ProviderCard>

          {/* Easypaisa */}
          <ProviderCard
            label="Easypaisa"
            configured={epConfigured}
            visibility={vis('gas_pkr_easypaisa_enabled', 'Easypaisa')}
            icon={<div className="w-8 h-8 rounded-lg bg-[#00A651]/10 flex items-center justify-center text-sm font-bold text-[#00A651]">EP</div>}
          >
            <LogoUploadField logoUrl={epLogo} onLogoUrlChange={setEpLogo} />
            <Field label="Account Name" hint="Full name on the Easypaisa account">
              <input className={inputCls} placeholder="e.g. Muhammad Fazal Elahi" value={epName} onChange={(e) => setEpName(e.target.value)} />
            </Field>
            <Field label="Account / Payment Number" hint="Registered Easypaisa number (03XXXXXXXXX)">
              <input className={inputCls} placeholder="e.g. 03001234567" value={epNumber} onChange={(e) => setEpNumber(e.target.value)} />
            </Field>
            <div className="flex justify-end">
              <Button size="sm" loading={epSaving} onClick={saveEasypaisa}>Save Easypaisa</Button>
            </div>
          </ProviderCard>

        </div>
      </Accordion>

      {/* ══ EMIs / Fintechs ══════════════════════════════════════════════════ */}
      <Accordion
        title="EMIs / Fintechs"
        subtitle="Digital banking accounts shown to PKR customers (Nayapay, Sadapay)"
        open={emiOpen}
        onToggle={() => setEmiOpen((v) => !v)}
        badge={(npConfigured || spConfigured) ? <Badge variant="success" size="sm">Active</Badge> : <Badge variant="outline" size="sm">None set</Badge>}
      >
        <div className="p-5 space-y-6">

          {/* Nayapay */}
          <ProviderCard
            label="Nayapay"
            configured={npConfigured}
            visibility={vis('gas_pkr_nayapay_enabled', 'Nayapay')}
            icon={<div className="w-8 h-8 rounded-lg bg-purple-500/15 flex items-center justify-center text-sm font-bold text-purple-600 dark:text-purple-400">NP</div>}
          >
            <LogoUploadField logoUrl={npLogo} onLogoUrlChange={setNpLogo} />
            <Field label="Account Name" hint="Full name on the Nayapay account">
              <input className={inputCls} placeholder="e.g. Muhammad Fazal Elahi" value={npName} onChange={(e) => setNpName(e.target.value)} />
            </Field>
            <Field label="Account / IBAN" hint="Nayapay account number or IBAN">
              <input className={inputCls + ' font-mono'} placeholder="e.g. 03001234567 or PK…" value={npNumber} onChange={(e) => setNpNumber(e.target.value)} />
            </Field>
            <div className="flex justify-end">
              <Button size="sm" loading={npSaving} onClick={saveNayapay}>Save Nayapay</Button>
            </div>
          </ProviderCard>

          {/* Sadapay */}
          <ProviderCard
            label="Sadapay"
            configured={spConfigured}
            visibility={vis('gas_pkr_sadapay_enabled', 'Sadapay')}
            icon={<div className="w-8 h-8 rounded-lg bg-orange-500/15 flex items-center justify-center text-sm font-bold text-orange-600 dark:text-orange-400">SP</div>}
          >
            <LogoUploadField logoUrl={spLogo} onLogoUrlChange={setSpLogo} />
            <Field label="Account Name" hint="Full name on the Sadapay account">
              <input className={inputCls} placeholder="e.g. Muhammad Fazal Elahi" value={spName} onChange={(e) => setSpName(e.target.value)} />
            </Field>
            <Field label="Account / IBAN" hint="Sadapay account number or IBAN">
              <input className={inputCls + ' font-mono'} placeholder="e.g. 03001234567 or PK…" value={spNumber} onChange={(e) => setSpNumber(e.target.value)} />
            </Field>
            <div className="flex justify-end">
              <Button size="sm" loading={spSaving} onClick={saveSadapay}>Save Sadapay</Button>
            </div>
          </ProviderCard>

        </div>
      </Accordion>

      {/* ══ Commercial Banks ══════════════════════════════════════════════════ */}
      <Accordion
        title="Commercial Banks"
        subtitle="Bank account shown to PKR customers paying via bank transfer"
        open={bankOpen}
        onToggle={() => setBankOpen((v) => !v)}
        badge={bkConfigured ? <Badge variant="success" size="sm">Configured</Badge> : <Badge variant="outline" size="sm">Not set</Badge>}
      >
        <div className="p-5">
          <ProviderCard
            label="Bank Transfer"
            configured={bkConfigured}
            visibility={vis('gas_pkr_bank_enabled', 'Bank Transfer')}
            icon={<div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-sm font-bold text-primary">BK</div>}
          >
            <LogoUploadField logoUrl={bkLogo} onLogoUrlChange={setBkLogo} />
            <Field label="Bank" hint="Select your bank">
              <select className={selectCls} value={bkName} onChange={(e) => setBkName(e.target.value)}>
                <option value="">— Select bank —</option>
                {PK_BANKS.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </Field>
            <Field label="Account Holder Name" hint="Full name exactly as on your account">
              <input className={inputCls} placeholder="e.g. Muhammad Fazal Elahi" value={bkAccName} onChange={(e) => setBkAccName(e.target.value)} />
            </Field>
            <Field label="IBAN" hint="24-character Pakistani IBAN (PK + 22 digits)">
              <input
                className={inputCls + ' font-mono tracking-wide uppercase'}
                placeholder="PK36HABB0000123456789012"
                value={bkIban}
                onChange={(e) => setBkIban(e.target.value.toUpperCase())}
                maxLength={24}
              />
            </Field>
            <Field label="Account Number" hint="Optional if IBAN is provided">
              <input className={inputCls + ' font-mono'} placeholder="e.g. 01234567890101" value={bkAccNo} onChange={(e) => setBkAccNo(e.target.value)} />
            </Field>
            <div className="flex justify-end">
              <Button size="sm" loading={bkSaving} onClick={saveBank}>Save Bank Details</Button>
            </div>
          </ProviderCard>
        </div>
      </Accordion>

      {/* ══ Crypto Deposit Addresses ══════════════════════════════════════════ */}
      <Accordion
        title="Crypto Deposit Addresses"
        subtitle="Platform wallet addresses where customers send USDT to pay for gas orders"
        open={cryptoOpen}
        onToggle={() => setCryptoOpen((v) => !v)}
        badge={(bep20Set || aptosSet) ? <Badge variant="success" size="sm">Configured</Badge> : <Badge variant="outline" size="sm">Not set</Badge>}
      >
        <div className="p-5 space-y-6">

          {/* BEP20 */}
          <ProviderCard
            label="USDT BEP20 (BSC)"
            configured={bep20Set}
            visibility={vis('gas_usdt_bep20_enabled', 'USDT BEP20')}
            icon={<div className="w-8 h-8 rounded-lg bg-yellow-500/15 flex items-center justify-center text-sm font-bold text-yellow-700 dark:text-yellow-300">BNB</div>}
          >
            <LogoUploadField logoUrl={bep20Logo} onLogoUrlChange={setBep20Logo} />
            <Field label="Deposit Address" hint={bep20Set ? 'Override — using DB value' : 'Leave blank to auto-use hot wallet'}>
              <input
                className={inputCls + ' font-mono text-xs'}
                placeholder="0x… (leave blank to auto-use hot wallet)"
                value={bep20Addr}
                onChange={(e) => setBep20Addr(e.target.value)}
              />
            </Field>
          </ProviderCard>

          {/* Aptos */}
          <ProviderCard
            label="USDT Aptos"
            configured={aptosSet}
            visibility={vis('gas_usdt_aptos_enabled', 'USDT Aptos')}
            icon={<div className="w-8 h-8 rounded-lg bg-teal-500/15 flex items-center justify-center text-sm font-bold text-teal-700 dark:text-teal-300">APT</div>}
          >
            <LogoUploadField logoUrl={aptosLogo} onLogoUrlChange={setAptosLogo} />
            <Field label="Deposit Address" hint="64-char Aptos address">
              <input
                className={inputCls + ' font-mono text-xs'}
                placeholder="0x… (64-char Aptos address)"
                value={aptosAddr}
                onChange={(e) => setAptosAddr(e.target.value)}
              />
            </Field>
          </ProviderCard>

          <div className="flex justify-end">
            <Button size="sm" loading={cryptoSaving} onClick={saveCrypto}>Save Addresses</Button>
          </div>

          <p className="text-xs text-text-muted px-1">
            Other deposit addresses (TRC20, ERC20) are managed in the <strong>Wallet</strong> section of the admin panel.
          </p>
        </div>
      </Accordion>

      {/* ══ Homepage Top Offers ═══════════════════════════════════════════════ */}
      <Accordion
        title="Homepage Top Offers"
        subtitle="Control which USDT offers are featured in the homepage Top Offers section"
        open={offersOpen}
        onToggle={() => setOffersOpen((v) => !v)}
        badge={<Badge variant="success" size="sm">{offersMode === 'top' ? 'Top recommended' : offersMode === 'latest' ? 'Latest' : 'Manually pinned'}</Badge>}
      >
        <div className="p-5 space-y-4">
          <div className="space-y-2">
            {([
              { value: 'top' as const, label: 'Show top recommended offers', hint: 'Ranked by trust score, completion rate, rating and trade volume.' },
              { value: 'latest' as const, label: 'Show latest offers', hint: 'Newest active offers first — gives more traders exposure.' },
              { value: 'pinned' as const, label: 'Manually pin offers', hint: 'Feature specific offers by their Ad IDs (top offers fill remaining slots).' },
            ]).map((opt) => (
              <label key={opt.value} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${offersMode === opt.value ? 'border-primary bg-primary/5' : 'border-border hover:bg-surface/40'}`}>
                <input
                  type="radio"
                  name="home_offers_mode"
                  checked={offersMode === opt.value}
                  onChange={() => setOffersMode(opt.value)}
                  className="mt-0.5 accent-primary"
                />
                <div>
                  <p className="text-sm font-medium text-text-primary">{opt.label}</p>
                  <p className="text-xs text-text-muted mt-0.5">{opt.hint}</p>
                </div>
              </label>
            ))}
          </div>

          {offersMode === 'pinned' && (
            <Field label="Pinned Ad IDs" hint="Comma-separated Ad IDs, shown in order. Find IDs in the Trades/Ads admin views.">
              <input
                className={inputCls + ' font-mono text-xs'}
                placeholder="adId1, adId2, adId3, adId4"
                value={pinnedAdIds}
                onChange={(e) => setPinnedAdIds(e.target.value)}
              />
            </Field>
          )}

          <div className="flex justify-end">
            <Button size="sm" loading={offersSaving} onClick={saveOffers}>Save Top Offers</Button>
          </div>
        </div>
      </Accordion>

      {/* ══ Advanced / Other Settings ═════════════════════════════════════════ */}
      {otherRows.length > 0 && (
        <Accordion
          title="Advanced Settings"
          subtitle={`${otherRows.length} other configuration values`}
          open={advOpen}
          onToggle={() => setAdvOpen((v) => !v)}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-surface/40">
                <tr>
                  <th className="text-left px-5 py-2.5 font-medium text-text-muted w-52">Key</th>
                  <th className="text-left px-4 py-2.5 font-medium text-text-muted w-44">Current Value</th>
                  <th className="text-left px-4 py-2.5 font-medium text-text-muted w-36">Last Updated</th>
                  <th className="px-4 py-2.5 w-16" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {otherRows.map((row) => {
                  const sensitive  = isSensitive(row.key)
                  const revealed   = showSensitive[row.key]
                  const isEditing  = editKey === row.key
                  const isReadonly = row.key === 'next_evm_derivation_index'
                  return (
                    <tr key={row.key} className="hover:bg-surface/30">
                      <td className="px-5 py-3 align-top">
                        <p className="font-mono text-xs text-text-primary break-all">{row.key}</p>
                        {isReadonly && <Badge variant="warning" size="sm" className="mt-1">System-managed</Badge>}
                      </td>
                      <td className="px-4 py-3 align-top">
                        {isEditing ? (
                          <div className="space-y-1.5">
                            <input
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                              className="w-full px-2.5 py-1.5 border border-border rounded-lg text-xs font-mono bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary"
                              autoFocus
                              onKeyDown={(e) => { if (e.key === 'Enter') saveEdit(row.key); if (e.key === 'Escape') setEditKey(null) }}
                            />
                            <div className="flex gap-1.5">
                              <Button size="sm" loading={editSaving} onClick={() => saveEdit(row.key)}>Save</Button>
                              <Button size="sm" variant="secondary" onClick={() => setEditKey(null)} disabled={editSaving}>Cancel</Button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs text-text-secondary break-all">
                              {sensitive && !revealed ? maskValue(row.value) : (row.value || <span className="text-text-muted italic">empty</span>)}
                            </span>
                            {sensitive && (
                              <button onClick={() => setShowSensitive((p) => ({ ...p, [row.key]: !p[row.key] }))} className="text-xs text-text-muted hover:text-primary underline flex-shrink-0">
                                {revealed ? 'Hide' : 'Show'}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-xs text-text-muted">{fmtDateTime(row.updatedAt)}</td>
                      <td className="px-4 py-3 align-top text-right">
                        {isReadonly ? (
                          <span className="text-xs text-text-muted" title="System-managed — do not edit">Read-only</span>
                        ) : !isEditing && (
                          <Button size="sm" variant="ghost" onClick={() => { setEditKey(row.key); setEditValue(row.value) }}>Edit</Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Accordion>
      )}

      <div className="bg-surface rounded-xl border border-border px-5 py-4 text-xs text-text-muted">
        <p className="font-semibold text-text-secondary text-sm mb-1">Infrastructure Secrets</p>
        <p>Private keys, wallet seeds, database credentials, and blockchain RPC keys are stored as Railway environment variables and are never exposed here.</p>
      </div>
    </div>
  )
}
