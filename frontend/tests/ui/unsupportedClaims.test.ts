import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// Resolve from this file, not process.cwd(), so the test also passes when run from the repo root.
const FRONTEND_ROOT = path.resolve(__dirname, '../..')

// The backend has no priority-support tier, no KYC-based featured-trader eligibility,
// no KYC-linked trust-score boost, and no recorded review-time data. Public copy must
// not promise them. If one of these becomes a real feature, update this list with it.
const BANNED = [
  /priority customer support/i,
  /featured trader eligibility/i,
  /faster badge progression/i,
  /usually (within )?30\s*[–-]\s*60/i,
  /typically takes 1\s*[–-]\s*2 business days/i,
  /Instant Gas Buy/i,
  // Trust claims must come from src/lib/claims.ts. P2P trades settle directly between
  // traders and RupChain holds nothing, so nothing may imply custody or a guarantee.
  // Only ad posters need KYC (not every trader), and a transfer is checked when the
  // seller submits its hash (not every transfer, automatically).
  /trade protection/i,
  /protects both parties/i,
  /protected (p2p )?trad/i,
  /stays in your (own )?wallet until/i,
  /every (crypto )?transfer (in a trade )?is verified/i,
  /every trader is/i,
  /the safe way/i,
]

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(tsx?|mdx?)$/.test(e.name)) out.push(p)
  }
  return out
}

describe('public copy contains no unsupported claims', () => {
  // Read every source file once; each phrase is then a cheap in-memory scan.
  const sources = walk(path.join(FRONTEND_ROOT, 'src')).map((f) => ({ f, text: fs.readFileSync(f, 'utf8') }))
  for (const re of BANNED) {
    it(`no source file contains ${re}`, () => {
      const hits = sources.filter((x) => re.test(x.text)).map((x) => path.relative(FRONTEND_ROOT, x.f))
      expect(hits).toEqual([])
    })
  }
})
