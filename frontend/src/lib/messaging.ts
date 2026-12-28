// Client for the persistent counterparty messaging inbox (Phase 4).
// Gated by messaging_inbox_enabled on the backend; getSummary().enabled tells the
// UI whether to reveal the feature.

import { apiRequest } from '@/lib/api'

export interface ChatUser {
  id: string
  username: string | null
  /** Open dispute against this user, or on a trading hold. */
  disputed?: boolean
  fullName: string | null
  avatarUrl: string | null
  badge?: string | null
  equippedBadge?: string | null
  equippedCosmetics?: Record<string, string> | null
  lastSeenAt?: string | null
}

export interface InboxItem {
  threadId: string
  other: ChatUser
  lastMessageAt: string
  lastMessagePreview: string | null
  /** Delivery/read status of the last message, only when the viewer sent it. */
  lastMessageStatus: 'sent' | 'delivered' | 'read' | null
  unread: boolean
  activeTrades: number
  /** Trades between the two of you that are in dispute right now. */
  disputedTrades?: number
  totalTrades: number
}

export interface InboxSummary {
  enabled: boolean
  unreadThreads: number
  activeTrades: number
  /** An unread post in RupChain Official (top of the Channels tab). */
  officialUnread?: boolean
  /** Newest important official post the user has not opened yet; shown at the top of Messages. */
  officialImportant?: { id: string; title: string } | null
  /** Admin kill-switch for voice messages (`voice_messages_enabled`); absent on older backends = on. */
  voiceEnabled?: boolean
}

export interface SharedAdPreview {
  market: 'usdt' | 'ctm'
  id: string
  /** True when the referenced listing no longer exists (deleted since shared). */
  deleted: boolean
  side?: 'buy' | 'sell'
  status?: string
  symbol?: string
  name?: string
  logoUrl?: string | null
  /** USDT ad network (BEP20, Aptos, …) — absent for CTM tokens. */
  network?: string | null
  /** PKR price. */
  price?: string
  /** Channels only: the price just before this post's update, so the card can show old → new. */
  prevPrice?: string
}

/** A one-tap-shared gas chain rendered inline in a chat/channel bubble. */
export interface SharedGasPreview {
  slug: string
  /** True when the chain no longer exists, or has since been hidden/archived. */
  deleted: boolean
  name?: string
  symbol?: string
  logoUrl?: string | null
  networkLabel?: string
}

export interface ThreadMessage {
  id: string
  senderId: string
  body: string
  attachmentUrl: string | null
  /** Set when the author retracted the message — render a tombstone. */
  deletedAt?: string | null
  isSystem: boolean
  createdAt: string
  /** Delivery/read tick state — only set for messages the viewer themselves sent. */
  status?: 'sent' | 'delivered' | 'read' | null
  /** Echoes the sender's clientId (see messagingApi.postMessage) — lets a pending
   *  bubble reconcile against this message arriving via a concurrent poll before
   *  the original send's own response comes back. Null for folded trade-room lines. */
  clientId?: string | null
  /** One-tap "share my listing" — the sender's OWN listing, resolved to its
   *  current live state server-side. Null for an ordinary message. */
  sharedAd?: SharedAdPreview | null
  /** One-tap "share gas fees" — resolved to the chain's current live state
   *  server-side. Null for an ordinary message. */
  sharedGas?: SharedGasPreview | null
  /** Quote-reply: id of the message this answers, and a short preview of it (`deleted` if gone). */
  replyToId?: string | null
  replyTo?: { id: string; senderId: string; preview: string; hasImage: boolean; deleted: boolean } | null
  /** Emoji reactions grouped by emoji; `mine` = the viewer reacted with it. */
  reactions?: MessageReaction[]
}

export interface MessageReaction { emoji: string; count: number; mine: boolean }

export interface TradeEpisode {
  id: string
  market: 'usdt' | 'ctm'
  tradeId: string
  tradeRef: string
  outcome: 'active' | 'completed' | 'cancelled' | 'expired' | 'disputed' | 'dispute_resolved'
  fiatAmount: string | null
  startedAt: string
  endedAt: string | null
  /** Live trade status — present only for ACTIVE episodes (drives the thread progress bar). */
  status?: string | null
  /** The coins are sent before the money. Only set for ACTIVE episodes. */
  takerFirst?: boolean
  /** Whether the viewer already rated this (completed) trade — hides the rate prompt. */
  ratedByMe?: boolean
}

/**
 * The trade rooms' own step names, by live status. In a taker-first trade the coins move before the money, so
 * the same status means a different step.
 */
const STEPS: Record<TradeEpisode['market'], { status: string[]; classic: string[]; takerFirst: string[] }> = {
  usdt: {
    status: ['payment_pending', 'payment_uploaded', 'payment_confirmed', 'crypto_sent', 'crypto_released'],
    classic: ['Order Created', 'Proof Uploaded', 'Payment Confirmed', 'Crypto Sent', 'Trade Complete'],
    takerFirst: ['Order Created', 'Crypto Sent', 'Crypto Received', 'Payment Sent', 'Trade Complete'],
  },
  ctm: {
    status: ['awaiting_payment', 'payment_uploaded', 'payment_confirmed', 'seller_transferring', 'proof_submitted', 'completed'],
    classic: ['Trade Started', 'Payment Sent', 'Payment Confirmed', 'Tokens Sent', 'Tokens Received', 'Completed'],
    takerFirst: ['Trade Started', 'Tokens Sent', 'Tokens Received', 'Payment Sent', 'Payment Confirmed', 'Completed'],
  },
}

