import { describe, it, expect, vi, afterAll } from 'vitest'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

// The SSE stream is written to the raw response, so headers that @fastify/cors queues
// on the reply were never sent: the browser rejected the cross-origin EventSource
// (rupchain.com -> api.rupchain.com) and it reconnected forever. These tests run the
// real route behind the real CORS plugin over a real socket.

const m = vi.hoisted(() => ({
  tickets: new Map<string, string>(),
  findUnique: vi.fn(async () => ({ id: 'u1', isBanned: false, isSuspended: false })),
}))

vi.mock('../../lib/redis', () => ({
  redis: {
    set: async (k: string, v: string) => { m.tickets.set(k, v); return 'OK' },
    get: async (k: string) => m.tickets.get(k) ?? null,
    del: async (k: string) => (m.tickets.delete(k) ? 1 : 0),
    multi: () => {
      const ops: Array<() => [null, unknown]> = []
      const chain = {
        get: (k: string) => { ops.push(() => [null, m.tickets.get(k) ?? null]); return chain },
        del: (k: string) => { ops.push(() => [null, m.tickets.delete(k) ? 1 : 0]); return chain },
        exec: async () => ops.map((op) => op()),
      }
      return chain
    },
  },
}))
vi.mock('../../lib/prisma', () => ({ db: { user: { findUnique: m.findUnique } } }))
vi.mock('../../lib/jwt', () => ({ verifyAccessToken: () => null }))
vi.mock('../../lib/sse', () => ({ sseRegister: () => 'c1', sseUnregister: () => {} }))
vi.mock('../../middleware/auth.middleware', () => ({
  authenticate: async (req: { user?: { id: string } }) => { req.user = { id: 'u1' } },
}))

import { sseRoutes } from '../sse.routes'
import { AppError } from '../../lib/errors'

const ORIGIN = 'https://site.test'
const app = Fastify()
app.setErrorHandler((err, _req, reply) => {
  if (err instanceof AppError) return reply.code(err.statusCode).send({ success: false, error: { code: err.code } })
  return reply.code(500).send({ success: false })
})
await app.register(cors, { origin: [ORIGIN], credentials: true })
await app.register(sseRoutes, { prefix: '/api/v1' })
await app.listen({ port: 0, host: '127.0.0.1' })
const port = (app.server.address() as AddressInfo).port
afterAll(async () => { await app.close() })

/** Opens the stream, resolves with status, headers and the first chunk, then hangs up. */
function openStream(ticket: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; first: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: `/api/v1/sse?ticket=${ticket}`, headers: { Origin: ORIGIN } }, (res) => {
      res.once('data', (chunk: Buffer) => {
        resolve({ status: res.statusCode ?? 0, headers: res.headers, first: chunk.toString() })
        req.destroy()
      })
      if (res.statusCode !== 200) { let b = ''; res.on('data', (c) => { b += c }); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, first: b })) }
    })
    req.on('error', (e) => { if ((e as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(e) })
  })
}

async function mintTicket(): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/v1/sse/ticket' })
  return (res.json() as { data: { ticket: string } }).data.ticket
}

describe('GET /sse', () => {
  it('sends the CORS headers the browser needs for a credentialed cross-origin EventSource', async () => {
    const r = await openStream(await mintTicket())
    expect(r.status).toBe(200)
    expect(r.headers['access-control-allow-origin']).toBe(ORIGIN)
    expect(r.headers['access-control-allow-credentials']).toBe('true')
    expect(r.headers['content-type']).toBe('text/event-stream')
    expect(r.first).toContain('"type":"ping"')
  })

  it('redeems a ticket only once', async () => {
    const ticket = await mintTicket()
    expect((await openStream(ticket)).status).toBe(200)
    expect((await openStream(ticket)).status).toBe(401)
  })
})
