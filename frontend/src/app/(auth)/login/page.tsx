'use client'
import { Suspense, useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { authApi, ApiError } from '@/lib/api'
import { useAuthStore } from '@/store/auth.store'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { TurnstileWidget, TURNSTILE_ENABLED } from '@/components/ui/TurnstileWidget'
import { MethodChooser, BackToMethods } from '../_components/AuthPieces'
import { safeNextPath } from '@/lib/safeRedirect'

const schema = z.object({
  email: z.string().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional(),
})

type FormValues = z.infer<typeof schema>


function LoginInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const setAccessToken = useAuthStore((s) => s.setAccessToken)
  const setUser = useAuthStore((s) => s.setUser)
  // Google sign-in can surface errors two ways: a pre-formatted `googleError`
  // (from our /auth/google/success page) or a raw `error` code (from the backend
  // OAuth callback redirect). Map both to a friendly message.
  const PROVIDER_ERROR_MESSAGES: Record<string, string> = {
    google_failed: 'Google sign-in failed. Please try again.',
    google_cancelled: 'Google sign-in was cancelled.',
    account_suspended: 'Your account is restricted. Please use email sign-in to appeal.',
    google_not_configured: 'Google sign-in is temporarily unavailable. Please use another method.',
    discord_failed: 'Discord sign-in failed. Please try again.',
    discord_cancelled: 'Discord sign-in was cancelled.',
    discord_not_configured: 'Discord sign-in is temporarily unavailable. Please use another method.',
    discord_email_unverified: 'Your Discord email isn’t verified. Verify it in Discord, or sign in another way.',
    discord_conflict: 'That email already belongs to an account linked to a different Discord user.',
    telegram_failed: 'Telegram sign-in failed. Please try again.',
    telegram_not_configured: 'Telegram sign-in is temporarily unavailable. Please use another method.',
  }
  const rawError = searchParams.get('error')
  const providerError = searchParams.get('googleError') ?? (rawError ? (PROVIDER_ERROR_MESSAGES[rawError] ?? 'Sign-in failed. Please try again.') : null)
  const [serverError, setServerError] = useState<string | null>(providerError)
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null)
  const [savedCredentials, setSavedCredentials] = useState<FormValues | null>(null)
  const [alreadyVerified, setAlreadyVerified] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  // A post-login destination (e.g. a giveaway a new user opened) — carried through
  // email login, Google OAuth, and the register link so they return there.
  // `next` from our own links, `redirect` from the auth gate in middleware.ts. Both
  // used to be needed and only `next` was read, so a gated deep link always landed
  // on /dashboard after sign-in.
  const nextRaw = searchParams.get('next') ?? searchParams.get('redirect')
  const nextPath = safeNextPath(nextRaw)

  // Step one is choosing a method; the email form only appears after "email"
  // is picked. Kept in the URL so the browser's Back returns to the choice.
  const showEmail = searchParams.get('method') === 'email'
  const headingRef = useRef<HTMLHeadingElement>(null)
  const firstRender = useRef(true)
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return }
    headingRef.current?.focus()
  }, [showEmail])
  function setMethod(email: boolean) {
    const q = new URLSearchParams(searchParams.toString())
    q.delete('error')
    q.delete('googleError')
    if (email) q.set('method', 'email')
    else q.delete('method')
    setServerError(null)
    router.push(`/login${q.toString() ? `?${q.toString()}` : ''}`, { scroll: false })
  }

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema), mode: 'onTouched', defaultValues: { rememberMe: true } })

  async function onSubmit(values: FormValues) {
    setServerError(null)
    setUnverifiedEmail(null)
    setAlreadyVerified(false)
    try {
      const res = await authApi.login({
        email: values.email,
        password: values.password,
        rememberMe: values.rememberMe ?? true,
        ...(turnstileToken ? { turnstileToken } : {}),
      })

      // Banned / suspended → restricted appeal flow (no session issued).
      if (res.restricted) {
        sessionStorage.setItem('appealToken', res.restricted.appealToken)
        router.push(`/account/restricted?status=${res.restricted.status}`)
        return
      }

      if (res.preAuthToken) {
        sessionStorage.setItem('preAuthToken', res.preAuthToken)
        // Carry the destination through the 2FA step.
        if (nextPath) sessionStorage.setItem('postLoginNext', nextPath)
        else sessionStorage.removeItem('postLoginNext')
        router.push('/2fa')
        return
      }

      if (res.accessToken) setAccessToken(res.accessToken)
      if (res.user) {
        setUser(res.user)
        const role = res.user.role
        if (role === 'admin' || role === 'super_admin' || role === 'kyc_reviewer' || role === 'dispute_agent' || role === 'support_agent') {
          router.push('/admin')
        } else {
          router.push(nextPath ?? '/dashboard')
        }
      } else {
        router.push(nextPath ?? '/dashboard')
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        setUnverifiedEmail(values.email)
        setSavedCredentials(values)
      } else {
        setServerError(err instanceof Error ? err.message : 'Login failed. Please try again.')
      }
    }
  }

  async function handleRefreshStatus() {
    if (!savedCredentials) return
    setRefreshing(true)
    setServerError(null)
    try {
      await onSubmit(savedCredentials)
    } finally {
      setRefreshing(false)
    }
  }

  async function handleResend() {
    if (!unverifiedEmail) return
    try {
      await authApi.resendOtp(unverifiedEmail)
      setServerError(null)
      setUnverifiedEmail(null)
      setSavedCredentials(null)
      router.push(`/verify-email?email=${encodeURIComponent(unverifiedEmail)}`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_VERIFIED') {
        setAlreadyVerified(true)
        setUnverifiedEmail(null)
        setSavedCredentials(null)
      } else {
        setServerError('Failed to resend verification email. Please try again.')
      }
    }
  }

  return (
    <div>
      {!showEmail ? (
        <>
          <h1 ref={headingRef} tabIndex={-1} className="text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] text-text-primary outline-none">Sign in to RupChain</h1>
          <p className="mt-1.5 text-[0.9375rem] text-text-secondary">Welcome back. Use the same method you signed up with.</p>
          {serverError && (
            <p role="alert" className="mt-5 text-sm text-danger bg-danger/5 border border-danger/20 rounded-lg px-3 py-2">
              {serverError}
            </p>
          )}
          <div className="mt-7">
            <MethodChooser mode="signin" nextPath={nextPath} onEmail={() => setMethod(true)} />
          </div>
        </>
      ) : (
        <>
      <BackToMethods onClick={() => setMethod(false)}>All sign-in options</BackToMethods>
      <h1 ref={headingRef} tabIndex={-1} className="text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] text-text-primary outline-none">Sign in with email</h1>

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-6 flex flex-col gap-4">
        <Input
          label="Email address"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email?.message}
          {...register('email')}
        />

        <div>
          <Input
            label="Password"
            type="password"
            autoComplete="current-password"
            placeholder="Your password"
            error={errors.password?.message}
            {...register('password')}
          />
          <div className="mt-2 flex justify-end">
            <Link href="/forgot-password" className="rounded text-sm font-medium text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
        </div>

        {serverError && (
          <p role="alert" className="animate-in fade-in slide-in-from-top-1 duration-200 text-sm text-danger bg-danger/5 border border-danger/20 rounded-lg px-3 py-2">
            {serverError}
          </p>
        )}

        {alreadyVerified && (
          <div className="text-sm text-green-700 dark:text-green-300 bg-green-500/10 border border-green-500/30 rounded-lg px-3 py-2">
            <p className="font-medium mb-0.5">Your email is already verified.</p>
            <p>You can sign in now using the form above.</p>
          </div>
        )}

        {unverifiedEmail && (
          <div role="status" className="animate-in fade-in slide-in-from-top-1 duration-200 text-sm bg-amber-500/10 border border-amber-500/30 rounded-lg px-4 py-3 flex flex-col gap-3">
            <div>
              <p className="font-semibold text-amber-800 dark:text-amber-300 mb-1">Email verification required</p>
              <p className="text-amber-700 dark:text-amber-300 text-xs leading-relaxed">
                Verification status could not be confirmed. Possible reasons:
              </p>
              <ul className="text-amber-700 dark:text-amber-300 text-xs mt-1 ml-3 list-disc space-y-0.5">
                <li>Sync delay after recent verification</li>
                <li>Verification link/code expired</li>
                <li>Previous verification was incomplete</li>
              </ul>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="px-3 py-1.5 bg-amber-700 text-white text-xs font-semibold rounded-md hover:bg-amber-800 transition-colors disabled:opacity-60"
                onClick={handleRefreshStatus}
                disabled={refreshing}
              >
                {refreshing ? 'Checking…' : 'Refresh Verification Status'}
              </button>
              <Link
                href={`/verify-email?email=${encodeURIComponent(unverifiedEmail)}`}
                className="px-3 py-1.5 bg-surface border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-semibold rounded-md hover:bg-amber-500/10 transition-colors"
              >
                Enter verification code
              </Link>
              <button
                type="button"
                className="px-3 py-1.5 bg-surface border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-semibold rounded-md hover:bg-amber-500/10 transition-colors"
                onClick={handleResend}
              >
                Resend verification email
              </button>
            </div>
          </div>
        )}

        <TurnstileWidget onToken={setTurnstileToken} />

        <Button type="submit" fullWidth size="lg" loading={isSubmitting} disabled={TURNSTILE_ENABLED && !turnstileToken}>
          Sign in
        </Button>
      </form>
        </>
      )}

      <p className="mt-8 text-center text-[0.9375rem] text-text-secondary">
        New to RupChain?{' '}
        <Link href={nextPath ? `/register?next=${encodeURIComponent(nextPath)}` : '/register'} className="text-primary font-medium hover:underline">
          Create a free account
        </Link>
      </p>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  )
}