/** Progress of an active episode → { index, total, label } (or null if unknown), the same as its trade room shows. */
export function episodeProgress(ep: TradeEpisode): { index: number; total: number; label: string } | null {
  if (ep.outcome !== 'active' || !ep.status) return null
  const steps = STEPS[ep.market]
  const i = steps.status.indexOf(ep.status === 'buyer_confirming' ? 'proof_submitted' : ep.status)
  if (i < 0) return null
  return { index: i + 1, total: steps.status.length, label: (ep.takerFirst ? steps.takerFirst : steps.classic)[i]! }
}

export interface ThreadStats {
  completed: number
  cancelled: number
  expired: number
  disputed: number
  active: number
  total: number
}

export interface ThreadView {
  threadId: string
  other: ChatUser
  stats: ThreadStats
  episodes: TradeEpisode[]
  messages: ThreadMessage[]
  /** True if the viewer has blocked the other participant. */
  blockedByMe: boolean
  /** True if the other participant has blocked the viewer. */
  blockedMe: boolean
}

export const messagingApi = {
  getSummary: () => apiRequest<InboxSummary>('/messages/summary'),
  getInbox: () => apiRequest<InboxItem[]>('/messages'),
  /** `markRead: false` skips marking the counterparty's messages read — used for
   *  a background poll while the tab isn't actually visible to the user. */
  getThread: (threadId: string, opts?: { markRead?: boolean }) =>
    apiRequest<ThreadView>(`/messages/${threadId}${opts?.markRead === false ? '?markRead=0' : ''}`),
  /** `clientId` makes a retried send idempotent — reuse the same id across retries
   *  of the same message so a lost-response retry can't create a duplicate.
   *  `sharedAd` one-tap-shares the sender's own listing (see ShareAdPicker).
   *  `sharedGasChainSlug` one-tap-shares a gas chain (see GasSharePicker). */
  postMessage: (threadId: string, body: string, attachmentUrl?: string, clientId?: string, sharedAd?: { market: 'usdt' | 'ctm'; id: string }, sharedGasChainSlug?: string, replyToId?: string) =>
    apiRequest<ThreadMessage>(`/messages/${threadId}`, {
      method: 'POST',
      body: JSON.stringify({
        body,
        ...(attachmentUrl ? { attachmentUrl } : {}),
        ...(clientId ? { clientId } : {}),
        ...(sharedAd ? { sharedAdMarket: sharedAd.market, sharedAdId: sharedAd.id } : {}),
        ...(sharedGasChainSlug ? { sharedGasChainSlug } : {}),
        ...(replyToId ? { replyToId } : {}),
      }),
    }),
  /** Set / toggle (same emoji again) / clear (null) your reaction on a message. */
  reactMessage: (threadId: string, messageId: string, emoji: string | null) =>
    apiRequest<{ reactions: MessageReaction[] }>(`/messages/${threadId}/${messageId}/react`, { method: 'POST', body: JSON.stringify({ emoji }) }),
  deleteMessage: (threadId: string, messageId: string) =>
    apiRequest<unknown>(`/messages/${threadId}/${messageId}/delete`, { method: 'POST' }),
  /** Find people by username to start a new conversation (no shared trade needed). */
  search: (q: string) => apiRequest<ChatUser[]>(`/messages/search?q=${encodeURIComponent(q)}`),
  /** Get-or-create a thread with a user by username; returns its threadId. */
  start: (username: string) =>
    apiRequest<{ threadId: string }>('/messages/start', { method: 'POST', body: JSON.stringify({ username }) }),
  /** Get-or-create the viewer's own "My Notes" private-notes thread. */
  self: () => apiRequest<{ threadId: string }>('/messages/self', { method: 'POST' }),
  block: (threadId: string) => apiRequest<{ blocked: boolean }>(`/messages/${threadId}/block`, { method: 'POST' }),
  unblock: (threadId: string) => apiRequest<{ blocked: boolean }>(`/messages/${threadId}/unblock`, { method: 'POST' }),
  report: (threadId: string, reason: string) =>
    apiRequest<{ filed: boolean }>(`/messages/${threadId}/report`, { method: 'POST', body: JSON.stringify({ reason }) }),
}

/** Deep link to a trade room from an episode. */
export function episodeTradeHref(ep: TradeEpisode): string {
  return ep.market === 'ctm' ? `/ctm/trade/${ep.tradeRef}` : `/trade/${ep.tradeId}`
}

export const OUTCOME_LABEL: Record<TradeEpisode['outcome'], string> = {
  active: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  expired: 'Expired',
  disputed: 'Disputed',
  dispute_resolved: 'Resolved',
}
