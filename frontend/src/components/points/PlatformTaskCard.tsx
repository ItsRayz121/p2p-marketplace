'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Camera, ExternalLink, Send, Clock, Paperclip, X, ChevronDown, Check } from 'lucide-react'
import { authApi } from '@/lib/api'
import { useAuthStore } from '@/store/auth.store'
import { platformTaskApi, PAYOUT_NETWORKS, type UserPlatformTask, type ClaimStatus, type ProofAttachment } from '@/lib/platformTasks'
import { useFileUpload } from '@/hooks/useFileUpload'
import { toast } from '@/lib/toast'
import { isTrustedImageUrl } from '@/lib/utils'
import { Hint } from '@/components/ui/Hint'

const CLAIM_BADGE: Record<ClaimStatus, { text: string; cls: string }> = {
  pending_review: { text: 'In review', cls: 'text-warning bg-warning/10' },
  needs_changes: { text: 'Changes needed', cls: 'text-info bg-info/10' },
  awaiting_payout: { text: 'Approved · payout pending', cls: 'text-warning bg-warning/10' },
  completed: { text: 'Completed', cls: 'text-success bg-success/10' },
  rejected: { text: 'Not approved', cls: 'text-danger bg-danger/10' },
}

const METHOD: Record<UserPlatformTask['verifyMode'], { label: string; hint: string }> = {
  telegram_auto: { label: 'Verified automatically', hint: 'We check your linked Telegram account is a member. Opening the link alone does not count.' },
  x_follow: { label: 'Verified automatically', hint: 'We check that your X account follows the profile and that your code is in your X bio. Opening the link alone does not count.' },
  manual_proof: { label: 'Manual review', hint: 'Submit your proof; our team reviews it before the reward is released.' },
  profile_photo: { label: 'Verified automatically', hint: 'We check that your profile has a photo.' },
  self_claim: { label: 'Self-confirmed', hint: 'Only claim after you have actually done the task — opening the link does not verify it.' },
}

function rewardLabel(t: UserPlatformTask): string {
  return t.rewardType === 'points' ? `${t.rewardPoints} points` : `$${(t.rewardUsdt ?? 0).toFixed(2)} USDT`
}

/** Seconds between opening the task link and being able to verify, so the join/follow can land first. */
const VERIFY_WAIT_SECONDS = 20

