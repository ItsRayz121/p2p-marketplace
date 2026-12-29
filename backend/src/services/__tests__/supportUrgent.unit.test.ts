import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => {
  const kv = new Map<string, string>()
  const hash = new Map<string, string>()
  return {
    kv, hash, notif: vi.fn(), sse: vi.fn(), trade: vi.fn(), ctm: vi.fn(), gas: vi.fn(),
    redis: {
      get: async (k: string) => kv.get(k) ?? null,
      set: async (k: string, v: string, ...o: unknown[]) => {
        if (o.includes('NX') && kv.has(k)) return null
        kv.set(k, v); return 'OK'
      },
      ttl: async (k: string) => (kv.has(k) ? 900 : -2),
      del: async (k: string) => Number(kv.delete(k)),
      hset: async (_: string, f: string, v: string) => { hash.set(f, v); return 1 },
      hget: async (_: string, f: string) => hash.get(f) ?? null,
      hdel: async (_: string, f: string) => Number(hash.delete(f)),
      hexists: async (_: string, f: string) => Number(hash.has(f)),
      hgetall: async () => Object.fromEntries(hash),
    },
  }
})
vi.mock('../../lib/prisma', () => ({ db: { trade: { findFirst: m.trade }, ctmTrade: { findFirst: m.ctm }, gasFeeOrder: { findFirst: m.gas } } }))
vi.mock('../../lib/redis', () => ({ redis: m.redis }))
vi.mock('../../lib/sse', () => ({ sseEmit: m.sse }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn() } }))
vi.mock('../adminNotification.service', () => ({ createAdminNotif: m.notif }))
import { claimUrgent, getUrgentState, markUrgentSeen, runUrgentReminders, startUrgent } from '../supportUrgent.service'

const MIN = 60_000
const start = () => startUrgent({ conversationId: 'c1', userId: 'u1', name: 'Ali', reason: 'trade RC-1' }, 0)
beforeEach(() => { vi.clearAllMocks(); m.kv.clear(); m.hash.clear(); for (const f of [m.trade, m.ctm, m.gas]) f.mockResolvedValue(null) })

describe('urgent help', () => {
  it('is offered only with something live, a dispute first', async () => {
    expect(await getUrgentState('u1')).toEqual({ reason: null, status: null })
    m.gas.mockResolvedValue({ orderRef: 'GF-1' })
    expect((await getUrgentState('u1')).reason).toBe('gas order GF-1')
    m.trade.mockResolvedValue({ orderRef: 'RC-1', status: 'payment_pending' })
    m.ctm.mockResolvedValue({ displayRef: 'CTM-2', tradeRef: 'x', status: 'disputed' })
    expect((await getUrgentState('u1')).reason).toBe('disputed trade CTM-2')
  })
  it('an unpaid gas order does not count', async () => {
    await getUrgentState('u1')
    expect(JSON.stringify(m.gas.mock.calls[0]![0].where)).not.toContain('payment_pending')
  })
  it('allows one request at a time', async () => {
    expect([await claimUrgent('u1'), await claimUrgent('u1')]).toEqual([true, false])
    expect((await getUrgentState('u1')).status).toBe('alerted')
  })
  it('alerts every 2 minutes, 5 times at most, then forgets it', async () => {
    await start()
    for (let t = 1; t <= 29; t++) await runUrgentReminders(t * MIN)
    expect(m.notif).toHaveBeenCalledTimes(5)
    expect(m.notif.mock.calls.map((c) => c[0].urgent.reminder)).toEqual([false, true, true, true, true])
    await runUrgentReminders(30 * MIN)
    expect(m.hash.size).toBe(0)
  })
  it('stops once an admin opens the chat, and tells the person once', async () => {
    await claimUrgent('u1'); await start()
    await markUrgentSeen('c1'); await markUrgentSeen('c1')
    expect(await runUrgentReminders(5 * MIN)).toBe(0)
    expect(m.notif).toHaveBeenCalledTimes(1)
    expect(m.sse).toHaveBeenCalledTimes(1)
    expect((await getUrgentState('u1')).status).toBe('seen')
  })
})
