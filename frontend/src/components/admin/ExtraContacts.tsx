'use client'
import { useEffect, useState } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { adminApi, type StaffContacts } from '@/lib/api'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Hint } from '@/components/ui/Hint'
import { Input } from '@/components/ui/Input'
import { toast } from '@/lib/toast'

const iconBtn = 'rounded-lg border border-border p-2 text-text-secondary hover:bg-surface-alt disabled:opacity-50'

/**
 * Extra Telegram accounts or alert emails under the main one in Settings > Connections.
 * Adding needs the password here, and the server also asks for a 2FA code.
 */
export function ExtraContacts({ kind, canAdd }: { kind: 'telegram' | 'email'; canAdd: boolean }) {
  const [data, setData] = useState<StaffContacts | null>(null)
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'form' | 'code' | 'link'>('form')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isTg = kind === 'telegram'

  useEffect(() => { adminApi.getMyContacts().then(setData).catch(() => {}) }, [])

  // While the bot link is open, look for the new account so the list fills in by itself.
  useEffect(() => {
    if (step !== 'link') return
    const before = data?.telegrams.length ?? 0
    const timer = setInterval(() => {
      if (document.hidden) return
      adminApi.getMyContacts().then((d) => { setData(d); if (d.telegrams.length > before) { close(); toast.success('Telegram added') } }).catch(() => {})
    }, 4000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step])

  function close() { setOpen(false); setPassword(''); setEmail(''); setCode(''); setStep('form'); setLink(''); setError(null) }

  async function run(fn: () => Promise<void>) {
    setBusy(true); setError(null)
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong') } finally { setBusy(false) }
  }

  const add = () => run(async () => {
    if (isTg) { setLink((await adminApi.addMyTelegram(password)).deepLink); setStep('link') }
    else { await adminApi.addMyAlertEmail(password, email.trim()); setStep('code') }
    setPassword('')
  })
  const confirm = () => run(async () => { setData(await adminApi.confirmMyAlertEmail(email.trim(), code)); close(); toast.success('Email added') })
  const remove = (id: string, name: string) => {
    if (!window.confirm(isTg ? `Remove ${name}? It stops getting alerts, and you are signed out on every device.` : `Stop sending alerts to ${name}?`)) return
    void run(async () => {
      if (isTg) await adminApi.removeMyTelegram(id)
      else await adminApi.removeMyAlertEmail(id)
      setData((d) => d && { telegrams: d.telegrams.filter((t) => t.id !== id), emails: d.emails.filter((x) => x.id !== id) })
    })
  }

  const rows = isTg
    ? (data?.telegrams ?? []).map((t) => ({ id: t.id, name: t.username ? `@${t.username}` : 'Telegram account', blocked: !!t.blockedAt }))
    : (data?.emails ?? []).map((x) => ({ id: x.id, name: x.email, blocked: false }))

  // Without a main account nothing can be added, but what is already linked must stay visible and removable.
  if (!canAdd && rows.length === 0) return null

  return (
    <div className="space-y-2 border-t border-border pt-3">
      <div className="flex items-center gap-1.5">
        <span className="text-xs font-semibold text-text-secondary">{isTg ? 'More Telegram accounts' : 'More alert emails'}</span>
        <Hint title={isTg ? 'More Telegram accounts' : 'More alert emails'}>
          {isTg
            ? 'Each one gets the same alerts and can open the admin panel as you, so only add accounts you control. Adding one needs your password and a 2FA code.'
            : 'These addresses receive the important admin emails when admin emails are switched on. They cannot be used to sign in.'}
        </Hint>
        {canAdd && <button type="button" onClick={() => (open ? close() : setOpen(true))} aria-expanded={open} aria-label={open ? 'Cancel' : isTg ? 'Add another Telegram account' : 'Add another alert email'} title={open ? 'Cancel' : 'Add'} className={`ml-auto ${iconBtn}`}>
          {open ? <X size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
        </button>}
      </div>

      {rows.length > 0 && (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium text-text-primary">{r.name}</span>
              {r.blocked && <Badge variant="warning" size="sm">Blocked the bot</Badge>}
              <button type="button" onClick={() => remove(r.id, r.name)} disabled={busy} aria-label={`Remove ${r.name}`} title="Remove" className={`${iconBtn} !text-danger hover:!bg-danger/10`}><Trash2 size={15} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}

      {open && step === 'form' && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void add() }}>
          {!isTg && <Input type="email" aria-label="Email address" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" />}
          <Input type="password" aria-label="Your password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your password" />
          <Button type="submit" size="sm" disabled={busy || !password || (!isTg && !email.includes('@'))}>{busy ? 'Please wait…' : isTg ? 'Create link' : 'Send code'}</Button>
        </form>
      )}
      {open && step === 'link' && (
        <div className="space-y-2 text-sm text-text-secondary">
          <p>Open this link with the Telegram account you want to add, then press Start. It works once, for 15 minutes.</p>
          <div className="flex gap-2">
            <a href={link} target="_blank" rel="noopener noreferrer"><Button size="sm">Open Telegram</Button></a>
            <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success('Link copied'))}>Copy link</Button>
          </div>
        </div>
      )}
      {open && step === 'code' && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void confirm() }}>
          <Input aria-label="Code from the email" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" />
          <Button type="submit" size="sm" disabled={busy || code.length !== 6}>Confirm</Button>
        </form>
      )}
      {error && <p className="text-xs text-danger" role="alert">{error}</p>}
    </div>
  )
}
