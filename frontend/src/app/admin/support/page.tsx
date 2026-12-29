'use client'
import { useState, useCallback, useRef, useEffect } from 'react'
import { apiRequest } from '@/lib/api'
import { fmtDateTime, fmtTime } from '@/lib/fmt'
import { useAuth } from '@/hooks/useAuth'
import { toast } from '@/lib/toast'
import { Button } from '@/components/ui/Button'
import { buildChatTimeline, receiptStatus } from '@/lib/supportChat'
import { MessageTicks } from '@/components/chat/MessageTicks'
import { ChatDivider, SupportRatingChip, SupportSystemNote } from '@/components/support/ChatDivider'
import { usePolling } from '@/hooks/usePolling'
import { useSSE } from '@/hooks/useSSE'
import { LoadingState } from '@/components/ui/LoadingState'
import { EmptyState } from '@/components/ui/EmptyState'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { adminApi } from '@/lib/api'
import { useFileUpload } from '@/hooks/useFileUpload'
import { UploadProgress } from '@/components/ui/UploadProgress'
import { isTrustedImageUrl, isVoiceNoteUrl } from '@/lib/utils'
import { Send, UserPlus, Search, X, Trash2, ArrowLeft } from 'lucide-react'
import { RichText, FormatToolbar, applyFormat } from '@/components/chat/richText'
import { ComposerPlusMenu } from '@/components/chat/ComposerPlusMenu'
import { MessageActions, MessageMenu, makeMenuAnchor, type MessageMenuAnchor, ReactionChips, ReplyQuote, ReplyBanner, getReplyRef, type ReplyRef } from '@/components/chat/MessageActions'
import { VoiceRecorder, type VoiceRecorderHandle } from '@/components/chat/VoiceRecorder'
import { VoiceNotePlayer } from '@/components/chat/VoiceNotePlayer'
import { useVoiceEnabled } from '@/hooks/useVoiceEnabled'
import { PageHeader } from '@/components/ui/PageHeader'

type Reaction = { emoji: string; count: number; mine: boolean }

interface ConversationSummary {
  id: string
  status: string
  unreadByAdmin: boolean
  lastMessageAt: string
  lastMessage: string | null
  user: { id: string; name: string; avatarUrl: string | null }
}

interface ThreadMessage {
  id: string
  sender: 'user' | 'admin' | 'system'
  body: string
  attachmentUrl?: string | null
  // Admin view keeps deleted messages visible (original content) with this marker.
  deletedAt?: string | null
  rating?: number | null
  kind?: 'text' | 'refund_request' | 'refund_response'
  metadata?: Record<string, unknown> | null
  reactions?: Reaction[]
  createdAt: string
  deliveredAt?: string | null
  readAt?: string | null
}

interface UserSearchResult {
  id: string
  name: string
  username: string | null
  email: string
  avatarUrl: string | null
}

interface Thread {
  id: string
  status: string
  user: { id: string; name: string; email: string; avatarUrl: string | null }
  messages: ThreadMessage[]
}

