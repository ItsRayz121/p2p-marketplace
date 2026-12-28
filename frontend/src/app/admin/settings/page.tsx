'use client'
import { ExtraContacts } from '@/components/admin/ExtraContacts'
import { Section } from '@/components/ui/Section'
import { useState, useEffect, useCallback, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { authApi, accountApi } from '@/lib/api'
import type { Session } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { useAuthStore } from '@/store/auth.store'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Badge } from '@/components/ui/Badge'
import { LoadingState } from '@/components/ui/LoadingState'
import { Spinner } from '@/components/ui/Spinner'
import { PushToggle } from '@/components/ui/PushToggle'
import { Mail, Send, Check, Pencil, Unlink, X } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'
import { BoxTabs } from '@/components/ui/BoxTabs'

type Tab = 'profile' | 'security' | 'connections' | 'sessions' | 'notifications'

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

// ─── Profile Tab ─────────────────────────────────────────────────────────────

function ProfileTab() {
  const { user } = useAuth()
  const { setUser } = useAuthStore()
  const [fullName, setFullName] = useState(user?.fullName ?? '')
  const [username, setUsername] = useState(user?.username ?? '')
  const [usernameAvailable, setUsernameAvailable] = useState<boolean | null>(null)
  const [checkingUsername, setCheckingUsername] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const original = user?.username ?? ''
    if (!username || username === original) { setUsernameAvailable(null); return }
    const timer = setTimeout(async () => {
      setCheckingUsername(true)
      try {
        const r = await authApi.checkUsername(username)
        setUsernameAvailable(r.available)
      } catch { setUsernameAvailable(null) } finally { setCheckingUsername(false) }
    }, 500)
    return () => clearTimeout(timer)
  }, [username, user?.username])

  const handleSave = async () => {
    setSaving(true); setError(''); setSaved(false)
    try {
      const updated = await authApi.updateProfile({ fullName, username })
      setUser(updated)
      setSaved(true)
      setTimeout(() => setSaved(false), 3000)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save')
    } finally { setSaving(false) }
  }

  return (
    <div className="space-y-5">
      <div>
        <label className="text-sm font-medium text-text-primary block mb-1.5">Full Name</label>
        <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your full name" />
      </div>
      <div>
        <label className="text-sm font-medium text-text-primary block mb-1.5">Username</label>
        <div className="relative">
          <Input
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
            placeholder="username"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm">
            {checkingUsername ? <Spinner size="sm" /> :
              usernameAvailable === true ? <span className="text-success">✓</span> :
              usernameAvailable === false ? <span className="text-danger">✗</span> : null}
          </span>
        </div>
        {usernameAvailable === false && (
          <p className="text-sm text-danger mt-1">Username is taken</p>
        )}
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {saved && <p className="text-sm text-success">Profile saved successfully!</p>}
      <Button
        onClick={handleSave}
        disabled={saving || usernameAvailable === false}
        className="w-full sm:w-auto"
      >
        {saving ? <Spinner size="sm" /> : 'Save Changes'}
      </Button>
    </div>
  )
}

// ─── Security Tab ────────────────────────────────────────────────────────────

