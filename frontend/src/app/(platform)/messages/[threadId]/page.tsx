'use client'
import { BUBBLE_STYLES, cosmeticOf } from '@/lib/shopBadges'
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useAuth } from '@/hooks/useAuth'
import { ApiError } from '@/lib/api'
import {
  messagingApi, episodeTradeHref, episodeProgress, OUTCOME_LABEL,
  type ThreadView, type ThreadMessage, type TradeEpisode, type MessageReaction, type SharedAdPreview,
} from '@/lib/messaging'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState, isNotFoundError } from '@/components/ui/ErrorState'
import { UserAvatar } from '@/components/ui/UserAvatar'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { Button } from '@/components/ui/Button'
import { AnchoredMenu } from '@/components/ui/AnchoredMenu'
import { Modal } from '@/components/ui/Modal'
import { useFileUpload } from '@/hooks/useFileUpload'
import { useStickToBottom } from '@/hooks/useStickToBottom'
import { UploadProgress } from '@/components/ui/UploadProgress'
import { activeLabel } from '@/lib/onlineStatus'
import { isTrustedImageUrl, isVoiceNoteUrl } from '@/lib/utils'
import { fmtTime, fmtPkr } from '@/lib/fmt'
import { toast } from '@/lib/toast'
import { buildProfileShareLink, isTelegramMiniApp, openTelegramLink, hapticSelection } from '@/lib/telegram'
import { MessageTicks } from '@/components/chat/MessageTicks'
import { VoiceRecorder, type VoiceRecorderHandle } from '@/components/chat/VoiceRecorder'
import { VoiceNotePlayer } from '@/components/chat/VoiceNotePlayer'
import { useVoiceEnabled } from '@/hooks/useVoiceEnabled'
import { MessageMenu, makeMenuAnchor, type MessageMenuAnchor, ReactionChips, ReplyQuote, ReplyBanner, type ReplyRef } from '@/components/chat/MessageActions'
import { RichText } from '@/components/chat/richText'
import { TradeEventBubble, TradeNotice } from '@/components/chat/TradeEventBubble'
import { presentTradeMessage } from '@/lib/tradeChat'
import { ShareAdPicker } from '@/components/chat/ShareAdPicker'
import { SharedGasCard } from '@/components/chat/SharedGasCard'
import { GasSharePicker } from '@/components/channels/GasSharePicker'
import type { GasChain } from '@/lib/api'
import { ArrowLeft, Send, CheckCircle2, XCircle, AlertTriangle, Clock, ImagePlus, Tag, ExternalLink, X, MoreVertical, ShieldOff, ShieldCheck, Flag, Share2, Plus, Mic } from 'lucide-react'

/** A message not yet confirmed by the server — rendered like a real one but with
 *  a pending/failed indicator instead of delivery ticks (which only exist once
 *  the server has assigned the message a real id). */
type DisplayMessage = ThreadMessage & { pending?: boolean; failed?: boolean; tempId?: string }

type TimelineItem =
  | { kind: 'message'; at: number; msg: DisplayMessage }
  | { kind: 'episode'; at: number; ep: TradeEpisode }

/** A one-tap-shared listing rendered inline in a chat bubble — tap it to go
 *  straight to the live listing (USDT ad or CTM listing). */
const bubbleClass = (key: string | undefined) => (key ? BUBBLE_STYLES[key] : undefined)

function SharedAdCard({ ad, mine }: { ad: SharedAdPreview; mine: boolean }) {
  if (ad.deleted) {
    return (
      <div className={`rounded-lg border px-3 py-2 text-xs italic ${mine ? 'border-white/30 text-white/70' : 'border-border text-text-muted'}`}>
        This listing is no longer available.
      </div>
    )
  }
  const href = ad.market === 'usdt' ? `/marketplace/listings/${ad.id}` : `/ctm/listings/${ad.id}`
  const isSell = ad.side === 'sell'
  return (
    <Link
      href={href}
      className={`flex items-center gap-2 rounded-lg border p-2 transition-colors ${mine ? 'border-white/25 hover:bg-white/10' : 'border-border hover:bg-surface-alt'}`}
    >
      <EntityLogo type="token" slug={ad.symbol ?? '?'} size="sm" logoUrl={ad.logoUrl} />
      <div className="min-w-0 flex-1">
        <p className={`text-xs font-semibold truncate ${mine ? 'text-white' : 'text-text-primary'}`}>{ad.name} ({ad.symbol})</p>
        <p className={`text-[11px] ${mine ? 'text-white/70' : 'text-text-muted'}`}>
          {isSell ? 'Selling' : 'Buying'} · PKR {ad.price ? Number(ad.price).toLocaleString() : '—'}
          {ad.status && ad.status !== 'active' ? ' · Inactive' : ''}
        </p>
      </div>
      <ExternalLink className={`w-3.5 h-3.5 flex-shrink-0 ${mine ? 'text-white/70' : 'text-text-muted'}`} />
    </Link>
  )
}

const OUTCOME_ICON: Record<TradeEpisode['outcome'], React.ElementType> = {
  active: Clock, completed: CheckCircle2, cancelled: XCircle, expired: Clock, disputed: AlertTriangle, dispute_resolved: CheckCircle2,
}
const OUTCOME_CLS: Record<TradeEpisode['outcome'], string> = {
  active: 'text-blue-500', completed: 'text-emerald-500', cancelled: 'text-text-muted',
  expired: 'text-text-muted', disputed: 'text-amber-500', dispute_resolved: 'text-emerald-500',
}

