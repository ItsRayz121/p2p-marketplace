'use client'
import { useEffect, useState } from 'react'
import { adminApi } from '@/lib/api'
import { fmtDateTime } from '@/lib/fmt'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'

type Feature = 'post_ads' | 'trade' | 'withdraw'

const FEATURES: Array<{ key: Feature; label: string; hint: string }> = [
  { key: 'post_ads', label: 'Post ads and listings', hint: 'USDT ads, CTM listings and buy requests. Live ads are paused and open requests are closed.' },
  { key: 'trade', label: 'Start or accept trades', hint: 'Opening, accepting and bidding on trades. Live ads are paused too. Running trades keep going.' },
  { key: 'withdraw', label: 'Withdraw funds', hint: 'Wallet withdrawals.' },
]

/**
 * Switch single features off for one account. Narrower than a trading hold: the
 * user keeps everything that is not ticked here.
 */
export function FeatureRestrictionsPanel({
  userId,
  restricted,
  reason,
  since,
  onChange,
}: {
  userId: string
  restricted: string[]
  reason?: string | null
  since?: string | null
  onChange?: () => void
}) {
  const [picked, setPicked] = useState<Set<Feature>>(new Set(restricted as Feature[]))
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)

  const savedKey = [...restricted].sort().join(',')
  useEffect(() => { setPicked(new Set(savedKey ? (savedKey.split(',') as Feature[]) : [])) }, [savedKey])

  const current = new Set(restricted)
  const adding = [...picked].filter((f) => !current.has(f))
  const dirty = adding.length > 0 || restricted.some((f) => !picked.has(f as Feature))

  function toggle(f: Feature) {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(f)) next.delete(f)
      else next.add(f)
      return next
    })
  }

  async function save() {
    if (adding.length > 0 && !text.trim()) { setError('A reason is required when adding a limit (it is shown to the user).'); return }
    setBusy(true); setError(null); setInfo(null)
    try {
      const res = await adminApi.setUserRestrictions(userId, { features: [...picked], ...(text.trim() ? { reason: text.trim() } : {}) })
      setInfo(res?.paused ? `Saved. Paused ${res.paused.ads} ad(s) and ${res.paused.listings} CTM listing(s).` : 'Saved.')
      setText('')
      onChange?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        {restricted.length > 0
          ? FEATURES.filter((f) => current.has(f.key)).map((f) => <Badge key={f.key} variant="danger" size="sm">No {f.label.toLowerCase()}</Badge>)
          : <Badge variant="success" size="sm">No limits</Badge>}
      </div>

      {restricted.length > 0 && (reason || since) && (
        <div className="rounded-lg border border-danger/20 bg-danger/5 p-3 text-sm">
          <p className="text-text-primary"><strong>Reason:</strong> {reason || '—'}</p>
          {since && <p className="text-xs text-text-muted mt-0.5">Since {fmtDateTime(since)}</p>}
        </div>
      )}

      <fieldset className="space-y-2">
        <legend className="text-xs text-text-muted mb-1">Block this user from:</legend>
        {FEATURES.map((f) => (
          <label key={f.key} className="flex items-start gap-3 rounded-lg border border-border p-3 cursor-pointer hover:bg-surface-hover">
            <input
              type="checkbox"
              checked={picked.has(f.key)}
              onChange={() => toggle(f.key)}
              className="mt-0.5 h-4 w-4 accent-danger"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-text-primary">{f.label}</span>
              <span className="block text-xs text-text-muted">{f.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {dirty && (
        <div>
          <p className="text-xs text-text-muted mb-1">{adding.length > 0 ? 'Reason (shown to the user)' : 'Note (optional)'}</p>
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={1000}
            placeholder={adding.length > 0 ? 'e.g. Ads repeatedly priced far from the market rate' : 'e.g. Issue resolved'}
            className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={adding.length > 0 ? 'danger' : 'primary'} loading={busy} disabled={!dirty} onClick={() => void save()}>
          Save limits
        </Button>
        {dirty && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setPicked(new Set(restricted as Feature[])); setError(null) }}>
            Cancel
          </Button>
        )}
      </div>

      <p className="text-xs text-text-muted">
        The user is notified of each change and can still log in and use everything else.
        Use a trading hold instead when they must stop posting and trading during a dispute.
      </p>
      {info && <p className="text-xs text-success">{info}</p>}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  )
}
