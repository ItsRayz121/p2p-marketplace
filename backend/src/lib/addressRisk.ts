/**
 * Is this address one a real person could own? Shape checks only prove the right length, so
 * `0xcdcdcd…` used to pass. Two answers besides "fine":
 *   fake      nobody holds the key, or it is a typing error. Refused.
 *   doubtful  possible, but far outside what a wallet generates. The person is warned and admins see a flag.
 *
 * The pattern rules are mirrored in frontend/src/lib/addressRisk.ts. Keep both in step.
 */
import { getAddress } from 'viem'

export interface AddressRisk { level: 'fake' | 'doubtful'; reason: string }

/** Smallest unit that, repeated, spells the whole text (its own length when nothing repeats). */
export function repeatUnit(s: string): number {
  for (let n = 1; n <= s.length / 2; n++) {
    let ok = true
    for (let i = n; i < s.length; i++) if (s[i] !== s[i - n]) { ok = false; break }
    if (ok) return n
  }
  return s.length
}

export function longestRun(s: string): number {
  let best = 0
  let run = 0
  for (let i = 0; i < s.length; i++) {
    run = i > 0 && s[i] === s[i - 1] ? run + 1 : 1
    if (run > best) best = run
  }
  return best
}

// Contracts and burn addresses people paste by mistake. Lowercased.
const NOBODY = new Set([
  '0x000000000000000000000000000000000000dead',
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
])
const TOKEN_CONTRACTS = new Set([
  '0x55d398326f99059ff775485246999027b3197955', // USDT on BNB Smart Chain
  '0xdac17f958d2ee523a2206206994597c13d831ec7', // USDT on Ethereum
  'tr7nhqjekqxgtci8q8zy4pl8otszgjlj6t', // USDT on TRON
])

/** Pattern rules only. Exchange account numbers and anything that is not a wallet address pass. */
export function addressPattern(address: string): AddressRisk | null {
  const v = address.trim()
  const hex = /^(?:0x|0:)([0-9a-f]{40}|[0-9a-f]{64})$/i.exec(v)?.[1]?.toLowerCase()
  const base58 = hex ? null : /^[1-9A-Za-z_-]{32,48}$/.test(v) ? v : null
  if (!hex && !base58) return null
  const lower = v.toLowerCase()
  if (TOKEN_CONTRACTS.has(lower)) return { level: 'fake', reason: 'This is the USDT token contract, not a wallet.' }
  // The first letters of a TRON or TON address are fixed, so they are left out of the pattern.
  const body = hex ?? base58!.slice(2)
  const run = longestRun(body)
  if (NOBODY.has(lower) || run >= 20) return { level: 'fake', reason: 'Nobody owns this address. Anything sent to it is lost.' }
  if (repeatUnit(body) < body.length) return { level: 'fake', reason: 'This address is a repeated pattern, not a real wallet.' }
  const kinds = new Set(body).size
  if (kinds <= 4) return { level: 'fake', reason: 'This address is a repeated pattern, not a real wallet.' }
  if (run >= 8 || kinds <= 7) return { level: 'doubtful', reason: 'This address looks unusual. Check it once more in your wallet.' }
  return null
}

/** Pattern rules plus the capital-letter checksum of 0x addresses, which catches a mistyped character. */
export function checkAddress(address: string): AddressRisk | null {
  const pattern = addressPattern(address)
  if (pattern) return pattern
  const v = address.trim()
  if (/^0x[0-9a-fA-F]{40}$/.test(v) && /[a-f]/.test(v) && /[A-F]/.test(v) && getAddress(v.toLowerCase() as `0x${string}`) !== v) {
    return { level: 'fake', reason: 'This address has a typing mistake. Copy it again from your wallet.' }
  }
  return null
}

/**
 * Address poisoning: scammers make an address with the same first and last characters as one you
 * use, hoping it gets copied from the history.
 */
export function isLookalike(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const strip = (s: string) => s.trim().toLowerCase().replace(/^0x/, '')
  const x = strip(a)
  const y = strip(b)
  return x !== y && x.length === y.length && x.length >= 32 && x.slice(0, 4) === y.slice(0, 4) && x.slice(-4) === y.slice(-4)
}
