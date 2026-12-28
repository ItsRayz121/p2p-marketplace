'use client'
import { useCallback, useEffect, useState } from 'react'
import { shareApi } from '@/lib/api'
import type { XSettings } from '@/lib/api'
import { toast } from '@/lib/toast'
import { Button } from '@/components/ui/Button'
import { Hint } from '@/components/ui/Hint'

const FIELD = 'h-10 w-full rounded-lg border border-border bg-surface-alt px-3 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40'

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-4 w-4 accent-primary" />
      <span className="block text-sm font-medium text-text-primary">
        {label}
        {hint && <Hint className="ml-1.5" title={label}>{hint}</Hint>}
      </span>
    </label>
  )
}

/**
 * Settings → Integrations → X / Twitter for Share & Earn. The provider only reads public posts; the API
 * key is write-only (it is stored encrypted on the server and never sent back to the browser). Each provider
 * keeps its own key, so switching back later needs no new one.
 */
export function XVerificationSettings() {
  const [s, setS] = useState<XSettings | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [handle, setHandle] = useState('')
  const [budget, setBudget] = useState('')
  const [low, setLow] = useState('')
  const [provider, setProvider] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [err, setErr] = useState('')

  const sync = useCallback((v: XSettings) => {
    setS(v)
    setHandle(v.officialHandle ?? '')
    setBudget(String(v.dailyBudget))
    setLow(String(v.lowBalanceUsd))
    setProvider(v.provider)
  }, [])

  useEffect(() => {
    shareApi.adminGetXSettings().then(sync).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load settings'))
  }, [sync])

  async function save(extra: Parameters<typeof shareApi.adminSaveXSettings>[0] = {}) {
    setSaving(true)
    try {
      const body: Parameters<typeof shareApi.adminSaveXSettings>[0] = {
        officialHandle: handle.trim(),
        dailyBudget: Math.max(1, Math.floor(Number(budget) || 200)),
        lowBalanceUsd: Math.max(0, Number(low) || 0),
        provider,
        ...extra,
      }
      if (apiKey.trim()) body.apiKey = apiKey.trim()
      sync(await shareApi.adminSaveXSettings(body))
      setApiKey('')
      toast.success('Saved')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not save') }
    finally { setSaving(false) }
  }

  async function test() {
    setTesting(true)
    setTestMsg(null)
    try {
      // A key typed but not saved yet is saved first, so the test runs against what the admin sees.
      if (apiKey.trim() || provider !== s?.provider) await save()
      const r = await shareApi.adminTestX()
      setTestMsg({ ok: r.ok, text: r.message })
      sync(await shareApi.adminGetXSettings())
    } catch (e) { setTestMsg({ ok: false, text: e instanceof Error ? e.message : 'Test failed' }) }
    finally { setTesting(false) }
  }

  if (err) return <p className="rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger">{err}</p>
  if (!s) return <div className="h-24 animate-pulse rounded-xl bg-surface-alt" />

  const picked = s.providers.find((p) => p.id === provider) ?? s.providers[0]
  const status = !s.hasKey ? { t: 'No API key', c: 'text-warning' } : s.lastError ? { t: 'Last call failed', c: 'text-danger' } : { t: 'Key saved', c: 'text-success' }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-surface p-4" aria-label="X verification settings">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold text-text-primary">X post checks
          <Hint className="ml-1.5" title="X post checks">Looks up public X posts to check Share &amp; Earn posts and X follow tasks. It only reads. Nothing is ever posted for anyone, and no X login is needed.</Hint>
        </h2>
        <span className={`whitespace-nowrap text-xs font-semibold ${status.c}`}>{status.t}</span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <span className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
            <label htmlFor="x-provider">Provider</label>
            <Hint title="Provider">The service that does the lookups. Create an account on its site, add a small balance and paste the key here. These are independent companies, not X itself. We have built them from their documentation; run &ldquo;Test connection&rdquo; before you rely on one. twitterapi.io closed on 19 December 2026.</Hint>
            <a href={picked.site} target="_blank" rel="noopener noreferrer" className="ml-auto text-primary hover:underline">Get a key</a>
          </span>
          <select id="x-provider" className={FIELD} value={provider} onChange={(e) => { setProvider(e.target.value); setTestMsg(null) }}>
            {s.providers.map((p) => <option key={p.id} value={p.id}>{p.label}{p.keyHint ? ' (key saved)' : ''}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <span className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
            <label htmlFor="x-key">{picked.label} API key</label>
            <Hint title="API key">Stored encrypted and never shown again. Leave it empty to keep the saved one.</Hint>
          </span>
          <input id="x-key" className={FIELD} type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={picked.keyHint ?? 'Paste the key'} />
        </div>
        <div className="space-y-1">
          <span className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
            <label htmlFor="x-handle">Official RupChain X handle</label>
            <Hint title="Official handle">Mentioned in every caption and required in submitted posts. Leave empty to skip the mention.</Hint>
          </span>
          <input id="x-handle" className={FIELD} value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="RupChain" maxLength={16} autoCapitalize="none" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <span className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
              <label htmlFor="x-budget">Lookups a day</label>
              <Hint title="Lookups a day">Used today: {s.usedToday}. After the limit, posts wait for manual review.</Hint>
            </span>
            <input id="x-budget" className={FIELD} inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, ''))} />
          </div>
          <div className="space-y-1">
            <span className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
              <label htmlFor="x-low">Alert below $</label>
              <Hint title="Low balance alert">{s.lastBalanceUsd !== null ? `Last known balance: $${s.lastBalanceUsd.toFixed(2)}.` : 'Run a connection test to read the balance.'}</Hint>
            </span>
            <input id="x-low" className={FIELD} inputMode="decimal" value={low} onChange={(e) => setLow(e.target.value.replace(/[^\d.]/g, ''))} />
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <Toggle checked={s.enabled} onChange={(v) => void save({ enabled: v })} label="Check submitted posts automatically" hint="Each submission costs one provider lookup. A failed lookup never rejects a post; it just stays in this queue." />
        <Toggle checked={s.autoApprove} onChange={(v) => void save({ autoApprove: v })} label="Approve automatically when every check passes" hint="Off by default. Posts are matched to the order by its link, but a post cannot prove who wrote it, so keep this off unless you accept that risk." />
      </div>

      {s.lastError && <p className="break-words rounded-lg bg-danger/10 p-2 text-xs text-danger">Last error: {s.lastError}</p>}
      {testMsg && <p className={`rounded-lg p-2 text-xs ${testMsg.ok ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'}`}>{testMsg.text}</p>}

      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button size="sm" loading={saving} onClick={() => void save()}>Save</Button>
        <Button size="sm" variant="secondary" loading={testing} onClick={() => void test()} disabled={!picked.keyHint && !apiKey.trim()}>Test connection</Button>
      </div>
    </section>
  )
}
