import { apiRequest } from './api'

// ─── Maker gate (stage 2) ────────────────────────────────────────────────────

export interface MakerRequirement {
  key: 'kyc' | 'username' | 'telegram' | 'whatsapp' | 'approval'
  label: string
  met: boolean
}

export interface MakerStatusView {
  gateEnabled: boolean
  /** True when the user may post right now (gate off, trusted, or all requirements met). */
  eligible: boolean
  trusted: boolean
  makerStatus: 'none' | 'pending' | 'approved' | 'rejected'
  reviewNote: string | null
  whatsappNumber: string | null
  requirements: MakerRequirement[]
  canApply: boolean
  reviewFirstN: number
  contactTelegram: string
}

export const makerApi = {
  getStatus: () => apiRequest<MakerStatusView>('/maker/status'),
  saveWhatsapp: (whatsappNumber: string) =>
    apiRequest<MakerStatusView>('/maker/whatsapp', { method: 'POST', body: JSON.stringify({ whatsappNumber }) }),
  apply: () => apiRequest<MakerStatusView>('/maker/apply', { method: 'POST' }),
}

export interface MakerApplication {
  id: string
  username: string | null
  fullName: string | null
  avatarUrl?: string | null
  email: string
  kycLevel: string
  kycStatus: string
  createdAt: string
  telegramUsername: string | null
  whatsappNumber: string | null
  makerAppliedAt: string | null
  makerApprovedAt: string | null
  makerReviewNote: string | null
  isTrusted: boolean
  tradingHold: boolean
  tradeStats: { totalTrades: number; completedTrades: number; completionRate: string } | null
}

export interface PendingAdItem {
  kind: 'usdt' | 'ctm'
  id: string
  side: string
  title: string
  price: string
  minOrder: string
  maxOrder: string
  totalAmount: string
  paymentMethods: string[]
  terms: string | null
  tradeWindowMins: number | null
  createdAt: string
  maker: { id: string; username: string | null; avatarUrl?: string | null; kycLevel: string; tradeStats: { totalTrades: number; completedTrades: number } | null }
}

/** One past approve / reject decision from the ad review queue. */
export interface AdReviewHistoryItem {
  id: string
  kind: 'usdt' | 'ctm'
  targetId: string
  decision: 'approved' | 'rejected'
  reason: string | null
  decidedAt: string
  reviewer: { id: string; username: string | null } | null
  maker: { id: string; username: string | null; avatarUrl?: string | null } | null
  title: string
  price: string | null
  minOrder: string | null
  maxOrder: string | null
  totalAmount: string | null
  paymentMethods: string[]
  terms: string | null
  /** The ad's status today (null when it was deleted). */
  currentStatus: string | null
}

export interface AdReviewHistoryPage {
  items: AdReviewHistoryItem[]
  totals: { approved: number; rejected: number }
  pagination: { total: number; page: number; limit: number; pages: number }
}

export interface MakerReviewSettings {
  /** A maker's first N ads/listings wait for approval. 0 = never review by count. */
  reviewFirstN: number
  /** Also review any USDT ad whose max order exceeds this many USDT. 0 = off. */
  reviewAboveUsdt: number
  /** Telegram handle or link applicants are told to contact. */
  contactTelegram: string
}

export const adminMakerApi = {
  getSettings: () => apiRequest<MakerReviewSettings>('/admin/makers/settings'),
  saveSettings: (data: MakerReviewSettings) =>
    apiRequest<MakerReviewSettings>('/admin/makers/settings', { method: 'PUT', body: JSON.stringify(data) }),
  getApplications: (status: 'pending' | 'approved' | 'rejected' = 'pending') =>
    apiRequest<{ gateEnabled: boolean; applications: MakerApplication[] }>(`/admin/makers?status=${status}`),
  decideMaker: (id: string, data: { approve: boolean; note?: string }) =>
    apiRequest<void>(`/admin/makers/${id}/decision`, { method: 'POST', body: JSON.stringify(data) }),
  getAdReview: () => apiRequest<{ ads: PendingAdItem[]; listings: PendingAdItem[] }>('/admin/ad-review'),
  getAdReviewHistory: (params: { decision?: 'all' | 'approved' | 'rejected'; page?: number; limit?: number } = {}) => {
    const q = new URLSearchParams()
    if (params.decision) q.set('decision', params.decision)
    if (params.page) q.set('page', String(params.page))
    if (params.limit) q.set('limit', String(params.limit))
    const qs = q.toString()
    return apiRequest<AdReviewHistoryPage>(`/admin/ad-review/history${qs ? `?${qs}` : ''}`)
  },
  decideAd: (kind: 'usdt' | 'ctm', id: string, data: { approve: boolean; note?: string }) =>
    apiRequest<void>(`/admin/ad-review/${kind}/${id}/decision`, { method: 'POST', body: JSON.stringify(data) }),
}
