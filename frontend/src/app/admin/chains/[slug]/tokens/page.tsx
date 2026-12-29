'use client'
import { Search } from 'lucide-react'
import { AddressText } from '@/components/ui/AddressText'
import { useState, useEffect, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { adminApi, type AdminDepositToken, type TokenLookupResult } from '@/lib/api'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { Input } from '@/components/ui/Input'
import { Section } from '@/components/ui/Section'

// ── Verification badge ────────────────────────────────────────────────────────

function VerBadge({ ok, label, error }: { ok: boolean; label: string; error?: string | null }) {
  return (
    <span
      title={error ?? undefined}
      className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium cursor-default ${
        ok ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-surface-alt text-text-muted'
      }`}
    >
      {ok ? '✓' : '–'} {label}
    </span>
  )
}

// ── Lookup result display ─────────────────────────────────────────────────────

function LookupDisplay({ result }: { result: TokenLookupResult }) {
  const verifiedSource = result.coingeckoVerified ? 'CoinGecko'
    : result.geckoTerminalVerified ? 'GeckoTerminal'
    : result.trustWalletVerified ? 'TrustWallet'
    : result.onChainVerified ? 'On-chain' : null
  return (
    <div className="border border-border-subtle rounded-lg p-4 space-y-3 bg-surface-alt">
      {/* Token identity preview (name + logo) */}
      {(result.name || result.logoUrl) && (
        <div className="flex items-center gap-2">
          {result.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img loading="lazy" decoding="async" src={result.logoUrl} alt={result.name ?? result.symbol} className="w-8 h-8 rounded-full border border-border-subtle bg-white" />
          )}
          <div className="min-w-0">
            <p className="text-sm font-semibold text-text-primary truncate">{result.name ?? result.symbol}</p>
            <p className="text-xs text-text-muted">{result.symbol} · {result.chainName}</p>
          </div>
        </div>
      )}
      <div className="flex items-center gap-2 flex-wrap">
        <VerBadge ok={result.coingeckoVerified} label="CoinGecko" error={result.coingeckoError} />
        <VerBadge ok={result.geckoTerminalVerified} label="GeckoTerminal" error={result.geckoTerminalError} />
        {result.onChainSupported && <VerBadge ok={result.onChainVerified} label="On-chain" error={result.onChainError} />}
        <VerBadge ok={result.trustWalletVerified} label="TrustWallet" error={result.trustWalletError} />
      </div>
      <div className="flex items-center gap-3 text-xs text-text-muted">
        {verifiedSource && <span className="text-emerald-700 dark:text-emerald-300 font-medium">✓ Verified via {verifiedSource}</span>}
        <span>Last checked: {new Date(result.checkedAt).toLocaleString()}</span>
      </div>
      {result.address && (
        <div className="text-xs font-mono text-text-secondary break-all">
          <span className="font-semibold">Address:</span> {result.address}
        </div>
      )}
      {result.decimals != null && (
        <div className="text-xs text-text-secondary">
          <span className="font-semibold">Decimals:</span> {result.decimals}
        </div>
      )}
      {result.onChainError && (
        <div className="text-xs text-red-600 dark:text-red-400">⚠ On-chain: {result.onChainError}</div>
      )}
      {result.coingeckoError && (
        <div className="text-xs text-amber-600 dark:text-amber-400">⚠ CoinGecko: {result.coingeckoError}</div>
      )}
      {result.trustWalletError && (
        <div className="text-xs text-text-muted">ℹ TrustWallet: {result.trustWalletError}</div>
      )}
    </div>
  )
}

// ── Add token form ────────────────────────────────────────────────────────────

interface AddTokenFormProps {
  slug: string
  onSuccess: () => void
}

function AddTokenForm({ slug, onSuccess }: AddTokenFormProps) {
  const [symbol,   setSymbol]   = useState('')
  const [address,  setAddress]  = useState('')
  const [decimals, setDecimals] = useState('')
  const [looking,  setLooking]  = useState(false)
  const [saving,   setSaving]   = useState(false)
  const [lookup,   setLookup]   = useState<TokenLookupResult | null>(null)
  const [lookupErr, setLookupErr] = useState<string | null>(null)
  const [saveErr,   setSaveErr]   = useState<string | null>(null)
  const [manualOverride, setManualOverride] = useState(false)

  // Prefill from the Token Identifier's "Add under this chain" deep-link
  // (?symbol=&address=&decimals=). Read once on mount via location.search to
  // avoid the useSearchParams() Suspense-boundary requirement at build time.
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const s = sp.get('symbol'); const a = sp.get('address'); const d = sp.get('decimals')
    if (s) setSymbol(s.toUpperCase())
    if (a) setAddress(a)
    if (d) setDecimals(d)
  }, [])

  async function handleLookup() {
    if (!symbol.trim()) return
    setLooking(true)
    setLookup(null)
    setLookupErr(null)
    // Clear any values auto-filled by a PREVIOUS lookup. Otherwise, looking up a
    // symbol the source can't resolve (e.g. USDT on Sui, which has no native
    // listing) leaves the prior token's address/decimals in the form — so the
    // USDT entry silently inherits the USDC contract address.
    setAddress('')
    setDecimals('')
    setManualOverride(false)
    try {
      const result = await adminApi.lookupDepositToken(symbol.trim(), slug)
      setLookup(result)
      if (result.address) setAddress(result.address)
      if (result.decimals != null) setDecimals(String(result.decimals))
    } catch (e) {
      setLookupErr(e instanceof Error ? e.message : 'Lookup failed')
    } finally {
      setLooking(false)
    }
  }

  // For EVM chains we require on-chain verification of the contract; for non-EVM
  // chains (Solana/TON/SUI) on-chain verification isn't available, so a CoinGecko,
  // GeckoTerminal or TrustWallet match is sufficient. A manual override lets the
  // admin add a token they've verified themselves when no automated source can
  // reach it (e.g. a brand-new token, or a chain with no upstream coverage).
  const autoVerified = !address
    ? true
    : lookup?.onChainSupported
      ? !!(lookup?.onChainVerified || lookup?.coingeckoVerified || lookup?.geckoTerminalVerified)
      : !!(lookup?.coingeckoVerified || lookup?.geckoTerminalVerified || lookup?.trustWalletVerified)
  const addressVerified = autoVerified || manualOverride

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!symbol || !decimals) return
    if (!addressVerified) {
      setSaveErr(lookup?.onChainSupported
        ? 'On-chain, CoinGecko or GeckoTerminal verification must pass — or tick "add without verification" if you have checked this token yourself.'
        : 'CoinGecko, GeckoTerminal or TrustWallet must verify this token — or tick "add without verification" if you have checked it yourself.')
      return
    }
    setSaving(true)
    setSaveErr(null)
    try {
      await adminApi.createDepositToken(slug, {
        symbol: symbol.toUpperCase(),
        address: address || null,
        decimals: parseInt(decimals, 10),
        coingeckoId: lookup ? (lookup.symbol ? undefined : undefined) : undefined,
        onChainVerified: lookup?.onChainVerified ?? false,
        trustWalletVerified: (lookup?.trustWalletVerified || lookup?.geckoTerminalVerified) ?? false,
      })
      setSymbol('')
      setAddress('')
      setDecimals('')
      setLookup(null)
      onSuccess()
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : 'Failed to add token')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-6">
      <div className="flex gap-2">
        <div className="flex-1">
          <label className="block text-xs font-medium text-text-secondary mb-1">Symbol *</label>
          <Input
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            placeholder="USDT"
            required
          />
        </div>
        <div className="flex items-end">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!symbol || looking}
            onClick={handleLookup}
          >
            {looking ? 'Looking up…' : <><Search size={14} className="mr-1" />Look up</>}
          </Button>
        </div>
      </div>

      {lookup && <LookupDisplay result={lookup} />}
      {lookupErr && <p className="text-xs text-red-600 dark:text-red-400">{lookupErr}</p>}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-text-secondary mb-1">
            Contract Address
          </label>
          <Input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="0x…"
            className="font-mono text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-text-secondary mb-1">
            Decimals *
          </label>
          <Input
            type="number"
            value={decimals}
            onChange={(e) => setDecimals(e.target.value)}
            placeholder="6"
            required
            min={0}
            max={36}
          />
        </div>
      </div>

      {saveErr && <p className="text-xs text-red-600 dark:text-red-400">{saveErr}</p>}

      {address && !autoVerified && (
        <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded px-3 py-2">
          ⚠ {lookup?.onChainSupported === false
            ? 'Not auto-verified. Use Lookup so CoinGecko / GeckoTerminal / TrustWallet can confirm this token — or override below.'
            : 'Automated verification has not passed. Use the Lookup button to verify the contract — or override below.'}
        </p>
      )}

      {/* Manual override — for tokens no automated source can reach. The admin
          takes responsibility for the pasted address. */}
      {address && !autoVerified && (
        <label className="flex items-start gap-2 text-xs text-text-secondary cursor-pointer select-none">
          <input
            type="checkbox"
            checked={manualOverride}
            onChange={(e) => setManualOverride(e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded border-border"
          />
          <span>
            <span className="font-medium text-text-primary">Add without automated verification.</span>{' '}
            I have confirmed this contract address from the official source myself. Only the address you paste will be used for deposit detection.
          </span>
        </label>
      )}

      <Button
        type="submit"
        disabled={saving || !symbol || !decimals || !addressVerified}
        className="w-full"
      >
        {saving ? 'Adding…' : manualOverride && !autoVerified ? 'Add Token (manual override)' : 'Add Token'}
      </Button>
    </form>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function ChainTokensPage() {
  const params  = useParams()
  const router  = useRouter()
  const slug    = params.slug as string

  const [tokens, setTokens]   = useState<AdminDepositToken[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)
  const [toggling, setToggling] = useState<string | null>(null)
  const [chainName, setChainName] = useState<string | null>(null)
  // Closed until needed; the Token Identifier's "Add under this chain" link opens it with the values filled in.
  const [addOpen, setAddOpen] = useState(false)
  useEffect(() => { if (new URLSearchParams(window.location.search).get('symbol')) setAddOpen(true) }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await adminApi.getDepositTokens(slug)
      setTokens(data.tokens ?? [])
      setChainName(data.chainName ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load tokens')
    } finally {
      setLoading(false)
    }
  }, [slug])

  useEffect(() => { void load() }, [load])

  async function toggleActive(token: AdminDepositToken) {
    setToggling(token.id)
    try {
      await adminApi.updateDepositToken(slug, token.id, { isActive: !token.isActive })
      await load()
    } finally {
      setToggling(null)
    }
  }

  if (loading) return <LoadingState message="Loading tokens…" />
  if (error)   return <ErrorState title="Failed to load tokens" description={error} onRetry={load} />

  return (
    <div className="space-y-6">
      <div className="space-y-1 sm:flex sm:items-center sm:gap-3 sm:space-y-0">
        <button
          onClick={() => router.push('/admin/chains')}
          className="whitespace-nowrap text-sm text-text-muted hover:text-text-secondary transition-colors"
        >
          ← Deposit Chains
        </button>
        <h1 className="text-xl sm:text-2xl font-bold text-text-primary">
          {chainName ?? slug} tokens
        </h1>
      </div>

      {/* Token table */}
      <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
        <div className="overflow-x-auto">
        <table className="rec w-full text-sm">
          <thead className="bg-surface-alt border-b border-border-subtle">
            <tr>
              <th className="px-4 py-3 text-left font-medium text-text-secondary">Symbol</th>
              <th className="px-4 py-3 text-left font-medium text-text-secondary">Contract Address</th>
              <th className="px-4 py-3 text-center font-medium text-text-secondary">Decimals</th>
              <th className="px-4 py-3 text-left font-medium text-text-secondary">Verification</th>
              <th className="px-4 py-3 text-center font-medium text-text-secondary">Status</th>
              <th className="px-4 py-3 text-center font-medium text-text-secondary">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {tokens.map((token) => (
              <tr key={token.id} className="hover:bg-surface-alt transition-colors">
                <td className="r-5 r-bare r-first px-4 py-3 font-semibold text-text-primary">
                  <span className="inline-flex items-center gap-2">
                    <EntityLogo type="token" slug={token.symbol} size="sm" />
                    {token.symbol}
                  </span>
                </td>
                <td className="r-12 r-bare px-4 py-3 font-mono text-xs text-text-muted">
                  {token.address
                    ? <AddressText value={token.address} label="contract" />
                    : <span className="text-text-muted">native</span>
                  }
                </td>
                <td className="r-hide px-4 py-3 text-center text-text-secondary">{token.decimals}</td>
                <td className="r-8 r-bare px-4 py-3">
                  <div className="flex gap-1 flex-wrap">
                    <VerBadge ok={token.onChainVerified} label="On-chain" />
                    <VerBadge ok={token.trustWalletVerified} label="TrustWallet" />
                  </div>
                </td>
                <td className="r-3 r-bare r-second px-4 py-3 text-center">
                  <Badge variant={token.isActive ? 'success' : 'default'}>
                    {token.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </td>
                <td className="r-4 r-bare r-end r-second px-4 py-3 text-center">
                  <Button
                    size="sm"
                    variant={token.isActive ? 'danger' : 'secondary'}
                    disabled={toggling === token.id}
                    onClick={() => toggleActive(token)}
                  >
                    {toggling === token.id ? '…' : token.isActive ? 'Disable' : 'Enable'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {tokens.length === 0 && (
          <div className="px-4 py-12 text-center text-text-muted">
            No tokens on this chain yet.
          </div>
        )}
      </div>

      {/* Add token form */}
      <Section title="Add Token" open={addOpen} onToggle={() => setAddOpen((v) => !v)}>
        <AddTokenForm slug={slug} onSuccess={load} />
      </Section>
    </div>
  )
}
