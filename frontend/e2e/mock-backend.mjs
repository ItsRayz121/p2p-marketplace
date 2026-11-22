// Synthetic backend for CI: serves ONLY fake, deterministic data on 127.0.0.1 so that server-rendered pages
// (which fetch from BACKEND_ORIGIN_URL at build and revalidate time) have content to render.
// It is not a copy of any real service; it has no credentials, makes no outbound calls and rejects all writes.
//
//   PORT=4010 node mock-backend.mjs
import http from 'node:http'

const NOW = () => new Date().toISOString()
const base = { logoUrl: null, buyPricePkr: 280, sellPricePkr: 284, changePercent24h: 1.5, sparkline: [283, 283.5, 284, 284.5], lowData: false, dataSource: 'completed_trades', totalVolumePkr: '9234567', totalTrades: 38 }
const rows = () => [
  { ...base, kind: 'usdt', slug: 'usdt', symbol: 'USDT', name: 'Tether USD', lastPricePkr: 284.5, lastPriceUsdt: 1, totalVolumePkr: null, totalTrades: null, lastTradedAt: NOW() },
  { ...base, kind: 'ctm', slug: 'aaa', symbol: 'AAA', name: 'Alpha Token', lastPricePkr: 142, lastPriceUsdt: 0.5, changePercent24h: -2, lastTradedAt: NOW() },
  { ...base, kind: 'gas', slug: 'trx', symbol: 'TRX', name: 'Tron', lastPricePkr: 70, lastPriceUsdt: 0.25, buyPricePkr: null, sellPricePkr: null, changePercent24h: null, dataSource: 'live_market', totalVolumePkr: null, totalTrades: null, lastTradedAt: null },
]
const seller = (i) => ({ id: `s${i}`, username: `trader${i}`, fullName: `Trader ${i}`, avatarUrl: null, badge: 'active', lastSeenAt: null, isMerchant: false, merchantId: null, merchantName: null, tradeStats: { completionRate: '0.95', totalTrades: 20, completedTrades: 19, avgRating: '4.5', avgResponseMinutes: 5, avgReleaseMinutes: 5, totalVolumePKR: null } })
const ads = () => Array.from({ length: 4 }, (_, k) => ({ id: `ad${k + 1}`, side: 'sell', coin: 'USDT', network: 'BEP20', priceType: 'fixed', price: String(280 + k), floatOffset: '0', availableAmount: '500', minOrder: '10', maxOrder: '1000', paymentMethods: ['JazzCash'], tradeWindow: 15, terms: '', status: 'active', createdAt: '2026-01-01T00:00:00Z', seller: seller(k + 1) }))

const server = http.createServer((req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { success: false, error: 'read-only mock' })
  const url = req.url || ''
  if (url.startsWith('/health')) return send(200, { status: 'ok' })
  if (url.startsWith('/api/v1/markets/overview')) return send(200, { success: true, data: { rows: rows(), usdtPkrRate: 284, updatedAt: NOW() } })
  if (url.startsWith('/api/v1/markets/reference')) return send(200, { success: true, data: { items: [], source: 'mock', generatedAt: NOW() } })
  if (url.startsWith('/api/v1/marketplace/top-ads')) return send(200, { success: true, data: { buys: [], sells: [], usdt: ads() } })
  send(404, { success: false, error: 'not mocked' })
})
const port = Number(process.env.PORT || 4010)
server.listen(port, '127.0.0.1', () => console.log(`mock backend listening on 127.0.0.1:${port}`))
