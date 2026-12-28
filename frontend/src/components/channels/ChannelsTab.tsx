'use client'
import { useState, useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { channelsApi, type MyChannel, type DirectoryChannel, type SuggestedChannel } from '@/lib/channels'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { fmtDateTime } from '@/lib/fmt'
import { toast } from '@/lib/toast'
import { OfficialRow } from './OfficialRow'
import { CreateChannelModal } from './CreateChannelModal'
import { Radio, Search, Plus, Users, Lock } from 'lucide-react'

/** Post text on one line, without the **bold**, __underline__ and > quote marks. */
const plainText = (body: string) => body.replace(/\*\*|__|^>\s?/gm, '').replace(/\s+/g, ' ').trim()

/** `showOwner` names who runs it, so a copied channel name can be told from the real one. */
function ChannelRow({ channel, badge, showOwner, flat }: { channel: MyChannel | DirectoryChannel; badge?: React.ReactNode; showOwner?: boolean; flat?: boolean }) {
  const owner = channel.owner.username ? `@${channel.owner.username}` : channel.owner.fullName
  return (
    <Link
      href={`/messages/channels/${channel.id}`}
      className={`flex items-center gap-3 p-3 transition-colors ${flat ? 'hover:bg-surface-alt' : 'rounded-lg bg-surface border border-border hover:border-primary/40'}`}
    >
      <UserAvatar name={channel.name} avatarUrl={channel.avatarUrl} size="md" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-semibold text-text-primary">{channel.name}</span>
          {channel.visibility === 'private' && <Lock className="w-3 h-3 text-text-muted flex-shrink-0" aria-label="Private" />}
        </div>
        <p className="text-xs text-text-muted truncate mt-0.5 flex items-center gap-1">
          <Users className="w-3 h-3 flex-shrink-0" /> {channel.memberCount.toLocaleString()} member{channel.memberCount === 1 ? '' : 's'}
          {showOwner ? (owner ? ` · ${owner}` : '') : channel.description ? ` · ${channel.description}` : ''}
        </p>
      </div>
      {badge}
    </Link>
  )
}

/**
 * `mine`/`reloadMine` are owned by the parent messages page (it already fetches
 * listMine() once to decide whether to show the Channels tab at all — see
 * frontend/src/app/(platform)/messages/page.tsx) and passed down here instead
 * of this component re-fetching the exact same endpoint a second time.
 */
export function ChannelsTab({ newsUnread, mine, reloadMine }: { newsUnread: boolean; mine: MyChannel[]; reloadMine: () => void }) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<DirectoryChannel[] | null>(null)
  const [suggested, setSuggested] = useState<SuggestedChannel[]>([])
  const [joining, setJoining] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [showSearch, setShowSearch] = useState(false)

  useEffect(() => {
    // Optional extra: if it fails the tab simply shows the user's own channels.
    channelsApi.suggested().then(setSuggested).catch(() => {})
  }, [])

  const q = query.trim()
  useEffect(() => {
    setResults(null)
    if (q.length < 3) return
    let stale = false
    const id = setTimeout(() => {
      channelsApi.findByName(q)
        .then((r) => { if (!stale) setResults(r) })
        .catch(() => { if (!stale) setResults([]) })
    }, 300)
    return () => { stale = true; clearTimeout(id) }
  }, [q])

  async function join(channel: DirectoryChannel) {
    setJoining(channel.id)
    try {
      await channelsApi.join(channel.slug)
      reloadMine()
      router.push(`/messages/channels/${channel.id}`)
    } catch (e) {
      toast.error('Could not join channel', e instanceof Error ? e.message : 'Please try again')
    } finally {
      setJoining(null)
    }
  }

  const myIds = new Set(mine.map((c) => c.id))
  const offers = suggested.filter((c) => !myIds.has(c.id))
  const joinButton = (c: DirectoryChannel) => (
    <button
      onClick={(e) => { e.preventDefault(); void join(c) }}
      disabled={joining === c.id}
      className="min-h-9 flex-shrink-0 px-2 text-xs font-semibold text-primary hover:underline disabled:opacity-50"
    >
      {joining === c.id ? 'Joining…' : 'Join'}
    </button>
  )

  return (
    <div>
      <OfficialRow unread={newsUnread} />
      <div>
        <div className="flex items-center gap-2 mb-2">
          <h2 className="text-xs font-semibold text-text-muted flex-1">Channels</h2>
          <button
            onClick={() => {
              setShowSearch((v) => !v)
              if (showSearch) setQuery('')
            }}
            aria-label={showSearch ? 'Close search' : 'Search channels'}
            className={`w-7 h-7 flex items-center justify-center rounded-full border transition-colors flex-shrink-0 ${
              showSearch ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-text-muted hover:text-text-primary'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setCreateOpen(true)}
            aria-label="Create a channel"
            className="w-7 h-7 flex items-center justify-center rounded-full border border-dashed border-primary/40 text-primary hover:bg-primary/5 transition-colors flex-shrink-0"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
        {showSearch && (
          <div className="relative mb-3">
            <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Exact channel name"
              aria-label="Exact channel name"
              className="w-full rounded-lg border border-border bg-surface pl-9 pr-3 py-2.5 text-sm focus:outline-none focus:border-primary"
            />
          </div>
        )}
        {showSearch && q.length >= 3 && (
          <div className="mb-5">
            {!results ? (
              <p className="text-xs text-text-muted px-1 py-2">Searching…</p>
            ) : results.length === 0 ? (
              <p className="text-xs text-text-muted px-1 py-2">No channel with this exact name</p>
            ) : (
              <ul className="space-y-2">
                {results.map((c) => (
                  <li key={c.id}><ChannelRow channel={c} showOwner badge={myIds.has(c.id) ? undefined : joinButton(c)} /></li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {mine.length > 0 && (
        <div className="mb-5">
          <h2 className="text-xs font-semibold text-text-muted mb-2">My channels</h2>
          <ul className="space-y-2">
            {mine.map((c) => (
              <li key={c.id}>
                <ChannelRow
                  channel={c}
                  badge={
                    <span className="text-[10px] text-text-muted flex-shrink-0">{fmtDateTime(c.lastMessageAt)}</span>
                  }
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      {offers.length > 0 && (
        <div>
          <h2 className="text-xs font-semibold text-text-muted mb-2">From people you traded with</h2>
          <ul className="space-y-2">
            {offers.map((c) => (
              <li key={c.id} className="overflow-hidden rounded-lg border border-border bg-surface">
                <ChannelRow channel={c} showOwner flat badge={joinButton(c)} />
                {c.recentPosts.length > 0 && (
                  <ul className="space-y-1.5 border-t border-border px-3 py-2.5">
                    {c.recentPosts.map((p) => (
                      <li key={p.id} className="flex items-baseline justify-between gap-3 text-xs">
                        <span className="min-w-0 truncate text-text-secondary">{plainText(p.body)}</span>
                        <span className="flex-shrink-0 text-[10px] text-text-muted">{new Date(p.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {mine.length === 0 && offers.length === 0 && !showSearch && (
        <EmptyState icon={Radio} title="No channels yet" description="Channels you join or create appear here." />
      )}

      <CreateChannelModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => { setCreateOpen(false); reloadMine(); router.push(`/messages/channels/${id}`) }}
      />
    </div>
  )
}
