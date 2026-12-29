// Browser smoke + accessibility gate, run by CI against a production build served with `next start`.
//
//   BASE_URL=http://localhost:3000 node smoke.mjs        (needs @playwright/test and @axe-core/playwright)
//
// The API is ALWAYS mocked: every request whose path contains /api/v1/ is fulfilled by this file, so no
// backend, database, wallet or payment service is ever contacted and no real data is used. Exits 1 on any
// failed check and writes smoke-results.json for the CI artifact.
import { chromium } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import fs from 'node:fs'

const BASE = process.env.BASE_URL || 'http://localhost:3000'
const results = []
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok, extra: String(extra).slice(0, 300) })
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : extra)
}

// ── synthetic, deterministic data (never real traders, prices or amounts) ───────────────────────────────
const NOW = new Date('2026-06-01T10:00:00Z').toISOString()
const seller = (i) => ({
  id: `s${i}`, username: `trader${i}`, fullName: `Trader ${i}`, avatarUrl: null, badge: ['new', 'active', 'trusted', 'top', 'elite'][i % 5],
  lastSeenAt: null, isMerchant: i % 3 === 0, merchantId: null, merchantName: i % 3 === 0 ? 'Merchant Co' : null,
  tradeStats: { completionRate: '0.95', totalTrades: 20, completedTrades: 19, avgRating: '4.5', avgResponseMinutes: 5, avgReleaseMinutes: 5, totalVolumePKR: null },
})
const ad = (i) => ({
  id: `ad${i}`, side: i % 2 ? 'sell' : 'buy', coin: 'USDT', network: 'BEP20', priceType: 'fixed', price: String(280 + (i % 5)), floatOffset: '0',
  availableAmount: '500', minOrder: '10', maxOrder: '1000', paymentMethods: ['JazzCash', 'Meezan Bank'], tradeWindow: 15, terms: '', status: 'active',
  createdAt: '2026-01-01T00:00:00Z', seller: seller(i),
})
const ADS = Array.from({ length: 25 }, (_, i) => ad(i + 1))
const mrow = (o) => ({ logoUrl: null, buyPricePkr: 280, sellPricePkr: 284, changePercent24h: 1.5, sparkline: [1, 2, 3], lowData: false, dataSource: 'completed_trades', lastPriceUsdt: 1, totalVolumePkr: '9234567', totalTrades: 38, lastTradedAt: NOW, ...o })
const OVERVIEW = {
  rows: [
    mrow({ kind: 'usdt', slug: 'usdt', symbol: 'USDT', name: 'Tether USD', lastPricePkr: 284.5, totalVolumePkr: null, totalTrades: null }),
    mrow({ kind: 'ctm', slug: 'aaa', symbol: 'AAA', name: 'Alpha Token', lastPricePkr: 142, changePercent24h: -2 }),
  ],
  usdtPkrRate: 284, updatedAt: NOW,
}
const ok = (route, data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) })

async function mockApi(ctx) {
  await ctx.route(/\/api\/v1\//, (route) => {
    const u = new URL(route.request().url())
    const p = u.pathname
    if (route.request().method() !== 'GET') return route.fulfill({ status: 403, contentType: 'application/json', body: '{"success":false,"error":"writes are blocked in the smoke test"}' })
    if (p.endsWith('/marketplace/ads')) {
      const pg = Number(u.searchParams.get('page') || 1), lim = Number(u.searchParams.get('limit') || 20)
      return ok(route, { ads: ADS.slice((pg - 1) * lim, pg * lim), total: ADS.length, page: pg, limit: lim })
    }
    if (p.endsWith('/marketplace/top-ads')) return ok(route, { buys: [], sells: [], usdt: ADS.slice(0, 4) })
    if (p.endsWith('/markets/overview')) return ok(route, OVERVIEW)
    if (p.endsWith('/markets/reference')) return ok(route, { items: [], source: 'mock', generatedAt: NOW })
    if (p.endsWith('/ctm/listings')) return ok(route, { listings: [], total: 0 })
    if (p.endsWith('/gas-fee/chains')) return ok(route, { chains: [] })
    return route.fulfill({ status: 401, contentType: 'application/json', body: '{"success":false,"error":"mock"}' })
  })
}

const browser = await chromium.launch()
const newPage = async ({ width, theme = 'light', reduced = false }) => {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 768, timezoneId: 'Asia/Karachi', locale: 'en-PK', colorScheme: theme, reducedMotion: reduced ? 'reduce' : 'no-preference' })
  await ctx.addInitScript((t) => { try { localStorage.setItem('rupchain-theme', t) } catch { /* ignore */ } }, theme)
  await mockApi(ctx)
  const page = await ctx.newPage()
  page.setDefaultTimeout(60_000)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)))
  page.on('console', (m) => { if (m.type() === 'error' && /hydrat|did not match/i.test(m.text())) errors.push(m.text().slice(0, 160)) })
  return { ctx, page, errors }
}
const ready = {
  '/': (page) => page.getByText('Top Offers').first().waitFor(),
  '/markets': (page) => page.waitForFunction(() => /Alpha Token/.test(document.body.innerText)),
  // The page is up before its offers are, so wait for one of the mocked traders.
  '/marketplace': (page) => page.waitForFunction(() => /Trader \d+/.test(document.body.innerText)),
}
const PAGES = Object.keys(ready)

