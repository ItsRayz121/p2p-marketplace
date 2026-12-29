'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { EyeOff, Lock, LogOut, MoreVertical, Plus, Radio, Search, X } from 'lucide-react'
import { channelsApi, type MyChannel, type DirectoryChannel, type SuggestedChannel } from '@/lib/channels'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { EmptyState } from '@/components/ui/EmptyState'
import { AnchoredMenu } from '@/components/ui/AnchoredMenu'
import { toast } from '@/lib/toast'
import { OfficialRow } from './OfficialRow'
import { CreateChannelModal } from './CreateChannelModal'

/** Time today, day and month before that. */
function shortWhen(iso: string) {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString('en-US', { timeStyle: 'short' })
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

interface RowAction { label: string; Icon: typeof EyeOff; danger?: boolean; run: () => void }

function RowMenu({ name, actions }: { name: string; actions: RowAction[] }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Options for ${name}`}
        className="flex h-10 w-8 flex-shrink-0 items-center justify-center rounded-lg text-text-muted hover:text-text-primary"
      >
        <MoreVertical className="h-4 w-4" aria-hidden />
      </button>
      <AnchoredMenu anchorRef={btn} open={open} onClose={() => setOpen(false)} width={170} align="end">
        <div role="menu" className="overflow-hidden rounded-lg border border-border bg-surface py-1 shadow-card-lg">
          {actions.map(({ label, Icon, danger, run }) => (
            <button key={label} type="button" role="menuitem" onClick={() => { setOpen(false); run() }} className={`flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-sm hover:bg-surface-alt ${danger ? 'text-danger' : 'text-text-primary'}`}>
              <Icon className="h-4 w-4" aria-hidden />{label}
            </button>
          ))}
        </div>
      </AnchoredMenu>
    </>
  )
}

/** `showOwner` names who runs it, so a copied channel name can be told from the real one. */
function ChannelRow({ channel, showOwner, when, children }: { channel: MyChannel | DirectoryChannel; showOwner?: boolean; when?: string; children?: React.ReactNode }) {
  const owner = channel.owner.username ? `@${channel.owner.username}` : channel.owner.fullName
  return (
    <li className="flex items-center pr-1.5 transition-colors hover:bg-surface-alt">
      <Link href={`/messages/channels/${channel.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3 pr-1">
        <UserAvatar name={channel.name} avatarUrl={channel.avatarUrl} size="md" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate font-semibold text-text-primary">{channel.name}</span>
            {channel.visibility === 'private' && <Lock className="h-3 w-3 flex-shrink-0 text-text-muted" aria-label="Private" />}
            {when && <span className="ml-auto flex-shrink-0 text-[10px] text-text-muted">{when}</span>}
          </span>
          <span className="block truncate text-xs text-text-muted">
            {channel.memberCount.toLocaleString()} member{channel.memberCount === 1 ? '' : 's'}
            {showOwner ? (owner ? ` · ${owner}` : '') : channel.description ? ` · ${channel.description}` : ''}
          </span>
        </span>
      </Link>
      {children}
    </li>
  )
}

const LIST = 'divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface'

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
  const [showHidden, setShowHidden] = useState(false)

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

  async function act(run: () => Promise<unknown>, title: string, detail?: string) {
    try {
      await run()
      toast.success(title, detail)
      reloadMine()
    } catch (e) {
      toast.error('That did not work', e instanceof Error ? e.message : 'Please try again')
    }
  }
  const hideMine = (c: MyChannel, hidden: boolean) =>
    act(() => channelsApi.hide(c.id, hidden), hidden ? 'Channel hidden' : 'Channel is back in your list')
  const hideOffer = (c: SuggestedChannel) =>
    act(async () => {
      await channelsApi.hide(c.id, true)
      setSuggested((prev) => prev.filter((x) => x.id !== c.id))
    }, 'Channel hidden', 'You can still find it by its name.')
  const leave = (c: MyChannel) => {
    if (window.confirm(`Leave ${c.name}?`)) void act(() => channelsApi.leave(c.id), 'You left the channel')
  }

  const myIds = new Set(mine.map((c) => c.id))
  const shown = mine.filter((c) => !c.hidden)
  const hidden = mine.filter((c) => c.hidden)
  const offers = suggested.filter((c) => !myIds.has(c.id))
  const joinButton = (c: DirectoryChannel) => (
    <button
      type="button"
      onClick={() => void join(c)}
      disabled={joining === c.id}
      className="min-h-9 flex-shrink-0 rounded-full bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary/20 disabled:opacity-50"
    >
      {joining === c.id ? 'Joining…' : 'Join'}
    </button>
  )

  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Exact channel name"
            aria-label="Exact channel name"
            className="h-10 w-full rounded-lg border border-border bg-surface pl-9 pr-9 text-sm focus:border-primary focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center text-text-muted hover:text-text-primary">
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          aria-label="Create a channel"
          className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-primary transition-colors hover:border-primary/40"
        >
          <Plus className="h-5 w-5" aria-hidden />
        </button>
      </div>

      {q.length >= 3 && (
        <div className="mb-3">
          {!results ? (
            <p className="px-1 py-2 text-xs text-text-muted">Searching…</p>
          ) : results.length === 0 ? (
            <p className="px-1 py-2 text-xs text-text-muted">No channel with this exact name</p>
          ) : (
            <ul className={LIST}>
              {results.map((c) => <ChannelRow key={c.id} channel={c} showOwner>{!myIds.has(c.id) && joinButton(c)}</ChannelRow>)}
            </ul>
          )}
        </div>
      )}

      <OfficialRow unread={newsUnread} />

      {shown.length + offers.length > 0 ? (
        <ul className={LIST} aria-label="Channels">
          {shown.map((c) => (
            <ChannelRow key={c.id} channel={c} when={shortWhen(c.lastMessageAt)}>
              <RowMenu name={c.name} actions={[
                { label: 'Hide', Icon: EyeOff, run: () => void hideMine(c, true) },
                ...(c.myRole === 'owner' ? [] : [{ label: 'Leave channel', Icon: LogOut, danger: true, run: () => leave(c) }]),
              ]} />
            </ChannelRow>
          ))}
          {offers.map((c) => (
            <ChannelRow key={c.id} channel={c} showOwner>
              {joinButton(c)}
              <RowMenu name={c.name} actions={[{ label: 'Hide', Icon: EyeOff, run: () => void hideOffer(c) }]} />
            </ChannelRow>
          ))}
        </ul>
      ) : hidden.length === 0 && (
        <EmptyState icon={Radio} title="No channels yet" description="Channels you join or create appear here." />
      )}

      {hidden.length > 0 && (
        <div className="mt-2">
          <button type="button" aria-expanded={showHidden} onClick={() => setShowHidden((v) => !v)} className="min-h-9 px-1 text-xs font-medium text-text-muted hover:text-text-primary">
            {showHidden ? 'Close hidden channels' : `Hidden (${hidden.length})`}
          </button>
          {showHidden && (
            <ul className={LIST}>
              {hidden.map((c) => (
                <ChannelRow key={c.id} channel={c}>
                  <button type="button" onClick={() => void hideMine(c, false)} className="min-h-9 flex-shrink-0 px-2 text-xs font-semibold text-primary hover:underline">Show</button>
                </ChannelRow>
              ))}
            </ul>
          )}
        </div>
      )}

      <CreateChannelModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => { setCreateOpen(false); reloadMine(); router.push(`/messages/channels/${id}`) }}
      />
    </div>
  )
}
