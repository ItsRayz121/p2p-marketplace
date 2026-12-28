'use client'
import { useState, useCallback, useEffect } from 'react'
import { adminApi, type Announcement, type AnnouncementChannel, type AnnouncementSource } from '@/lib/api'
import { fmtDateTime } from '@/lib/fmt'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'

const CHANNELS: { id: AnnouncementChannel; label: string; hint: string }[] = [
  { id: 'web',      label: 'Site banner', hint: 'Dismissible bar at the top of the app' },
  { id: 'bell',     label: 'In-app bell',    hint: 'Appears in each user’s notifications list' },
  { id: 'telegram', label: 'Telegram bot',   hint: 'DMs every user who linked Telegram' },
  { id: 'inbox',    label: 'RupChain Official', hint: 'Stays at the top of the Channels tab, for every user' },
]

const CHANNEL_BADGE: Record<AnnouncementChannel, string> = {
  web:      'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  bell:     'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  telegram: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  inbox:    'bg-amber-500/15 text-amber-700 dark:text-amber-300',
}

const CHANNEL_SHORT: Record<AnnouncementChannel, string> = { web: 'Banner', bell: 'Bell', telegram: 'Telegram', inbox: 'Official' }
const ALL_CHANNELS = CHANNELS.map((c) => c.id)

