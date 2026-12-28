import type { ErrorEvent } from '@sentry/node'
import { env } from './env'
import { logger } from './logger'

// Error monitoring (Sentry). Off, and the SDK never loaded, until SENTRY_DSN is set.
//
// This app handles wallets, payments and ID documents, so nothing is sent by default:
// cleanEvent() copies an approved list of fields and scrubs the text. Requests, users,
// headers, bodies, breadcrumbs and variables never leave the server.

type Sdk = typeof import('@sentry/node')
let sdk: Sdk | null = null

const SAME_ERROR_MS = 30 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
// The free plan includes 5,000 errors a month; 100 a day stays well below it.
export const MAX_PER_DAY = 100

/** Remove anything that could identify a person or open a wallet from an error message. */
export function scrubText(input: string): string {
  let s = input.slice(0, 5000)
  // Prisma prints the whole query, customer values included, between its first and last lines.
  if (/^\s*Invalid `/.test(s)) {
    const lines = s.split('\n').map((l) => l.trim()).filter(Boolean)
    s = lines.length > 1 ? `${lines[0]} ${lines[lines.length - 1]}` : (lines[0] ?? '')
  }
  return s
    .replace(/\b(https?|wss?):\/\/(?:[^\s/@]*@)?([^\s/?#"'`)]+)[^\s"'`)]*/gi, '$1://$2')
    .replace(/\b(?!https?:|wss?:)[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [secret]')
    .replace(/((?:password|passphrase|secret|token|api[-_]?key|private[-_]?key|mnemonic|seed|authorization|cookie)["']?\s*[=:]\s*)(?!Bearer \[)("[^"]*"|'[^']*'|\S+)/gi, '$1[secret]')
    .replace(/[^\s@"'`<>(),;:=]+@[^\s@"'`<>(),;:=]+\.[a-z]{2,}/gi, '[email]')
    .replace(/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, '[token]')
    .replace(/\b(?:0x)?[0-9a-f]{40,}\b/gi, '[hex]')
    .replace(/\b(?:[a-z]{3,8}\s+){11,}[a-z]{3,8}\b/g, '[words]')
    .replace(/[A-Za-z0-9+/_]{30,}={0,2}/g, '[token]')
    .replace(/\+?\d(?:[\s-]?\d){8,}/g, '[number]')
    .slice(0, 1000)
}

/** Build the event that is sent from approved fields only. */
export function cleanEvent(event: ErrorEvent): ErrorEvent {
  const out: ErrorEvent = { type: undefined }
  if (event.event_id) out.event_id = event.event_id
  if (event.timestamp) out.timestamp = event.timestamp
  if (event.platform) out.platform = event.platform
  if (event.level) out.level = event.level
  if (event.environment) out.environment = event.environment
  if (event.release) out.release = event.release
  if (event.tags) out.tags = event.tags
  if (event.message) out.message = scrubText(event.message)
  if (event.exception?.values) {
    out.exception = {
      values: event.exception.values.map((v) => ({
        ...(v.type ? { type: v.type } : {}),
        value: scrubText(v.value ?? ''),
        ...(v.mechanism ? { mechanism: { type: v.mechanism.type, handled: v.mechanism.handled ?? true } } : {}),
        ...(v.stacktrace?.frames
          ? { stacktrace: { frames: v.stacktrace.frames.map(({ vars: _vars, ...frame }) => frame) } }
          : {}),
      })),
    }
  }
  return out
}

/** Same error at most once per 30 minutes, and a hard daily total. */
export function createThrottle(maxPerDay = MAX_PER_DAY): (key: string, now: number) => boolean {
  const lastSent = new Map<string, number>()
  let dayStart = 0
  let sent = 0
  return (key, now) => {
    if (now - dayStart >= DAY_MS) {
      dayStart = now
      sent = 0
      lastSent.clear() // also bounds the map: at most maxPerDay keys
    }
    const last = lastSent.get(key)
    if (sent >= maxPerDay || (last !== undefined && now - last < SAME_ERROR_MS)) return false
    lastSent.set(key, now)
    sent++
    return true
  }
}

function eventKey(event: ErrorEvent): string {
  const top = event.exception?.values?.at(-1)
  return `${String(event.tags?.area ?? '')}|${top?.type ?? ''}|${(top?.value ?? event.message ?? '').replace(/\d+/g, '#').slice(0, 200)}`
}

/** Never throws: monitoring must not stop the server from starting. */
export async function initErrorReporting(): Promise<void> {
  if (!env.SENTRY_DSN || sdk) return
  try {
    const loaded = await import('@sentry/node')
    const allow = createThrottle()
    loaded.init({
      dsn: env.SENTRY_DSN,
      environment: env.NODE_ENV,
      ...(process.env.RAILWAY_GIT_COMMIT_SHA ? { release: process.env.RAILWAY_GIT_COMMIT_SHA } : {}),
      // The defaults also hook HTTP calls and the console. Only these are wanted.
      defaultIntegrations: false,
      integrations: [
        loaded.linkedErrorsIntegration(),
        loaded.contextLinesIntegration(),
        loaded.onUncaughtExceptionIntegration(),
        // 'strict' keeps Node's own behaviour (exit, then Railway restarts the server).
        // Sentry's default would swallow the crash and leave the process running.
        loaded.onUnhandledRejectionIntegration({ mode: 'strict' }),
      ],
      maxBreadcrumbs: 0,
      sendClientReports: false,
      beforeSend: (event) => {
        const clean = cleanEvent(event)
        return allow(eventKey(clean), Date.now()) ? clean : null
      },
    })
    sdk = loaded
    logger.info('Error monitoring (Sentry) enabled')
  } catch (err) {
    logger.error({ err }, 'Error monitoring could not start — continuing without it')
  }
}

/** Report a server fault. `area` is a route pattern or job name, never an ID or user value. */
export function reportError(err: unknown, area: string): void {
  try {
    sdk?.captureException(err, { tags: { area } })
  } catch { /* monitoring must never break the caller */ }
}

/** Wait briefly for queued reports before the process exits. */
export async function flushErrorReporting(timeoutMs = 2000): Promise<void> {
  try {
    await sdk?.flush(timeoutMs)
  } catch { /* best effort */ }
}
