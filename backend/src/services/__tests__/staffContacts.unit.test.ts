import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  otp: null as null | { id: string; userId: string },
  claim: 1,
  staff: { id: 'a1', role: 'admin', username: 'boss', isBanned: false, isSuspended: false } as Record<string, unknown> | null,
  owner: null as null | { id: string },
  extra: null as null | Record<string, unknown>,
  established: true,
  freed: vi.fn(), created: vi.fn(), updated: vi.fn(), sessions: vi.fn(), notif: vi.fn(),
}))
vi.mock('../../lib/prisma', () => ({
  db: {
    otpCode: { findFirst: async () => m.otp, updateMany: async () => ({ count: m.claim }) },
    user: {
      findUnique: async (q: { where: { telegramId?: bigint } }) => (q.where.telegramId !== undefined ? m.owner : m.staff),
      update: m.updated,
    },
    staffTelegram: { findUnique: async () => m.extra, count: async () => 0, create: m.created, deleteMany: async (q: unknown) => { m.freed(q); return { count: 1 } } },
    session: { updateMany: m.sessions },
    auditLog: { create: async () => ({}) },
  },
}))
vi.mock('../../lib/env', () => ({ env: {} }))
vi.mock('../../lib/hash', () => ({ hashToken: (t: string) => t }))
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn() } }))
vi.mock('../email.service', () => ({ sendOtpEmail: vi.fn() }))
vi.mock('../auth.service', () => ({ SYNTHETIC_EMAIL_DOMAIN: 'x.invalid' }))
vi.mock('../accountLink.service', () => ({ isEstablishedAccount: async () => m.established }))
vi.mock('../adminNotification.service', () => ({ createAdminNotif: m.notif }))

import { findStaffByTelegram, isExtraStaffTelegram, linkStaffTelegram, removeStaffTelegram } from '../staffContacts.service'

beforeEach(() => {
  m.otp = { id: 'o1', userId: 'a1' }; m.claim = 1; m.owner = null; m.extra = null; m.established = true
  m.staff = { id: 'a1', role: 'admin', username: 'boss', isBanned: false, isSuspended: false }
  for (const f of [m.freed, m.created, m.updated, m.sessions, m.notif]) f.mockReset()
  m.updated.mockResolvedValue({}); m.created.mockResolvedValue({}); m.sessions.mockResolvedValue({}); m.notif.mockResolvedValue(undefined)
})

describe('extra Telegram accounts', () => {
  it('links one and tells the admins', async () => {
    expect(await linkStaffTelegram('t', 9n, 'second')).toBe('linked')
    expect(m.created).toHaveBeenCalledWith({ data: { userId: 'a1', telegramId: 9n, username: 'second' } })
    expect(m.notif).toHaveBeenCalledOnce()
  })
  it('leaves other tokens to the normal link flow', async () => {
    m.otp = null
    expect(await linkStaffTelegram('t', 9n)).toBe('not_mine')
  })
  it('refuses a used link, a former staff member and a banned one', async () => {
    m.claim = 0
    expect(await linkStaffTelegram('t', 9n)).toBe('refused')
    m.claim = 1; m.staff = { ...m.staff, role: 'user' }
    expect(await linkStaffTelegram('t', 9n)).toBe('refused')
    m.staff = { ...m.staff, role: 'admin', isBanned: true }
    expect(await linkStaffTelegram('t', 9n)).toBe('refused')
    expect(m.created).not.toHaveBeenCalled()
  })
  it('refuses a Telegram that opens a real account, but frees an empty one', async () => {
    m.owner = { id: 'u2' }
    expect(await linkStaffTelegram('t', 9n)).toBe('in_use')
    m.established = false
    expect(await linkStaffTelegram('t', 9n)).toBe('linked')
    expect(m.updated).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u2' } }))
  })
  it('stops working the moment the person is no longer staff', async () => {
    m.extra = { user: { id: 'a1', role: 'admin', username: 'boss', isBanned: false, isSuspended: false } }
    expect(await findStaffByTelegram(9n)).toMatchObject({ id: 'a1' })
    m.extra = { user: { id: 'a1', role: 'user', username: 'boss', isBanned: false, isSuspended: false } }
    expect(await findStaffByTelegram(9n)).toBeNull()
  })
  it('stops working when the account was closed or merged away', async () => {
    m.extra = { user: { id: 'a1', role: 'admin', username: 'boss', isBanned: false, isSuspended: false, mergedIntoId: 'a2' } }
    expect(await findStaffByTelegram(9n)).toBeNull()
    m.extra = { user: { id: 'a1', role: 'admin', username: 'boss', isBanned: false, isSuspended: false, identityErasedAt: new Date() } }
    expect(await findStaffByTelegram(9n)).toBeNull()
  })
  it('frees the Telegram of someone who left the staff', async () => {
    m.extra = { id: 'x1', user: { role: 'admin' } }
    expect(await isExtraStaffTelegram(9n)).toBe(true)
    expect(m.freed).not.toHaveBeenCalled()
    m.extra = { id: 'x1', user: { role: 'user' } }
    expect(await isExtraStaffTelegram(9n)).toBe(false)
    expect(m.freed).toHaveBeenCalledWith({ where: { id: 'x1' } })
  })
  it('signs out every device when one is removed', async () => {
    await removeStaffTelegram('a1', 'x')
    expect(m.sessions).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'a1', revokedAt: null } }))
  })
})
