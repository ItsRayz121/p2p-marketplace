'use client'
import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { authApi, ApiError } from '@/lib/api'
import { useAuthStore } from '@/store/auth.store'
import { getSignupSource } from '@/lib/signupSource'
import { safeNextPath } from '@/lib/safeRedirect'

// Telegram sends the browser back here after the user approves the login.
// The signed result arrives in the URL fragment as #tgAuthResult=<base64 JSON>
// (or as plain query fields when the embedded widget's data-auth-url is used).
// We hand it to the backend, which checks Telegram's signature.
function readTelegramResult(): Record<string, string | number> | null {
  const hash = window.location.hash.replace(/^#/, '')
  const fromHash = new URLSearchParams(hash).get('tgAuthResult')
  if (fromHash) {
    try {
      const b64 = fromHash.replace(/-/g, '+').replace(/_/g, '/')
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
      const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)))) as Record<string, unknown>
      const out: Record<string, string | number> = {}
      for (const [k, v] of Object.entries(json)) if (typeof v === 'string' || typeof v === 'number') out[k] = v
      return out
    } catch {
      return null
    }
  }
  const q = new URLSearchParams(window.location.search)
  if (q.get('id') && q.get('hash')) {
    const out: Record<string, string> = {}
    q.forEach((v, k) => { out[k] = v })
    return out
  }
  return null
}

const STAFF = new Set(['admin', 'super_admin', 'kyc_reviewer', 'dispute_agent', 'support_agent'])

export default function TelegramCallbackPage() {
  const router = useRouter()
  const setAccessToken = useAuthStore((s) => s.setAccessToken)
  const setUser = useAuthStore((s) => s.setUser)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const result = readTelegramResult()
    // Drop the signed payload from the address bar and history straight away.
    window.history.replaceState({}, '', '/auth/telegram/callback')
    if (!result) {
      router.replace('/login?error=telegram_failed')
      return
    }
    const next = safeNextPath(sessionStorage.getItem('postLoginNext'))
    sessionStorage.removeItem('postLoginNext')
    const ref = localStorage.getItem('referralCode') ?? undefined

    authApi
      .telegramWidget(result, ref && /^[A-Za-z0-9_-]{1,64}$/.test(ref) ? ref : undefined, getSignupSource())
      .then(async (res) => {
        if (!res.accessToken) throw new Error('no token')
        setAccessToken(res.accessToken)
        const user = res.user ?? (await authApi.me())
        setUser(user)
        router.replace(STAFF.has(user.role) ? '/admin' : (next ?? '/dashboard'))
      })
      .catch((err: unknown) => {
        const restricted = err instanceof ApiError && err.code === 'ACCOUNT_RESTRICTED'
        router.replace(restricted ? '/login?error=account_suspended' : '/login?error=telegram_failed')
      })
  }, [router, setAccessToken, setUser])

  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12" role="status">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent motion-reduce:animate-none" />
      <p className="text-sm text-text-muted">Signing you in with Telegram…</p>
    </div>
  )
}