export default function AdminAnnouncementsPage() {
  const [title, setTitle]       = useState('')
  const [body, setBody]         = useState('')
  const [linkUrl, setLinkUrl]   = useState('')
  const [channels, setChannels] = useState<AnnouncementChannel[]>(['web', 'bell'])
  const [allowReplies, setAllowReplies] = useState(false)
  const [isImportant, setIsImportant] = useState(false)
  const [sources, setSources]   = useState<AnnouncementSource[]>([])
  const [source, setSource]     = useState('')
  const [confirming, setConfirming] = useState(false)
  const [sending, setSending]   = useState(false)
  const [error, setError]       = useState<string | null>(null)

  const [audience, setAudience] = useState<{ bell: number; telegram: number } | null>(null)
  const [history, setHistory]   = useState<Announcement[]>([])
  const [loading, setLoading]   = useState(true)

  const loadHistory = useCallback(async () => {
    setLoading(true)
    try {
      const [aud, hist] = await Promise.all([
        adminApi.getAnnouncementAudience(),
        adminApi.getAnnouncements({ limit: 20 }),
      ])
      setAudience(aud)
      setHistory(hist.announcements)
    } catch { /* ignore */ } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void loadHistory() }, [loadHistory])

  // Pick something live: its text and link are filled in and every channel is ticked. Still editable.
  const pick = useCallback((s: AnnouncementSource | undefined) => {
    setSource(s?.key ?? '')
    if (!s) return
    setTitle(s.title); setBody(s.body); setLinkUrl(s.linkUrl); setChannels(ALL_CHANNELS); setConfirming(false)
  }, [])

  // "Announce" buttons on tasks, giveaways and promo codes open this page with ?source=task:ID.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('source')
    adminApi.getAnnouncementSources(wanted ?? undefined)
      .then((list) => {
        setSources(list)
        if (!wanted) return
        const found = list.find((s) => s.key === wanted)
        if (found) pick(found)
        else setError('That item is not live any more, so there is nothing to announce.')
      })
      .catch(() => {})
  }, [pick])


  const toggleChannel = (id: AnnouncementChannel) => {
    setChannels((prev) => prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id])
  }

  const canSend = title.trim().length >= 3 && body.trim().length >= 3 && channels.length > 0

  // Reach estimate for the confirm step, given the chosen channels.
  const reachLines: string[] = []
  if (audience) {
    if (channels.includes('bell')) reachLines.push(`${audience.bell.toLocaleString()} on the in-app bell`)
    if (channels.includes('telegram')) reachLines.push(`${audience.telegram.toLocaleString()} on Telegram`)
    if (channels.includes('web')) reachLines.push('everyone who opens the site (banner)')
    if (channels.includes('inbox')) reachLines.push('every user in RupChain Official (Channels)')
  }

  const send = async () => {
    setSending(true)
    setError(null)
    try {
      await adminApi.createAnnouncement({
        title: title.trim(),
        body: body.trim(),
        channels,
        ...(channels.includes('inbox') ? { allowReplies, isImportant } : {}),
        ...(linkUrl.trim() ? { linkUrl: linkUrl.trim() } : {}),
      })
      setTitle(''); setBody(''); setLinkUrl(''); setChannels(['web', 'bell']); setAllowReplies(false); setIsImportant(false); setSource('')
      setConfirming(false)
      void loadHistory()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to send announcement')
    } finally {
      setSending(false)
    }
  }

  const deactivate = async (id: string) => {
    try {
      await adminApi.deactivateAnnouncement(id)
      setHistory((prev) => prev.map((a) => a.id === id ? { ...a, isActive: false } : a))
    } catch { /* ignore */ }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Announcements"
        hint={<Hint title="Announcements">Broadcast a product, feature, or gas-fee update across the website and Telegram. Use sparingly — these reach everyone.</Hint>}
      />

      {/* Composer */}
      <div className="bg-surface shadow-card rounded-xl border border-border p-4 space-y-3 max-w-2xl sm:p-5">
        {sources.length > 0 && (
          <div>
            <label htmlFor="ann-source" className="mb-1 block text-xs font-semibold text-text-secondary">Announce something live</label>
            <select id="ann-source" value={source} onChange={(e) => pick(sources.find((s) => s.key === e.target.value))} className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40">
              <option value="">Write my own</option>
              {[...new Set(sources.map((s) => s.group))].map((g) => (
                <optgroup key={g} label={g}>
                  {sources.filter((s) => s.group === g).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </optgroup>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="block text-xs font-semibold text-text-secondary mb-1">Title</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={140}
            placeholder="e.g. New gas-fee chain added: Solana"
            className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-text-secondary mb-1">Message</label>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={2000}
            rows={3}
            placeholder="Write the announcement users will see…"
            className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40 resize-y"
          />
          <p className="text-[11px] text-text-muted mt-1 text-right">{body.length}/2000</p>
        </div>
        <div>
          <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-text-secondary">Link (optional) <Hint title="Link">A page on this site (/gas) or a full URL. It becomes an &ldquo;Open&rdquo; button.</Hint></label>
          <input
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="/gas  or  https://…"
            className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </div>

        {/* Channels */}
        <div>
          <label className="block text-xs font-semibold text-text-secondary mb-2">Channels</label>
          <div className="grid grid-cols-2 gap-2">
            {CHANNELS.map((ch) => (
              <div key={ch.id} className="flex items-center justify-between gap-1 rounded-lg border border-border px-2.5 py-2">
                <label className="flex min-w-0 cursor-pointer select-none items-center gap-2 text-sm font-medium text-text-primary">
                  <input type="checkbox" checked={channels.includes(ch.id)} onChange={() => toggleChannel(ch.id)} className="rounded" />
                  {ch.label}
                </label>
                <Hint title={ch.label}>{ch.hint}</Hint>
              </div>
            ))}
          </div>
        </div>

        {channels.includes('inbox') && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
           <div className="flex items-center gap-1.5">
            <label className="flex cursor-pointer select-none items-center gap-2 text-sm font-medium text-text-primary">
              <input type="checkbox" checked={allowReplies} onChange={(e) => setAllowReplies(e.target.checked)} className="rounded" />
              Allow replies
            </label>
            <Hint title="Allow replies">Adds a Reply button to the post. Replies arrive in Support chat. Off means people can only read it.</Hint>
           </div>
           <div className="flex items-center gap-1.5">
            <label className="flex cursor-pointer select-none items-center gap-2 text-sm font-medium text-text-primary">
              <input type="checkbox" checked={isImportant} onChange={(e) => setIsImportant(e.target.checked)} className="rounded" />
              Important
            </label>
            <Hint title="Important">Also shows one line at the top of Messages until the person opens it. Keep it for urgent news, not promos.</Hint>
           </div>
          </div>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        {!confirming ? (
          <button
            onClick={() => { setError(null); setConfirming(true) }}
            disabled={!canSend}
            className="w-full rounded-lg bg-primary text-white py-2.5 text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors"
          >
            Review & send
          </button>
        ) : (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 space-y-3">
            <p className="text-sm font-semibold text-text-primary">Send this announcement?</p>
            <p className="text-xs text-text-secondary">
              It will reach{reachLines.length ? ' ' : ' all users via the selected channels'}
              {reachLines.length > 0 && (
                <span className="font-medium">{reachLines.join(' · ')}</span>
              )}. This can’t be unsent.
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={send}
                disabled={sending}
                className="flex-1 rounded-lg bg-primary text-white py-2 text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors"
              >
                {sending ? 'Sending…' : 'Confirm & send'}
              </button>
              <button
                onClick={() => setConfirming(false)}
                disabled={sending}
                className="rounded-lg border border-border px-4 py-2 text-sm text-text-secondary hover:bg-surface transition-colors"
              >
                Back
              </button>
            </div>
          </div>
        )}
      </div>

      {/* History */}
      <div>
        <h2 className="text-sm font-bold text-text-primary mb-2">History</h2>
        <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center py-12 text-text-muted text-sm gap-2">
              <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              Loading…
            </div>
          ) : history.length === 0 ? (
            <p className="text-center py-12 text-text-muted text-sm">No announcements yet</p>
          ) : (
            <div className="divide-y divide-border">
              {history.map((a) => (
                <div key={a.id} className="px-3 py-2.5 sm:px-5 sm:py-3">
                  <div className="flex items-center gap-1">
                    <p className="min-w-0 truncate text-sm font-semibold text-text-primary">{a.title}</p>
                    <Hint kind="info" title={a.title}>
                      <span className="whitespace-pre-wrap">{a.body}</span>
                      {a.linkUrl && <span className="mt-1 block break-all text-text-muted">{a.linkUrl}</span>}
                      <span className="mt-1 block text-text-muted">
                        {[a.sentByAdmin?.username && `Sent by ${a.sentByAdmin.username}`,
                          a.channels.includes('bell') && `${a.bellRecipients.toLocaleString()} on the bell`,
                          a.channels.includes('telegram') && `${a.telegramSent.toLocaleString()} on Telegram${a.telegramFailed ? `, ${a.telegramFailed} failed` : ''}`,
                          a.isImportant && 'Important',
                          a.channels.includes('inbox') && (a.allowReplies ? 'Replies allowed' : 'Read only'),
                        ].filter(Boolean).join(' · ')}
                      </span>
                    </Hint>
                    <span className="ml-auto shrink-0 whitespace-nowrap text-[11px] text-text-muted">{fmtDateTime(a.createdAt)}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-1">
                    {a.channels.map((c) => <span key={c} className={cn('whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold', CHANNEL_BADGE[c])}>{CHANNEL_SHORT[c]}</span>)}
                    {a.isActive && (a.channels.includes('web') || a.channels.includes('inbox')) ? (
                      <button type="button" onClick={() => deactivate(a.id)} className="ml-auto min-h-[28px] whitespace-nowrap text-[11px] font-semibold text-primary hover:underline">Take down</button>
                    ) : !a.isActive && <span className="ml-auto text-[11px] text-text-muted">Taken down</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