export default function MessageThreadPage() {
  const { user } = useAuth()
  const { threadId } = useParams<{ threadId: string }>()
  const [data, setData] = useState<ThreadView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [draft, setDraft] = useState('')
  const draftRef = useRef<HTMLTextAreaElement>(null)
  const [replyTo, setReplyTo] = useState<(ReplyRef & { name: string }) | null>(null)
  // Messages sent locally but not yet confirmed by the server — shown immediately
  // (optimistic) with a "sending…" clock, retried automatically on failure, and
  // left with a tap-to-retry affordance if every retry fails. Fixes the "message
  // sometimes doesn't seem to send" complaint: previously a failed POST just left
  // the draft text sitting in the input with no visible feedback.
  const [pendingMessages, setPendingMessages] = useState<DisplayMessage[]>([])
  const scrollRef = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<MessageMenuAnchor | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Composer "+" menu — collapses the photo/listing attach options behind one tap.
  const attachAnchorRef = useRef<HTMLButtonElement>(null)
  const [attachOpen, setAttachOpen] = useState(false)

  // Header "⋮" menu — block/unblock + report the other participant.
  const menuAnchorRef = useRef<HTMLButtonElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [blockBusy, setBlockBusy] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportReason, setReportReason] = useState('')
  const [reportBusy, setReportBusy] = useState(false)
  const [reportSent, setReportSent] = useState(false)

  // One-tap "share my listing" picker.
  const [shareAdOpen, setShareAdOpen] = useState(false)
  const [sharingAd, setSharingAd] = useState(false)

  async function sendSharedAd(item: { market: 'usdt' | 'ctm'; id: string }) {
    if (sharingAd) return
    setSharingAd(true)
    try {
      await messagingApi.postMessage(threadId, '', undefined, undefined, item)
      setShareAdOpen(false)
      await load()
    } catch (e) {
      toast.error('Could not share listing', e instanceof Error ? e.message : 'Please try again')
    } finally {
      setSharingAd(false)
    }
  }

  // One-tap "share gas fees" picker.
  const [gasShareOpen, setGasShareOpen] = useState(false)
  const [sharingGas, setSharingGas] = useState(false)

  async function sendGasShare(chain: GasChain) {
    if (sharingGas) return
    setSharingGas(true)
    try {
      await messagingApi.postMessage(threadId, '', undefined, undefined, undefined, chain.slug)
      setGasShareOpen(false)
      await load()
    } catch (e) {
      toast.error('Could not share gas fees', e instanceof Error ? e.message : 'Please try again')
    } finally {
      setSharingGas(false)
    }
  }

  async function toggleBlock() {
    if (!data || blockBusy) return
    setBlockBusy(true)
    setMenuOpen(false)
    try {
      if (data.blockedByMe) await messagingApi.unblock(threadId)
      else await messagingApi.block(threadId)
      await load()
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to update block status')
    } finally {
      setBlockBusy(false)
    }
  }

  /** Share a profile link — the OTHER participant's when inside their thread
   *  (so you can forward a trader's profile to someone else), or your own from
   *  the My Notes self-thread. Either way the link carries the CURRENT viewer's
   *  own referral code (buildProfileShareLink's convention: the code always
   *  belongs to whoever is sharing, not whoever is being shared) — same
   *  universal-link pattern as the gas/listing share buttons: Telegram's native
   *  share sheet with the `t.me` startapp deep link inside the Mini App, the
   *  Web Share sheet (falling back to clipboard) everywhere else. */
  async function shareProfile() {
    setMenuOpen(false)
    const isSelfShare = !data || data.other.id === user?.id
    const targetUsername = isSelfShare ? user?.username : data?.other.username
    if (!targetUsername) return
    hapticSelection()
    const { web, telegram } = buildProfileShareLink(targetUsername, user?.referralCode)
    const title = isSelfShare ? 'Chat with me on RupChain' : `Chat with ${targetUsername} on RupChain`
    const text = isSelfShare ? 'Message me on RupChain — tap to start a chat.' : `Message ${targetUsername} on RupChain — tap to start a chat.`

    if (isTelegramMiniApp()) {
      const shareUrl = telegram ?? web
      openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(text)}`)
      return
    }

    const nav = typeof navigator !== 'undefined' ? navigator : undefined
    if (nav?.share) {
      try {
        await nav.share({ title, text, url: web })
        return
      } catch {
        // user dismissed, or share failed — fall through to copy
      }
    }
    try {
      await navigator.clipboard.writeText(web)
      toast.success('Link copied', isSelfShare ? 'Your chat link is on your clipboard' : `${targetUsername}'s chat link is on your clipboard`)
    } catch {
      toast.info('Share this link', web)
    }
  }

  async function submitReport() {
    if (!reportReason.trim() || reportBusy) return
    setReportBusy(true)
    try {
      await messagingApi.report(threadId, reportReason.trim())
      setReportSent(true)
      setReportReason('')
      setTimeout(() => { setReportOpen(false); setReportSent(false) }, 1500)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to file report')
    } finally {
      setReportBusy(false)
    }
  }

  // Pending image attachment — uploaded to Cloudinary the moment it's picked, then
  // sent with the next message (as an optional-caption attachment).
  const [pendingImage, setPendingImage] = useState<string | null>(null)
  const voiceRef = useRef<VoiceRecorderHandle>(null)
  const voiceEnabled = useVoiceEnabled()
  const { upload, uploading, progress } = useFileUpload('chat-image')

  // Locally-dismissed rate prompts — once the user taps "Rate", the prompt
  // disappears for good (persisted so it stays gone across reloads/polls), even
  // if they don't actually leave a rating. Keyed by episode id.
  const [dismissedRates, setDismissedRates] = useState<Set<string>>(() => {
    if (typeof window === 'undefined') return new Set()
    try { return new Set(JSON.parse(localStorage.getItem('rc_rate_prompt_dismissed') || '[]') as string[]) } catch { return new Set() }
  })
  const dismissRate = useCallback((epId: string) => {
    setDismissedRates((prev) => {
      if (prev.has(epId)) return prev
      const next = new Set(prev).add(epId)
      try { localStorage.setItem('rc_rate_prompt_dismissed', JSON.stringify([...next])) } catch { /* ignore */ }
      return next
    })
  }, [])

  // markRead defaults to true (initial load, explicit refreshes); the background
  // poll passes it based on tab visibility so a message isn't shown as "Read"
  // before anyone actually looked at the screen.
  //
  // Overlapping calls are common (mount, the 15s poll, visibilitychange, and the
  // post-send refresh can all be in flight together) and resolve in whatever
  // order the network gives them back, not the order they were issued. Without
  // a sequence guard a slower, older response can land last and clobber fresher
  // state — a just-arrived message or read tick would flicker away until the
  // next poll, which reads to the user as a dropped connection.
  const loadSeq = useRef(0)
  const load = useCallback(async (markRead = true) => {
    const seq = ++loadSeq.current
    try {
      const result = await messagingApi.getThread(threadId, { markRead })
      if (seq === loadSeq.current) setData(result)
    } catch (e) {
      if (seq === loadSeq.current) {
        setMissing(isNotFoundError(e))
        setError(e instanceof Error ? e.message : 'Failed to load conversation')
      }
    }
  }, [threadId])

  useEffect(() => { if (user) void load() }, [user, load])

  // Mark read the moment the tab actually becomes visible again — covers a poll
  // tick landing while backgrounded (see below) never getting a follow-up read.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') void load(true) }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  // Poll for new messages while the thread is open. Only marks read while the
  // tab is actually visible — a backgrounded tab still fetches (so unread counts
  // stay current) but doesn't falsely mark incoming messages as seen.
  useEffect(() => {
    if (!user) return
    const id = setInterval(() => { void load(document.visibilityState === 'visible') }, 15_000)
    return () => clearInterval(id)
  }, [user, load])

  // Build a single time-ordered timeline of episode dividers + messages, with any
  // still-unconfirmed local messages appended at the end.
  const timeline = useMemo<TimelineItem[]>(() => {
    if (!data) return []
    // A pending bubble's own POST can still be in flight when a concurrent poll
    // (or a visibilitychange-triggered load) already fetched the SAME message —
    // the server echoes clientId back, so drop the local placeholder the moment
    // it shows up server-side instead of waiting on the original request to
    // resolve. Without this the message briefly renders twice.
    const confirmedClientIds = new Set(data.messages.map((m) => m.clientId).filter((c): c is string => !!c))
    const stillPending = pendingMessages.filter((m) => !m.tempId || !confirmedClientIds.has(m.tempId))
    const items: TimelineItem[] = [
      ...data.messages.map((m) => ({ kind: 'message' as const, at: new Date(m.createdAt).getTime(), msg: m })),
      ...data.episodes.map((e) => ({ kind: 'episode' as const, at: new Date(e.startedAt).getTime(), ep: e })),
      ...stillPending.map((m) => ({ kind: 'message' as const, at: new Date(m.createdAt).getTime(), msg: m })),
    ]
    return items.sort((a, b) => a.at - b.at)
  }, [data, pendingMessages])

  // The latest still-in-progress trade — pinned just under the header so it's
  // reachable without scrolling; the full history stays in the timeline below.
  const activeEpisode = useMemo<TradeEpisode | null>(() => {
    if (!data) return null
    const actives = data.episodes.filter((e) => e.outcome === 'active')
    if (actives.length === 0) return null
    return actives.reduce((latest, e) =>
      new Date(e.startedAt).getTime() > new Date(latest.startedAt).getTime() ? e : latest)
  }, [data])

  // A just-completed trade still inside its 15-minute rating window — surfaces a
  // "Rate this trade" prompt in the thread (H2) that auto-disappears once the
  // window lapses (the 15s poll re-evaluates this). Links to the trade room where
  // the rating box is now prominent.
  const RATING_WINDOW_MS = 15 * 60 * 1000
  const rateableEpisode = useMemo<TradeEpisode | null>(() => {
    if (!data) return null
    const done = data.episodes
      .filter((e) => e.outcome === 'completed' && !e.ratedByMe && !dismissedRates.has(e.id) && e.endedAt && Date.now() - new Date(e.endedAt).getTime() < RATING_WINDOW_MS)
      .sort((a, b) => new Date(b.endedAt!).getTime() - new Date(a.endedAt!).getTime())
    return done[0] ?? null
  }, [data, RATING_WINDOW_MS, dismissedRates])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [timeline])
  useStickToBottom(scrollRef, !!data)

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const SEND_RETRY_DELAYS_MS = [1200, 3000] // two automatic retries before giving up

  // Sends are chained through this queue so an earlier message's attempt (and
  // its retries) always finishes hitting the network before the next one
  // starts — otherwise a message that types first but hits a transient retry
  // can land in the database after one typed later, scrambling order for both
  // sides once confirmed.
  const sendQueueRef = useRef<Promise<void>>(Promise.resolve())

  /** Attempt to actually deliver one pending message, retrying transient failures. */
  const attemptSend = useCallback(async (tempId: string, body: string, attachmentUrl?: string, replyToId?: string) => {
    for (let attempt = 0; ; attempt++) {
      try {
        // tempId doubles as the idempotency key: a retry after a lost response
        // reuses it, so the server returns the original message instead of
        // creating a duplicate.
        await messagingApi.postMessage(threadId, body, attachmentUrl, tempId, undefined, undefined, replyToId)
        // The message is confirmed sent at this point — drop the local placeholder
        // and treat the follow-up refresh as unrelated best-effort polish. `load`
        // never throws today (it catches internally), but keeping it outside this
        // try/catch means a future change to that can't misreport an already-
        // successful send as a failure and retry it.
        setPendingMessages((prev) => prev.filter((m) => m.tempId !== tempId))
        void load()
        return
      } catch (err) {
        // A 4xx (blocked, validation, thread not found, …) is never going to
        // succeed on retry — fail it immediately instead of burning two more
        // round trips (and several seconds) before surfacing the same error.
        // Network failures and 5xx (status 0 / >=500) are the transient kind
        // retries are actually for.
        const permanent = err instanceof ApiError && err.status >= 400 && err.status < 500
        if (permanent || attempt >= SEND_RETRY_DELAYS_MS.length) {
          setPendingMessages((prev) => prev.map((m) => (m.tempId === tempId ? { ...m, pending: false, failed: true } : m)))
          return
        }
        await sleep(SEND_RETRY_DELAYS_MS[attempt])
      }
    }
  }, [threadId, load])

  // `voiceUrl` is set only by the voice recorder: a voice message posts on its own
  // (empty body) and leaves any half-typed draft / staged image untouched.
  const send = async (voiceUrl?: string) => {
    if (!user) return
    const body = voiceUrl ? '' : draft.trim()
    // A message needs either text, an image attachment or a voice note.
    if (!body && !pendingImage && !voiceUrl) return
    const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const attachmentUrl = voiceUrl ?? pendingImage ?? undefined
    const quoting = replyTo
    // Show it immediately — the user sees their message land in the timeline
    // right away instead of waiting on the network round-trip.
    setPendingMessages((prev) => [...prev, {
      id: tempId, tempId, senderId: user.id, body, attachmentUrl: attachmentUrl ?? null,
      isSystem: false, createdAt: new Date().toISOString(), pending: true,
      replyToId: quoting?.id ?? null,
      replyTo: quoting ? { id: quoting.id, senderId: quoting.sender, preview: quoting.preview, hasImage: !!quoting.hasImage, deleted: false } : null,
    }])
    if (!voiceUrl) {
      setDraft('')
      if (draftRef.current) draftRef.current.style.height = ''
      setPendingImage(null)
    }
    setReplyTo(null)
    sendQueueRef.current = sendQueueRef.current.then(() => attemptSend(tempId, body, attachmentUrl, quoting?.id))
  }

  /** Tap a failed bubble to try sending it again. */
  const retryPending = (m: DisplayMessage) => {
    if (!m.tempId || !m.failed) return
    setPendingMessages((prev) => prev.map((p) => (p.tempId === m.tempId ? { ...p, failed: false, pending: true } : p)))
    sendQueueRef.current = sendQueueRef.current.then(() => attemptSend(m.tempId!, m.body, m.attachmentUrl ?? undefined, m.replyToId ?? undefined))
  }

  // Pick + upload an image; the returned Cloudinary URL waits in pendingImage
  // until the user hits send (so they can add a caption first).
  const onPickImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-picking the same file
    if (!file) return
    try {
      const url = await upload(file)
      setPendingImage(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed')
    }
  }

  // Retract your own message (soft delete → tombstone). Only the thread's own
  // free-chat messages are deletable — folded trade-room lines (tm_/cm_) are not.
  const deleteMessage = async (id: string) => {
    if (id.startsWith('tm_') || id.startsWith('cm_')) return
    if (!window.confirm('Delete this message? The other trader will see it was removed.')) return
    setData((prev) => prev && { ...prev, messages: prev.messages.map((m) => (m.id === id ? { ...m, deletedAt: new Date().toISOString(), body: '', attachmentUrl: null } : m)) })
    try {
      await messagingApi.deleteMessage(threadId, id)
      await load()
    } catch {
      await load()
    }
  }

  // Optimistic reaction: apply locally, then reconcile with the server's authoritative summary.
  const reactTo = async (id: string, emoji: string) => {
    if (id.startsWith('tm_') || id.startsWith('cm_')) return
    const apply = (list: MessageReaction[], e: string): MessageReaction[] => {
      const mineNow = list.find((r) => r.mine)
      let next = list.map((r) => (r.mine ? { ...r, count: r.count - 1, mine: false } : r)).filter((r) => r.count > 0)
      if (mineNow?.emoji !== e) {
        const hit = next.find((r) => r.emoji === e)
        next = hit ? next.map((r) => (r.emoji === e ? { ...r, count: r.count + 1, mine: true } : r)) : [...next, { emoji: e, count: 1, mine: true }]
      }
      return next
    }
    setData((prev) => prev && { ...prev, messages: prev.messages.map((m) => (m.id === id ? { ...m, reactions: apply(m.reactions ?? [], emoji) } : m)) })
    try {
      const r = await messagingApi.reactMessage(threadId, id, emoji)
      setData((prev) => prev && { ...prev, messages: prev.messages.map((m) => (m.id === id ? { ...m, reactions: r.reactions } : m)) })
    } catch {
      await load()
    }
  }

  if (error) return <ErrorState notFound={missing} description={missing ? 'This conversation does not exist, or you are not part of it.' : error} onRetry={load} />
  if (!data) return <LoadingState />

  // The self-notes thread ("My Notes" — see getOrCreateSelfThread on the backend)
  // has the viewer as its own "other" participant. Block/report don't apply to
  // yourself, so the header menu is suppressed entirely for it below.
  const isSelf = data.other.id === user?.id
  const name = isSelf ? 'My Notes' : data.other.fullName || data.other.username || 'Trader'
  const activity = isSelf ? null : activeLabel(data.other.lastSeenAt ?? null, true)
  // senderId → name for the two real traders, so trade lifecycle lines can be placed on the actor's side.
  const participants: Record<string, string> = { [data.other.id]: name, ...(user ? { [user.id]: 'You' } : {}) }
  const s = data.stats
  const blocked = data.blockedByMe || data.blockedMe

  return (
    // Fill the viewport below the navbar. On mobile we cancel the parent <main>'s
    // bottom padding (-mb) and reserve our own (pb) so the composer sits just
    // ABOVE the fixed BottomNav instead of being hidden behind it — the input is
    // visible the instant the thread opens, no scrolling required.
    <div className="max-w-2xl w-full mx-auto flex flex-col flex-1 min-h-0">
      {/* Header — sticky so the counterparty's name is always visible, even while
          scrolling the thread or when the mobile keyboard reflows the layout. */}
      <div className="sticky top-0 z-10 flex items-center gap-3 px-4 py-3 border-b border-border bg-surface">
        <Link href="/messages" className="p-1 -ml-1 rounded hover:bg-muted" aria-label="Back">
          <ArrowLeft className="w-5 h-5 text-text-muted" />
        </Link>
        {isSelf || !data.other.username ? (
          <UserAvatar name={name} avatarUrl={data.other.avatarUrl} size="md" tier={(data.other.badge ?? 'new') as TraderBadge} equipped={data.other.equippedBadge} frame={cosmeticOf(data.other.equippedCosmetics, 'frame')} />
        ) : (
          <Link href={`/profile/${encodeURIComponent(data.other.username)}`} aria-label={`View ${name}'s profile`}>
            <UserAvatar name={name} avatarUrl={data.other.avatarUrl} size="md" tier={(data.other.badge ?? 'new') as TraderBadge} equipped={data.other.equippedBadge} frame={cosmeticOf(data.other.equippedCosmetics, 'frame')} />
          </Link>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="font-semibold text-text-primary truncate">{name}</p>
            {activity && <span className={`text-[11px] flex-shrink-0 ${activity.cls}`}>{activity.text}</span>}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
            {s.total > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                🤝 {s.total} trade{s.total === 1 ? '' : 's'} together
              </span>
            )}
            <span className="text-[11px] text-text-muted">
              {s.completed > 0 && <span className="text-emerald-500">{s.completed} completed</span>}
              {s.cancelled > 0 && <span>{s.completed > 0 ? ' · ' : ''}{s.cancelled} cancelled</span>}
              {s.disputed > 0 && <span className="text-amber-500">{(s.completed > 0 || s.cancelled > 0) ? ' · ' : ''}{s.disputed} disputed</span>}
            </span>
          </div>
        </div>
        {/* Block/report don't apply to your own notes, and there's only one
            possible share action there — a single icon button, no dropdown. */}
        {isSelf && (
          <button
            onClick={() => void shareProfile()}
            aria-label="Share my profile"
            title="Share my profile"
            className="p-1.5 -mr-1 rounded hover:bg-muted flex-shrink-0"
          >
            <Share2 className="w-5 h-5 text-text-muted" />
          </button>
        )}
        {!isSelf && (
          <>
            <button
              ref={menuAnchorRef}
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Conversation options"
              className="p-1.5 -mr-1 rounded hover:bg-muted flex-shrink-0"
            >
              <MoreVertical className="w-5 h-5 text-text-muted" />
            </button>
            <AnchoredMenu anchorRef={menuAnchorRef} open={menuOpen} onClose={() => setMenuOpen(false)} align="end" width={224}>
              <div className="bg-surface border border-border rounded-lg shadow-card py-1">
                <button
                  onClick={() => void shareProfile()}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-surface-alt"
                >
                  <Share2 className="w-4 h-4" /> Share {name}&apos;s profile
                </button>
                <button
                  onClick={toggleBlock}
                  disabled={blockBusy}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-surface-alt disabled:opacity-50"
                >
                  {data.blockedByMe ? <ShieldCheck className="w-4 h-4" /> : <ShieldOff className="w-4 h-4" />}
                  {data.blockedByMe ? 'Unblock' : 'Block'} {name}
                </button>
                <button
                  onClick={() => { setMenuOpen(false); setReportOpen(true) }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-danger hover:bg-surface-alt"
                >
                  <Flag className="w-4 h-4" /> Report {name}
                </button>
              </div>
            </AnchoredMenu>
          </>
        )}
      </div>

      {/* Block state banner */}
      {!isSelf && (data.blockedByMe || data.blockedMe) && (
        <div className="mx-4 mt-3 rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs text-text-muted text-center">
          {data.blockedByMe
            ? <>You&apos;ve blocked {name}. <button onClick={toggleBlock} disabled={blockBusy} className="text-primary font-medium hover:underline">Unblock</button> to message again.</>
            : `You can't message ${name} right now.`}
        </div>
      )}

      {/* Pinned in-progress trade — the latest active trade sits at the top so it's
          one tap away; the full trade history remains in the timeline below. */}
      {activeEpisode && (() => {
        const prog = episodeProgress(activeEpisode)
        return (
          <Link
            href={episodeTradeHref(activeEpisode)}
            className="mx-4 mt-3 block rounded-xl border border-blue-500/30 bg-blue-500/5 px-3 py-2 hover:border-blue-500/50 transition-colors"
          >
            <div className="flex items-center gap-2.5">
              <Clock className="w-4 h-4 text-blue-500 flex-shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-[10px] font-semibold text-blue-500 leading-none">In progress{prog ? ` · step ${prog.index}/${prog.total}` : ''}</p>
                <p className="text-sm font-semibold text-text-primary truncate mt-0.5">
                  {activeEpisode.tradeRef}
                  {activeEpisode.fiatAmount && <span className="text-text-muted font-normal"> · {fmtPkr(activeEpisode.fiatAmount)}</span>}
                </p>
              </div>
              <span className="text-xs font-medium text-blue-500 flex-shrink-0">View →</span>
            </div>
            {/* Compact progress bar (H1) — proportion of steps completed. */}
            {prog && (
              <div className="mt-2">
                <div className="h-1.5 rounded-full bg-blue-500/15 overflow-hidden">
                  <div className="h-full rounded-full bg-blue-500 transition-[width]" style={{ width: `${Math.round((prog.index / prog.total) * 100)}%` }} />
                </div>
                <p className="text-[10px] text-text-muted mt-1">{prog.label}</p>
              </div>
            )}
          </Link>
        )
      })()}

      {/* Rate-this-trade prompt (H2) — appears for ~15 min after a trade completes,
          then disappears on its own. Opens the trade room where the rating box is. */}
      {rateableEpisode && (
        <Link
          href={episodeTradeHref(rateableEpisode)}
          onClick={() => dismissRate(rateableEpisode.id)}
          className="mx-4 mt-3 flex items-center gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 hover:border-amber-500/60 transition-colors"
        >
          <span className="text-base leading-none">⭐</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-text-primary truncate">Rate this trade — optional</p>
            <p className="text-[11px] text-text-muted truncate">{rateableEpisode.tradeRef} completed. Leave feedback before the window closes.</p>
          </div>
          <span className="text-xs font-medium text-amber-600 dark:text-amber-400 flex-shrink-0">Rate →</span>
        </Link>
      )}

      {/* Timeline */}
      <div ref={scrollRef} onScroll={() => menu && setMenu(null)} className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-2">
        {timeline.map((item) => {
          if (item.kind === 'episode') {
            const ep = item.ep
            const Icon = OUTCOME_ICON[ep.outcome]
            // Full-width card (not a centered pill) so a long ref like
            // "CTM-20260706-0001" never wraps mid-way and the outcome/amount read
            // as a tidy second line instead of scattering across the row.
            // Compact single-line divider: ref truncates on the left, the market
            // chip + outcome + amount stay pinned right so it reads as one tidy row.
            return (
              <Link
                key={`ep-${ep.id}`}
                href={episodeTradeHref(ep)}
                className="flex items-center gap-2 my-2 rounded-lg border border-border bg-muted/50 px-2.5 py-1.5 hover:border-primary/40 transition-colors"
              >
                <Icon className={`w-3.5 h-3.5 flex-shrink-0 ${OUTCOME_CLS[ep.outcome]}`} />
                <span className="font-semibold text-text-primary text-xs truncate min-w-0 flex-1">{ep.tradeRef}</span>
                <span className="uppercase text-[9px] font-semibold text-text-muted bg-surface border border-border rounded px-1.5 py-0.5 flex-shrink-0">{ep.market}</span>
                <span className={`text-[11px] flex-shrink-0 ${OUTCOME_CLS[ep.outcome]}`}>{OUTCOME_LABEL[ep.outcome]}</span>
                {ep.fiatAmount && <span className="text-[11px] text-text-muted flex-shrink-0">· {fmtPkr(ep.fiatAmount)}</span>}
              </Link>
            )
          }
          const m = item.msg
          const view = presentTradeMessage(m, user?.id, participants)
          // Trade lifecycle lines: a participant's step sits on THEIR side (viewer-relative),
          // everything else (created / complete / dispute / milestone / review prompt)
          // is its own compact centered notice.
          if (view.kind === 'hidden') return null
          if (view.kind === 'event') {
            return (
              <TradeEventBubble key={m.id} mine={view.mine} senderName={view.senderName} time={fmtTime(m.createdAt)}>{view.text}</TradeEventBubble>
            )
          }
          if (view.kind === 'notice') {
            return <TradeNotice key={m.id} tone={view.tone} time={fmtTime(m.createdAt)}>{view.text}</TradeNotice>
          }
          const mine = view.mine
          // A deleted message leaves no trace for either side — not even a "this was
          // deleted" placeholder — so it's simply omitted from the rendered timeline.
          if (m.deletedAt) return null
          const hasVoice = isVoiceNoteUrl(m.attachmentUrl)
          const hasImage = !hasVoice && isTrustedImageUrl(m.attachmentUrl)
          // Own free-chat message (not a folded trade line, not still-local) inside the 15-min window.
          const deletable =
            mine && !m.pending && !m.failed && !m.id.startsWith('tm_') && !m.id.startsWith('cm_') &&
            Date.now() - new Date(m.createdAt).getTime() < 15 * 60 * 1000
          return (
            <div key={m.id} className={`group flex items-center gap-1.5 ${mine ? 'justify-end' : 'justify-start'}`}>
              <div className="order-2 flex max-w-[85%] flex-col gap-1">
              <div
                onClick={(ev) => {
                  if (m.failed) { retryPending(m); return }
                  if (m.pending || !m.body) return
                  // Links / images / shared cards keep their own tap behaviour.
                  if ((ev.target as HTMLElement).closest('a,button')) return
                  setMenu(menu?.id === m.id ? null : makeMenuAnchor(ev.currentTarget, m.id, mine))
                }}
                className={`cursor-pointer rounded-2xl px-3 py-2 text-sm ${mine ? `${bubbleClass(cosmeticOf(user?.tradeStats?.equippedCosmetics, 'bubble')) ?? 'bg-primary text-white'} rounded-br-sm` : `${bubbleClass(cosmeticOf(data.other.equippedCosmetics, 'bubble')) ?? 'bg-muted text-text-primary'} rounded-bl-sm`} ${m.pending ? 'opacity-60' : ''} ${m.failed ? 'opacity-80 cursor-pointer ring-1 ring-red-300' : ''}`}
              >
                {hasImage && (
                  <a href={m.attachmentUrl!} target="_blank" rel="noopener noreferrer" className="block mb-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img loading="lazy" decoding="async" src={m.attachmentUrl!} alt="Attachment" className="rounded-lg max-h-64 w-auto max-w-full object-cover" />
                  </a>
                )}
                {hasVoice && <VoiceNotePlayer url={m.attachmentUrl!} mine={mine} />}
                {m.replyTo && (
                  <ReplyQuote
                    reply={{ id: m.replyTo.id, sender: m.replyTo.senderId, preview: m.replyTo.preview, hasImage: m.replyTo.hasImage }}
                    own={mine}
                    name={m.replyTo.senderId === user?.id ? 'You' : name}
                    deleted={m.replyTo.deleted}
                  />
                )}
                {m.sharedAd && <div className="mb-1"><SharedAdCard ad={m.sharedAd} mine={mine} /></div>}
                {m.sharedGas && <div className="mb-1"><SharedGasCard gas={m.sharedGas} mine={mine} /></div>}
                {m.body && <p className="whitespace-pre-wrap break-words"><RichText text={m.body} /></p>}
                <div className={`flex items-center gap-1 mt-0.5 ${mine ? 'justify-end' : ''}`}>
                  {m.failed && <span className="text-[10px] text-red-200">Tap to retry ·</span>}
                  <p className={`text-[10px] ${mine ? 'text-white/70' : 'text-text-muted'}`}>{fmtTime(m.createdAt)}</p>
                  {mine && <MessageTicks status={m.status ?? null} pending={m.pending} failed={m.failed} />}
                </div>
              </div>
              <ReactionChips reactions={m.reactions ?? []} mine={mine} onToggle={(e) => void reactTo(m.id, e)} />
              </div>
              {menu?.id === m.id && (
                <MessageMenu
                  anchor={menu}
                  body={m.body}
                  onClose={() => setMenu(null)}
                  onReact={m.id.startsWith('tm_') || m.id.startsWith('cm_') || blocked ? undefined : (e) => void reactTo(m.id, e)}
                  onReply={m.id.startsWith('tm_') || m.id.startsWith('cm_') || blocked ? undefined : () => {
                    setReplyTo({ id: m.id, sender: m.senderId, name: mine ? 'yourself' : name, preview: m.body.slice(0, 120), hasImage: hasImage })
                    requestAnimationFrame(() => draftRef.current?.focus())
                  }}
                  onDelete={deletable ? () => void deleteMessage(m.id) : undefined}
                />
              )}
            </div>
          )
        })}
      </div>

      {/* Composer — always pinned at the bottom of the thread container, which
          already clears the mobile BottomNav via the container's padding. */}
      <div className="flex-shrink-0 border-t border-border bg-surface">
        {/* Pending-image preview — sits above the input until sent. */}
        {(pendingImage || uploading) && (
          <div className="px-3 pt-3">
            {uploading && progress ? (
              <UploadProgress progress={progress} />
            ) : pendingImage ? (
              <div className="relative inline-block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img loading="lazy" decoding="async" src={pendingImage} alt="Attachment preview" className="h-20 w-20 rounded-lg border border-border object-cover" />
                <button
                  type="button"
                  onClick={() => setPendingImage(null)}
                  aria-label="Remove image"
                  className="absolute -right-2 -top-2 rounded-full bg-text-primary text-surface p-0.5 shadow"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : null}
          </div>
        )}
        {replyTo && <ReplyBanner reply={replyTo} name={replyTo.name} onCancel={() => setReplyTo(null)} />}
        <div className="relative flex items-center gap-2 px-3 py-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={onPickImage}
            className="hidden"
          />
          <button
            ref={attachAnchorRef}
            type="button"
            onClick={() => setAttachOpen((v) => !v)}
            disabled={uploading || blocked}
            aria-label="Add photo or listing"
            aria-expanded={attachOpen}
            className={`p-2 rounded-full text-text-muted hover:text-primary hover:bg-muted transition disabled:opacity-50 ${attachOpen ? 'bg-muted text-primary rotate-45' : ''}`}
          >
            <Plus className="w-5 h-5" />
          </button>
          <AnchoredMenu anchorRef={attachAnchorRef} open={attachOpen} onClose={() => setAttachOpen(false)} width={208} gap={8}>
            <div className="bg-surface border border-border rounded-xl shadow-card py-1.5">
              <button
                type="button"
                onClick={() => { setAttachOpen(false); fileInputRef.current?.click() }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-alt"
              >
                <span className="flex-shrink-0 w-9 h-9 rounded-full bg-primary/10 text-primary flex items-center justify-center">
                  <ImagePlus className="w-5 h-5" />
                </span>
                <span className="text-sm font-semibold text-text-primary">Photo</span>
              </button>
              <button
                type="button"
                onClick={() => { setAttachOpen(false); setShareAdOpen(true) }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-alt"
              >
                <span className="flex-shrink-0 w-9 h-9 rounded-full bg-warning/10 text-warning flex items-center justify-center">
                  <Tag className="w-5 h-5" />
                </span>
                <span className="text-sm font-semibold text-text-primary">Share a listing</span>
              </button>
              <button
                type="button"
                onClick={() => { setAttachOpen(false); setGasShareOpen(true) }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-alt"
              >
                <span className="flex-shrink-0 w-9 h-9 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center text-base">
                  ⛽
                </span>
                <span className="text-sm font-semibold text-text-primary">Share gas fees</span>
              </button>
              {voiceEnabled && <button
                type="button"
                onClick={() => { setAttachOpen(false); voiceRef.current?.start() }}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-alt"
              >
                <span className="flex-shrink-0 w-9 h-9 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <Mic className="w-5 h-5" />
                </span>
                <span className="text-sm font-semibold text-text-primary">Voice message</span>
              </button>}
            </div>
          </AnchoredMenu>
          <textarea
            ref={draftRef}
            rows={1}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              // Grow with the text up to ~5 lines, then scroll inside.
              const el = e.currentTarget
              el.style.height = 'auto'
              el.style.height = `${Math.min(el.scrollHeight, 120)}px`
            }}
            onKeyDown={(e) => {
              // Desktop: Enter sends, Shift+Enter adds a line. Phones: the return key adds a line; tap Send.
              if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); void send() }
            }}
            placeholder={blocked ? "You can't message here" : isSelf ? 'Write a note to yourself…' : 'Type a message…'}
            maxLength={2000}
            disabled={blocked}
            className="flex-1 min-w-0 resize-none rounded-2xl border border-border bg-background px-4 py-2 text-sm leading-5 focus:outline-none focus:border-primary disabled:opacity-50"
          />
          <VoiceRecorder
            ref={voiceRef}
            maxSeconds={60}
            disabled={uploading || blocked}
            onSend={(url) => send(url)}
            showMic={voiceEnabled && !draft.trim() && !pendingImage && !blocked}
            micClassName="inline-flex items-center justify-center rounded-lg bg-primary px-3 py-2 text-white disabled:opacity-50 flex-shrink-0"
          >
            <Button size="sm" onClick={() => void send()} disabled={uploading || blocked || (!draft.trim() && !pendingImage)} aria-label="Send">
              <Send className="w-4 h-4" />
            </Button>
          </VoiceRecorder>
        </div>
      </div>

      <ShareAdPicker
        isOpen={shareAdOpen}
        onClose={() => setShareAdOpen(false)}
        onSelect={(item) => void sendSharedAd(item)}
        sharing={sharingAd}
      />

      <GasSharePicker
        isOpen={gasShareOpen}
        onClose={() => setGasShareOpen(false)}
        onSelect={(chain) => void sendGasShare(chain)}
        sharing={sharingGas}
      />

      <Modal isOpen={reportOpen} onClose={() => setReportOpen(false)} title={`Report ${name}`}>
        <div className="space-y-3">
          <p className="text-sm text-text-secondary">
            Tell us what happened. Our team reviews this in your support conversation — {name} is never notified.
          </p>
          <textarea
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            rows={4}
            maxLength={1000}
            placeholder="What went wrong?"
            className="w-full px-3 py-2 text-sm border border-border rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-primary"
          />
          <div className="flex gap-3">
            <button onClick={() => setReportOpen(false)} className="flex-1 border border-border py-2.5 rounded-xl text-sm font-medium text-text-primary hover:bg-surface-alt">Cancel</button>
            <button
              onClick={() => void submitReport()}
              disabled={!reportReason.trim() || reportBusy}
              className="flex-1 bg-danger text-white py-2.5 rounded-xl text-sm font-semibold disabled:opacity-50"
            >
              {reportSent ? 'Sent ✓' : reportBusy ? 'Sending…' : 'Submit report'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