// 1. layout: no horizontal overflow and no page or hydration errors at every phone/tablet/desktop width
for (const path of PAGES) {
  for (const width of [320, 360, 390, 768, 1440]) {
    const { ctx, page, errors } = await newPage({ width })
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded' })
    await ready[path](page)
    await page.waitForTimeout(800)
    const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
    check(`${path} @${width}: no horizontal overflow`, o.sw <= o.cw + 1, `scroll ${o.sw} > client ${o.cw}`)
    check(`${path} @${width}: no page or hydration errors`, errors.length === 0, errors.join(' | '))
    await ctx.close()
  }
}

// 2. accessibility: rendered colour contrast in both themes, plus every WCAG A/AA rule in light mode
for (const path of PAGES) {
  for (const theme of ['light', 'dark']) {
    for (const width of [390, 1440]) {
      // Reduced motion: the home demos loop, and text caught halfway through a fade is not its real colour.
      const { ctx, page } = await newPage({ width, theme, reduced: true })
      await page.goto(BASE + path, { waitUntil: 'domcontentloaded' })
      await ready[path](page)
      await page.waitForTimeout(1500)
      const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
      check(`${path} ${theme} @${width}: theme applied`, isDark === (theme === 'dark'))
      const builder = new AxeBuilder({ page })
      if (theme === 'light') builder.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      else builder.withRules(['color-contrast'])
      const axe = await builder.analyze()
      check(`${path} ${theme} @${width}: no axe violations`, axe.violations.length === 0, axe.violations.map((v) => `${v.id}x${v.nodes.length}`).join(', '))
      await ctx.close()
    }
  }
}

// 3. mobile marketing menu
{
  const { ctx, page } = await newPage({ width: 390 })
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
  await ready['/'](page)
  const btn = page.locator('header button[aria-controls="marketing-menu"]')
  await btn.waitFor()
  check('menu: closed by default', (await btn.getAttribute('aria-expanded')) === 'false')
  check('menu: closed links are hidden', await page.locator('#marketing-menu a').first().isHidden())
  await btn.click()
  await page.waitForFunction(() => document.activeElement?.textContent === 'Marketplace', null, { timeout: 8000 }).catch(() => {})
  check('menu: opens', (await btn.getAttribute('aria-expanded')) === 'true')
  check('menu: focus moves to the first link', await page.evaluate(() => document.activeElement?.textContent === 'Marketplace'))
  const links = await page.locator('#marketing-menu a').evaluateAll((a) => a.filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.getAttribute('href')))
  check('menu: only existing routes', ['/marketplace', '/ctm', '/gas', '/community'].every((h) => links.includes(h)), links.join(','))
  const sw = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)
  check('menu: no overflow while open', sw)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)
  check('menu: Escape closes it', (await btn.getAttribute('aria-expanded')) === 'false')
  check('menu: Escape returns focus to the button', await page.evaluate(() => document.activeElement?.getAttribute('aria-controls') === 'marketing-menu'))
  await ctx.close()
}

// 4. reduced motion: nothing keeps animating
{
  const { ctx, page } = await newPage({ width: 390, reduced: true })
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' })
  await ready['/'](page)
  await page.locator('header button[aria-controls="marketing-menu"]').click()
  await page.waitForTimeout(1200)
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)
  check('reduced motion: no running animations', running === 0, `${running} running`)
  await ctx.close()
}

// 4b. markets: server-rendered rows from the synthetic backend appear, and the unavailable state does not
{
  const { ctx, page } = await newPage({ width: 1440 })
  await page.goto(BASE + '/markets', { waitUntil: 'domcontentloaded' })
  await ready['/markets'](page)
  const text = await page.evaluate(() => document.body.innerText)
  check('markets: synthetic rows are rendered', /Tether USD/.test(text) && /Alpha Token/.test(text))
  check('markets: not showing the unavailable state', !/temporarily unavailable/i.test(text))
  await ctx.close()
}

// 5. marketplace data handling: offers, units and labels
{
  const { ctx, page } = await newPage({ width: 1440 })
  await page.goto(BASE + '/marketplace', { waitUntil: 'domcontentloaded' })
  await ready['/marketplace'](page)
  const text = await page.evaluate(() => document.body.innerText)
  check('marketplace: shows the mocked offers', /Trader 1\b/.test(text) && /Trader 2\b/.test(text))
  check('marketplace: no listing count in the header', !/listings available/.test(text))
  // The limits sit in a panel behind the Amount button.
  await page.getByRole('button', { name: 'Amount', exact: true }).click()
  const amount = page.getByRole('dialog')
  await amount.waitFor()
  check('marketplace: amount filters are labelled in USDT', (await amount.getByLabel('Minimum (USDT)').count()) === 1 && (await amount.getByLabel('Maximum (USDT)').count()) === 1)
  check('marketplace: no PKR-labelled amount filter', !/PKR/.test(await amount.innerText()))
  await ctx.close()
}

await browser.close()
const failed = results.filter((r) => !r.ok)
fs.writeFileSync('smoke-results.json', JSON.stringify({ base: BASE, total: results.length, failed: failed.length, results }, null, 1))
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length ? 1 : 0)