/** The action button reads like the task itself ("Join RupChain Telegram channel"), not a bare "Open link". */
function actionLabel(t: UserPlatformTask): string {
  if (t.title && t.title.length <= 48) return t.title
  if (t.url && /(^|\/\/)(t\.me|telegram\.me)\//i.test(t.url)) return 'Join on Telegram'
  if (t.url && /(^|\/\/)(x\.com|twitter\.com)\//i.test(t.url)) return 'Follow on X'
  return 'Open task'
}

const MAX_FILES = 4
const fieldCls = 'w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-text-primary focus:outline-none focus:ring-1 focus:ring-primary'

/** Proof entry shared by the first submission and by resubmitting after "changes needed". */
function EvidenceFields({ task, proof, setProof, links, setLinks, files, setFiles }: {
  task: UserPlatformTask
  proof: string; setProof: (v: string) => void
  links: string; setLinks: (v: string) => void
  files: ProofAttachment[]; setFiles: (f: ProofAttachment[]) => void
}) {
  const { upload, uploading, progress } = useFileUpload('task-proof')
  const input = useRef<HTMLInputElement>(null)

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? [])
    e.target.value = ''
    for (const file of list) {
      if (files.length >= MAX_FILES) { toast.error(`You can attach up to ${MAX_FILES} files.`); break }
      try {
        const url = await upload(file)
        setFiles([...files, { url, name: file.name, size: file.size, mime: file.type }])
        files = [...files, { url, name: file.name, size: file.size, mime: file.type }]
      } catch (err) { toast.error(err instanceof Error ? err.message : 'Upload failed') }
    }
  }

  return (
    <div className="space-y-2">
      {task.proofRequirements && <p className="rounded-lg bg-surface-alt px-3 py-2 text-xs text-text-secondary"><span className="font-semibold text-text-primary">Proof needed: </span>{task.proofRequirements}</p>}
      <textarea value={proof} onChange={(e) => setProof(e.target.value)} maxLength={500} rows={2} placeholder="Your username or a short note" className={fieldCls} />
      <textarea value={links} onChange={(e) => setLinks(e.target.value)} rows={2} placeholder={'Links to your proof (https://…), one per line'} className={fieldCls} />
      <div>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={pick} />
        <button type="button" onClick={() => input.current?.click()} disabled={uploading || files.length >= MAX_FILES}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-text-primary hover:bg-surface-alt disabled:opacity-50">
          <Paperclip className="h-3.5 w-3.5" aria-hidden />{uploading ? `Uploading ${progress?.pct ?? 0}%…` : task.proofFileRequired ? 'Attach a screenshot (required)' : 'Attach a screenshot'}
        </button>
        <span className="ml-2 text-[11px] text-text-muted">JPG, PNG or WebP · up to 10 MB each</span>
        {files.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {files.map((f) => (
              <li key={f.url} className="inline-flex items-center gap-1 rounded-full bg-surface-alt px-2.5 py-1 text-[11px] text-text-primary">
                <span className="max-w-[160px] truncate">{f.name}</span>
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x.url !== f.url))}><X className="h-3 w-3 text-text-muted" /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

const splitLinks = (s: string) => s.split(/\s+/).map((x) => x.trim()).filter(Boolean)

export function PlatformTaskCard({
  task,
  telegramLinked,
  kycOk,
  onDone,
}: {
  task: UserPlatformTask
  telegramLinked: boolean
  kycOk: boolean
  onDone: () => void
}) {
  const [proof, setProof] = useState('')
  const [links, setLinks] = useState('')
  const [files, setFiles] = useState<ProofAttachment[]>([])
  const [network, setNetwork] = useState<(typeof PAYOUT_NETWORKS)[number]>('BEP20')
  const [address, setAddress] = useState('')
  const [xHandle, setXHandle] = useState('')
  const [busy, setBusy] = useState(false)
  // Collapsed by default so many tasks fit on screen; open straight away when the user must act on feedback.
  const [open, setOpen] = useState(!!task.claim?.canResubmit)
  // Step flow: open the link → short wait → verify / send proof. -1 = link not opened yet.
  const [waitLeft, setWaitLeft] = useState(-1)
  useEffect(() => {
    if (waitLeft <= 0) return
    const id = setTimeout(() => setWaitLeft((n) => n - 1), 1000)
    return () => clearTimeout(id)
  }, [waitLeft])

  const isPhoto = task.verifyMode === 'profile_photo'
  const hasPhoto = useAuthStore((s) => !!s.user?.avatarUrl)
  const photoInput = useRef<HTMLInputElement>(null)
  const { upload: uploadPhoto, uploading: uploadingPhoto } = useFileUpload('avatar')

  /** Saving the photo completes the task: no second tap needed. */
  async function pickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      useAuthStore.getState().setUser(await authApi.updateAvatar(await uploadPhoto(file)))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the photo')
      return
    }
    await submit()
  }

  const needsAddress = task.rewardType === 'usdt' && task.payoutMode === 'manual'
  const needsProof = task.verifyMode === 'manual_proof'
  const blockedKyc = task.requireKyc && !kycOk
  const blockedTelegram = task.verifyMode === 'telegram_auto' && !telegramLinked
  const isXFollow = task.verifyMode === 'x_follow'
  const hasEvidence = proof.trim().length > 0 || splitLinks(links).length > 0 || files.length > 0
  const evidenceOk = !needsProof || (hasEvidence && (!task.proofFileRequired || files.length > 0))
  const resubmitting = !!task.claim?.canResubmit
  const gated = !!task.url && !resubmitting && !task.claim
  const linkOpened = waitLeft >= 0
  const readyToVerify = !gated || waitLeft === 0

  async function submit() {
    setBusy(true)
    try {
      const evidence = needsProof ? { proof, links: splitLinks(links), attachments: files } : {}
      if (resubmitting) {
        await platformTaskApi.resubmit(task.id, evidence)
        toast.success('Resubmitted! We will take another look.')
      } else {
        const res = await platformTaskApi.claim(task.id, {
          ...evidence,
          ...(needsAddress ? { payoutNetwork: network, payoutAddress: address } : {}),
          ...(isXFollow ? { xHandle } : {}),
        })
        toast.success(res.status === 'pending_review' ? 'Submitted! We will review it soon.' : res.status === 'awaiting_payout' ? 'Verified! Your USDT payout is being prepared.' : 'Done! Reward added.')
      }
      onDone()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not complete this task')
    } finally {
      setBusy(false)
    }
  }

  const badge = task.claim ? CLAIM_BADGE[task.claim.status] : null
  const submitLabel = resubmitting ? 'Resubmit' : task.verifyMode === 'telegram_auto' || isXFollow ? 'Verify' : needsProof ? 'Submit' : 'Claim reward'

  return (
    <div className="rounded-xl border border-border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 p-3.5 text-left sm:p-4"
      >
        {isTrustedImageUrl(task.logoUrl ?? null) && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={task.logoUrl!} alt="" loading="lazy" decoding="async" className="h-10 w-10 flex-shrink-0 rounded-lg border border-border object-cover" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-text-primary">{task.title}</p>
          <p className="text-xs text-emerald-500 font-medium mt-0.5">Reward: {rewardLabel(task)}</p>
        </div>
        {badge && <span className={`flex-shrink-0 rounded-full px-2 py-1 text-[11px] font-bold ${badge.cls}`}>{badge.text}</span>}
        <ChevronDown className={`h-4 w-4 flex-shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
    <div className="space-y-2 border-t border-border p-3.5 sm:p-4">
      <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
        <span className="rounded-full bg-surface-alt px-2 py-0.5 font-semibold text-text-secondary">{METHOD[task.verifyMode].label}</span>
        <span className="rounded-full bg-surface-alt px-2 py-0.5 font-semibold text-text-secondary">One-time</span>
        <Hint title="How this task works">
          {task.description ? `${task.description} ` : ''}{METHOD[task.verifyMode].hint}
        </Hint>
      </p>
      {task.instructions && !task.claim?.completedAt && <p className="whitespace-pre-wrap rounded-lg bg-surface-alt px-3 py-2 text-xs text-text-secondary">{task.instructions}</p>}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-text-muted">
        {task.endsAt && !task.claim && (
          <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" aria-hidden />Ends {new Date(task.endsAt).toLocaleDateString()}</span>
        )}
        {task.spotsLeft != null && !task.claim && <span>{task.spotsLeft} spot{task.spotsLeft === 1 ? '' : 's'} left</span>}
      </div>
      {task.url && (
        <div className="space-y-1">
          <a
            href={task.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => { if (gated && !linkOpened) setWaitLeft(VERIFY_WAIT_SECONDS) }}
            className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-sm font-bold text-primary hover:bg-primary/20"
          >
            {gated && linkOpened ? <Check className="h-4 w-4 flex-shrink-0" aria-hidden /> : <ExternalLink className="h-4 w-4 flex-shrink-0" aria-hidden />}
            <span className="truncate">{actionLabel(task)}</span>
          </a>
          {gated && (
            <p className="text-[11px] text-text-muted" aria-live="polite">
              {!linkOpened ? 'Step 1 of 2: open the link and complete the task.'
                : waitLeft > 0 ? `Step 2 of 2: you can ${needsProof ? 'send proof' : 'verify'} in ${waitLeft}s.`
                : `Step 2 of 2: ${needsProof ? 'send your proof below' : 'tap Verify'}.`}
            </p>
          )}
        </div>
      )}

      {task.claim?.status === 'needs_changes' && task.claim.feedback && (
        <p className="rounded-lg bg-info/10 px-3 py-2 text-xs text-text-primary"><span className="font-semibold text-info">Changes needed: </span>{task.claim.feedback}</p>
      )}
      {task.claim?.status === 'pending_review' && <p className="text-xs text-text-muted">Submitted for review. We will notify you once it is checked.</p>}
      {task.claim?.status === 'rejected' && (task.claim.rejectionReason ?? task.claim.feedback) && (
        <p className="text-xs text-danger">Reason: {task.claim.rejectionReason ?? task.claim.feedback}</p>
      )}
      {task.claim?.status === 'completed' && task.claim.txHash && (
        <p className="text-[11px] text-text-muted break-all">Tx: {task.claim.txHash}</p>
      )}
      {task.claim?.status === 'awaiting_payout' && (
        <p className="text-xs text-text-muted">
          {task.claim.payoutStage === 'sending' ? 'Approved. Your USDT is being sent now; we will notify you with the transaction.'
            : task.claim.payoutStage === 'delayed' ? 'Approved. Sending hit a problem and will be retried. Your reward is still reserved.'
            : 'Approved. Your USDT will be sent to your address; we will notify you with the transaction.'}
        </p>
      )}

      {(!task.claim || resubmitting) && readyToVerify && (
        <div className="space-y-2 pt-1">
          {blockedKyc && <p className="text-xs text-warning">Identity verification (KYC) is required for this task.</p>}
          {blockedTelegram && (
            <p className="text-xs text-warning">
              Link your Telegram account first in <Link href="/settings" className="underline font-semibold">Settings</Link>.
            </p>
          )}
          {isXFollow && !resubmitting && !task.xTarget && <p className="text-xs text-warning">This task is not available right now.</p>}
          {isXFollow && !resubmitting && task.xTarget && (
            <div className="space-y-2">
              <ol className="list-decimal space-y-1 rounded-lg bg-surface-alt px-6 py-2 text-xs text-text-secondary">
                <li>Follow <span className="font-semibold text-text-primary">@{task.xTarget}</span> on X.</li>
                <li>
                  Add this code to your X bio: <code className="rounded bg-canvas px-1.5 py-0.5 font-mono font-bold text-text-primary select-all">{task.xCode}</code>
                  {' '}(you can remove it after verifying).
                </li>
                <li>Enter your X username below and tap Verify.</li>
              </ol>
              <input value={xHandle} onChange={(e) => setXHandle(e.target.value)} maxLength={120} placeholder="Your X username, e.g. @yourname" aria-label="Your X username" className={fieldCls} />
            </div>
          )}
          {needsProof && <EvidenceFields task={task} proof={proof} setProof={setProof} links={links} setLinks={setLinks} files={files} setFiles={setFiles} />}
          {needsAddress && !resubmitting && (
            <div className="flex gap-2">
              <select
                value={network}
                onChange={(e) => setNetwork(e.target.value as (typeof PAYOUT_NETWORKS)[number])}
                className="rounded-lg border border-border bg-canvas px-2 py-2 text-xs text-text-primary"
                aria-label="USDT network"
              >
                {PAYOUT_NETWORKS.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                maxLength={100}
                placeholder="Your USDT address"
                className="min-w-0 flex-1 rounded-lg border border-border bg-canvas px-3 py-2 text-xs font-mono text-text-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
          )}
          {isPhoto && !hasPhoto ? (
            <>
              <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Profile photo" className="hidden" onChange={pickPhoto} />
              <button
                type="button"
                onClick={() => photoInput.current?.click()}
                disabled={busy || uploadingPhoto || blockedKyc}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5" aria-hidden />
                {uploadingPhoto ? 'Uploading…' : 'Add photo'}
              </button>
            </>
          ) : (
          <button
            onClick={submit}
            disabled={busy || blockedKyc || blockedTelegram || !evidenceOk || (isXFollow && !resubmitting && (!task.xTarget || !xHandle.trim())) || (needsAddress && !resubmitting && !address.trim())}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" aria-hidden />
            {busy ? 'Please wait…' : submitLabel}
          </button>
          )}
        </div>
      )}
    </div>
      )}
    </div>
  )
}
