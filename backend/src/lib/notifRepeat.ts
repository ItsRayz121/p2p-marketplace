import { createHash } from 'node:crypto'
import { redis } from './redis'

/**
 * Limits how often one ongoing problem may alert admins.
 *
 * With a `repeatKey` (a problem that a job re-detects on every run): at most 5 alerts, spread out as
 * below, then silence until the problem has been quiet for 48h, after which it counts as new.
 * Without one: a backstop of 10 word-for-word identical alerts a day, for anything not keyed yet.
 */
const HOUR = 3_600_000
/** Wait after the 1st, 2nd, 3rd and 4th alert: they land at about 0h, 1h, 6h, 24h and 72h. */
export const REPEAT_GAPS_MS = [1 * HOUR, 5 * HOUR, 18 * HOUR, 48 * HOUR]
export const MAX_REPEAT_ALERTS = REPEAT_GAPS_MS.length + 1
const QUIET_RESET_SECONDS = 48 * 3600
const IDENTICAL_PER_DAY = 10

export interface RepeatState { sent: number; lastSentAt: number }

/** Pure so it can be tested: may this occurrence alert, given what was already sent? */
export function shouldSendRepeat(state: RepeatState | null, now: number): boolean {
  if (!state) return true
  const gap = REPEAT_GAPS_MS[state.sent - 1]
  return gap !== undefined && now - state.lastSentAt >= gap
}

export interface RepeatDecision { send: boolean; note?: string }

function noteFor(sent: number): string | undefined {
  if (sent === 1) return undefined
  if (sent === MAX_REPEAT_ALERTS) return `Reminder ${sent} of ${MAX_REPEAT_ALERTS}: still not fixed. This is the last reminder for this problem.`
  return `Reminder ${sent} of ${MAX_REPEAT_ALERTS}: still not fixed.`
}

/** Call when a keyed problem is confirmed fixed, so the next occurrence alerts straight away. */
export async function clearRepeat(repeatKey: string): Promise<void> {
  await redis.del(`adminnotif:repeat:${repeatKey}`).catch(() => 0)
}

export async function claimRepeatSlot(
  p: { category: string; title: string; body: string; href?: string; repeatKey?: string },
  now = Date.now(),
): Promise<RepeatDecision> {
  try {
    if (p.repeatKey) {
      const key = `adminnotif:repeat:${p.repeatKey}`
      const raw = await redis.get(key)
      const state = raw ? (JSON.parse(raw) as RepeatState) : null
      if (!shouldSendRepeat(state, now)) {
        await redis.expire(key, QUIET_RESET_SECONDS) // still happening, so it is not a new problem
        return { send: false }
      }
      const sent = (state?.sent ?? 0) + 1
      await redis.set(key, JSON.stringify({ sent, lastSentAt: now }), 'EX', QUIET_RESET_SECONDS)
      const note = noteFor(sent)
      return { send: true, ...(note ? { note } : {}) }
    }
    const hash = createHash('sha256').update([p.category, p.title, p.href ?? '', p.body].join('\n')).digest('hex').slice(0, 32)
    const key = `adminnotif:same:${hash}`
    const count = await redis.incr(key)
    if (count === 1) await redis.expire(key, 86_400)
    return { send: count <= IDENTICAL_PER_DAY }
  } catch {
    return { send: true } // Redis down: a duplicate beats a missed alert
  }
}
