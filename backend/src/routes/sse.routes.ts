import type { FastifyInstance } from 'fastify'
import { randomBytes } from 'node:crypto'
import { verifyAccessToken } from '../lib/jwt'
import { db } from '../lib/prisma'
import { redis } from '../lib/redis'
import { AppError } from '../lib/errors'
import { sseRegister, sseUnregister } from '../lib/sse'
import { authenticate } from '../middleware/auth.middleware'

const SSE_TICKET_TTL_SECONDS = 60

export async function sseRoutes(app: FastifyInstance) {
  /**
   * POST /api/v1/sse/ticket
   *
   * Mint a single-use, 60-second ticket for opening the SSE stream. The browser
   * then connects with ?ticket=<t> instead of putting the long-lived JWT in the
   * URL (which leaks into proxy/CDN/server logs, history, Referer). Requires a
   * normal authenticated request (Authorization header), so the ticket is bound
   * to the caller's user id.
   */
  app.post(
    '/sse/ticket',
    // Keyed per-user (see the global keyGenerator). A single user legitimately
    // mints several tickets a minute — one per open tab, plus a fresh one on every
    // reconnect after the long-lived stream is cut (mobile networks / proxy idle
    // timeouts drop SSE often). Too tight a cap here turns a transient drop into a
    // self-sustaining reconnect loop, so keep real headroom.
    { preHandler: [authenticate], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const userId = req.user!.id
      const ticket = randomBytes(24).toString('hex')
      await redis.set(`sse:ticket:${ticket}`, userId, 'EX', SSE_TICKET_TTL_SECONDS)
      return reply.send({ success: true, data: { ticket, expiresIn: SSE_TICKET_TTL_SECONDS } })
    },
  )

  /**
   * GET /api/v1/sse?token=<accessToken>
   *
   * Long-lived SSE stream for the authenticated user.
   * Token passed as query param because EventSource does not support headers.
   * Events are JSON-encoded and pushed by sseEmit() from any service.
   *
   * Frame format:
   *   data: {"type":"notification","payload":{...}}\n\n
   *   data: {"type":"trade_update","payload":{...}}\n\n
   *   data: {"type":"ping"}\n\n         (every 15 s keepalive)
   */
  // Keyed by IP, not user: EventSource cannot send an Authorization header (the
  // ticket exists for exactly this reason), so the global keyGenerator falls back
  // to IP here. Each open tab holds its own EventSource and reopens on every
  // network drop, so 10/min was easily exhausted by a multi-tab user (or several
  // testers behind one CGNAT IP) and the resulting churn kept the connection
  // broken. Connection rate is already gated per-user by /sse/ticket above; this
  // is just a coarse backstop, so 60/min gives real headroom.
  app.get('/sse', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { token, ticket } = req.query as { token?: string; ticket?: string }

    // Preferred path: single-use ticket (no JWT in the URL). GET and DEL run in one
    // MULTI so two concurrent requests can't both redeem the same ticket (a separate
    // GET then DEL let both read it before either deleted it). MULTI, not GETDEL,
    // so it also works on Redis < 6.2.
    let resolvedUserId: string | null = null
    if (ticket) {
      const key = `sse:ticket:${ticket}`
      const res = await redis.multi().get(key).del(key).exec()
      const [getErr, uid] = res?.[0] ?? []
      const [, deleted] = res?.[1] ?? []
      if (!getErr && typeof uid === 'string' && deleted === 1) resolvedUserId = uid
    } else if (token) {
      // Legacy fallback: JWT in querystring (kept for transition; frontend now
      // uses tickets). Remove once all clients have updated.
      const payload = verifyAccessToken(token)
      if (payload) resolvedUserId = payload.userId
    }

    if (!resolvedUserId) throw new AppError('UNAUTHORIZED', 'Authentication required', 401)

    const user = await db.user.findUnique({
      where: { id: resolvedUserId },
      select: { id: true, isBanned: true, isSuspended: true },
    })
    if (!user) throw new AppError('UNAUTHORIZED', 'User not found', 401)
    if (user.isBanned) throw new AppError('ACCOUNT_BANNED', 'Account banned', 403)
    if (user.isSuspended) throw new AppError('ACCOUNT_SUSPENDED', 'Account suspended', 403)

    const userId = user.id
    const raw = reply.raw

    // We write the stream straight to the raw response, so Fastify never sends this
    // reply. Headers that plugins queued on the reply (@fastify/cors sets
    // Access-Control-Allow-Origin / -Credentials this way) would otherwise be lost,
    // and the browser rejects the cross-origin EventSource (rupchain.com ->
    // api.rupchain.com): it failed and reconnected forever. Copy them over, then
    // hijack so Fastify doesn't try to finish the reply itself.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) raw.setHeader(name, value as string | number | readonly string[])
    }
    reply.hijack()

    // The client may have hung up while we awaited Redis and the user lookup. Its
    // 'close' already fired, so listeners added below would never run: the ping
    // timer and the registry entry would leak for the life of the process.
    if (req.socket.destroyed || raw.destroyed) {
      raw.end()
      return
    }

    raw.setHeader('Content-Type', 'text/event-stream')
    // no-transform stops Cloudflare from buffering/compressing the stream, which
    // would hold events back until its buffer fills.
    raw.setHeader('Cache-Control', 'no-cache, no-transform')
    raw.setHeader('Connection', 'keep-alive')
    raw.setHeader('X-Accel-Buffering', 'no')
    raw.flushHeaders()

    const clientId = sseRegister(userId, raw)

    // Send a body immediately. Production logs showed every stream dying at ~25 s
    // (the first keepalive) with zero bytes ever delivered: a proxy in front
    // treats a stream that has sent only headers as stalled. The immediate ping
    // also resets the client's reconnect back-off (see useSSE).
    raw.write('retry: 5000\n\ndata: {"type":"ping"}\n\n')

    // Keepalive ping — frequent enough to stay under proxy idle limits.
    const ping = setInterval(() => {
      try {
        raw.write('data: {"type":"ping"}\n\n')
      } catch {
        clearInterval(ping)
      }
    }, 15_000)

    req.socket.on('close', () => {
      clearInterval(ping)
      sseUnregister(clientId)
    })

    req.socket.on('error', () => {
      clearInterval(ping)
      sseUnregister(clientId)
    })

    // Fastify must not finalize the reply — we own the socket now
    await new Promise<void>((resolve) => {
      raw.on('close', resolve)
      raw.on('error', resolve)
    })
  })
}