function SecurityTab() {
  const { user } = useAuth()
  const [currentPw, setCurrentPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [pwSaving, setPwSaving] = useState(false)
  const [pwError, setPwError] = useState('')
  const [pwSaved, setPwSaved] = useState(false)

  const [twoFaSetup, setTwoFaSetup] = useState<{ secret: string; qrCode: string } | null>(null)
  const [twoFaCode, setTwoFaCode] = useState('')
  const [twoFaLoading, setTwoFaLoading] = useState(false)
  const [twoFaError, setTwoFaError] = useState('')
  const [twoFaEnabled, setTwoFaEnabled] = useState(user?.twoFaEnabled ?? false)

  const handleChangePassword = async () => {
    if (newPw !== confirmPw) { setPwError('Passwords do not match'); return }
    if (newPw.length < 8) { setPwError('Password must be at least 8 characters'); return }
    setPwSaving(true); setPwError('')
    try {
      await authApi.changePassword({ currentPassword: currentPw, newPassword: newPw })
      setPwSaved(true)
      setCurrentPw(''); setNewPw(''); setConfirmPw('')
      setTimeout(() => setPwSaved(false), 3000)
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Failed to change password')
    } finally { setPwSaving(false) }
  }

  const handleSetup2fa = async () => {
    setTwoFaLoading(true); setTwoFaError('')
    try {
      const r = await authApi.setup2fa()
      setTwoFaSetup(r)
    } catch (err) {
      setTwoFaError(err instanceof Error ? err.message : 'Failed to setup 2FA')
    } finally { setTwoFaLoading(false) }
  }

  const handleEnable2fa = async () => {
    if (twoFaCode.length !== 6) { setTwoFaError('Enter 6-digit code'); return }
    setTwoFaLoading(true); setTwoFaError('')
    try {
      await authApi.enable2fa(twoFaCode)
      setTwoFaEnabled(true)
      setTwoFaSetup(null)
      setTwoFaCode('')
    } catch (err) {
      setTwoFaError(err instanceof Error ? err.message : 'Invalid code')
    } finally { setTwoFaLoading(false) }
  }

  const handleDisable2fa = async () => {
    if (twoFaCode.length !== 6) { setTwoFaError('Enter 6-digit code'); return }
    setTwoFaLoading(true); setTwoFaError('')
    try {
      await authApi.disable2fa(twoFaCode)
      setTwoFaEnabled(false)
      setTwoFaCode('')
    } catch (err) {
      setTwoFaError(err instanceof Error ? err.message : 'Invalid code')
    } finally { setTwoFaLoading(false) }
  }

  return (
    <div className="space-y-3">
      {/* Change Password */}
      <Section title="Change password">
      <div className="space-y-4 p-4 sm:p-5">
        <div>
          <label className="text-sm font-medium text-text-primary block mb-1.5">Current Password</label>
          <Input type="password" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} placeholder="Current password" />
        </div>
        <div>
          <label className="text-sm font-medium text-text-primary block mb-1.5">New Password</label>
          <Input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="At least 8 characters" />
        </div>
        <div>
          <label className="text-sm font-medium text-text-primary block mb-1.5">Confirm New Password</label>
          <Input type="password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} placeholder="Repeat new password" />
        </div>
        {pwError && <p className="text-sm text-danger">{pwError}</p>}
        {pwSaved && <p className="text-sm text-success">Password changed successfully!</p>}
        <Button onClick={handleChangePassword} disabled={pwSaving || !currentPw || !newPw || !confirmPw}>
          {pwSaving ? <Spinner size="sm" /> : 'Change Password'}
        </Button>
      </div>
      </Section>

      {/* 2FA */}
      <Section
        title="Two-factor authentication"
        badge={<Badge variant={twoFaEnabled ? 'success' : 'warning'} size="sm">{twoFaEnabled ? 'On' : 'Off'}</Badge>}
        hint={<Hint title="Two-factor authentication">Protects your admin account with a code from an app such as Google Authenticator or Authy. Admin accounts should always have it on.</Hint>}
      >
      <div className="space-y-4 p-4 sm:p-5">

        {!twoFaEnabled && !twoFaSetup && (
          <Button variant="secondary" onClick={handleSetup2fa} disabled={twoFaLoading}>
            {twoFaLoading ? <Spinner size="sm" /> : 'Enable 2FA'}
          </Button>
        )}
        {!twoFaEnabled && !twoFaSetup && twoFaError && <p className="text-sm text-danger">{twoFaError}</p>}

        {!twoFaEnabled && twoFaSetup && (
          <div className="space-y-4">
            <div className="text-center">
              <img loading="lazy" decoding="async" src={twoFaSetup.qrCode} alt="2FA QR Code" className="w-40 h-40 mx-auto border border-border rounded-lg" />
            </div>
            <div className="bg-surface rounded-lg p-3">
              <p className="text-xs text-text-muted mb-1">Manual entry secret</p>
              <p className="text-sm font-mono font-bold text-text-primary break-all">{twoFaSetup.secret}</p>
            </div>
            <div>
              <label className="text-sm font-medium text-text-primary block mb-1.5">Enter 6-digit code from your app</label>
              <Input
                value={twoFaCode}
                onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                maxLength={6}
              />
            </div>
            {twoFaError && <p className="text-sm text-danger">{twoFaError}</p>}
            <Button onClick={handleEnable2fa} disabled={twoFaLoading || twoFaCode.length !== 6}>
              {twoFaLoading ? <Spinner size="sm" /> : 'Verify & Enable'}
            </Button>
          </div>
        )}

        {twoFaEnabled && (
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium text-text-primary block mb-1.5">Enter TOTP code to disable</label>
              <Input
                value={twoFaCode}
                onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                maxLength={6}
              />
            </div>
            {twoFaError && <p className="text-sm text-danger">{twoFaError}</p>}
            <Button variant="secondary" onClick={handleDisable2fa} disabled={twoFaLoading || twoFaCode.length !== 6}>
              {twoFaLoading ? <Spinner size="sm" /> : 'Disable 2FA'}
            </Button>
          </div>
        )}
      </div>
      </Section>
    </div>
  )
}

