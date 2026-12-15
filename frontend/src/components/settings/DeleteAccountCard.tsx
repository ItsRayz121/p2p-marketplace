'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { authApi } from '@/lib/api'
import { useAuth } from '@/hooks/useAuth'
import { useAuthStore } from '@/store/auth.store'
import { Section } from '@/components/ui/Section'
import { Hint } from '@/components/ui/Hint'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'

/**
 * Self-service account deletion. The server refuses while there is an open trade,
 * dispute, live ad or wallet balance and says which, so the message shown here is
 * always the real reason. Email accounts confirm with their password; 2FA users
 * also enter a code.
 */
export function DeleteAccountCard() {
  const { user } = useAuth()
  const clearAuth = useAuthStore((s) => s.clearAuth)
  const router = useRouter()
  const [step, setStep] = useState<'idle' | 'confirm'>('idle')
  const [confirmText, setConfirmText] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const needsPassword = user?.hasRealEmail ?? true
  const needs2fa = user?.twoFaEnabled ?? false
  const ready =
    confirmText.trim().toUpperCase() === 'DELETE' &&
    (!needsPassword || password.length > 0) &&
    (!needs2fa || code.length === 6)

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      await authApi.deleteAccount({
        confirmText: confirmText.trim(),
        ...(needsPassword ? { password } : {}),
        ...(needs2fa ? { twoFaCode: code } : {}),
      })
      clearAuth()
      router.replace('/?account=deleted')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete your account')
    } finally {
      setBusy(false)
    }
  }

  const reset = () => {
    setStep('idle'); setConfirmText(''); setPassword(''); setCode(''); setError('')
  }

  return (
    <Section
      title={<span className="text-danger">Delete account</span>}
      className="border-danger/30"
      hint={
        <Hint title="Delete account">
          Permanent. Your name, login and profile are removed and you can’t sign in again. Trade records are kept for disputes and audits. First finish open trades and disputes, pause your ads and withdraw any balance.
        </Hint>
      }
    >
      <div className="space-y-3 p-4 sm:p-5">
        {step === 'idle' ? (
          <Button variant="danger" size="sm" onClick={() => setStep('confirm')}>
            <Trash2 size={14} aria-hidden className="mr-1.5" />
            Delete my account
          </Button>
        ) : (
          <>
            <div>
              <label htmlFor="del-confirm" className="mb-1.5 block text-sm font-medium text-text-primary">
                Type <strong>DELETE</strong> to confirm
              </label>
              <Input id="del-confirm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" placeholder="DELETE" />
            </div>
            {needsPassword && (
              <div>
                <label htmlFor="del-password" className="mb-1.5 block text-sm font-medium text-text-primary">Password</label>
                <Input id="del-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
              </div>
            )}
            {needs2fa && (
              <div>
                <label htmlFor="del-2fa" className="mb-1.5 block text-sm font-medium text-text-primary">2FA code</label>
                <Input
                  id="del-2fa"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="000000"
                />
              </div>
            )}
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" size="sm" onClick={submit} disabled={!ready || busy} loading={busy}>
                Delete permanently
              </Button>
              <Button variant="secondary" size="sm" onClick={reset} disabled={busy}>Cancel</Button>
            </div>
          </>
        )}
      </div>
    </Section>
  )
}
