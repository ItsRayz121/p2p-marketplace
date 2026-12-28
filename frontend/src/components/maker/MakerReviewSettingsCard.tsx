'use client'
import { Hint } from '@/components/ui/Hint'
import { useEffect, useState } from 'react'
import { adminMakerApi, type MakerReviewSettings } from '@/lib/makerApi'
import { Button } from '@/components/ui/Button'

/** Admin card: how many of a maker's ads need approval, and the size that always does. */
export function MakerReviewSettingsCard() {
  const [saved, setSaved] = useState<MakerReviewSettings | null>(null)
  const [firstN, setFirstN] = useState('3')
  const [above, setAbove] = useState('0')
  const [contact, setContact] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    adminMakerApi.getSettings()
      .then((s) => { setSaved(s); setFirstN(String(s.reviewFirstN)); setAbove(String(s.reviewAboveUsdt)); setContact(s.contactTelegram) })
      .catch(() => setMsg({ ok: false, text: 'Could not load the review settings.' }))
  }, [])

  const n = Number(firstN)
  const usdt = Number(above)
  const valid = Number.isInteger(n) && n >= 0 && n <= 50 && Number.isFinite(usdt) && usdt >= 0 && usdt <= 1_000_000
  const dirty = !!saved && (n !== saved.reviewFirstN || usdt !== saved.reviewAboveUsdt || contact.trim() !== saved.contactTelegram)

  async function save() {
    setBusy(true)
    setMsg(null)
    try {
      const s = await adminMakerApi.saveSettings({ reviewFirstN: n, reviewAboveUsdt: usdt, contactTelegram: contact.trim() })
      setSaved(s)
      setMsg({ ok: true, text: 'Saved. Applies to the next ad that is posted.' })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bg-surface border border-border rounded-xl p-3 mb-4 sm:p-4">
      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-text-primary">Review rules <Hint title="Review rules">Which new ads wait for your approval before going live. Trusted accounts are never reviewed.</Hint></h2>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <div>
          <span className="flex items-center gap-1 text-xs text-text-muted"><label htmlFor="mk-first">First ads to review</label><Hint title="First ads to review">How many of each maker&apos;s first ads need approval, 0 to 50. Use 0 to stop reviewing by count.</Hint></span>
          <input
            id="mk-first"
            value={firstN}
            onChange={(e) => setFirstN(e.target.value)}
            inputMode="numeric"
            className="mt-1 w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
        <div>
          <span className="flex items-center gap-1 text-xs text-text-muted"><label htmlFor="mk-above">Over (USDT)</label><Hint title="Large ads">USDT ads whose largest single order is above this always need approval. Use 0 for no size limit.</Hint></span>
          <input
            id="mk-above"
            value={above}
            onChange={(e) => setAbove(e.target.value)}
            inputMode="decimal"
            className="mt-1 w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>
      <div className="col-span-2 lg:col-span-1">
        <span className="flex items-center gap-1 text-xs text-text-muted"><label htmlFor="mk-contact">Telegram contact</label><Hint title="Telegram contact">People applying to post ads are asked to message this account. Leave it blank to hide it.</Hint></span>
        <input
          id="mk-contact"
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          placeholder="@YourSupportHandle"
          autoCapitalize="none"
          maxLength={100}
          className="mt-1 w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" loading={busy} disabled={!valid || !dirty} onClick={save}>Save</Button>
        {!valid && <span className="text-xs text-danger">Enter whole numbers within the limits.</span>}
        {msg && <span className={`text-xs ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</span>}
      </div>
    </div>
  )
}
