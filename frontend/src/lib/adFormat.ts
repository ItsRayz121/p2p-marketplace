// Display-only formatting for the ad cards. Nothing here may feed a calculation, a limit check or an order.
// A fixed locale is used because the homepage draws these cards on the server first.

/** "1.5e-7" → "0.00000015"; anything that is not a plain number → null. */
function decimalText(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  // 15 significant digits is all a computed number holds; the rest is binary noise (0.1 + 0.2).
  const text = typeof value === 'string' ? value.trim() : String(Number(n.toPrecision(15)))
  if (/^-?\d+(\.\d+)?$/.test(text)) return text
  return n.toFixed(20).replace(/0+$/, '').replace(/\.$/, '')
}

/**
 * A token's price on a card: nearest fourth decimal (halves away from zero), no needless zeros, but at least two
 * decimals when there are any. 0.5 → "0.50", 0.001712 → "0.0017", 460 → "460". An amount too small to show is
 * "<0.0001", so it never reads as free; a missing one is null.
 */
export function fmtTokenRate(value: string | number | null | undefined): string | null {
  const text = decimalText(value)
  if (text === null) return null
  const negative = text.startsWith('-')
  const [whole = '0', frac = ''] = text.replace('-', '').split('.')
  // Rounded on the digits themselves: 1.00005 has no exact binary form and would round the wrong way.
  const scaled = BigInt(whole + frac.padEnd(4, '0').slice(0, 4)) + ((frac[4] ?? '0') >= '5' ? BigInt(1) : BigInt(0))
  if (scaled === BigInt(0)) return /[1-9]/.test(whole + frac) ? '<0.0001' : '0'
  const digits = scaled.toString().padStart(5, '0')
  const decimals = digits.slice(-4).replace(/0+$/, '')
  return `${negative ? '-' : ''}${BigInt(digits.slice(0, -4)).toLocaleString('en-US')}${decimals && `.${decimals.padEnd(2, '0')}`}`
}

/** The same price without the card's rounding, for the ad's own page and the price's tooltip. */
export function fmtFullRate(value: number): string {
  return value.toLocaleString('en-US', value !== 0 && Math.abs(value) < 1
    ? { maximumSignificantDigits: 6 }
    : { minimumFractionDigits: 2, maximumFractionDigits: 6 })
}

/** Token and USDT quantities, with their real decimals when the amount is a small one. */
export function fmtQty(value: string | number): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString('en-US', { maximumFractionDigits: Math.abs(n) < 1 ? 8 : 3 })
}

/** How long ago an ad was posted. */
export function listingAge(date: string | null | undefined): string | null {
  const at = date ? new Date(date).getTime() : NaN
  if (Number.isNaN(at)) return null
  const mins = Math.floor((Date.now() - at) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  return hrs < 24 ? `${hrs}h ago` : `${Math.floor(hrs / 24)}d ago`
}
