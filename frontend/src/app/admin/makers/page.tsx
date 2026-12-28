'use client'
import { Fact, Facts } from '@/components/ui/Facts'
import { UserChip } from '@/components/admin/UserChip'
import { useState, useCallback } from 'react'
import { adminApi } from '@/lib/api'
import { adminMakerApi, type MakerApplication } from '@/lib/makerApi'
import { useAuthStore } from '@/store/auth.store'
import { usePolling } from '@/hooks/usePolling'
import { fmtDate, humanize } from '@/lib/fmt'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { EmptyState } from '@/components/ui/EmptyState'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { BadgeCheck } from 'lucide-react'
import { MakerReviewSettingsCard } from '@/components/maker/MakerReviewSettingsCard'
import { Hint } from '@/components/ui/Hint'

type Tab = 'pending' | 'approved' | 'rejected'

export default function MakerApplicationsPage() {
  const isSuper = useAuthStore((s) => s.user?.role === 'super_admin')
  const [tab, setTab] = useState<Tab>('pending')
  const [data, setData] = useState<{ gateEnabled: boolean; applications: MakerApplication[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<MakerApplication | null>(null)
  const [note, setNote] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirmGate, setConfirmGate] = useState(false)

  const load = useCallback(async () => {
    try {
      setData(await adminMakerApi.getApplications(tab))
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    }
  }, [tab])

  usePolling(load, 60_000, true, [tab])

  async function decide(app: MakerApplication, approve: boolean, reason?: string) {
    setBusyId(app.id)
    setActionError(null)
    try {
      await adminMakerApi.decideMaker(app.id, { approve, ...(reason ? { note: reason } : {}) })
      setRejecting(null)
      setNote('')
      await load()
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Action failed')
    } finally {
      setBusyId(null)
    }
  }

  async function toggleGate() {
    if (!data) return
    await adminApi.updateConfig({ key: 'maker_gate_enabled', value: data.gateEnabled ? 'false' : 'true' })
    setConfirmGate(false)
    await load()
  }

  if (error && !data) return <ErrorState title={error} onRetry={load} />
  if (!data) return <LoadingState message="Loading maker applications..." />

  return (
    <div className="sm:p-6 max-w-5xl mx-auto">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-xl font-bold text-text-primary flex items-center gap-2">
          <BadgeCheck className="w-5 h-5 text-primary" aria-hidden /> Maker Applications
          <Hint title="Maker Applications">People who want to post ads. Contact them on Telegram or WhatsApp before approving.</Hint>
        </h1>
        <div className="flex items-center gap-2">
          <Badge variant={data.gateEnabled ? 'success' : 'default'} size="sm">Maker gate {data.gateEnabled ? 'ON' : 'OFF'}</Badge>
          {!data.gateEnabled && (
            <Hint kind="info" title="Maker gate is off">Nobody is blocked and new ads go live immediately. Turn it on when you are ready; everyone who already posts ads was approved automatically.</Hint>
          )}
          {isSuper && (
            <Button size="sm" variant="secondary" onClick={() => setConfirmGate(true)}>{data.gateEnabled ? 'Turn off' : 'Turn on'}</Button>
          )}
        </div>
      </div>


      <MakerReviewSettingsCard />

      <div className="mb-3 grid grid-cols-3 gap-2 sm:flex">
        {(['pending', 'approved', 'rejected'] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border capitalize transition-colors ${tab === t ? 'bg-primary text-white border-primary' : 'bg-surface text-text-secondary border-border hover:border-primary/40'}`}
          >
            {t}
          </button>
        ))}
      </div>

      {actionError && <p className="mb-3 text-sm text-danger">{actionError}</p>}

      {data.applications.length === 0 ? (
        <EmptyState title="Nothing here" description={`No ${tab} applications.`} />
      ) : (
        <ul className="space-y-2 sm:space-y-3">
          {data.applications.map((a) => (
            <li key={a.id} className="bg-surface border border-border rounded-xl p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1">
                  <UserChip id={a.id} name={a.username ?? a.fullName} avatarUrl={a.avatarUrl} />
                  {a.fullName && a.username && <Hint kind="info" title="Full name">{a.fullName}</Hint>}
                </span>
                <span className="flex shrink-0 gap-1.5">
                  {a.isTrusted && <Badge variant="default" size="sm">Trusted</Badge>}
                  {a.tradingHold && <Badge variant="danger" size="sm">On hold</Badge>}
                  <Badge variant={a.kycLevel === 'enhanced' ? 'success' : 'warning'} size="sm">KYC {humanize(a.kycStatus === 'approved' ? a.kycLevel : a.kycStatus).toLowerCase()}</Badge>
                </span>
              </div>

              <Facts cols={2} className="mt-2 text-xs sm:grid-cols-4">
                <Fact label="Telegram">{a.telegramUsername ? <a className="text-primary hover:underline" href={`https://t.me/${a.telegramUsername}`} target="_blank" rel="noopener noreferrer">@{a.telegramUsername}</a> : 'Linked, no username'}</Fact>
                <Fact label="WhatsApp">{a.whatsappNumber ? <a className="text-primary hover:underline" href={`https://wa.me/${a.whatsappNumber.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer">{a.whatsappNumber}</a> : '—'}</Fact>
                <Fact label="Trades">{a.tradeStats ? `${a.tradeStats.completedTrades} of ${a.tradeStats.totalTrades} done` : 'None yet'}</Fact>
                <Fact label="Applied">{a.makerAppliedAt ? fmtDate(a.makerAppliedAt) : '—'}</Fact>
              </Facts>

              {a.makerReviewNote && <p className="mt-2 text-xs text-text-muted">Note: {a.makerReviewNote}</p>}

              {tab !== 'approved' && (
                <div className="mt-3 flex gap-2">
                  {tab === 'pending' && <Button size="sm" loading={busyId === a.id} onClick={() => decide(a, true)}>Approve</Button>}
                  <Button size="sm" variant="danger" disabled={busyId === a.id} onClick={() => { setRejecting(a); setNote('') }}>{tab === 'rejected' ? 'Update reason' : 'Reject'}</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {rejecting && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" onClick={() => setRejecting(null)}>
          <div className="bg-surface rounded-xl border border-border p-5 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-text-primary mb-1">Reject @{rejecting.username}</h3>
            <p className="text-xs text-text-muted mb-3">This reason is shown to the applicant so they can fix it and apply again.</p>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder="e.g. We could not reach you on WhatsApp. Please check the number."
              className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary"
            />
            <div className="flex justify-end gap-2 mt-3">
              <Button size="sm" variant="secondary" onClick={() => setRejecting(null)}>Cancel</Button>
              <Button size="sm" variant="danger" loading={busyId === rejecting.id} disabled={!note.trim()} onClick={() => decide(rejecting, false, note.trim())}>Reject</Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmGate}
        onClose={() => setConfirmGate(false)}
        onConfirm={toggleGate}
        title={data.gateEnabled ? 'Turn the maker gate off?' : 'Turn the maker gate on?'}
        description={
          data.gateEnabled
            ? 'Anyone will be able to post ads again and new ads will go live immediately.'
            : 'New ads will need Level 2 KYC, a linked Telegram, a WhatsApp number and your approval. Current makers keep posting. A new maker\'s first ads are reviewed.'
        }
        confirmLabel={data.gateEnabled ? 'Turn off' : 'Turn on'}
      />
    </div>
  )
}