// ─── Sessions Tab ─────────────────────────────────────────────────────────────

function SessionsTab() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revoking, setRevoking] = useState<string | null>(null)

  const fetchSessions = useCallback(async () => {
    try {
      const res = await authApi.getSessions()
      setSessions(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sessions')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { fetchSessions() }, [fetchSessions])

  const handleRevoke = async (id: string) => {
    setRevoking(id)
    try {
      await authApi.revokeSession(id)
      setSessions((s) => s.filter((sess) => sess.id !== id))
    } catch { /* silent */ } finally { setRevoking(null) }
  }

  if (loading) return <LoadingState message="Loading sessions..." />
  if (error) return <p className="text-sm text-danger">{error}</p>

  return (
    <div className="space-y-3">
      {sessions.length === 0 && <p className="text-sm text-text-muted">No active sessions found.</p>}
      {sessions.map((sess) => (
        <div
          key={sess.id}
          className={`bg-surface shadow-card border rounded-xl p-4 ${sess.isCurrent ? 'border-primary/40 bg-primary/5' : 'border-border'}`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <p className="text-sm font-semibold text-text-primary truncate" title={sess.userAgent}>{deviceLabel(sess.userAgent)}</p>
                {sess.isCurrent && <Badge variant="success" size="sm">Current</Badge>}
              </div>
              <p className="text-xs text-text-muted">IP: {sess.ip}</p>
              <p className="text-xs text-text-muted">Last active: {timeAgo(sess.lastActiveAt)}</p>
              <p className="text-xs text-text-muted">Started: {new Date(sess.createdAt).toLocaleDateString()}</p>
            </div>
            {!sess.isCurrent && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleRevoke(sess.id)}
                disabled={revoking === sess.id}
              >
                {revoking === sess.id ? <Spinner size="sm" /> : 'Revoke'}
              </Button>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

/** "Chrome on Windows" from a browser's user-agent text; anything unknown is shown as it is. */
function deviceLabel(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : ''
  const system = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''
  return browser && system ? `${browser} on ${system}` : browser || system || ua
}

// ─── Notifications Tab ────────────────────────────────────────────────────────

function NotificationsTab() {
  return (
    <div className="space-y-6">
      <div className="bg-surface shadow-card border border-border rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-bold text-text-primary">Push Notifications <Hint title="Push notifications">Alerts for KYC, disputes, gas orders, withdrawals and more, even when the admin panel is closed. Turn it on for each device or browser that should get them. Turning it off stops this device only.</Hint></h3>
        <PushToggle />
      </div>
    </div>
  )
}

// ─── Connections Tab (link email + Telegram for admin alerts) ─────────────────

function ConnectionsTab() {
  const { user } = useAuth()
  const { setUser } = useAuthStore()

  // Email linking state
  const [email, setEmail] = useState('')
  const [emailStep, setEmailStep] = useState<'idle' | 'code'>('idle')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [emailBusy, setEmailBusy] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const [emailErr, setEmailErr] = useState('')
  const [emailDone, setEmailDone] = useState(false)

  // Telegram linking state
  const [tgBusy, setTgBusy] = useState(false)
  const [tgErr, setTgErr] = useState('')
  const [tgLink, setTgLink] = useState<string | null>(null)
  const [tgWaiting, setTgWaiting] = useState(false)

  // Telegram DISCONNECT state (fix a wrong Telegram → password-confirmed unlink)
  const [tgUnlinkOpen, setTgUnlinkOpen] = useState(false)
  const [tgUnlinkPassword, setTgUnlinkPassword] = useState('')
  const [tgUnlinkBusy, setTgUnlinkBusy] = useState(false)
  const [tgUnlinkErr, setTgUnlinkErr] = useState('')

  const hasRealEmail = user?.hasRealEmail ?? true
  const telegramLinked = user?.telegramLinked ?? false

  // While waiting for the admin to complete linking inside Telegram, poll /auth/me
  // so the UI flips to "connected" automatically once the bot attaches the id.
  useEffect(() => {
    if (!tgWaiting || telegramLinked) return
    const timer = setInterval(async () => {
      try {
        const fresh = await authApi.me()
        setUser(fresh)
        if (fresh.telegramLinked) setTgWaiting(false)
      } catch { /* keep polling */ }
    }, 4000)
    return () => clearInterval(timer)
  }, [tgWaiting, telegramLinked, setUser])

  const sendCode = async () => {
    setEmailBusy(true); setEmailErr('')
    try {
      await accountApi.startEmailLink(email.trim())
      setEmailStep('code')
    } catch (e) {
      setEmailErr(e instanceof Error ? e.message : 'Failed to send code')
    } finally { setEmailBusy(false) }
  }

  const verifyCode = async () => {
    if (!hasRealEmail && password.length < 8) {
      setEmailErr('Set a password of at least 8 characters so you can log in on the website')
      return
    }
    setEmailBusy(true); setEmailErr('')
    try {
      const updated = await accountApi.verifyEmailLink({
        email: email.trim(),
        code,
        ...(!hasRealEmail && password ? { password } : {}),
      })
      setUser(updated)
      setEmailDone(true); setEmailOpen(false)
      setEmailStep('idle'); setCode(''); setPassword('')
    } catch (e) {
      setEmailErr(e instanceof Error ? e.message : 'Invalid code')
    } finally { setEmailBusy(false) }
  }

  const startTelegramLink = async () => {
    setTgBusy(true); setTgErr('')
    try {
      const { deepLink } = await accountApi.createTelegramLinkToken()
      if (!deepLink) {
        setTgErr('Telegram linking is not available right now. Please try again later.')
        return
      }
      setTgLink(deepLink)
      setTgWaiting(true)
    } catch (e) {
      setTgErr(e instanceof Error ? e.message : 'Failed to start Telegram linking')
    } finally { setTgBusy(false) }
  }

  const disconnectTelegram = async () => {
    setTgUnlinkBusy(true); setTgUnlinkErr('')
    try {
      const updated = await accountApi.unlinkTelegram(tgUnlinkPassword)
      setUser(updated)
      setTgUnlinkOpen(false); setTgUnlinkPassword('')
      setTgLink(null); setTgWaiting(false); setTgErr('')
    } catch (e) {
      setTgUnlinkErr(e instanceof Error ? e.message : 'Failed to disconnect Telegram')
    } finally { setTgUnlinkBusy(false) }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-text-muted">
        Get admin alerts outside the panel.
        <Hint className="ml-1.5" title="Admin alerts">Link Telegram and email to hear about new applications, disputes, withdrawals and gas events, as well as in the bell here. You only get alerts for the areas your role covers.</Hint>
      </p>

      {/* ── Telegram ── */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Send size={16} className="text-text-muted" />
            <h3 className="text-sm font-bold text-text-primary">Telegram alerts</h3>
          </div>
          <Badge variant={telegramLinked ? 'success' : 'default'} size="sm">
            {telegramLinked ? 'Connected' : 'Not linked'}
          </Badge>
        </div>

        {telegramLinked ? (
          <div className="space-y-3">
            <p className="flex items-center gap-1.5 text-sm text-text-primary">
              <Check size={14} className="shrink-0 text-success" />
              <span className="min-w-0 flex-1 truncate font-medium">{user?.telegramUsername ? `@${user.telegramUsername}` : 'Linked account'}</span>
              <button
                type="button"
                onClick={() => { setTgUnlinkOpen((v) => !v); setTgUnlinkErr('') }}
                aria-expanded={tgUnlinkOpen}
                aria-label="Disconnect this Telegram account"
                title="Disconnect this Telegram account"
                className="rounded-lg border border-border p-2 text-danger hover:bg-danger/10"
              >
                <Unlink size={15} aria-hidden />
              </button>
            </p>

            {tgUnlinkOpen && (
              <div className="space-y-2 rounded-lg border border-border bg-canvas p-3">
                <p className="text-xs text-text-muted">
                  Enter your password to disconnect. You can then link another Telegram account.
                </p>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={tgUnlinkPassword}
                  onChange={(e) => setTgUnlinkPassword(e.target.value)}
                  placeholder="Current password"
                  className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary"
                />
                {tgUnlinkErr && <p className="text-sm text-danger">{tgUnlinkErr}</p>}
                <div className="flex gap-2">
                  <Button variant="danger" onClick={disconnectTelegram} disabled={tgUnlinkBusy || tgUnlinkPassword.length < 1}>
                    {tgUnlinkBusy ? <Spinner size="sm" /> : 'Disconnect Telegram'}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => { setTgUnlinkOpen(false); setTgUnlinkPassword(''); setTgUnlinkErr('') }}
                    disabled={tgUnlinkBusy}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            <p className="text-sm text-text-muted">
              Get admin alerts as a private message from our bot, even when this panel is closed.
            </p>

            {!tgLink && (
              <>
                {tgErr && <p className="text-sm text-danger">{tgErr}</p>}
                <Button onClick={startTelegramLink} disabled={tgBusy}>
                  {tgBusy ? <Spinner size="sm" /> : 'Link Telegram'}
                </Button>
              </>
            )}

            {tgLink && (
              <div className="space-y-3">
                <ol className="text-sm text-text-muted list-decimal list-inside space-y-1">
                  <li>Tap the button below — it opens our bot in Telegram.</li>
                  <li>Press <strong>Start</strong> in the chat.</li>
                  <li>Come back here — this page updates automatically.</li>
                </ol>
                <a href={tgLink} target="_blank" rel="noopener noreferrer">
                  <Button className="w-full sm:w-auto">Open Telegram to confirm</Button>
                </a>
                {tgWaiting && (
                  <p className="text-xs text-text-muted flex items-center gap-1.5">
                    <Spinner size="sm" /> Waiting for you to confirm in Telegram…
                  </p>
                )}
                <p className="text-xs text-text-muted">This link expires in 15 minutes.</p>
              </div>
            )}
          </>
        )}
        <ExtraContacts kind="telegram" canAdd={telegramLinked} />
      </div>

      {/* ── Email ── */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Mail size={16} className="text-text-muted" />
            <h3 className="text-sm font-bold text-text-primary">Email</h3>
          </div>
          <Badge variant={hasRealEmail ? 'success' : 'default'} size="sm">
            {hasRealEmail ? 'Connected' : 'Not set'}
          </Badge>
        </div>

        {hasRealEmail ? (
          <p className="flex items-center gap-1.5 text-sm text-text-primary">
            <span className="min-w-0 flex-1 truncate font-medium">{user?.email}
              <Hint className="ml-1.5" title="Sign-in email">Sign in on the website with this email and your password. Important admin emails go to the platform alert inbox a super admin sets up, not here.</Hint>
            </span>
            <button
              type="button"
              onClick={() => { setEmailOpen((v) => !v); setEmailErr(''); setEmailDone(false) }}
              aria-expanded={emailOpen}
              aria-label={emailOpen ? 'Cancel' : 'Replace this email'}
              title={emailOpen ? 'Cancel' : 'Replace this email'}
              className="rounded-lg border border-border p-2 text-text-secondary hover:bg-surface-alt"
            >
              {emailOpen ? <X size={15} aria-hidden /> : <Pencil size={15} aria-hidden />}
            </button>
          </p>
        ) : (
          <p className="text-sm text-text-muted">
            Add an email and password to also sign in on the website with this same account.
          </p>
        )}

        {emailDone && (
          <p className="text-sm text-success flex items-center gap-1.5">
            <Check size={14} /> Email connected successfully.
          </p>
        )}

        {emailStep === 'idle' && (emailOpen || !hasRealEmail) && (
          <div className="space-y-3">
            <Input
              type="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setEmailDone(false) }}
              placeholder={hasRealEmail ? 'New email address' : 'you@example.com'}
            />
            {emailErr && <p className="text-sm text-danger">{emailErr}</p>}
            <Button onClick={sendCode} disabled={emailBusy || !email.includes('@')}>
              {emailBusy ? <Spinner size="sm" /> : hasRealEmail ? 'Change Email' : 'Add Email'}
            </Button>
          </div>
        )}

        {emailStep === 'code' && (
          <div className="space-y-3">
            <p className="text-xs text-text-muted">
              We sent a 6-digit code to <strong>{email}</strong>. Enter it below.
            </p>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              maxLength={6}
              inputMode="numeric"
              autoComplete="one-time-code"
            />
            {!hasRealEmail && (
              <div>
                <label className="text-sm font-medium text-text-primary block mb-1.5">Set a password</label>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                />
                <p className="text-xs text-text-muted mt-1">You&apos;ll use this with your email to log in on the website.</p>
              </div>
            )}
            {emailErr && <p className="text-sm text-danger">{emailErr}</p>}
            <div className="flex gap-2">
              <Button onClick={verifyCode} disabled={emailBusy || code.length !== 6}>
                {emailBusy ? <Spinner size="sm" /> : 'Verify'}
              </Button>
              <Button variant="secondary" onClick={() => { setEmailStep('idle'); setCode(''); setEmailErr('') }} disabled={emailBusy}>
                Cancel
              </Button>
            </div>
          </div>
        )}
        <ExtraContacts kind="email" canAdd={hasRealEmail} />
      </div>
    </div>
  )
}

// ─── Page ────────────────────────────────────────────────────────────────────

function AdminSettingsInner() {
  const searchParams = useSearchParams()
  const initialTab = (searchParams.get('tab') as Tab | null) ?? 'profile'
  const [activeTab, setActiveTab] = useState<Tab>(
    ['profile', 'security', 'connections', 'sessions', 'notifications'].includes(initialTab) ? initialTab : 'profile',
  )

  const tabs: { id: Tab; label: string }[] = [
    { id: 'profile', label: 'Profile' },
    { id: 'security', label: 'Security' },
    { id: 'connections', label: 'Connections' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'sessions', label: 'Sessions' },
  ]

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader
        title="Admin Settings"
        hint={<Hint title="Admin Settings">Manage your admin account profile, password, 2FA, and where you receive alerts.</Hint>}
      />

      {/* Tabs */}
      <BoxTabs>
        <div className="flex flex-wrap gap-1 rounded-xl bg-surface p-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              aria-current={activeTab === t.id ? 'page' : undefined}
              onClick={() => setActiveTab(t.id)}
              className={`flex-1 min-w-0 py-2 px-1.5 sm:px-3 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                activeTab === t.id
                  ? 'bg-surface text-text-primary shadow-sm'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </BoxTabs>

      {activeTab === 'profile' && <ProfileTab />}
      {activeTab === 'security' && <SecurityTab />}
      {activeTab === 'connections' && <ConnectionsTab />}
      {activeTab === 'notifications' && <NotificationsTab />}
      {activeTab === 'sessions' && <SessionsTab />}
    </div>
  )
}

export default function AdminSettingsPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center py-12"><div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" /></div>}>
      <AdminSettingsInner />
    </Suspense>
  )
}
