'use client'
import { useEffect, useState } from 'react'
import { ChevronLeft, Mail } from 'lucide-react'

/** Google's own mark, in its brand colours (required by Google's sign-in branding rules). */
function GoogleMark() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  )
}

function TelegramMark() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden>
      <path fill="#26A5E4" d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
    </svg>
  )
}

function DiscordMark() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden>
      <path fill="#5865F2" d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
    </svg>
  )
}

const PROVIDER_BTN =
  'flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-border bg-surface px-4 text-[0.9375rem] font-medium text-text-primary shadow-sm transition-[background-color,border-color,transform] duration-150 hover:border-border-strong hover:bg-canvas active:scale-[0.99] motion-reduce:transition-none'

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? ''

type ProviderFlags = { google: boolean; telegram: boolean; discord: boolean }

// Google is configured in every environment we ship, so it shows straight
// away; Telegram and Discord appear once the backend confirms they're set up,
// so a provider without credentials never shows a dead button.
let providerCache: ProviderFlags | null = null
function useAuthProviders(): ProviderFlags {
  const [flags, setFlags] = useState<ProviderFlags>(providerCache ?? { google: true, telegram: false, discord: false })
  useEffect(() => {
    if (providerCache) return
    let cancelled = false
    fetch(`${API_BASE}/api/v1/auth/providers`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { data?: ProviderFlags } | null) => {
        if (!body?.data || cancelled) return
        providerCache = body.data
        setFlags(body.data)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  return flags
}

/**
 * The first step of sign-in and sign-up: pick Google, Telegram, Discord or
 * email. Nothing else shows until a method is picked, and picking email hands
 * over to the page's own email form via `onEmail`.
 */
export function MethodChooser({ mode, nextPath, onEmail }: { mode: 'signin' | 'signup'; nextPath: string | null; onEmail: () => void }) {
  const flags = useAuthProviders()
  // A stored referral code rides along so a social signup credits the referrer.
  const [ref, setRef] = useState('')
  useEffect(() => { setRef(localStorage.getItem('referralCode') ?? '') }, [])
  const q = new URLSearchParams()
  if (ref) q.set('ref', ref)
  if (nextPath) q.set('next', nextPath)
  const qs = q.toString() ? `?${q.toString()}` : ''
  const verb = mode === 'signin' ? 'Continue' : 'Sign up'

  return (
    <div className="flex flex-col gap-3">
      {flags.google && (
        <a href={`${API_BASE}/api/v1/auth/google${qs}`} className={PROVIDER_BTN}>
          <GoogleMark />
          {verb} with Google
        </a>
      )}
      {flags.telegram && (
        <a
          href={`${API_BASE}/api/v1/auth/telegram`}
          // Telegram's login page can't carry our state, so the destination
          // waits in sessionStorage for /auth/telegram/callback.
          onClick={() => {
            if (nextPath) sessionStorage.setItem('postLoginNext', nextPath)
            else sessionStorage.removeItem('postLoginNext')
          }}
          className={PROVIDER_BTN}
        >
          <TelegramMark />
          {verb} with Telegram
        </a>
      )}
      {flags.discord && (
        <a href={`${API_BASE}/api/v1/auth/discord${qs}`} className={PROVIDER_BTN}>
          <DiscordMark />
          {verb} with Discord
        </a>
      )}
      <OrDivider>or</OrDivider>
      <button type="button" onClick={onEmail} className={PROVIDER_BTN}>
        <Mail className="h-5 w-5 text-text-secondary" strokeWidth={1.75} aria-hidden />
        {verb} with email
      </button>
    </div>
  )
}

/** "← Back" at the top of an email form, returning to the method chooser. */
export function BackToMethods({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-ml-1 mb-4 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-sm font-medium text-text-secondary transition-colors duration-150 hover:text-text-primary motion-reduce:transition-none"
    >
      <ChevronLeft className="h-4 w-4" strokeWidth={2} aria-hidden />
      {children}
    </button>
  )
}

export function OrDivider({ children }: { children: React.ReactNode }) {
  return (
    <div className="my-2 flex items-center gap-3" role="separator">
      <span className="h-px flex-1 bg-border" />
      <span className="text-sm text-text-muted">{children}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/** 0–4. Length counts most; variety adds a point. Advice only — the server requires 8+ characters. */
export function passwordScore(pw: string): number {
  if (!pw) return 0
  let s = 0
  if (pw.length >= 8) s++
  if (pw.length >= 12) s++
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s++
  return pw.length < 8 ? Math.min(s, 1) : s
}

const STRENGTH = [
  { label: 'Too short', bar: 'bg-danger', text: 'text-danger' },
  { label: 'Weak', bar: 'bg-danger', text: 'text-danger' },
  { label: 'Okay', bar: 'bg-warning', text: 'text-text-secondary' },
  { label: 'Strong', bar: 'bg-success', text: 'text-text-secondary' },
  { label: 'Very strong', bar: 'bg-success', text: 'text-text-secondary' },
]

export function PasswordStrength({ password }: { password: string }) {
  if (!password) return null
  const score = passwordScore(password)
  const level = password.length < 8 ? STRENGTH[0] : STRENGTH[score]
  return (
    <div className="mt-2" aria-live="polite">
      <div className="grid grid-cols-4 gap-1" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-1 overflow-hidden rounded-full bg-border">
            <span
              className={`block h-full origin-left rounded-full transition-[transform,background-color] duration-200 ease-out motion-reduce:transition-none ${level.bar} ${i < Math.max(score, 1) ? 'scale-x-100' : 'scale-x-0'}`}
            />
          </span>
        ))}
      </div>
      <p className={`mt-1.5 text-sm ${level.text}`}>
        Password strength: {level.label}
        {password.length >= 8 && score < 3 && <span className="text-text-muted">. A longer one with a capital, a number and a symbol is safer.</span>}
      </p>
    </div>
  )
}
