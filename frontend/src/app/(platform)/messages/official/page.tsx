'use client'
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, BadgeCheck, Megaphone } from 'lucide-react'
import { announcementApi, type InboxAnnouncement } from '@/lib/api'
import { supportChatApi } from '@/lib/supportChat'
import { useAuthStore } from '@/store/auth.store'
import { forget, userKey } from '@/lib/swrCache'
import { fmtDateTime } from '@/lib/fmt'
import { RichText } from '@/components/chat/richText'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { LoadingState } from '@/components/ui/LoadingState'

/** News from RupChain. Read-only, except where the team allowed replies: those go to the support chat. */
export default function OfficialInboxPage() {
  const [items, setItems] = useState<InboxAnnouncement[] | null>(null)
  const [seenAt, setSeenAt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Channels is its home; someone who came from the notice in Messages goes back there.
  const [back, setBack] = useState('/messages?tab=channels')
  useEffect(() => { if (new URLSearchParams(window.location.search).get('from') === 'messages') setBack('/messages') }, [])

  // Loading marks the posts as seen, so it must not run again when the signed-in user arrives: the New labels would vanish.
  const load = useCallback(() => {
    setError(null)
    announcementApi.getInbox()
      .then((r) => { setItems(r.items); setSeenAt(r.seenAt); forget(userKey(useAuthStore.getState().user?.id, 'msg-summary')) })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the messages'))
  }, [])
  useEffect(load, [load])

  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-surface px-4 py-3">
        <Link href={back} className="-ml-1 rounded p-1 hover:bg-surface-alt" aria-label="Back"><ArrowLeft className="h-5 w-5 text-text-muted" /></Link>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15"><Megaphone className="h-5 w-5 text-primary" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-1 font-semibold text-text-primary">RupChain Official <BadgeCheck className="h-4 w-4 shrink-0 text-sky-500" aria-label="Verified" /></h1>
          <p className="text-[11px] text-text-muted">News and updates from the RupChain team</p>
        </div>
      </div>

      <div className="space-y-3 px-4 py-4">
        {error ? <ErrorState description={error} onRetry={load} />
          : !items ? <LoadingState />
          : items.length === 0 ? <EmptyState icon={Megaphone} title="No messages yet" description="News from RupChain will appear here." />
          : items.map((a) => <Message key={a.id} a={a} isNew={!!seenAt && a.createdAt > seenAt} />)}
      </div>
    </div>
  )
}

function Message({ a, isNew }: { a: InboxAnnouncement; isNew: boolean }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState<string | null>(null)

  async function send() {
    setState('sending'); setError(null)
    try {
      await supportChatApi.send(`Reply to “${a.title}”:\n${text.trim()}`)
      setState('sent'); setOpen(false); setText('')
    } catch (e) {
      setState('idle'); setError(e instanceof Error ? e.message : 'Could not send your reply')
    }
  }

  return (
    <article className="rounded-xl border border-border bg-surface p-3.5">
      <div className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 break-words text-sm font-semibold text-text-primary">{a.title}</h2>
        <span className="flex shrink-0 items-center gap-1">
          {a.isImportant && <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[10px] font-semibold text-text-primary">Important</span>}
        {isNew && <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">New</span>}
        </span>
      </div>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-text-secondary"><RichText text={a.body} /></p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[11px] text-text-muted">{fmtDateTime(a.createdAt)}</span>
        <span className="flex items-center gap-3 text-xs font-semibold">
          {a.allowReplies && state !== 'sent' && <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-h-[32px] text-text-secondary hover:text-text-primary">{open ? 'Cancel' : 'Reply'}</button>}
          {a.linkUrl && (a.linkUrl.startsWith('/')
            ? <Link href={a.linkUrl} className="inline-flex min-h-[32px] items-center text-primary hover:underline">Open</Link>
            : <a href={a.linkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[32px] items-center text-primary hover:underline">Open</a>)}
        </span>
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          <textarea aria-label={`Reply to ${a.title}`} value={text} onChange={(e) => setText(e.target.value)} maxLength={1500} rows={3} className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-base text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40 sm:text-sm" />
          {error && <p className="text-xs text-danger" role="alert">{error}</p>}
          <Button size="sm" onClick={() => void send()} disabled={!text.trim() || state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Send reply'}</Button>
        </div>
      )}
      {state === 'sent' && <p className="mt-1 text-xs text-success" role="status">Sent. We answer in <Link href="/messages/support" className="font-semibold underline">your support chat</Link>.</p>}
    </article>
  )
}
