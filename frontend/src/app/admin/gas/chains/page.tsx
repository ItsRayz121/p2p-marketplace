'use client'
import { AddressText } from '@/components/ui/AddressText'
import { useState, useCallback, useEffect, useRef } from 'react'
import { adminApi, type AdminGasChain, type GasChainCheckResult, type AdminGasToken, type AdminDepositToken, type TokenLookupResult, type GasChainLookupResult, type TokenAddressLookupResult } from '@/lib/api'
import { CHAIN_META, CHAIN_CATEGORIES, ADDRESS_TYPES } from '@/lib/chainTokenStandards'
import { useAdminLogoUpload } from '@/hooks/useAdminLogoUpload'
import { invalidateLogoCache } from '@/hooks/useLogoRegistry'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { EmptyState } from '@/components/ui/EmptyState'
import { Button } from '@/components/ui/Button'
import { Globe, Coins } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Input } from '@/components/ui/Input'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Modal } from '@/components/ui/Modal'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { useAuthStore } from '@/store/auth.store'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'
import { Section } from '@/components/ui/Section'

// ─── Types ────────────────────────────────────────────────────────────────────

type Tab = 'chains' | 'tokens'

// ─── Chain Form ───────────────────────────────────────────────────────────────

interface ChainFormState {
  name: string
  slug: string
  symbol: string
  category: string
  networkLabel: string
  addressType: string
  logoUrl: string
  explorerBase: string
  backendChainId: string
  platformFeeUsdt: string
  alertThresholdUsd: string
  pauseThresholdUsd: string
  defaultMinAmount: string
  defaultMaxUsdValue: string
  displayOrder: string
  isActive: boolean
  readinessState: string
  // Operational / chain-registry fields
  chainType: string
  rpcUrl: string
  rpcUrlFallback: string
  feeMethod: string
  fixedFeeUsd: string
  coingeckoId: string
  isPaymentEnabled: boolean
  depositAddressOverride: string
  usdtContractAddress: string
  usdtDecimals: string
  // EVM network added in the panel: delivery works from these alone (no code change)
  evmChainId: string
  nativeDecimals: string
}

const BLANK_CHAIN: ChainFormState = {
  name: '', slug: '', symbol: '', category: '', networkLabel: '',
  addressType: 'EVM', logoUrl: '', explorerBase: '', backendChainId: '',
  platformFeeUsdt: '0.25', alertThresholdUsd: '', pauseThresholdUsd: '',
  defaultMinAmount: '', defaultMaxUsdValue: '',
  displayOrder: '0', isActive: false, readinessState: 'inactive',
  chainType: 'EVM', rpcUrl: '', rpcUrlFallback: '', feeMethod: 'EVM_RPC',
  fixedFeeUsd: '', coingeckoId: '', isPaymentEnabled: false,
  depositAddressOverride: '', usdtContractAddress: '', usdtDecimals: '6',
  evmChainId: '', nativeDecimals: '18',
}

// Chains with hand-written delivery code. Anything else with chain type EVM + an EVM
// chain ID is delivered by the generic EVM engine using the settings in this form.
const BUILTIN_BACKEND_IDS = ['TRON','BSC','OPBNB','ETH','BASE','ARB','OP','MATIC','AVAX','SOL','TON','SUI','APT']
function isAddedEvmChain(c: { chainType?: string | null; evmChainId?: number | null; backendChainId?: string | null }): boolean {
  return c.chainType === 'EVM' && !!c.evmChainId && !!c.backendChainId && !BUILTIN_BACKEND_IDS.includes(c.backendChainId)
}

// ─── Token Form ───────────────────────────────────────────────────────────────

interface TokenFormState {
  chainConfigId: string
  name: string
  symbol: string
  tokenType: string
  contractAddress: string
  logoUrl: string
  priceSymbol: string
  platformFeeUsdt: string   // blank = inherit from chain
  minAmount: string         // blank = inherit from chain
  maxUsdValue: string       // blank = inherit from chain
  presetAmounts: string
  displayOrder: string
  isActive: boolean
}

const BLANK_TOKEN: TokenFormState = {
  chainConfigId: '', name: '', symbol: '', tokenType: 'native',
  contractAddress: '', logoUrl: '', priceSymbol: '',
  platformFeeUsdt: '', minAmount: '', maxUsdValue: '',
  presetAmounts: '', displayOrder: '0', isActive: true,
}

// Recommended public RPC endpoints per chain type — used as placeholders and
// one-click fills so admins aren't left guessing what URL each engine expects.
const RPC_SUGGESTIONS: Record<string, { primary: string; fallback: string }> = {
  EVM:    { primary: 'https://bsc-dataseed.binance.org/',           fallback: 'https://bsc.publicnode.com' },
  APTOS:  { primary: 'https://fullnode.mainnet.aptoslabs.com/v1',   fallback: 'https://aptos-mainnet.public.blastapi.io/v1' },
  TRON:   { primary: 'https://api.trongrid.io',                     fallback: 'https://tron-rpc.publicnode.com' },
  SOLANA: { primary: 'https://api.mainnet-beta.solana.com',         fallback: 'https://solana-rpc.publicnode.com' },
  TON:    { primary: 'https://toncenter.com/api/v2/jsonRPC',        fallback: 'https://ton-rpc.publicnode.com' },
  SUI:    { primary: 'https://fullnode.mainnet.sui.io',             fallback: 'https://sui-rpc.publicnode.com' },
}

