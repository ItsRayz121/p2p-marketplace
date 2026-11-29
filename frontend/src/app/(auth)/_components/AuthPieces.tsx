'use client'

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

export function GoogleButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      className="flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-border bg-surface px-4 text-[0.9375rem] font-medium text-text-primary shadow-sm transition-[background-color,border-color,transform] duration-150 hover:border-border-strong hover:bg-canvas active:scale-[0.99] motion-reduce:transition-none"
    >
      <GoogleMark />
      {children}
    </a>
  )
}

export function OrDivider({ children }: { children: React.ReactNode }) {
  return (
    <div className="my-5 flex items-center gap-3" role="separator">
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