export default function AdminSupportPage() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [thread, setThread] = useState<Thread | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [pendingImage, setPendingImage] = useState<string | null>(null)
  const { upload, uploading, progress } = useFileUpload('chat-image')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [closing, setClosing] = useState(false)
  const [merging, setMerging] = useState(false)
  const [composeOpen, setComposeOpen] = useState(false)
  const [searchQ, setSearchQ] = useState('')
  const [searchResults, setSearchResults] = useState<UserSearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [contacting, setContacting] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const draftRef = useRef<HTMLTextAreaElement>(null)
  const [replyTo, setReplyTo] = useState<(ReplyRef & { name: string }) | null>(null)
  const [menu, setMenu] = useState<MessageMenuAnchor | null>(null)
  const voiceRef = useRef<VoiceRecorderHandle>(null)
  const voiceEnabled = useVoiceEnabled()
  const { user } = useAuth()

  // Debounced user search for the "Message a user" composer.
  useEffect(() => {
    if (!composeOpen) return
    const q = searchQ.trim()
    if (q.length < 2) { setSearchResults([]); return }
    setSearching(true)
    const t = setTimeout(async () => {
      try {
        setSearchResults(await adminApi.searchSupportUsers(q))
      } catch {
        setSearchResults([])
      } finally {
        setSearching(false)
      }
    }, 300)
    return () => clearTimeout(t)
  }, [searchQ, composeOpen])

  async function startConversationWith(u: UserSearchResult) {
    setContacting(u.id)
    try {
      const { conversationId } = await adminApi.contactSupportUser(u.id)
      setComposeOpen(false)
      setSearchQ('')
      setSearchResults([])
      await fetchConversations()
      openConversation(conversationId)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not open conversation')
    } finally {
      setContacting(null)
    }
  }

  async function mergeConversations() {
    if (!window.confirm('Merge every user’s duplicate support conversations into one? This is safe and idempotent.')) return
    setMerging(true)
    try {
      const res = await apiRequest<{ usersMerged: number; rowsDeleted: number }>('/admin/support/merge-conversations', { method: 'POST' })
      toast.success(`Done — ${res.usersMerged} user(s) consolidated, ${res.rowsDeleted} duplicate row(s) removed.`)
      await fetchConversations()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Merge failed')
    } finally {
      setMerging(false)
    }
  }

  const fetchConversations = useCallback(async () => {
    try {
      const data = await apiRequest<ConversationSummary[]>('/admin/support/conversations')
      setConversations(data)
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchThread = useCallback(async (id: string) => {
    const data = await apiRequest<Thread>(`/admin/support/conversations/${id}`)
    setThread(data)
    setTimeout(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }), 0)
  }, [])

  // SSE is primary; polling is a slower fallback in case a push is missed.
  usePolling(fetchConversations, 15_000)
  usePolling(async () => { if (activeId) await fetchThread(activeId) }, 12_000, activeId !== null)

  // Instant inbox updates when a user sends a message
  useSSE(
    useCallback((event: { type: string; payload?: unknown }) => {
      if (event.type !== 'support_message') return
      fetchConversations()
      const convId = (event.payload as { conversationId?: string } | undefined)?.conversationId
      if (activeId && convId === activeId) fetchThread(activeId)
    }, [fetchConversations, fetchThread, activeId]),
  )

  function openConversation(id: string) {
    setReplyTo(null)
    setMenu(null)
    setActiveId(id)
    setThread(null)
    fetchThread(id)
    // Optimistically clear unread dot in the list
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, unreadByAdmin: false } : c)))
  }

  // An alert links straight to the chat it is about.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('c')
    if (id) openConversation(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // `voiceUrl` is set only by the voice recorder: a voice note posts on its own
  // (empty body) and leaves any half-typed draft / staged image untouched.
  async function handleSend(voiceUrl?: string) {
    const text = voiceUrl ? '' : draft.trim()
    const image = voiceUrl ? null : pendingImage
    const attachment = voiceUrl ?? image
    if ((!text && !attachment) || !activeId || sending) {
      if (voiceUrl) toast.error('Voice message not sent', 'Another message is still sending — try again.')
      return
    }
    const quoting = replyTo
    setSending(true)
    if (!voiceUrl) {
      setDraft('')
      setPendingImage(null)
    }
    setReplyTo(null)
    try {
      await apiRequest(`/admin/support/conversations/${activeId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: text, ...(attachment ? { attachmentUrl: attachment } : {}), ...(quoting ? { replyToId: quoting.id } : {}) }),
      })
      await fetchThread(activeId)
    } catch (e) {
      if (!voiceUrl) {
        setDraft(text)
        setPendingImage(image)
      } else {
        toast.error(e instanceof Error ? e.message : 'Voice message failed')
      }
      setReplyTo(quoting)
    } finally {
      setSending(false)
    }
  }

  // Optimistic reaction: apply locally, then reconcile with the server's summary.
  async function reactTo(msgId: string, emoji: string) {
    if (!activeId) return
    const convId = activeId
    const apply = (list: Reaction[], e: string): Reaction[] => {
      const mineNow = list.find((r) => r.mine)
      let next = list.map((r) => (r.mine ? { ...r, count: r.count - 1, mine: false } : r)).filter((r) => r.count > 0)
      if (mineNow?.emoji !== e) {
        const hit = next.find((r) => r.emoji === e)
        next = hit ? next.map((r) => (r.emoji === e ? { ...r, count: r.count + 1, mine: true } : r)) : [...next, { emoji: e, count: 1, mine: true }]
      }
      return next
    }
    const patch = (fn: (m: ThreadMessage) => ThreadMessage) =>
      setThread((prev) => (prev && prev.id === convId ? { ...prev, messages: prev.messages.map((m) => (m.id === msgId ? fn(m) : m)) } : prev))
    patch((m) => ({ ...m, reactions: apply(m.reactions ?? [], emoji) }))
    try {
      const r = await apiRequest<{ reactions: Reaction[] }>(`/admin/support/conversations/${convId}/messages/${msgId}/react`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      })
      patch((m) => ({ ...m, reactions: r.reactions }))
    } catch {
      await fetchThread(convId)
    }
  }

  async function onPickImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      setPendingImage(await upload(file))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Image upload failed')
    }
  }

  // Retract the admin's own support message (soft delete → tombstone for the user).
  async function handleDeleteMessage(msgId: string) {
    if (!activeId || !window.confirm('Delete this message? The user will see a “message was deleted” note.')) return
    try {
      await apiRequest(`/admin/support/conversations/${activeId}/messages/${msgId}/delete`, { method: 'POST' })
      await fetchThread(activeId)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not delete message')
    }
  }

  async function handleClose() {
    if (!activeId || closing) return
    setClosing(true)
    try {
      await apiRequest(`/admin/support/conversations/${activeId}/close`, { method: 'POST' })
      await Promise.all([fetchThread(activeId), fetchConversations()])
    } catch {
      /* leave state as-is; admin can retry */
    } finally {
      setClosing(false)
    }
  }

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [thread?.messages.length])

  if (loading) return <LoadingState message="Loading support inbox..." />

  return (
    <div className="space-y-4">
      <div className={`${activeId ? 'hidden md:flex' : 'flex'} flex-wrap items-start justify-between gap-3`}>
        <PageHeader
          title="Support Chat"
          subtitle={<>Reply to users live, or reach out to any user first.</>}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary" onClick={() => setComposeOpen(true)} className="flex items-center gap-1.5">
            <UserPlus className="w-4 h-4" /> Message a user
          </Button>
          {user?.role === 'super_admin' && (
            <Button size="sm" variant="secondary" onClick={mergeConversations} loading={merging}>
              Merge duplicates
            </Button>
          )}
        </div>
      </div>

      {/* Compose: search a user and open (or reuse) their support thread */}
      {composeOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-24" onClick={() => setComposeOpen(false)}>
          <div className="w-full max-w-md bg-surface border border-border rounded-2xl shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b border-border">
              <p className="font-semibold text-text-primary">Message a user</p>
              <button onClick={() => setComposeOpen(false)} className="p-1 hover:bg-canvas rounded-lg" aria-label="Close">
                <X className="w-5 h-5 text-text-muted" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  autoFocus
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Search by username, email, name or user ID…"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-canvas border border-border rounded-xl focus:outline-none focus:ring-1 focus:ring-primary text-text-primary"
                />
              </div>
              <div className="max-h-72 overflow-y-auto -mx-1">
                {searching ? (
                  <p className="text-xs text-text-muted px-2 py-3">Searching…</p>
                ) : searchQ.trim().length < 2 ? (
                  <p className="text-xs text-text-muted px-2 py-3">Type at least 2 characters to search.</p>
                ) : searchResults.length === 0 ? (
                  <p className="text-xs text-text-muted px-2 py-3">No users found.</p>
                ) : (
                  searchResults.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => startConversationWith(u)}
                      disabled={contacting === u.id}
                      className="w-full flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-canvas transition-colors text-left disabled:opacity-50"
                    >
                      <UserAvatar name={u.name} avatarUrl={u.avatarUrl} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-text-primary truncate">{u.name}</p>
                        <p className="text-xs text-text-muted truncate">{u.username ? `@${u.username} · ` : ''}{u.email}</p>
                      </div>
                      {contacting === u.id && <span className="text-[10px] text-text-muted">Opening…</span>}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="grid md:grid-cols-[20rem_1fr] gap-4 h-[calc(100dvh-7rem)] md:h-[calc(100dvh-12rem)]">
        {/* Conversation list */}
        <div className={`${activeId ? 'hidden md:block' : 'block'} bg-surface border border-border rounded-xl overflow-y-auto min-h-0`}>
          {conversations.length === 0 ? (
            <EmptyState title="No conversations yet" description="User messages will show up here." />
          ) : (
            conversations.map((c) => (
              <button
                key={c.id}
                onClick={() => openConversation(c.id)}
                className={`w-full text-left px-3 py-3 border-b border-border flex items-start gap-3 hover:bg-canvas transition-colors ${
                  activeId === c.id ? 'bg-canvas' : ''
                }`}
              >
                <UserAvatar name={c.user.name} avatarUrl={c.user.avatarUrl} size="sm" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-text-primary truncate">{c.user.name}</span>
                    {c.unreadByAdmin && <span className="w-2 h-2 bg-danger rounded-full flex-shrink-0" />}
                  </div>
                  <p className="text-xs text-text-muted truncate">{c.lastMessage ?? 'No messages'}</p>
                  <p className="text-[10px] text-text-muted/70 mt-0.5">{fmtDateTime(c.lastMessageAt)}</p>
                </div>
              </button>
            ))
          )}
        </div>

        {/* Thread */}
        <div className={`${activeId ? 'flex' : 'hidden md:flex'} bg-surface border border-border rounded-xl flex-col overflow-hidden min-h-0`}>
          {!thread ? (
            <div className="flex-1 flex items-center justify-center text-text-muted text-sm">
              {activeId ? 'Loading…' : 'Select a conversation'}
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-border flex items-center gap-3 flex-shrink-0">
                <button
                  onClick={() => { setActiveId(null); setThread(null) }}
                  className="md:hidden p-1 -ml-1 hover:bg-canvas rounded-lg flex-shrink-0"
                  aria-label="Back to conversations"
                >
                  <ArrowLeft className="w-5 h-5 text-text-muted" />
                </button>
                <UserAvatar name={thread.user.name} avatarUrl={thread.user.avatarUrl} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-sm text-text-primary truncate">{thread.user.name}</p>
                  <p className="text-xs text-text-muted truncate">{thread.user.email}</p>
                </div>
                {thread.status === 'closed' ? (
                  <span className="text-[11px] font-semibold text-text-muted px-2 py-1 rounded-lg bg-canvas border border-border flex-shrink-0">
                    Closed
                  </span>
                ) : (
                  <button
                    onClick={handleClose}
                    disabled={closing}
                    className="text-[11px] font-semibold text-text-muted hover:text-danger px-2 py-1 rounded-lg border border-border hover:border-danger disabled:opacity-40 transition-colors flex-shrink-0"
                  >
                    {closing ? 'Closing…' : 'Close chat'}
                  </button>
                )}
              </div>

              <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-canvas">
                {buildChatTimeline(thread.messages, { status: thread.status }).map((item) =>
                  item.kind !== 'message' ? (
                    <ChatDivider key={item.key} kind={item.kind} at={item.at} />
                  ) : item.msg.kind === 'refund_request' ? (
                    <div key={item.key} className="flex justify-end">
                      <div className="max-w-[80%] px-3 py-2 rounded-2xl rounded-br-sm text-sm bg-primary/10 border border-primary/30 text-text-primary">
                        <p className="text-[11px] font-semibold text-primary mb-0.5">
                          Refund address requested{(item.msg.metadata?.orderRef as string | undefined) ? ` · ${item.msg.metadata!.orderRef as string}` : ''}
                        </p>
                        <span className="whitespace-pre-wrap break-words">{item.msg.body}</span>
                        <span className="mt-0.5 flex items-center justify-end gap-1 text-[10px] opacity-70">
                          {fmtTime(item.msg.createdAt)}
                          {item.msg.sender === 'admin' && !item.msg.deletedAt && <MessageTicks status={receiptStatus(item.msg)} pending={item.msg.id.startsWith('tmp-')} />}
                        </span>
                      </div>
                    </div>
                  ) : item.msg.kind === 'refund_response' ? (
                    <div key={item.key} className="flex justify-start">
                      <div className="max-w-[80%] px-3 py-2 rounded-2xl rounded-bl-sm text-sm bg-success/10 border border-success/30 text-text-primary">
                        <p className="text-[11px] font-semibold text-success mb-0.5">Refund address submitted</p>
                        <p className="font-mono text-xs break-all">{item.msg.metadata?.address as string ?? item.msg.body}</p>
                        <p className="text-[10px] text-text-muted mt-0.5">
                          Network: {(item.msg.metadata?.network as string) ?? '—'} · {fmtTime(item.msg.createdAt)}
                        </p>
                      </div>
                    </div>
                  ) : item.msg.sender === 'system' ? (
                    item.msg.rating != null ? (
                      <SupportRatingChip key={item.key} rating={item.msg.rating} at={item.msg.createdAt} />
                    ) : (
                      <SupportSystemNote key={item.key} body={item.msg.body} at={item.msg.createdAt} />
                    )
                  ) : (
                    <div key={item.key} className={`group flex items-center gap-1.5 ${item.msg.sender === 'admin' ? 'justify-end' : 'justify-start'}`}>
                      {item.msg.sender === 'admin' && !item.msg.deletedAt && (!item.msg.kind || item.msg.kind === 'text') && Date.now() - new Date(item.msg.createdAt).getTime() < 15 * 60 * 1000 && (
                        <button
                          onClick={() => handleDeleteMessage(item.msg.id)}
                          aria-label="Delete message"
                          className="order-1 opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded-full text-text-muted hover:text-danger hover:bg-canvas flex-shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!item.msg.deletedAt && (!item.msg.kind || item.msg.kind === 'text') && !item.msg.id.startsWith('tmp-') && (
                        <MessageActions
                          body={item.msg.body}
                          className={item.msg.sender === 'admin' ? 'order-1' : 'order-3'}
                          onReply={() => setReplyTo({
                            id: item.msg.id,
                            sender: item.msg.sender,
                            name: item.msg.sender === 'admin' ? 'Support' : thread.user.name,
                            preview: item.msg.body.slice(0, 120),
                            hasImage: !!item.msg.attachmentUrl,
                          })}
                        />
                      )}
                      <div className={`order-2 max-w-[75%] flex flex-col gap-1 ${item.msg.sender === 'admin' ? 'items-end' : 'items-start'}`}>
                      <div
                        onClick={(ev) => {
                          const m = item.msg
                          if (m.deletedAt || m.id.startsWith('tmp-') || (m.kind && m.kind !== 'text') || (!m.body && !m.attachmentUrl)) return
                          if ((ev.target as HTMLElement).closest('a,button,audio')) return
                          setMenu(menu?.id === m.id ? null : makeMenuAnchor(ev.currentTarget, m.id, m.sender === 'admin'))
                        }}
                        className={`${!item.msg.deletedAt && (item.msg.body || item.msg.attachmentUrl) ? 'cursor-pointer ' : ''}px-3 py-2 rounded-2xl text-sm break-words ${
                          item.msg.deletedAt ? 'opacity-60 ring-1 ring-dashed ring-danger/40' : ''
                        } ${
                          item.msg.sender === 'admin'
                            ? 'bg-primary text-white rounded-br-sm'
                            : 'bg-surface border border-border text-text-primary rounded-bl-sm'
                        }`}
                      >
                        {/* Admin/dispute view keeps the original of a deleted message, flagged. */}
                        {item.msg.deletedAt && (
                          <span className="block text-[10px] font-semibold uppercase tracking-wide mb-0.5 opacity-80">🚫 Deleted · original retained</span>
                        )}
                        {(() => {
                          const rr = getReplyRef(item.msg.metadata)
                          if (!rr) return null
                          const orig = thread.messages.find((x) => x.id === rr.id)
                          return <ReplyQuote reply={rr} own={item.msg.sender === 'admin'} name={rr.sender === 'admin' ? 'Support' : thread.user.name} deleted={!!orig?.deletedAt} />
                        })()}
                        {isVoiceNoteUrl(item.msg.attachmentUrl) ? (
                          <VoiceNotePlayer url={item.msg.attachmentUrl!} mine={item.msg.sender === 'admin'} />
                        ) : isTrustedImageUrl(item.msg.attachmentUrl) && (
                          <a href={item.msg.attachmentUrl!} target="_blank" rel="noopener noreferrer" className="block mb-1">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img loading="lazy" decoding="async" src={item.msg.attachmentUrl!} alt="Attachment" className="rounded-lg max-h-64 w-auto max-w-full object-cover" />
                          </a>
                        )}
                        {item.msg.body && <span className="whitespace-pre-wrap"><RichText text={item.msg.body} /></span>}
                        <span className="mt-0.5 flex items-center justify-end gap-1 text-[10px] opacity-70">
                          {fmtTime(item.msg.createdAt)}
                          {item.msg.sender === 'admin' && !item.msg.deletedAt && <MessageTicks status={receiptStatus(item.msg)} pending={item.msg.id.startsWith('tmp-')} />}
                        </span>
                      </div>
                      {!item.msg.deletedAt && <ReactionChips reactions={item.msg.reactions ?? []} mine={item.msg.sender === 'admin'} onToggle={(e) => void reactTo(item.msg.id, e)} />}
                      </div>
                      {menu?.id === item.msg.id && (
                        <MessageMenu
                          anchor={menu}
                          body={item.msg.body}
                          onClose={() => setMenu(null)}
                          onReact={(e) => void reactTo(item.msg.id, e)}
                          onReply={() => {
                            setReplyTo({
                              id: item.msg.id,
                              sender: item.msg.sender,
                              name: item.msg.sender === 'admin' ? 'Support' : thread.user.name,
                              preview: item.msg.body.slice(0, 120),
                              hasImage: !!item.msg.attachmentUrl,
                            })
                            requestAnimationFrame(() => draftRef.current?.focus())
                          }}
                        />
                      )}
                    </div>
                  ),
                )}
              </div>

              <div className="border-t border-border flex-shrink-0">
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
                <FormatToolbar onFormat={(m) => applyFormat(draftRef, draft, setDraft, m)} />
                <div className="relative flex items-end gap-2 p-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={onPickImage}
                    className="hidden"
                  />
                  <ComposerPlusMenu
                    disabled={sending || uploading}
                    onPickImage={() => fileInputRef.current?.click()}
                    onInsert={(text) => { setDraft((d) => (d.trim() ? `${d.trimEnd()}

${text}` : text)); requestAnimationFrame(() => draftRef.current?.focus()) }}
                  />
                  <textarea
                    ref={draftRef}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        handleSend()
                      }
                    }}
                    rows={1}
                    placeholder="Type your reply…"
                    className="flex-1 resize-none max-h-24 px-3 py-2 text-sm bg-canvas border border-border rounded-xl focus:outline-none focus:ring-1 focus:ring-primary text-text-primary"
                  />
                  <VoiceRecorder
                    ref={voiceRef}
                    maxSeconds={120}
                    disabled={sending || uploading}
                    onSend={(url) => handleSend(url)}
                    showMic={voiceEnabled && !draft.trim() && !pendingImage}
                    micClassName="p-2.5 rounded-xl bg-primary text-white disabled:opacity-40 hover:bg-primary/90 transition-colors flex-shrink-0"
                  >
                    <button
                      onClick={() => void handleSend()}
                      disabled={(!draft.trim() && !pendingImage) || sending || uploading}
                      aria-label="Send reply"
                      className="p-2.5 rounded-xl bg-primary text-white disabled:opacity-40 hover:bg-primary/90 transition-colors flex-shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </VoiceRecorder>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
