'use client'
import { Suspense, useState, useEffect, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { getSignupSource } from '@/lib/signupSource'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import Link from 'next/link'
import { authApi, ApiError } from '@/lib/api'
import { Input } from '@/components/ui/Input'
import { Button } from '@/components/ui/Button'
import { TurnstileWidget, TURNSTILE_ENABLED } from '@/components/ui/TurnstileWidget'
import { analytics } from '@/lib/analytics'
import { MethodChooser, BackToMethods, PasswordStrength } from '../_components/AuthPieces'
import { safeNextPath } from '@/lib/safeRedirect'

const schema = z
  .object({
    fullName: z.string().min(2, 'Full name must be at least 2 characters'),
    email: z.string().email('Please enter a valid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string().min(1, 'Please confirm your password'),
    referralCode: z.string().optional(),
    terms: z.literal(true, { error: 'You must accept the terms to continue' }),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

type FormValues = z.infer<typeof schema>

export default function RegisterPage() {
  return (
    <Suspense>
      <RegisterInner />
    </Suspense>
  )
}

function RegisterInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [showReferral, setShowReferral] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [conflictEmail, setConflictEmail] = useState<string | null>(null)
  const [turnstileToken, setTurnstileToken] = useState('')

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(schema), mode: 'onTouched' })
  const password = watch('password') ?? ''
  const confirmPassword = watch('confirmPassword') ?? ''
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword

  useEffect(() => {
    if (typeof window === 'undefined') return
    // A shared trade link lands here as /register?ref=<code> (directly or via the
    // login gate). Capture it first-touch so the code is applied even if the
    // global ReferralCapture effect hasn't run yet.
    const urlRef = new URLSearchParams(window.location.search).get('ref')
    let code = localStorage.getItem('referralCode')
    if (urlRef && /^[A-Za-z0-9_-]{1,64}$/.test(urlRef) && !code) {
      localStorage.setItem('referralCode', urlRef)
      code = urlRef
    }
    if (code) { setValue('referralCode', code); setShowReferral(true) }
  }, [setValue])

  async function onSubmit(values: FormValues) {
    setServerError(null)
    setConflictEmail(null)
    try {
      await authApi.register({
        email: values.email,
        fullName: values.fullName,
        password: values.password,
        referralCode: values.referralCode || undefined,
        ...(turnstileToken ? { turnstileToken } : {}),
        signupSource: getSignupSource(),
      })
      analytics.userRegistered()
      router.push(`/verify-email?email=${encodeURIComponent(values.email)}`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFLICT') {
        setConflictEmail(values.email)
      } else {
        setServerError(err instanceof Error ? err.message : 'Registration failed. Please try again.')
      }
    }
  }

  // Post-signup destination (e.g. a giveaway a new user opened), threaded into
  // every provider and the "Sign in" link so they return there afterwards.
  const nextPath = safeNextPath(searchParams.get('next') ?? searchParams.get('redirect'))
  const loginHref = nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : '/login'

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
    if (email) q.set('method', 'email')
    else q.delete('method')
    router.push(`/register${q.toString() ? `?${q.toString()}` : ''}`, { scroll: false })
  }

  if (!showEmail) {
    return (
      <div>
        <h1 ref={headingRef} tabIndex={-1} className="text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] text-text-primary outline-none">Create your account</h1>
        <p className="mt-1.5 text-[0.9375rem] text-text-secondary [text-wrap:pretty]">Free to join. You only verify your ID when you want to post your own ads.</p>
        <div className="mt-7">
          <MethodChooser mode="signup" nextPath={nextPath} onEmail={() => setMethod(true)} />
        </div>
        <p className="mt-5 text-center text-[0.8125rem] leading-relaxed text-text-muted [text-wrap:pretty]">
          By continuing you agree to our{' '}
          <a href="/terms" className="text-primary hover:underline" target="_blank" rel="noopener noreferrer">Terms of Service</a>{' '}
          and{' '}
          <a href="/privacy" className="text-primary hover:underline" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
        </p>
        <p className="mt-6 text-center text-[0.9375rem] text-text-secondary">
          Already have an account?{' '}
          <Link href={loginHref} className="text-primary font-medium hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    )
  }

  return (
    <div>
      <BackToMethods onClick={() => setMethod(false)}>Other ways to sign up</BackToMethods>
      <h1 ref={headingRef} tabIndex={-1} className="text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] text-text-primary outline-none">Sign up with email</h1>

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-6 flex flex-col gap-4">
        <Input
          label="Full name"
          type="text"
          autoComplete="name"
          placeholder="As it appears on your ID"
          hint="Needed later for KYC, disputes and account recovery."
          error={errors.fullName?.message}
          {...register('fullName')}
        />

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
            autoComplete="new-password"
            placeholder="At least 8 characters"
            error={errors.password?.message}
            {...register('password')}
          />
          {!errors.password && <PasswordStrength password={password} />}
        </div>

        <Input
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          placeholder="Type it again"
          hint={passwordsMatch ? 'Passwords match' : undefined}
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />

        <div>
          <button
            type="button"
            onClick={() => setShowReferral((v) => !v)}
            aria-expanded={showReferral}
            aria-controls="referral-field"
            className="rounded text-sm font-medium text-primary hover:underline"
          >
            {showReferral ? 'Hide referral code' : 'Have a referral code?'}
          </button>
          {/* Grid-rows 0fr -> 1fr animates the height without measuring it. */}
          <div
            id="referral-field"
            aria-hidden={!showReferral}
            className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${showReferral ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
          >
            <div className="overflow-hidden">
              <div className="pt-3">
                <Input
                  label="Referral code"
                  type="text"
                  autoComplete="off"
                  placeholder="Code from the person who invited you"
                  tabIndex={showReferral ? undefined : -1}
                  {...register('referralCode')}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary/30 cursor-pointer"
              {...register('terms')}
            />
            <span className="text-sm text-text-secondary leading-snug">
              I agree to the{' '}
              <a href="/terms" className="text-primary hover:underline" target="_blank" rel="noopener noreferrer">
                Terms of Service
              </a>{' '}
              and{' '}
              <a href="/privacy" className="text-primary hover:underline" target="_blank" rel="noopener noreferrer">
                Privacy Policy
              </a>
            </span>
          </label>
          {errors.terms && (
            <p className="text-sm text-danger pl-6">{errors.terms.message}</p>
          )}
        </div>

        {serverError && (
          <p role="alert" className="animate-in fade-in slide-in-from-top-1 duration-200 text-sm text-danger bg-danger/5 border border-danger/20 rounded-lg px-3 py-2">
            {serverError}
          </p>
        )}

        {conflictEmail && (
          <div role="status" className="animate-in fade-in slide-in-from-top-1 duration-200 text-sm text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-3 space-y-2">
            <p className="font-medium">An account with this email already exists.</p>
            <p>If you haven&apos;t verified your email yet, check your inbox or resend the verification email.</p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link href={loginHref} className="font-medium underline hover:no-underline">Sign in</Link>
              <button
                type="button"
                className="font-medium underline hover:no-underline"
                onClick={async () => {
                  try {
                    await authApi.resendOtp(conflictEmail)
                    router.push(`/verify-email?email=${encodeURIComponent(conflictEmail)}`)
                  } catch {
                    setServerError('Could not resend verification email. Try logging in instead.')
                    setConflictEmail(null)
                  }
                }}
              >
                Resend verification email
              </button>
            </div>
          </div>
        )}

        <TurnstileWidget onToken={setTurnstileToken} />

        <Button type="submit" fullWidth size="lg" loading={isSubmitting} disabled={TURNSTILE_ENABLED && !turnstileToken}>
          Create account
        </Button>
      </form>

      <p className="mt-8 text-center text-[0.9375rem] text-text-secondary">
        Already have an account?{' '}
        <Link href={loginHref} className="text-primary font-medium hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  )
}
