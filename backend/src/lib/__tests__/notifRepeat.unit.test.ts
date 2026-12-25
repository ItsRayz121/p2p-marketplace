import { describe, it, expect, vi, beforeEach } from 'vitest'

const store = new Map<string, string>()
const redis = {
  get: vi.fn(async (k: string) => store.get(k) ?? null),
  set: vi.fn(async (k: string, v: string) => { store.set(k, v); return 'OK' }),
  incr: vi.fn(async (k: string) => { const n = Number(store.get(k) ?? 0) + 1; store.set(k, String(n)); return n }),
  expire: vi.fn(async () => 1),
  del: vi.fn(async (k: string) => { store.delete(k); return 1 }),
}
vi.mock('../redis', () => ({ redis }))
const { claimRepeatSlot, clearRepeat, MAX_REPEAT_ALERTS } = await import('../notifRepeat')

const base = { category: 'WITHDRAWAL', title: 'Send failed', body: 'x' }
beforeEach(() => { store.clear(); vi.clearAllMocks() })

describe('claimRepeatSlot', () => {
  it('a job failing every 2 minutes for a week alerts 5 times, spread over 3 days', async () => {
    const sentAtHours: number[] = []
    for (let min = 0; min < 7 * 24 * 60; min += 2) {
      const r = await claimRepeatSlot({ ...base, body: `error ${min}`, repeatKey: 'wd:1' }, min * 60_000)
      if (r.send) sentAtHours.push(min / 60)
    }
    expect(sentAtHours).toEqual([0, 1, 6, 24, 72])
    expect(sentAtHours).toHaveLength(MAX_REPEAT_ALERTS)
  })

  it('keeps separate problems separate, and alerts again once cleared', async () => {
    expect((await claimRepeatSlot({ ...base, repeatKey: 'a' }, 0)).send).toBe(true)
    expect((await claimRepeatSlot({ ...base, repeatKey: 'b' }, 0)).send).toBe(true)
    expect((await claimRepeatSlot({ ...base, repeatKey: 'a' }, 1)).send).toBe(false)
    await clearRepeat('a')
    expect((await claimRepeatSlot({ ...base, repeatKey: 'a' }, 2)).send).toBe(true)
  })

  it('without a key, only stops the 11th identical alert of the day', async () => {
    const out: boolean[] = []
    for (let i = 0; i < 12; i++) out.push((await claimRepeatSlot(base)).send)
    expect(out.filter(Boolean)).toHaveLength(10)
    expect((await claimRepeatSlot({ ...base, body: 'different' })).send).toBe(true)
  })

  it('still alerts when Redis is down', async () => {
    redis.get.mockRejectedValueOnce(new Error('down'))
    expect((await claimRepeatSlot({ ...base, repeatKey: 'a' })).send).toBe(true)
  })
})