// Gas chain category → Deposit Chain Registry slug. Lets the token modal pull
// verified tokens (and run CoinGecko lookups) from the deposit registry without
// requiring backendChainId to be wired first.
const CATEGORY_TO_DEPOSIT_SLUG: Record<string, string> = {
  ethereum: 'ethereum', bnb: 'bsc', tron: 'tron', solana: 'solana',
  ton: 'ton', sui: 'sui', aptos: 'aptos', avalanche: 'avalanche',
  polygon: 'polygon', arbitrum: 'arbitrum', optimism: 'optimism',
  base: 'base', bitcoin: 'bitcoin',
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function presetDisplay(amounts: number[]): string {
  return Array.isArray(amounts) ? amounts.join(', ') : ''
}

function isNonDirectImageUrl(url: string): boolean {
  if (!url) return false
  try {
    const u = new URL(url)
    const blockedHosts = ['drive.google.com', 'share.google.com', 'docs.google.com']
    if (blockedHosts.some((h) => u.hostname === h || u.hostname.endsWith('.' + h))) return true
    const imageExts = ['.png', '.jpg', '.jpeg', '.svg', '.webp', '.gif']
    const hasImageExt = imageExts.some((ext) => u.pathname.toLowerCase().endsWith(ext))
    const trustedHosts = ['res.cloudinary.com', 'githubusercontent.com', 'cryptologos.cc', 'icons8.com']
    const isTrustedHost = trustedHosts.some((h) => u.hostname.includes(h))
    return !hasImageExt && !isTrustedHost
  } catch {
    return false
  }
}

function parsePresets(raw: string): number[] {
  return raw.split(',').map((s) => parseFloat(s.trim())).filter((n) => !isNaN(n) && n > 0)
}

// Resolve effective value (token override → chain default → fallback)
function resolveEffective(tokenVal: string, chainDefault: number | null, fallback: number): number {
  const tv = parseFloat(tokenVal)
  if (!isNaN(tv) && tv > 0) return tv
  return chainDefault ?? fallback
}

// ─── Logo Upload Field ────────────────────────────────────────────────────────

function LogoUploadField({
  logoUrl,
  onLogoUrlChange,
}: {
  logoUrl: string
  onLogoUrlChange: (url: string) => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const { upload, uploading, error: uploadError } = useAdminLogoUpload()
  const [imgError, setImgError] = useState(false)

  const urlWarn = isNonDirectImageUrl(logoUrl)

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setImgError(false)
    try {
      const url = await upload(file)
      onLogoUrlChange(url)
    } catch { /* error shown via uploadError */ }
    e.target.value = ''
  }

  return (
    <div className="col-span-2 space-y-2">
      <label className="text-xs font-medium text-text-muted block">Logo</label>

      {logoUrl && !imgError && (
        <div className="flex items-center gap-3 p-2 bg-surface rounded-lg border border-border">
          <img
            src={logoUrl}
            alt="Logo preview"
            className="w-10 h-10 rounded-full object-contain border border-border"
            onError={() => setImgError(true)}
          />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-text-muted truncate">{logoUrl}</p>
          </div>
          <button
            type="button"
            onClick={() => { onLogoUrlChange(''); setImgError(false) }}
            className="text-danger text-xs hover:underline flex-shrink-0"
          >
            Remove
          </button>
        </div>
      )}
      {logoUrl && imgError && (
        <div className="flex items-center gap-2 px-3 py-2 bg-danger/10 border border-danger/20 rounded-lg text-danger text-xs">
          <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          Image failed to load — URL may be broken or blocked by CORS.
        </div>
      )}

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
          className="w-full border border-border rounded-lg px-3 py-2 text-sm"
        />
        {urlWarn && (
          <p className="text-xs text-warning mt-1">
            Warning: this URL does not look like a direct image link. Google Drive share links are not supported — use a direct CDN or upload the file instead.
          </p>
        )}
      </div>

      {uploadError && <p className="text-xs text-danger">{uploadError}</p>}
    </div>
  )
}

// ─── Inherit hint component ───────────────────────────────────────────────────

function InheritHint({ label, value }: { label: string; value: string | number | null }) {
  if (value == null) return null
  return (
    <p className="text-xs text-text-muted mt-0.5">
      Chain default: <span className="font-medium text-text-primary">{value}</span>. Leave blank to inherit.
    </p>
  )
}

// ─── Archived section (collapsed list at the bottom of each tab) ──────────────

function ArchivedSection({
  title, count, open, onToggle, children,
}: {
  title: string
  count: number
  open: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-border bg-surface/40">
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between px-4 py-3 text-left"
      >
        <span className="text-sm font-semibold text-text-muted">
          {title} <span className="ml-1 text-text-muted/70">({count})</span>
        </span>
        <span className={`text-text-muted transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>
      </button>
      {open && <div className="px-3 pb-3 space-y-2">{children}</div>}
    </div>
  )
}

/** "Min 1 · Max $5" */
function limitText(min: number | string | null | undefined, max: number | string | null | undefined): string {
  return [min != null ? `Min ${min}` : null, max != null ? `Max $${max}` : null].filter(Boolean).join(' · ')
}

/** "$0.25 (chain)": where the value comes from is shown on wide screens only. */
function WithSource({ text }: { text: string }) {
  const i = text.indexOf(' (')
  return i < 0 ? <>{text}</> : <span title={text}>{text.slice(0, i)}<span className="max-lg:hidden">{text.slice(i)}</span></span>
}

function ArchivedRow({
  slug, logoUrl, type, title, subtitle, busy, canDelete, onUnarchive, onDelete,
}: {
  slug: string
  logoUrl: string | null
  type: 'chain' | 'token'
  title: string
  subtitle: string
  busy: boolean
  canDelete: boolean
  onUnarchive: () => void
  onDelete: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 py-2">
      <div className="flex items-center gap-2 min-w-0">
        <EntityLogo type={type} slug={slug} logoUrl={logoUrl} size="sm" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-text-primary truncate">{title}</p>
          {subtitle && <code className="text-xs text-text-muted">{subtitle}</code>}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Button size="sm" variant="ghost" disabled={busy} onClick={onUnarchive}>
          {busy ? '…' : 'Unarchive'}
        </Button>
        {canDelete && (
          <Button size="sm" variant="ghost" onClick={onDelete}>Delete</Button>
        )}
      </div>
    </div>
  )
}

// ─── Chain Modal ─────────────────────────────────────────────────────────────

function ChainModal({
  editing,
  form,
  setForm,
  chains,
  onSave,
  onClose,
  saving,
  error,
}: {
  editing: AdminGasChain | null
  form: ChainFormState
  setForm: (f: ChainFormState) => void
  chains: AdminGasChain[]
  onSave: () => void
  onClose: () => void
  saving: boolean
  error: string
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchResult, setSearchResult] = useState<GasChainLookupResult | null>(null)
  const [searchErr, setSearchErr] = useState<string | null>(null)

  async function handleAutoFill() {
    if (!searchQuery.trim()) return
    setSearching(true)
    setSearchResult(null)
    setSearchErr(null)
    try {
      const result = await adminApi.lookupGasChain(searchQuery.trim())
      setSearchResult(result)
      setForm({
        ...form,
        name:         result.suggestedName        || form.name,
        slug:         result.suggestedSlug        || form.slug,
        symbol:       result.suggestedSymbol      || form.symbol,
        category:     result.suggestedCategory    || form.category,
        addressType:  result.suggestedAddressType || form.addressType,
        networkLabel: result.suggestedNetworkLabel|| form.networkLabel,
        explorerBase: result.suggestedExplorerBase|| form.explorerBase,
        logoUrl:      result.suggestedLogoUrl     || form.logoUrl,
      })
    } catch (e) {
      setSearchErr(e instanceof Error ? e.message : 'Lookup failed')
    } finally {
      setSearching(false)
    }
  }

  function field(key: keyof ChainFormState) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm({ ...form, [key]: e.target.value })
  }

  function setLogoUrl(url: string) { setForm({ ...form, logoUrl: url }) }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={editing ? `Edit: ${editing.name}` : 'Add New Chain'}
      size="lg"
      footer={
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button className="flex-1" onClick={onSave} disabled={saving || !form.name || !form.slug || !form.symbol}>
            {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Chain'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">

          {/* ── Auto-fill search (new chain only) ── */}
          {!editing && (
            <div className="space-y-2">
              <label className="text-xs font-medium text-text-muted block">Auto-fill from name or symbol</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="e.g. tron, solana, bnb…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleAutoFill()}
                  className="flex-1 border border-border rounded-lg px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => void handleAutoFill()}
                  disabled={searching || !searchQuery.trim()}
                  className="shrink-0 px-3 py-2 text-xs font-medium bg-primary text-white rounded-lg hover:bg-primary/90 disabled:opacity-50 transition-colors"
                >
                  {searching ? 'Searching…' : 'Auto-fill'}
                </button>
              </div>
              {searchErr && <p className="text-xs text-danger">{searchErr}</p>}
              {searchResult && (
                <div className={`text-xs px-3 py-2 rounded-lg border ${
                  searchResult.confidence === 'high'    ? 'bg-success/10 border-success/30 text-success' :
                  searchResult.confidence === 'partial' ? 'bg-warning/10 border-warning/30 text-warning' :
                                                          'bg-surface border-border text-text-muted'
                }`}>
                  <span className="font-semibold capitalize">{searchResult.confidence} confidence</span>
                  {' '}— fields pre-filled. Review before saving.
                  {searchResult.warnings.length > 0 && (
                    <ul className="mt-1 list-disc list-inside space-y-0.5">
                      {searchResult.warnings.map((w, i) => <li key={i}>{w}</li>)}
                    </ul>
                  )}
                </div>
              )}
              <div className="border-t border-border" />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="text-xs font-medium text-text-muted block mb-1">Chain Name *</label>
              <Input placeholder="e.g. TRON" value={form.name} onChange={field('name')} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Slug (unique ID) *</label>
              <Input placeholder="e.g. TRON" value={form.slug} onChange={field('slug')} disabled={!!editing} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Native Symbol *</label>
              <Input placeholder="e.g. TRX" value={form.symbol} onChange={field('symbol')} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Category *</label>
              <select
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
                value={form.category}
                onChange={(e) => {
                  const cat = e.target.value
                  const meta = CHAIN_CATEGORIES.find((c) => c.value === cat)
                  const chainMeta = CHAIN_META[cat]
                  setForm({
                    ...form,
                    category: cat,
                    addressType: meta?.addressType ?? form.addressType,
                    networkLabel: form.networkLabel || chainMeta?.networkLabel || '',
                    symbol: form.symbol || chainMeta?.nativeSymbol || '',
                    explorerBase: form.explorerBase || chainMeta?.explorerBase || '',
                  })
                }}
              >
                <option value="">Select...</option>
                {CHAIN_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
              {form.category && CHAIN_META[form.category] && (
                <p className="text-xs text-text-muted mt-0.5">
                  Address format: <span className="font-medium text-text-primary">{CHAIN_META[form.category]?.addressFormat.example}</span>
                </p>
              )}
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Network Label *</label>
              <Input placeholder="e.g. TRC20" value={form.networkLabel} onChange={field('networkLabel')} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Address Type *</label>
              <select className="w-full border border-border rounded-lg px-3 py-2 text-sm" value={form.addressType} onChange={field('addressType')}>
                {ADDRESS_TYPES.map((a) => (
                  <option key={a.value} value={a.value}>{a.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Backend Chain ID</label>
              {(() => {
                // Build set of backendChainIds already in use by OTHER chains
                const taken = new Set(
                  chains
                    .filter((c) => c.id !== editing?.id && c.backendChainId)
                    .map((c) => c.backendChainId as string)
                )
                const GAS_CHAINS = BUILTIN_BACKEND_IDS
                // An EVM network added in this panel is wired by its EVM chain ID below,
                // not by picking a built-in engine.
                if (form.chainType === 'EVM' && form.evmChainId.trim()) {
                  return (
                    <div className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-surface text-text-primary">
                      {(form.backendChainId && !GAS_CHAINS.includes(form.backendChainId) ? form.backendChainId : form.slug.toUpperCase()) || 'Slug'}
                      <span className="text-text-muted"> · set from the EVM chain ID</span>
                    </div>
                  )
                }
                return (
                  <select className="w-full border border-border rounded-lg px-3 py-2 text-sm" value={form.backendChainId} onChange={field('backendChainId')}>
                    <option value="">Not deliverable yet</option>
                    {GAS_CHAINS.map((id) => {
                      const inUse = taken.has(id)
                      return (
                        <option key={id} value={id} disabled={inUse}>
                          {id}{inUse ? ' (already assigned)' : ''}
                        </option>
                      )
                    })}
                  </select>
                )
              })()}
              {form.backendChainId && (
                <p className="text-xs text-text-muted mt-0.5">
                  Delivery engine will process orders for this chain via the <span className="font-medium text-text-primary">{form.backendChainId}</span> hot wallet.
                </p>
              )}
            </div>

            {/* ── Chain-level defaults (inherited by tokens) ── */}
            <div className="col-span-2 pt-1">
              <div className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2 border-t border-border pt-3">
                Token Defaults (inherited by new tokens)
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Default Platform Fee (USDT) * <Hint title="Default Platform Fee (USDT)">Fixed USDT fee per order — inherited by tokens unless overridden.</Hint></label>
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="e.g. 0.25"
                value={form.platformFeeUsdt}
                onChange={field('platformFeeUsdt')}
              />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Default Min Amount <Hint title="Default Min Amount">Minimum native amount. Inherited by tokens that have no override.</Hint></label>
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="e.g. 0.1"
                value={form.defaultMinAmount}
                onChange={field('defaultMinAmount')}
              />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Default Max USD Value <Hint title="Default Max USD Value">Maximum order value in USD. Inherited by tokens that have no override.</Hint></label>
              <Input
                type="number"
                min="0"
                step="1"
                placeholder="e.g. 100"
                value={form.defaultMaxUsdValue}
                onChange={field('defaultMaxUsdValue')}
              />
            </div>

            {/* ── Operational thresholds ── */}
            <div className="col-span-2 pt-1">
              <div className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2 border-t border-border pt-3">
                Operational Thresholds
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Alert Threshold (USD) <Hint title="Alert Threshold (USD)">Send alert email below this USD wallet balance.</Hint></label>
              <Input
                type="number"
                min="0"
                step="1"
                placeholder="e.g. 50"
                value={form.alertThresholdUsd}
                onChange={field('alertThresholdUsd')}
              />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Pause Threshold (USD) <Hint title="Pause Threshold (USD)">Wallet auto-pauses below this USD balance.</Hint></label>
              <Input
                type="number"
                min="0"
                step="1"
                placeholder="e.g. 10"
                value={form.pauseThresholdUsd}
                onChange={field('pauseThresholdUsd')}
              />
            </div>

            <LogoUploadField logoUrl={form.logoUrl} onLogoUrlChange={setLogoUrl} />
            <div className="col-span-2">
              <label className="text-xs font-medium text-text-muted block mb-1">Explorer Base URL</label>
              <Input placeholder="https://tronscan.org/#" value={form.explorerBase} onChange={field('explorerBase')} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Display Order</label>
              <Input type="number" value={form.displayOrder} onChange={field('displayOrder')} />
            </div>
            <div className="flex items-center gap-2 pt-5">
              <input
                id="chain-active"
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                className="w-4 h-4 accent-primary"
              />
              <label htmlFor="chain-active" className="text-sm font-medium text-text-primary">Active</label>
            </div>
            <div className="col-span-2">
              <label className="text-xs font-medium text-text-muted block mb-1">Readiness State <Hint title="Readiness State">Controls frontend badge and whether chain appears on the public gas page.</Hint></label>
              <select
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
                value={form.readinessState}
                onChange={field('readinessState')}
              >
                <option value="inactive">Inactive — hidden from public, not orderable</option>
                <option value="testing">Testing — hidden from public, internal only</option>
                <option value="beta">Beta — visible with Beta badge, orderable</option>
                <option value="stable">Stable — visible with Stable badge, orderable</option>
              </select>
            </div>

            {/* ── Operational / Chain Registry ── */}
            <div className="col-span-2 pt-1">
              <div className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-2 border-t border-border pt-3">
                Operational Config (Chain Registry) <Hint title="Operational config">These fields run the automatic price, fee, balance and payment checks. No code change is needed when they are filled in correctly.</Hint>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Chain Type * <Hint title="Chain Type">Controls which scanning and delivery engine is used.</Hint></label>
              <select className="w-full border border-border rounded-lg px-3 py-2 text-sm" value={form.chainType} onChange={field('chainType')}>
                <option value="EVM">EVM (Ethereum-compatible)</option>
                <option value="TRON">TRON</option>
                <option value="APTOS">Aptos</option>
                <option value="SOLANA">Solana</option>
                <option value="TON">TON</option>
                <option value="SUI">SUI</option>
                <option value="CUSTOM">Custom (requires code plugin)</option>
              </select>
            </div>

            {form.chainType === 'EVM' && (
              <div className="col-span-2 rounded-lg border border-border bg-surface px-3 py-3 space-y-3">
                <div>
                  <div className="text-sm font-medium text-text-primary">New EVM network <Hint title="New EVM network">
                    For an EVM chain that isn&apos;t built in (e.g. Pharos). Fill the EVM chain ID and RPC URL below,
                    save, then use <span className="font-medium text-text-primary">Test</span> on the chain row:
                    set up the hot wallet, fund it, add the coin, and activate. Users pay as they do today; gas is sent
                    automatically. Leave blank for built-in chains (BSC, Base, …).
                  </Hint></div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium text-text-muted block mb-1">EVM Chain ID <Hint title="EVM Chain ID">From the chain&apos;s docs or chainlist.org. Checked against the RPC before going live.</Hint></label>
                    <Input
                      type="number"
                      min="1"
                      step="1"
                      placeholder="e.g. 688688"
                      value={form.evmChainId}
                      onChange={field('evmChainId')}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-text-muted block mb-1">Native Coin Decimals <Hint title="Native Coin Decimals">Almost always 18.</Hint></label>
                    <Input
                      type="number"
                      min="1"
                      max="36"
                      step="1"
                      placeholder="18"
                      value={form.nativeDecimals}
                      onChange={field('nativeDecimals')}
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Fee Estimation Method</label>
              <select className="w-full border border-border rounded-lg px-3 py-2 text-sm" value={form.feeMethod} onChange={field('feeMethod')}>
                <option value="EVM_RPC">EVM RPC (eth_gasPrice)</option>
                <option value="TRON_API">Tron API</option>
                <option value="APTOS_API">Aptos API</option>
                <option value="SOLANA_API">Solana API</option>
                <option value="TON_API">TON API</option>
                <option value="FIXED">Fixed (use value below)</option>
                <option value="CUSTOM">Custom (code only)</option>
              </select>
            </div>

            {form.feeMethod === 'FIXED' && (
              <div className="col-span-2">
                <label className="text-xs font-medium text-text-muted block mb-1">Fixed Fee (USD)</label>
                <input
                  type="number"
                  min="0"
                  step="0.0001"
                  placeholder="e.g. 0.50"
                  value={form.fixedFeeUsd}
                  onChange={(e) => setForm({ ...form, fixedFeeUsd: e.target.value })}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm"
                />
              </div>
            )}

            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">CoinGecko ID <Hint title="CoinGecko ID">Used for automatic price feed. Find on CoinGecko coin page URL.</Hint></label>
              <input
                type="text"
                placeholder="e.g. aptos, binancecoin, tron"
                value={form.coingeckoId}
                onChange={(e) => setForm({ ...form, coingeckoId: e.target.value })}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
              />
            </div>

            <div className="flex items-center gap-2 pt-5">
              <input
                id="chain-payment"
                type="checkbox"
                checked={form.isPaymentEnabled}
                onChange={(e) => setForm({ ...form, isPaymentEnabled: e.target.checked })}
                className="w-4 h-4 accent-primary"
              />
              <label htmlFor="chain-payment" className="text-sm font-medium text-text-primary">Accept USDT Payments</label>
            </div>

            <div className="col-span-2">
              <label className="text-xs font-medium text-text-muted block mb-1">Primary RPC URL <Hint title="Primary RPC URL">Used for fee estimation and balance monitoring on this chain.</Hint></label>
              <input
                type="url"
                placeholder={RPC_SUGGESTIONS[form.chainType]?.primary ?? 'https://...'}
                value={form.rpcUrl}
                onChange={(e) => setForm({ ...form, rpcUrl: e.target.value })}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
              />
              {!form.rpcUrl && RPC_SUGGESTIONS[form.chainType] && (
                <p className="text-xs text-blue-600 dark:text-blue-400 mt-0.5">
                  Recommended for {form.chainType}:{' '}
                  <button
                    type="button"
                    className="font-mono underline hover:text-blue-800 dark:hover:text-blue-300"
                    onClick={() => setForm({ ...form, rpcUrl: RPC_SUGGESTIONS[form.chainType]!.primary })}
                  >
                    {RPC_SUGGESTIONS[form.chainType]!.primary}
                  </button>
                  {' '}(click to fill)
                </p>
              )}
            </div>
            <div className="col-span-2">
              <label className="text-xs font-medium text-text-muted block mb-1">Fallback RPC URL <Hint title="Fallback RPC URL">Several allowed, separated by commas. Used in order if the primary fails.</Hint></label>
              <input
                type="text"
                placeholder={RPC_SUGGESTIONS[form.chainType]?.fallback ?? 'https://...'}
                value={form.rpcUrlFallback}
                onChange={(e) => setForm({ ...form, rpcUrlFallback: e.target.value })}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
              />
              {!form.rpcUrlFallback && RPC_SUGGESTIONS[form.chainType] && (
                <p className="text-xs text-blue-600 dark:text-blue-400 mt-0.5">
                  Recommended:{' '}
                  <button
                    type="button"
                    className="font-mono underline hover:text-blue-800 dark:hover:text-blue-300"
                    onClick={() => setForm({ ...form, rpcUrlFallback: RPC_SUGGESTIONS[form.chainType]!.fallback })}
                  >
                    {RPC_SUGGESTIONS[form.chainType]!.fallback}
                  </button>
                  {' '}(click to fill)
                </p>
              )}
            </div>

            <div className="col-span-2">
              <label className="text-xs font-medium text-text-muted block mb-1">USDT Contract Address <Hint title="USDT Contract Address">USDT token contract on this chain (for payment detection).</Hint></label>
              <input
                type="text"
                placeholder="0x55d398326f99059fF775485246999027B3197955"
                value={form.usdtContractAddress}
                onChange={(e) => setForm({ ...form, usdtContractAddress: e.target.value })}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">USDT Decimals</label>
              <input
                type="number"
                min="0"
                max="18"
                placeholder="6"
                value={form.usdtDecimals}
                onChange={(e) => setForm({ ...form, usdtDecimals: e.target.value })}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Deposit Address Override</label>
              <input
                type="text"
                placeholder="Leave blank to use mnemonic-derived address"
                value={form.depositAddressOverride}
                onChange={(e) => setForm({ ...form, depositAddressOverride: e.target.value })}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
              />
            </div>
          </div>

          {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  )
}

// ─── Chain readiness check (EVM networks added in the panel) ─────────────────

function ChainCheckModal({
  chain,
  isSuperAdmin,
  onClose,
  onChanged,
}: {
  chain: AdminGasChain
  isSuperAdmin: boolean
  onClose: () => void
  onChanged: () => void
}) {
  const [result, setResult] = useState<GasChainCheckResult | null>(null)
  const [running, setRunning] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [settingUp, setSettingUp] = useState(false)

  const run = useCallback(async () => {
    setRunning(true)
    setError(null)
    try {
      setResult(await adminApi.checkGasChain(chain.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check failed')
    } finally {
      setRunning(false)
    }
  }, [chain.id])

  useEffect(() => { void run() }, [run])

  async function setupHotWallet() {
    setSettingUp(true)
    setError(null)
    try {
      await adminApi.setupGasChainHotWallet(chain.id)
      onChanged()
      await run()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not set up the hot wallet')
    } finally {
      setSettingUp(false)
    }
  }

  const hotWalletMissing = result?.items.some((i) => i.key === 'hot_wallet' && !i.ok) ?? false
  const blockers = result?.items.filter((i) => i.blocking && !i.ok) ?? []

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`Test ${chain.name}`}
      size="lg"
      footer={
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={onClose}>Close</Button>
          <Button className="flex-1" onClick={() => void run()} disabled={running}>
            {running ? 'Testing…' : 'Test again'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {result && !running && (
          <div className={`rounded-lg border px-3 py-2 text-sm ${result.ok ? 'border-success/30 bg-success/10 text-success' : 'border-warning/30 bg-warning/10 text-warning'}`}>
            {result.ok
              ? <>Ready. Activate the chain and set it to Beta or Stable to start selling {result.symbol}.</>
              : <>{blockers.length} {blockers.length === 1 ? 'step' : 'steps'} left before this chain can go live.</>}
          </div>
        )}

        {result?.hotWalletAddress && (
          <div>
            <div className="text-xs font-medium text-text-muted mb-1">Hot wallet (fund it with {result.symbol} on {chain.name})</div>
            <div className="font-mono text-sm text-text-primary break-all select-all">{result.hotWalletAddress}</div>
          </div>
        )}

        {hotWalletMissing && (
          isSuperAdmin
            ? <Button onClick={() => void setupHotWallet()} disabled={settingUp}>{settingUp ? 'Setting up…' : 'Set up hot wallet'}</Button>
            : <p className="text-xs text-text-muted">A super admin needs to set up the hot wallet.</p>
        )}

        {error && <p className="text-sm text-danger">{error}</p>}

        {running && !result && <LoadingState message="Checking the chain…" />}

        {result && (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {result.items.map((i) => (
              <li key={i.key} className="flex gap-3 px-3 py-2">
                <span
                  aria-hidden
                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${i.ok ? 'bg-success' : i.blocking ? 'bg-danger' : 'bg-warning'}`}
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-text-primary">
                    {i.label}
                    <span className="sr-only">{i.ok ? ' — passed' : i.blocking ? ' — must fix' : ' — warning'}</span>
                  </div>
                  <div className="text-xs text-text-muted break-words">{i.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

// ─── Token Modal ─────────────────────────────────────────────────────────────

function TokenModal({
  editing,
  form,
  setForm,
  chains,
  onSave,
  onClose,
  saving,
  error,
}: {
  editing: AdminGasToken | null
  form: TokenFormState
  setForm: (f: TokenFormState) => void
  chains: AdminGasChain[]
  onSave: () => void
  onClose: () => void
  saving: boolean
  error: string
}) {
  const [lookupResult, setLookupResult] = useState<TokenLookupResult | null>(null)
  const [looking, setLooking] = useState(false)
  const [lookupErr, setLookupErr] = useState<string | null>(null)

  // Address-first auto-fill state
  const [addrLookup, setAddrLookup] = useState<TokenAddressLookupResult | null>(null)
  const [addrLooking, setAddrLooking] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Keep latest form in a ref so the debounced callback reads fresh values
  const formRef = useRef(form)
  useEffect(() => { formRef.current = form })

  function field(key: keyof TokenFormState) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm({ ...form, [key]: e.target.value })
  }

  function setLogoUrl(url: string) { setForm({ ...form, logoUrl: url }) }

  const selectedChain = chains.find((c) => c.id === form.chainConfigId) ?? null
  const chainMeta = selectedChain ? CHAIN_META[selectedChain.category] : null
  // Deposit-registry slug for this gas chain — drives CoinGecko lookup and the
  // import-token chips. Derived from category so it works before delivery wiring.
  const depositSlug = selectedChain ? CATEGORY_TO_DEPOSIT_SLUG[selectedChain.category] ?? null : null

  // Tokens already registered (and verified) in the Deposit Chain Registry for
  // this chain — offered as one-click imports so admins don't re-type addresses.
  // Some chains were registered under an alias slug (e.g. 'avax' vs 'avalanche'),
  // so we try the canonical slug first and fall back to known aliases.
  const [depositTokens, setDepositTokens] = useState<AdminDepositToken[]>([])
  useEffect(() => {
    if (!depositSlug) { setDepositTokens([]); return }
    let cancelled = false
    const SLUG_ALT: Record<string, string[]> = { avalanche: ['avax'], ton: ['the-open-network'] }
    const slugsToTry = [depositSlug, ...(SLUG_ALT[depositSlug] ?? [])]
    ;(async () => {
      for (const s of slugsToTry) {
        try {
          const d = await adminApi.getDepositTokens(s)
          const active = (d.tokens ?? []).filter((t) => t.isActive)
          if (!cancelled && active.length > 0) { setDepositTokens(active); return }
        } catch { /* try next alias */ }
      }
      if (!cancelled) setDepositTokens([])
    })()
    return () => { cancelled = true }
  }, [depositSlug])
  const tokenStandards = chainMeta?.tokenStandards ?? [
    { value: 'native', label: 'Native Gas', isNative: true, hasContract: false },
    { value: 'erc20',  label: 'ERC-20 (Fungible Token)',    hasContract: true  },
  ]
  // "token" is the legacy DB value before named standards were introduced — treat it as hasContract=true
  const selectedStandard = tokenStandards.find((s) => s.value === form.tokenType)
    ?? (form.tokenType !== 'native'
      ? { value: form.tokenType, label: form.tokenType, hasContract: true }
      : tokenStandards[0])

  // Debounced address-first auto-fill: fires 800ms after user stops typing a valid address
  useEffect(() => {
    const addr = form.contractAddress.trim()
    const regex = chainMeta?.addressFormat.regex
    const canLookup = selectedStandard?.hasContract && addr && regex && new RegExp(regex).test(addr) && selectedChain?.slug

    if (!canLookup) {
      setAddrLookup(null)
      return
    }

    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      setAddrLooking(true)
      setAddrLookup(null)
      try {
        const result = await adminApi.lookupGasTokenByAddress(addr, selectedChain!.slug)
        setAddrLookup(result)
        const cur = formRef.current
        setForm({
          ...cur,
          name:        (!cur.name        && result.name)    ? result.name    : cur.name,
          symbol:      (!cur.symbol      && result.symbol)  ? result.symbol  : cur.symbol,
          priceSymbol: (!cur.priceSymbol && result.symbol)  ? result.symbol  : cur.priceSymbol,
          logoUrl:     (!cur.logoUrl     && result.logoUrl) ? result.logoUrl : cur.logoUrl,
        })
      } catch {
        // non-fatal — user can still fill manually
      } finally {
        setAddrLooking(false)
      }
    }, 800)

    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.contractAddress, selectedChain?.slug, selectedStandard?.hasContract])

  async function handleCoinGeckoLookup() {
    if (!form.symbol || !depositSlug) return
    setLooking(true)
    setLookupResult(null)
    setLookupErr(null)
    try {
      const result = await adminApi.lookupDepositToken(form.symbol, depositSlug)
      setLookupResult(result)
      if (result.address) setForm({ ...form, contractAddress: result.address })
    } catch (e) {
      setLookupErr(e instanceof Error ? e.message : 'Lookup failed')
    } finally {
      setLooking(false)
    }
  }

  // One-click fill from a deposit-registry token (already verified there).
  function importDepositToken(t: AdminDepositToken) {
    const contractStd = chainMeta?.tokenStandards.find((s) => s.hasContract)?.value ?? 'token'
    setForm({
      ...form,
      name:            t.symbol,
      symbol:          t.symbol,
      priceSymbol:     t.symbol,
      tokenType:       t.address ? contractStd : 'native',
      contractAddress: t.address ?? '',
    })
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={editing ? `Edit: ${editing.name}` : 'Add New Token'}
      size="lg"
      footer={
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button className="flex-1" onClick={onSave} disabled={saving || !form.name || !form.chainConfigId || !form.priceSymbol}>
            {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Token'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
          {/* Inheritance info banner */}
          {selectedChain && (
            <div className="px-3 py-2 bg-primary/5 border border-primary/20 rounded-lg text-xs text-text-muted">
              Token config inherits from <span className="font-semibold text-text-primary">{selectedChain.name}</span> chain defaults.
              Fields left blank will use the chain&apos;s values.
            </div>
          )}

          {/* Delivery-capability notice for non-native tokens */}
          {form.tokenType && form.tokenType !== 'native' && (
            <div className="px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-xs text-amber-800 dark:text-amber-300">
              <span className="font-semibold">Token delivery is gated.</span> This token stays
              &ldquo;coming soon&rdquo; on the public gas page until a super-admin clicks
              <span className="font-semibold"> Go Live</span> on its row — do that only after funding the chain&apos;s
              hot wallet with this token <span className="font-semibold">and</span> enough native coin for gas.
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="text-xs font-medium text-text-muted block mb-1">Chain *</label>
              <select
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
                value={form.chainConfigId}
                disabled={!!editing}
                onChange={(e) => {
                  const newChainId = e.target.value
                  const newChain = chains.find((c) => c.id === newChainId)
                  const newMeta = newChain ? CHAIN_META[newChain.category] : null
                  const firstStandard = newMeta?.tokenStandards[0]?.value ?? 'native'
                  setForm({
                    ...form,
                    chainConfigId: newChainId,
                    tokenType: firstStandard,
                    contractAddress: '',
                  })
                }}
              >
                <option value="">Select chain...</option>
                {chains.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.slug})</option>)}
              </select>
            </div>

            {/* One-click import of verified tokens from the Deposit Chain Registry */}
            {!editing && depositTokens.length > 0 && (
              <div className="col-span-2 px-3 py-2 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                <p className="text-xs font-medium text-blue-900 dark:text-blue-200 mb-1.5">
                  Found in Deposit Chain Registry — click to fill:
                </p>
                <div className="flex flex-wrap gap-2">
                  {depositTokens.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => importDepositToken(t)}
                      className="px-3 py-1 text-xs font-medium rounded-full border border-blue-500/40 bg-surface text-blue-700 dark:text-blue-300 hover:bg-blue-500/15 transition-colors"
                      title={t.address ?? 'native asset'}
                    >
                      {t.symbol}{t.address ? '' : ' (native)'}
                      {(t.onChainVerified || t.trustWalletVerified) && ' ✓'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Token Name *</label>
              <Input placeholder="e.g. TRX" value={form.name} onChange={field('name')} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Symbol *</label>
              <Input placeholder="e.g. TRX" value={form.symbol} onChange={field('symbol')} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Token Type *</label>
              <select
                className="w-full border border-border rounded-lg px-3 py-2 text-sm"
                value={form.tokenType}
                onChange={(e) => {
                  const next = e.target.value
                  const std = tokenStandards.find((s) => s.value === next)
                  setForm({
                    ...form,
                    tokenType: next,
                    contractAddress: std?.hasContract ? form.contractAddress : '',
                  })
                }}
              >
                {tokenStandards.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
              {!selectedChain && (
                <p className="text-xs text-warning mt-0.5">Select a chain first to see correct token standards.</p>
              )}
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Price Symbol *</label>
              <Input placeholder="e.g. TRX, BNB, ETH" value={form.priceSymbol} onChange={field('priceSymbol')} />
            </div>
            {selectedStandard?.hasContract !== false && (
            <div className="col-span-2">
              <label className="text-xs font-medium text-text-muted block mb-1">
                Contract Address {selectedStandard?.hasContract ? '*' : ''}
              </label>
              <div className="flex gap-2">
                <Input
                  placeholder={chainMeta ? `e.g. ${chainMeta.addressFormat.example}` : '0x... or T...'}
                  value={form.contractAddress}
                  onChange={(e) => {
                    setForm({ ...form, contractAddress: e.target.value })
                  }}
                  className="flex-1"
                />
                {form.symbol && depositSlug && (
                  <button
                    type="button"
                    onClick={handleCoinGeckoLookup}
                    disabled={looking}
                    className="shrink-0 px-3 py-2 text-xs font-medium bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/30 rounded-lg hover:bg-blue-500/15 disabled:opacity-50 transition-colors"
                  >
                    {looking ? '…' : '🔍 CoinGecko'}
                  </button>
                )}
              </div>
              {chainMeta && form.contractAddress && !new RegExp(chainMeta.addressFormat.regex).test(form.contractAddress) && (
                <p className="text-xs text-danger mt-1">
                  Invalid format for {selectedChain?.category ?? 'this chain'}. Expected: {chainMeta.addressFormat.example}
                </p>
              )}
              {lookupErr && <p className="text-xs text-red-500 mt-1">{lookupErr}</p>}
              {/* Address-first auto-fill status */}
              {addrLooking && (
                <p className="text-xs text-text-muted mt-1 animate-pulse">Looking up contract…</p>
              )}
              {addrLookup && !addrLooking && (
                <div className="mt-2 flex gap-2 flex-wrap">
                  <span className={`text-xs px-2 py-0.5 rounded-full ${addrLookup.onChainVerified ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-surface-alt text-text-muted'}`}>
                    {addrLookup.onChainVerified ? '✓' : '–'} On-chain
                  </span>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${addrLookup.coingeckoVerified ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-surface-alt text-text-muted'}`}>
                    {addrLookup.coingeckoVerified ? '✓' : '–'} CoinGecko
                  </span>
                  {addrLookup.symbol && <span className="text-xs text-text-muted">symbol: {addrLookup.symbol}</span>}
                  {addrLookup.decimals != null && <span className="text-xs text-text-muted">decimals: {addrLookup.decimals}</span>}
                </div>
              )}
              {lookupResult && (
                <div className="mt-2 flex gap-2 flex-wrap">
                  <span className={`text-xs px-2 py-0.5 rounded-full ${lookupResult.coingeckoVerified ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-surface-alt text-text-muted'}`}>
                    {lookupResult.coingeckoVerified ? '✓' : '–'} CoinGecko
                  </span>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${lookupResult.onChainVerified ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-surface-alt text-text-muted'}`}>
                    {lookupResult.onChainVerified ? '✓' : '–'} On-chain
                  </span>
                  <span className={`text-xs px-2 py-0.5 rounded-full ${lookupResult.trustWalletVerified ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-surface-alt text-text-muted'}`}>
                    {lookupResult.trustWalletVerified ? '✓' : '–'} TrustWallet
                  </span>
                  {lookupResult.decimals != null && (
                    <span className="text-xs text-text-muted">decimals: {lookupResult.decimals}</span>
                  )}
                </div>
              )}
            </div>
            )}
            <LogoUploadField logoUrl={form.logoUrl} onLogoUrlChange={setLogoUrl} />

            {/* ── Per-token config overrides ── */}
            <div className="col-span-2 pt-1">
              <div className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-1 border-t border-border pt-3">
                Config Overrides
              </div>
              <p className="text-xs text-text-muted mb-2">
                Leave blank to inherit from the parent chain default.
              </p>
            </div>

            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Platform Fee (USDT)</label>
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder={selectedChain ? `Chain default: ${selectedChain.platformFeeUsdt}` : 'e.g. 0.25'}
                value={form.platformFeeUsdt}
                onChange={field('platformFeeUsdt')}
              />
              <InheritHint label="Platform fee" value={selectedChain?.platformFeeUsdt ?? null} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Min Amount</label>
              <Input
                type="number"
                step="any"
                min="0"
                placeholder={selectedChain?.defaultMinAmount != null ? `Chain default: ${selectedChain.defaultMinAmount}` : 'e.g. 0.1'}
                value={form.minAmount}
                onChange={field('minAmount')}
              />
              <InheritHint label="Min amount" value={selectedChain?.defaultMinAmount ?? null} />
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Max USD Value</label>
              <Input
                type="number"
                min="0"
                step="1"
                placeholder={selectedChain?.defaultMaxUsdValue != null ? `Chain default: ${selectedChain.defaultMaxUsdValue}` : 'e.g. 100'}
                value={form.maxUsdValue}
                onChange={field('maxUsdValue')}
              />
              <InheritHint label="Max USD value" value={selectedChain?.defaultMaxUsdValue ?? null} />
            </div>

            <div className="col-span-2">
              <label className="text-xs font-medium text-text-muted block mb-1">
                Preset Amounts (comma-separated) *
              </label>
              <Input placeholder="10, 50, 100, 200" value={form.presetAmounts} onChange={field('presetAmounts')} />
              <p className="text-xs text-text-muted mt-1">These appear as quick-select buttons on the buy page.</p>
            </div>
            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Display Order</label>
              <Input type="number" value={form.displayOrder} onChange={field('displayOrder')} />
            </div>
            <div className="flex items-center gap-2 pt-5">
              <input
                id="token-active"
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                className="w-4 h-4 accent-primary"
              />
              <label htmlFor="token-active" className="text-sm font-medium text-text-primary">Active</label>
            </div>
          </div>

          {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  )
}

// ─── Withdrawal Fees Panel ────────────────────────────────────────────────────

const WITHDRAWAL_FEE_NETWORKS = [
  { label: 'BNB (BEP20)', network: 'BEP20' },
  { label: 'Aptos', network: 'APTOS' },
]

function WithdrawalFeesPanel({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  /** Null until the settings are loaded: an unknown fee must not read as 0. */
  const [fees, setFees] = useState<Record<string, string> | null>(null)
  const [editing, setEditing] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    async function load() {
      try {
        const configs = await adminApi.getConfig()
        const map: Record<string, string> = {}
        configs.forEach((c) => {
          if (c.key.startsWith('withdrawal_gas_fee_') || c.key.startsWith('withdrawal_platform_fee_') || c.key.startsWith('network_fee_USDT_')) {
            map[c.key] = c.value
          }
        })
        setFees(map)
      } catch { /* the total then reads "—" */ }
    }
    load()
  }, [])

  function val(key: string) {
    return editing[key] ?? fees?.[key] ?? ''
  }

  const changed = Object.keys(editing).filter((k) => editing[k] !== (fees?.[k] ?? ''))
  const valid = changed.every((k) => editing[k]!.trim() !== '' && Number(editing[k]) >= 0)

  async function saveAll() {
    setSaving(true)
    setMsg(null)
    try {
      for (const key of changed) {
        const value = editing[key]!
        await adminApi.updateConfig({ key, value })
        // Kept per field, so if a later one fails the saved ones are not shown as unsaved.
        setFees((f) => ({ ...f, [key]: value }))
        setEditing((e) => { const n = { ...e }; delete n[key]; return n })
      }
      setMsg({ type: 'success', text: 'Fees saved.' })
      setTimeout(() => setMsg(null), 2500)
    } catch (err) {
      setMsg({ type: 'error', text: err instanceof Error ? err.message : 'Save failed' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Section
      title={<span className="text-sm">Wallet Withdrawal Fees</span>}
      hint={<Hint title="Wallet withdrawal fees">Charged when users withdraw from their platform wallet. Users see it split into Gas Fee + Platform Fee in the withdrawal window.</Hint>}
    >
      {msg && (
        <div role="status" className={`mx-3 mt-3 rounded-lg px-3 py-2 text-xs sm:mx-5 ${msg.type === 'success' ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'}`}>
          {msg.text}
        </div>
      )}
      <div className="divide-y divide-border">
        {WITHDRAWAL_FEE_NETWORKS.map(({ label, network }) => {
          const gasKey = `withdrawal_gas_fee_${network}`
          const platformKey = `withdrawal_platform_fee_${network}`
          // Until a gas fee is saved here, withdrawals are charged the older setting (requestWithdrawal does the same).
          const olderGas = Object.entries(fees ?? {}).find(([k]) => k.toUpperCase() === `NETWORK_FEE_USDT_${network}`)?.[1] ?? ''
          const total = (parseFloat(val(gasKey) || olderGas || '0') || 0) + (parseFloat(val(platformKey) || '0') || 0)
          return (
            <div key={network} className="px-3 py-2.5 sm:px-5">
              <p className="mb-1.5 flex justify-between gap-2 text-xs"><span className="font-semibold text-text-primary">{label}</span><span className="text-text-muted">Total {fees ? `${total.toFixed(4)} USDT` : '—'}</span></p>
              <div className="grid grid-cols-2 gap-3">
                {([['Gas Fee (USDT)', gasKey], ['Platform Fee (USDT)', platformKey]] as const).map(([text, key]) => (
                  <label key={key} className="block min-w-0 text-xs font-medium text-text-muted">
                    {text}
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      disabled={!isSuperAdmin || !fees}
                      value={val(key)}
                      onChange={(e) => setEditing((ed) => ({ ...ed, [key]: e.target.value }))}
                      placeholder={!fees ? '—' : (key === gasKey && olderGas) || '0'}
                      className="mt-1 w-full min-w-0 rounded-lg border border-border px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary disabled:bg-surface disabled:text-text-muted"
                    />
                  </label>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      {isSuperAdmin && (
        <div className="flex justify-end border-t border-border px-3 py-2.5 sm:px-5">
          <Button size="sm" disabled={changed.length === 0 || !valid} loading={saving} onClick={() => void saveAll()}>Save</Button>
        </div>
      )}
    </Section>
  )
}

// ─── Non-EVM Hot Wallet Setup Panel ──────────────────────────────────────────

const NON_EVM_BACKEND_IDS = new Set(['SOL', 'TON', 'SUI'])

interface HotWalletRow {
  id: string
  chain: string
  address: string
  friendlyAddress?: string | null
  isActive: boolean
}

/** Display form of a hot wallet address — user-friendly UQ… for TON, raw otherwise. */
function displayWalletAddress(w: HotWalletRow): string {
  return w.chain === 'TON' && w.friendlyAddress ? w.friendlyAddress : w.address
}

function NonEvmSetupPanel({
  chains,
  isSuperAdmin,
  onFlash,
}: {
  chains: AdminGasChain[]
  isSuperAdmin: boolean
  onFlash: (msg: string) => void
}) {
  const nonEvmChains = chains.filter(
    (c) => c.backendChainId && NON_EVM_BACKEND_IDS.has(c.backendChainId),
  )

  const [wallets, setWallets] = useState<Record<string, HotWalletRow | null | undefined>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [msgs, setMsgs] = useState<Record<string, { text: string; ok: boolean }>>({})

  const chainKey = nonEvmChains.map((c) => c.backendChainId).join(',')

  useEffect(() => {
    if (!nonEvmChains.length) return
    setWallets({})
    void Promise.all(
      nonEvmChains.map(async (c) => {
        try {
          const { wallets: ws } = await adminApi.listHotWallets(c.backendChainId!)
          setWallets((prev) => ({ ...prev, [c.backendChainId!]: ws[0] ?? null }))
        } catch {
          setWallets((prev) => ({ ...prev, [c.backendChainId!]: null }))
        }
      }),
    )
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chainKey])

  if (nonEvmChains.length === 0) return null

  async function handleSeed(backendChainId: string) {
    setBusy((b) => ({ ...b, [backendChainId]: true }))
    setMsgs((m) => ({ ...m, [backendChainId]: { text: '', ok: true } }))
    try {
      const result = await adminApi.addHotWallet(backendChainId)
      const seededRow: HotWalletRow = { id: result.id, chain: backendChainId, address: result.address, friendlyAddress: result.friendlyAddress, isActive: false }
      setWallets((w) => ({
        ...w,
        [backendChainId]: seededRow,
      }))
      setMsgs((m) => ({
        ...m,
        [backendChainId]: { text: `Wallet seeded: ${displayWalletAddress(seededRow)} — fund it, then click Activate.`, ok: true },
      }))
      onFlash(`${backendChainId} hot wallet created. Fund the address then activate it.`)
    } catch (e) {
      setMsgs((m) => ({
        ...m,
        [backendChainId]: { text: e instanceof Error ? e.message : 'Seed failed', ok: false },
      }))
    } finally {
      setBusy((b) => ({ ...b, [backendChainId]: false }))
    }
  }

  async function handleToggle(backendChainId: string, walletId: string) {
    setBusy((b) => ({ ...b, [backendChainId]: true }))
    setMsgs((m) => ({ ...m, [backendChainId]: { text: '', ok: true } }))
    try {
      const result = await adminApi.toggleHotWallet(walletId)
      setWallets((w) => ({
        ...w,
        [backendChainId]: { ...w[backendChainId]!, isActive: result.isActive },
      }))
      onFlash(`${backendChainId} hot wallet ${result.isActive ? 'activated' : 'deactivated'}.`)
    } catch (e) {
      setMsgs((m) => ({
        ...m,
        [backendChainId]: { text: e instanceof Error ? e.message : 'Action failed', ok: false },
      }))
    } finally {
      setBusy((b) => ({ ...b, [backendChainId]: false }))
    }
  }

  return (
    <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
      <div className="px-5 py-4 border-b border-border">
        <h3 className="text-sm font-semibold text-text-primary">
          Non-EVM Hot Wallet Setup
          <Hint className="ml-1.5" title="Non-EVM hot wallets">SOL, TON and SUI need a hot wallet made from your seed phrase. Seed it, fund it, activate it, then switch the chain on.</Hint>
        </h3>
      </div>
      <div className="divide-y divide-border">
        {nonEvmChains.map((chain) => {
          const bid = chain.backendChainId!
          const wallet = wallets[bid]
          const isBusy = busy[bid] ?? false
          const msg = msgs[bid]
          const loading = !(bid in wallets)

          return (
            <div key={bid} className="flex items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-1.5 whitespace-nowrap max-sm:[&_.rounded-full]:!px-1.5 max-sm:[&_.rounded-full]:!text-[10px]">
                  <EntityLogo type="chain" slug={chain.slug} logoUrl={chain.logoUrl} size="sm" />
                  <span className="min-w-0 truncate text-sm font-medium text-text-primary">{chain.name}</span>
                  {loading ? (
                    <Badge variant="default" size="sm">Checking…</Badge>
                  ) : wallet?.isActive ? (
                    <Badge variant="success" size="sm">Wallet active</Badge>
                  ) : wallet ? (
                    <><Badge variant="warning" size="sm">Not active</Badge><Hint title="Seeded, not active yet">Send {bid} to the address below, then press Activate. After that you can switch the chain on.</Hint></>
                  ) : (
                    <><Badge variant="danger" size="sm">No wallet</Badge><Hint title="Next step">Seed the wallet first, then fund it with {bid}.</Hint></>
                  )}
                  {chain.isActive && <Badge variant="success" size="sm">Chain on</Badge>}
                </div>

                {wallet?.address && (
                  <AddressText value={displayWalletAddress(wallet)} label="wallet address" />
                )}
                {msg?.text && (
                  <p className={`text-xs mt-1 ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</p>
                )}
              </div>

              {isSuperAdmin && !loading && (
                <div className="flex-shrink-0 flex gap-2">
                  {!wallet && (
                    <Button size="sm" variant="secondary" disabled={isBusy} onClick={() => void handleSeed(bid)}>
                      {isBusy ? 'Seeding…' : 'Seed'}
                    </Button>
                  )}
                  {wallet && (
                    <Button
                      size="sm"
                      variant={wallet.isActive ? 'ghost' : 'secondary'}
                      className="max-sm:!px-2 max-sm:text-xs"
                      disabled={isBusy}
                      onClick={() => void handleToggle(bid, wallet.id)}
                    >
                      {isBusy ? '…' : wallet.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function GasChainsAdminPage() {
  const user = useAuthStore((s) => s.user)
  const isSuperAdmin = user?.role === 'super_admin'

  const [tab, setTab] = useState<Tab>('chains')

  const [chains, setChains] = useState<AdminGasChain[]>([])
  const [chainsLoading, setChainsLoading] = useState(true)
  const [chainsError, setChainsError] = useState<string | null>(null)

  const [tokens, setTokens] = useState<AdminGasToken[]>([])
  const [tokensLoading, setTokensLoading] = useState(false)
  const [tokensError, setTokensError] = useState<string | null>(null)

  const [showChainModal, setShowChainModal] = useState(false)
  const [editingChain, setEditingChain] = useState<AdminGasChain | null>(null)
  const [checkingChain, setCheckingChain] = useState<AdminGasChain | null>(null)
  const [chainForm, setChainForm] = useState<ChainFormState>(BLANK_CHAIN)
  const [chainSaving, setChainSaving] = useState(false)
  const [chainFormError, setChainFormError] = useState('')

  const [showTokenModal, setShowTokenModal] = useState(false)
  const [editingToken, setEditingToken] = useState<AdminGasToken | null>(null)
  const [tokenForm, setTokenForm] = useState<TokenFormState>(BLANK_TOKEN)
  const [tokenSaving, setTokenSaving] = useState(false)
  const [tokenFormError, setTokenFormError] = useState('')

  const [confirmDeleteChain, setConfirmDeleteChain] = useState<AdminGasChain | null>(null)
  const [confirmDeleteToken, setConfirmDeleteToken] = useState<AdminGasToken | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [togglingVisibility, setTogglingVisibility] = useState<Record<string, boolean>>({})
  const [togglingLive, setTogglingLive] = useState<Record<string, boolean>>({})
  const [archiving, setArchiving] = useState<Record<string, boolean>>({})
  const [showArchived, setShowArchived] = useState(false)

  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const fetchChains = useCallback(async () => {
    setChainsLoading(true)
    setChainsError(null)
    try {
      const { chains: c } = await adminApi.getGasChains()
      setChains(c)
    } catch (e: unknown) {
      setChainsError(e instanceof Error ? e.message : 'Failed to load chains')
    } finally {
      setChainsLoading(false)
    }
  }, [])

  const fetchTokens = useCallback(async () => {
    setTokensLoading(true)
    setTokensError(null)
    try {
      const { tokens: t } = await adminApi.getGasTokens()
      setTokens(t)
    } catch (e: unknown) {
      setTokensError(e instanceof Error ? e.message : 'Failed to load tokens')
    } finally {
      setTokensLoading(false)
    }
  }, [])

  useEffect(() => { fetchChains() }, [fetchChains])
  useEffect(() => { if (tab === 'tokens') fetchTokens() }, [tab, fetchTokens])

  function flash(msg: string) {
    setSuccessMsg(msg)
    setTimeout(() => setSuccessMsg(null), 3500)
  }

  // ── Chain CRUD ──────────────────────────────────────────────────────────────

  function openAddChain() {
    setEditingChain(null)
    setChainForm(BLANK_CHAIN)
    setChainFormError('')
    setShowChainModal(true)
  }

  function openEditChain(c: AdminGasChain) {
    setEditingChain(c)
    setChainForm({
      name: c.name,
      slug: c.slug,
      symbol: c.symbol,
      category: c.category,
      networkLabel: c.networkLabel,
      addressType: c.addressType,
      logoUrl: c.logoUrl ?? '',
      explorerBase: c.explorerBase ?? '',
      backendChainId: c.backendChainId ?? '',
      platformFeeUsdt: String(c.platformFeeUsdt ?? 0.25),
      alertThresholdUsd: c.alertThresholdUsd != null ? String(c.alertThresholdUsd) : '',
      pauseThresholdUsd: c.pauseThresholdUsd != null ? String(c.pauseThresholdUsd) : '',
      defaultMinAmount: c.defaultMinAmount != null ? String(c.defaultMinAmount) : '',
      defaultMaxUsdValue: c.defaultMaxUsdValue != null ? String(c.defaultMaxUsdValue) : '',
      displayOrder: String(c.displayOrder),
      isActive: c.isActive,
      readinessState: c.readinessState ?? 'inactive',
      chainType: c.chainType ?? 'EVM',
      rpcUrl: c.rpcUrl ?? '',
      rpcUrlFallback: c.rpcUrlFallback ?? '',
      feeMethod: c.feeMethod ?? 'EVM_RPC',
      fixedFeeUsd: c.fixedFeeUsd != null ? String(c.fixedFeeUsd) : '',
      coingeckoId: c.coingeckoId ?? '',
      isPaymentEnabled: c.isPaymentEnabled ?? false,
      depositAddressOverride: c.depositAddressOverride ?? '',
      usdtContractAddress: c.usdtContractAddress ?? '',
      usdtDecimals: String(c.usdtDecimals ?? 6),
      evmChainId: c.evmChainId != null ? String(c.evmChainId) : '',
      nativeDecimals: String(c.nativeDecimals ?? 18),
    })
    setChainFormError('')
    setShowChainModal(true)
  }

  async function saveChain() {
    setChainSaving(true)
    setChainFormError('')
    try {
      const payload = {
        name: chainForm.name,
        slug: chainForm.slug.toUpperCase(),
        symbol: chainForm.symbol,
        category: chainForm.category,
        networkLabel: chainForm.networkLabel,
        addressType: chainForm.addressType,
        logoUrl: chainForm.logoUrl || null,
        explorerBase: chainForm.explorerBase || null,
        backendChainId: chainForm.backendChainId || null,
        platformFeeUsdt: parseFloat(chainForm.platformFeeUsdt) || 0,
        alertThresholdUsd: chainForm.alertThresholdUsd ? parseFloat(chainForm.alertThresholdUsd) : null,
        pauseThresholdUsd: chainForm.pauseThresholdUsd ? parseFloat(chainForm.pauseThresholdUsd) : null,
        defaultMinAmount: chainForm.defaultMinAmount ? parseFloat(chainForm.defaultMinAmount) : null,
        defaultMaxUsdValue: chainForm.defaultMaxUsdValue ? parseFloat(chainForm.defaultMaxUsdValue) : null,
        displayOrder: parseInt(chainForm.displayOrder) || 0,
        isActive: chainForm.isActive,
        readinessState: chainForm.readinessState,
        // Operational / chain-registry fields
        chainType: chainForm.chainType || 'EVM',
        rpcUrl: chainForm.rpcUrl || null,
        rpcUrlFallback: chainForm.rpcUrlFallback || null,
        feeMethod: chainForm.feeMethod || 'EVM_RPC',
        fixedFeeUsd: chainForm.fixedFeeUsd ? parseFloat(chainForm.fixedFeeUsd) : null,
        coingeckoId: chainForm.coingeckoId || null,
        isPaymentEnabled: chainForm.isPaymentEnabled,
        depositAddressOverride: chainForm.depositAddressOverride || null,
        usdtContractAddress: chainForm.usdtContractAddress || null,
        usdtDecimals: parseInt(chainForm.usdtDecimals) || 6,
        evmChainId: chainForm.chainType === 'EVM' && chainForm.evmChainId.trim() ? parseInt(chainForm.evmChainId, 10) : null,
        nativeDecimals: parseInt(chainForm.nativeDecimals, 10) || 18,
      }
      if (editingChain) {
        await adminApi.updateGasChain(editingChain.id, payload)
        flash('Chain updated.')
      } else {
        await adminApi.createGasChain(payload)
        flash('Chain created.')
      }
      invalidateLogoCache()
      setShowChainModal(false)
      fetchChains()
    } catch (e: unknown) {
      setChainFormError(e instanceof Error ? e.message : 'Failed to save chain')
    } finally {
      setChainSaving(false)
    }
  }

  async function deleteChain(c: AdminGasChain) {
    setDeleting(true)
    setErrorMsg(null)
    try {
      await adminApi.deleteGasChain(c.id)
      flash(`Chain "${c.name}" deleted.`)
      setConfirmDeleteChain(null)
      fetchChains()
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to delete chain')
    } finally {
      setDeleting(false)
    }
  }

  async function toggleChainVisibility(c: AdminGasChain) {
    setTogglingVisibility((prev) => ({ ...prev, [c.id]: true }))
    setErrorMsg(null)
    try {
      await adminApi.toggleGasChainVisibility(c.id, !c.isVisibleToUsers)
      flash(`Chain "${c.name}" ${c.isVisibleToUsers ? 'hidden from users' : 'shown to users'}.`)
      fetchChains()
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to update visibility')
    } finally {
      setTogglingVisibility((prev) => ({ ...prev, [c.id]: false }))
    }
  }

  // Archive moves a chain out of the main list into the Archived section (and
  // hides it from users). Unarchive restores it. Neither deletes anything.
  async function toggleChainArchive(c: AdminGasChain) {
    setArchiving((prev) => ({ ...prev, [c.id]: true }))
    setErrorMsg(null)
    try {
      await adminApi.archiveGasChain(c.id, !c.isArchived)
      flash(`Chain "${c.name}" ${c.isArchived ? 'unarchived' : 'archived'}.`)
      fetchChains()
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to update archive state')
    } finally {
      setArchiving((prev) => ({ ...prev, [c.id]: false }))
    }
  }

  // ── Token CRUD ──────────────────────────────────────────────────────────────

  function openAddToken(preselectedChainId?: string) {
    setEditingToken(null)
    setTokenForm({ ...BLANK_TOKEN, chainConfigId: preselectedChainId ?? '' })
    setTokenFormError('')
    setShowTokenModal(true)
  }

  function openEditToken(t: AdminGasToken) {
    setEditingToken(t)
    setTokenForm({
      chainConfigId: t.chainConfigId,
      name: t.name,
      symbol: t.symbol,
      tokenType: t.tokenType,
      contractAddress: t.contractAddress ?? '',
      logoUrl: t.logoUrl ?? '',
      priceSymbol: t.priceSymbol,
      platformFeeUsdt: t.platformFeeUsdt != null ? String(t.platformFeeUsdt) : '',
      minAmount: t.minAmount != null ? String(t.minAmount) : '',
      maxUsdValue: t.maxUsdValue != null ? String(t.maxUsdValue) : '',
      presetAmounts: presetDisplay(t.presetAmounts),
      displayOrder: String(t.displayOrder),
      isActive: t.isActive,
    })
    setTokenFormError('')
    setShowTokenModal(true)
  }

  async function saveToken() {
    setTokenSaving(true)
    setTokenFormError('')
    try {
      const presets = parsePresets(tokenForm.presetAmounts)
      if (presets.length === 0) { setTokenFormError('Enter at least one preset amount'); return }

      // "Native" means the chain's own coin — a USDT/USDC entry saved as native
      // would make the delivery engine send the chain coin instead of the token.
      const selChain = chains.find((c) => c.id === tokenForm.chainConfigId) ?? null
      const selMeta = selChain ? CHAIN_META[selChain.category] : null
      if (tokenForm.tokenType === 'native' && selChain &&
          tokenForm.symbol.trim().toUpperCase() !== selChain.symbol.toUpperCase()) {
        const suggested = selMeta?.tokenStandards.find((s) => s.hasContract)?.label ?? 'a token standard'
        setTokenFormError(`"${tokenForm.symbol}" cannot be Native on ${selChain.name} — the native coin is ${selChain.symbol}. Select ${suggested} instead and provide the token's contract address.`)
        return
      }
      const selStandard = selMeta?.tokenStandards.find((s) => s.value === tokenForm.tokenType)
      if (tokenForm.tokenType !== 'native' && (selStandard?.hasContract ?? true) && !tokenForm.contractAddress.trim()) {
        setTokenFormError('Contract address is required for non-native tokens. Use the import chips or the CoinGecko lookup to fill it.')
        return
      }

      // blank string → null (inherit from chain)
      const platformFeeUsdtVal = tokenForm.platformFeeUsdt.trim()
      const minAmountVal = tokenForm.minAmount.trim()
      const maxUsdValueVal = tokenForm.maxUsdValue.trim()

      const payload = {
        chainConfigId: tokenForm.chainConfigId,
        name: tokenForm.name,
        symbol: tokenForm.symbol,
        tokenType: tokenForm.tokenType,
        contractAddress: tokenForm.contractAddress || null,
        logoUrl: tokenForm.logoUrl || null,
        priceSymbol: tokenForm.priceSymbol,
        platformFeeUsdt: platformFeeUsdtVal !== '' ? parseFloat(platformFeeUsdtVal) : null,
        minAmount: minAmountVal !== '' ? parseFloat(minAmountVal) : null,
        maxUsdValue: maxUsdValueVal !== '' ? parseFloat(maxUsdValueVal) : null,
        presetAmounts: presets,
        displayOrder: parseInt(tokenForm.displayOrder) || 0,
        isActive: tokenForm.isActive,
      }
      if (editingToken) {
        await adminApi.updateGasToken(editingToken.id, payload)
        flash('Token updated.')
      } else {
        await adminApi.createGasToken(payload)
        flash('Token created.')
      }
      invalidateLogoCache()
      setShowTokenModal(false)
      fetchTokens()
    } catch (e: unknown) {
      setTokenFormError(e instanceof Error ? e.message : 'Failed to save token')
    } finally {
      setTokenSaving(false)
    }
  }

  async function deleteToken(t: AdminGasToken) {
    setDeleting(true)
    setErrorMsg(null)
    try {
      await adminApi.deleteGasToken(t.id)
      flash(`Token "${t.name}" deleted.`)
      setConfirmDeleteToken(null)
      fetchTokens()
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to delete token')
    } finally {
      setDeleting(false)
    }
  }

  async function toggleTokenVisibility(t: AdminGasToken) {
    setTogglingVisibility((prev) => ({ ...prev, [t.id]: true }))
    setErrorMsg(null)
    try {
      await adminApi.toggleGasTokenVisibility(t.id, !t.isVisibleToUsers)
      flash(`Token "${t.name}" ${t.isVisibleToUsers ? 'hidden from users' : 'shown to users'}.`)
      fetchTokens()
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to update token visibility')
    } finally {
      setTogglingVisibility((prev) => ({ ...prev, [t.id]: false }))
    }
  }

  async function toggleTokenArchive(t: AdminGasToken) {
    setArchiving((prev) => ({ ...prev, [t.id]: true }))
    setErrorMsg(null)
    try {
      await adminApi.archiveGasToken(t.id, !t.isArchived)
      flash(`Token "${t.name}" ${t.isArchived ? 'unarchived' : 'archived'}.`)
      fetchTokens()
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to update archive state')
    } finally {
      setArchiving((prev) => ({ ...prev, [t.id]: false }))
    }
  }

  // Enable/disable real-funds token delivery. Going live should only be done AFTER
  // the chain's hot wallet is funded with the token + native gas (super-admin only).
  async function toggleTokenDeliveryLive(t: AdminGasToken) {
    if (!t.deliveryLive && !confirm(
      `Go LIVE with ${t.symbol} delivery on ${t.chain?.name ?? 'this chain'}?\n\n` +
      `Make sure the hot wallet is funded with ${t.symbol} AND enough native coin for gas. ` +
      `Once live, users can order ${t.symbol} delivery and real funds will be sent.`,
    )) return
    setTogglingLive((prev) => ({ ...prev, [t.id]: true }))
    setErrorMsg(null)
    try {
      await adminApi.updateGasToken(t.id, { deliveryLive: !t.deliveryLive })
      flash(`${t.symbol} delivery ${t.deliveryLive ? 'taken offline' : 'is now LIVE'}.`)
      fetchTokens()
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to update token delivery state')
    } finally {
      setTogglingLive((prev) => ({ ...prev, [t.id]: false }))
    }
  }

  // ── Resolve effective token values for display ──────────────────────────────

  function getEffectiveFee(t: AdminGasToken): string {
    if (t.platformFeeUsdt != null) return `$${t.platformFeeUsdt} (override)`
    const chain = chains.find((c) => c.id === t.chainConfigId)
    if (chain) return `$${chain.platformFeeUsdt} (chain)`
    return '—'
  }

  function getEffectiveMin(t: AdminGasToken): string {
    if (t.minAmount != null) return `${Number(t.minAmount)} (override)`
    const chain = chains.find((c) => c.id === t.chainConfigId)
    if (chain?.defaultMinAmount != null) return `${chain.defaultMinAmount} (chain)`
    return '0.1 (fallback)'
  }

  function getEffectiveMax(t: AdminGasToken): string {
    if (t.maxUsdValue != null) return `$${Number(t.maxUsdValue)} (override)`
    const chain = chains.find((c) => c.id === t.chainConfigId)
    if (chain?.defaultMaxUsdValue != null) return `$${chain.defaultMaxUsdValue} (chain)`
    return '$10 (fallback)'
  }

  // Archived rows are pulled out of the main list into a collapsed section at the
  // bottom of each tab, where they can be unarchived or permanently deleted.
  const activeChains   = chains.filter((c) => !c.isArchived)
  const archivedChains = chains.filter((c) => c.isArchived)
  const activeTokens   = tokens.filter((t) => !t.isArchived)
  const archivedTokens = tokens.filter((t) => t.isArchived)

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <PageHeader
          title="Crypto Gas Fee Config"
          hint={<Hint title="Crypto Gas Fee Config">Manage crypto gas fee chains and tokens — changes appear on the Buy Gas page immediately.</Hint>}
        />
      </div>

      {successMsg && (
        <div className="px-4 py-3 bg-success/10 border border-success/20 rounded-xl text-success text-sm">{successMsg}</div>
      )}
      {errorMsg && (
        <div className="px-4 py-3 bg-danger/10 border border-danger/20 rounded-xl text-danger text-sm">{errorMsg}</div>
      )}

      {/* Withdrawal Fees */}
      <WithdrawalFeesPanel isSuperAdmin={isSuperAdmin} />

      {/* Tabs */}
      <div className="flex gap-2 border-b border-border">
        {(['chains', 'tokens'] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              tab === t ? 'border-primary text-primary' : 'border-transparent text-text-muted hover:text-text-primary'
            }`}
          >
            {t === 'chains' ? 'Chains' : 'Tokens'}
          </button>
        ))}
      </div>

      {/* ── Chains Tab ─────────────────────────────────────────────────────── */}
      {tab === 'chains' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            {isSuperAdmin && (
              <Button onClick={openAddChain} size="sm">+ Add Chain</Button>
            )}
          </div>

          {!chainsLoading && !chainsError && (
            <NonEvmSetupPanel chains={chains} isSuperAdmin={isSuperAdmin} onFlash={flash} />
          )}

          {chainsLoading && <LoadingState message="Loading chains..." />}
          {chainsError && <ErrorState title={chainsError} onRetry={fetchChains} />}

          {!chainsLoading && !chainsError && chains.length === 0 && (
            <EmptyState icon={Globe} title="No chains configured" description="Add a chain to get started." />
          )}

          {!chainsLoading && activeChains.length > 0 && (
            <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
              <div className="overflow-x-auto">
                <table className="rec w-full text-sm">
                  <thead className="bg-surface border-b border-border">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Chain</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Slug</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Backend</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Default Fee</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Default Limits</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Tokens</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Status</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Readiness</th>
                      <th className="px-3 py-2 text-right font-medium text-text-muted">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {activeChains.map((c) => (
                      <tr key={c.id} className="align-middle hover:bg-surface/50 transition-colors">
                        <td className="r-9 r-bare r-first px-3 py-2">
                          <div className="flex items-center gap-2">
                            <EntityLogo type="chain" slug={c.slug} logoUrl={c.logoUrl} size="sm" />
                            <span className="font-medium text-text-primary">{c.name}</span>
                            <span className="text-text-muted text-xs">({c.symbol})</span>
                            {(c.defaultMinAmount != null || c.defaultMaxUsdValue != null) && (
                              <span className="truncate text-[11px] text-text-muted lg:hidden">{limitText(c.defaultMinAmount, c.defaultMaxUsdValue)}</span>
                            )}
                          </div>
                        </td>
                        <td className="r-hide px-3 py-2">
                          <code className="text-xs bg-surface px-1.5 py-0.5 rounded">{c.slug}</code>
                        </td>
                        <td className="r-3 px-3 py-2">
                          {c.backendChainId
                            ? <Badge variant="success" size="sm">{c.backendChainId}</Badge>
                            : <Badge variant="default" size="sm">Not Set</Badge>}
                          {isAddedEvmChain(c) && (
                            <div className="text-xs text-text-muted mt-0.5 max-lg:hidden">EVM · chain ID {c.evmChainId}</div>
                          )}
                        </td>
                        <td className="r-3 px-3 py-2">
                          <div className="font-semibold text-text-primary lg:text-sm">${c.platformFeeUsdt ?? 0.25}<span className="max-lg:hidden"> USDT</span></div>
                          {c.alertThresholdUsd != null && (
                            <div className="text-xs text-text-muted max-lg:hidden">Alert ${c.alertThresholdUsd} / Pause ${c.pauseThresholdUsd ?? '—'}</div>
                          )}
                        </td>
                        <td className="r-hide px-3 py-2 text-xs text-text-muted">
                          {(c.defaultMinAmount != null || c.defaultMaxUsdValue != null)
                            ? [
                                c.defaultMinAmount != null ? `Min: ${c.defaultMinAmount}` : null,
                                c.defaultMaxUsdValue != null ? `Max: $${c.defaultMaxUsdValue}` : null,
                              ].filter(Boolean).join(' · ')
                            : <span className="text-text-muted/50 max-lg:hidden">—</span>}
                        </td>
                        <td className="r-3 px-3 py-2 text-text-muted">{c._count?.tokens ?? c.tokens?.length ?? 0}</td>
                        <td className="r-3 r-bare r-end r-second px-3 py-2">
                          <div className="flex items-center gap-1 lg:flex-wrap">
                            <Badge variant={c.isActive ? 'success' : 'default'} size="sm">
                              {c.isActive ? 'Active' : 'Inactive'}
                            </Badge>
                            <Badge variant={c.isVisibleToUsers !== false ? 'outline' : 'warning'} size="sm" className={c.isVisibleToUsers !== false ? 'max-lg:hidden' : undefined}>
                              {c.isVisibleToUsers !== false ? 'Visible' : 'Hidden'}
                            </Badge>
                          </div>
                        </td>
                        <td className="r-3 px-3 py-2">
                          {c.readinessState === 'stable'
                            ? <Badge variant="success" size="sm">Stable</Badge>
                            : c.readinessState === 'beta'
                            ? <Badge variant="warning" size="sm">Beta</Badge>
                            : c.readinessState === 'testing'
                            ? <Badge variant="warning" size="sm">Testing</Badge>
                            : <Badge variant="default" size="sm">Inactive</Badge>
                          }
                        </td>
                        <td className="r-12 r-bare r-last px-3 py-2 text-right">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap max-lg:grid max-lg:auto-cols-fr max-lg:grid-flow-col [&>*]:max-lg:min-h-[2rem] [&>*]:max-lg:whitespace-nowrap [&>*]:max-lg:border [&>*]:max-lg:border-border [&>*]:max-lg:!px-1 [&>*]:max-lg:text-xs">
                            <Button size="sm" variant="ghost" onClick={() => openEditChain(c)}>Edit</Button>
                            {isAddedEvmChain(c) && (
                              <Button size="sm" variant="ghost" onClick={() => setCheckingChain(c)}>Test</Button>
                            )}
                            <Button size="sm" variant="ghost" onClick={() => { setTab('tokens'); openAddToken(c.id) }}>
                              + Token
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={togglingVisibility[c.id]}
                              onClick={() => void toggleChainVisibility(c)}
                            >
                              {c.isVisibleToUsers !== false ? 'Hide' : 'Show'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={archiving[c.id]}
                              onClick={() => void toggleChainArchive(c)}
                            >
                              {archiving[c.id] ? '…' : 'Archive'}
                            </Button>
                            {isSuperAdmin && (
                              <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteChain(c)}>
                                Delete
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Archived chains — collapsed section at the bottom */}
          {!chainsLoading && archivedChains.length > 0 && (
            <ArchivedSection
              title="Archived Chains"
              count={archivedChains.length}
              open={showArchived}
              onToggle={() => setShowArchived((v) => !v)}
            >
              {archivedChains.map((c) => (
                <ArchivedRow
                  key={c.id}
                  slug={c.slug}
                  logoUrl={c.logoUrl}
                  type="chain"
                  title={`${c.name} (${c.symbol})`}
                  subtitle={c.slug}
                  busy={!!archiving[c.id]}
                  canDelete={isSuperAdmin}
                  onUnarchive={() => void toggleChainArchive(c)}
                  onDelete={() => setConfirmDeleteChain(c)}
                />
              ))}
            </ArchivedSection>
          )}
        </div>
      )}

      {/* ── Tokens Tab ─────────────────────────────────────────────────────── */}
      {tab === 'tokens' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            {isSuperAdmin && (
              <Button onClick={() => openAddToken()} size="sm">+ Add Token</Button>
            )}
          </div>

          {tokensLoading && <LoadingState message="Loading tokens..." />}
          {tokensError && <ErrorState title={tokensError} onRetry={fetchTokens} />}

          {!tokensLoading && !tokensError && tokens.length === 0 && (
            <EmptyState icon={Coins} title="No tokens configured" description="Add a token to a chain." />
          )}

          {!tokensLoading && activeTokens.length > 0 && (
            <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
              <div className="overflow-x-auto">
                <table className="rec w-full text-sm">
                  <thead className="bg-surface border-b border-border">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Token</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Chain</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Type</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Platform Fee</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Min Amount</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Max USD</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Presets</th>
                      <th className="text-left px-3 py-2 font-medium text-text-muted">Status</th>
                      <th className="px-3 py-2 text-right font-medium text-text-muted">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {activeTokens.map((t) => (
                      <tr key={t.id} className="align-middle hover:bg-surface/50 transition-colors">
                        <td className="r-9 r-bare r-first px-3 py-2">
                          <div className="flex items-center gap-2">
                            <EntityLogo type="token" slug={t.symbol} logoUrl={t.logoUrl} size="sm" />
                            <span className="font-medium text-text-primary max-lg:min-w-0 max-lg:truncate">{t.name}</span>
                            {/* The name normally says the chain; when two tokens share a name, only this tells them apart. */}
                            {activeTokens.some((o) => o.id !== t.id && o.name === t.name) && (
                              <span className="shrink-0 rounded bg-surface-alt px-1 text-[11px] text-text-secondary lg:hidden">{t.chain?.slug}</span>
                            )}
                            <span className="text-xs text-text-muted max-lg:hidden">({t.symbol})</span>
                            <span className="shrink-0 text-[11px] text-text-muted lg:hidden">{t.tokenType === 'native' ? 'Native' : t.tokenType.toUpperCase()}</span>
                            <span className="shrink-0 text-[11px] text-text-muted lg:hidden">{getEffectiveMin(t).split(' (')[0]} to {getEffectiveMax(t).split(' (')[0]}</span>
                          </div>
                        </td>
                        <td className="r-hide px-3 py-2">
                          <code className="text-xs bg-surface px-1.5 py-0.5 rounded">{t.chain?.slug}</code>
                        </td>
                        <td className="r-hide px-3 py-2">
                          <Badge variant={t.tokenType === 'native' ? 'success' : 'default'} size="sm">
                            {t.tokenType}
                          </Badge>
                        </td>
                        <td className="r-hide px-3 py-2 text-xs text-text-muted"><WithSource text={getEffectiveFee(t)} /></td>
                        <td className="r-hide px-3 py-2 text-xs text-text-muted"><WithSource text={getEffectiveMin(t)} /></td>
                        <td className="r-hide px-3 py-2 text-xs text-text-muted"><WithSource text={getEffectiveMax(t)} /></td>
                        <td className="r-hide px-3 py-2 text-text-muted text-xs">{presetDisplay(t.presetAmounts)}</td>
                        <td className="r-3 r-bare r-end r-second px-3 py-2">
                          <div className="flex items-center gap-1 lg:flex-wrap">
                            <Badge variant={t.isActive ? 'success' : 'default'} size="sm">
                              {t.isActive ? 'Active' : 'Inactive'}
                            </Badge>
                            <Badge variant={t.isVisibleToUsers !== false ? 'outline' : 'warning'} size="sm" className={t.isVisibleToUsers !== false ? 'max-lg:hidden' : undefined}>
                              {t.isVisibleToUsers !== false ? 'Visible' : 'Hidden'}
                            </Badge>
                            {t.tokenType !== 'native' && t.engineSupported === false ? (
                              // The delivery engine has no sender for this chain — the token
                              // stays "coming soon" publicly no matter what flags are green.
                              <span className="max-lg:hidden" title="The delivery engine cannot send tokens on this chain yet — this token shows as 'coming soon' on the public gas page regardless of other flags.">
                                <Badge variant="danger" size="sm">No Delivery Engine</Badge>
                              </span>
                            ) : t.tokenType !== 'native' && (
                              <Badge variant={t.deliveryLive ? 'success' : 'warning'} size="sm" className="max-lg:hidden">
                                {t.deliveryLive ? 'Delivery Live' : 'Delivery Off'}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="r-12 r-bare r-last px-3 py-2 text-right">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap max-lg:grid max-lg:auto-cols-fr max-lg:grid-flow-col [&>*]:max-lg:min-h-[2rem] [&>*]:max-lg:whitespace-nowrap [&>*]:max-lg:border [&>*]:max-lg:border-border [&>*]:max-lg:!px-1 [&>*]:max-lg:text-xs">
                            <Button size="sm" variant="ghost" onClick={() => openEditToken(t)}>Edit</Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={togglingVisibility[t.id]}
                              onClick={() => void toggleTokenVisibility(t)}
                            >
                              {t.isVisibleToUsers !== false ? 'Hide' : 'Show'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={archiving[t.id]}
                              onClick={() => void toggleTokenArchive(t)}
                            >
                              {archiving[t.id] ? '…' : 'Archive'}
                            </Button>
                            {isSuperAdmin && t.tokenType !== 'native' && (
                              // Keep "Take Offline" available even when the engine is
                              // unsupported (to clear a stale flag), but never offer
                              // "Go Live" on a chain the engine can't deliver on.
                              (t.engineSupported !== false || t.deliveryLive) ? (
                                <Button
                                  size="sm"
                                  variant={t.deliveryLive ? 'ghost' : 'primary'}
                                  disabled={togglingLive[t.id]}
                                  onClick={() => void toggleTokenDeliveryLive(t)}
                                >
                                  {togglingLive[t.id] ? '…' : t.deliveryLive ? <><span className="lg:hidden">Offline</span><span className="max-lg:hidden">Take Offline</span></> : 'Go Live'}
                                </Button>
                              ) : (
                                <span
                                  className="grid place-items-center rounded-lg text-xs text-text-muted"
                                  title="Token delivery is not implemented for this chain yet — Go Live is unavailable."
                                >
                                  <span className="text-center text-[10px] leading-tight lg:hidden">No engine</span><span className="max-lg:hidden">Engine pending</span>
                                </span>
                              )
                            )}
                            {isSuperAdmin && (
                              <Button size="sm" variant="ghost" onClick={() => setConfirmDeleteToken(t)}>Delete</Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Archived tokens — collapsed section at the bottom */}
          {!tokensLoading && archivedTokens.length > 0 && (
            <ArchivedSection
              title="Archived Tokens"
              count={archivedTokens.length}
              open={showArchived}
              onToggle={() => setShowArchived((v) => !v)}
            >
              {archivedTokens.map((t) => (
                <ArchivedRow
                  key={t.id}
                  slug={t.symbol}
                  logoUrl={t.logoUrl}
                  type="token"
                  title={`${t.name} (${t.symbol})`}
                  subtitle={t.chain?.slug ?? ''}
                  busy={!!archiving[t.id]}
                  canDelete={isSuperAdmin}
                  onUnarchive={() => void toggleTokenArchive(t)}
                  onDelete={() => setConfirmDeleteToken(t)}
                />
              ))}
            </ArchivedSection>
          )}
        </div>
      )}

      {/* ── Modals ─────────────────────────────────────────────────────────── */}
      {checkingChain && (
        <ChainCheckModal
          chain={checkingChain}
          isSuperAdmin={isSuperAdmin}
          onClose={() => setCheckingChain(null)}
          onChanged={() => void fetchChains()}
        />
      )}
      {showChainModal && (
        <ChainModal
          editing={editingChain}
          form={chainForm}
          setForm={setChainForm}
          chains={chains}
          onSave={saveChain}
          onClose={() => setShowChainModal(false)}
          saving={chainSaving}
          error={chainFormError}
        />
      )}

      {showTokenModal && (
        <TokenModal
          editing={editingToken}
          form={tokenForm}
          setForm={setTokenForm}
          chains={chains}
          onSave={saveToken}
          onClose={() => setShowTokenModal(false)}
          saving={tokenSaving}
          error={tokenFormError}
        />
      )}

      <ConfirmModal
        isOpen={!!confirmDeleteChain}
        onClose={() => setConfirmDeleteChain(null)}
        onConfirm={() => { if (confirmDeleteChain) void deleteChain(confirmDeleteChain) }}
        title={`Delete Gas Chain: ${confirmDeleteChain?.name ?? ''}`}
        description="Deleting this chain may break historical records and cannot be undone. Use Archive instead to move it out of the main list (it stays in the Archived section and can be restored later), or Hide to just remove it from user-facing pages."
        confirmLabel="Delete Anyway"
        confirmVariant="danger"
      />

      <ConfirmModal
        isOpen={!!confirmDeleteToken}
        onClose={() => setConfirmDeleteToken(null)}
        onConfirm={() => { if (confirmDeleteToken) void deleteToken(confirmDeleteToken) }}
        title={`Delete Token: ${confirmDeleteToken?.name ?? ''}`}
        description="Deleting this token may affect historical records. Use Archive instead to move it into the Archived section (restorable later), or Hide to remove it from users without losing the config. Existing orders will remain intact."
        confirmLabel="Delete Anyway"
        confirmVariant="danger"
      />
    </div>
  )
}
