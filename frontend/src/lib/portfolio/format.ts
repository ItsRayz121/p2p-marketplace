/**
 * Display formatting for decimal STRINGS from the API. Uses string/BigInt arithmetic only, so a
 * cost basis or P&L is never routed through a floating-point Number.
 */
const DEC_RE = /^(-?)(\d+)(?:\.(\d+))?$/

/** Round half-up to `dp` places and group thousands. Non-numeric input is returned unchanged. */
export function formatDecimal(value: string, dp = 2): string {
  const m = DEC_RE.exec(value)
  if (!m) return value
  const [, sign, int, frac = ''] = m
  let n = BigInt(int + frac.slice(0, dp).padEnd(dp, '0'))
  if (frac.length > dp && frac.charAt(dp) >= '5') n += BigInt(1)
  const digits = n.toString().padStart(dp + 1, '0')
  const intPart = dp === 0 ? digits : digits.slice(0, -dp)
  const fracPart = dp === 0 ? '' : digits.slice(-dp)
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return (n === BigInt(0) ? '' : sign) + grouped + (dp ? '.' + fracPart : '')
}

/** Quantities: up to 8 places, trailing zeros trimmed. */
export function formatQuantity(value: string): string {
  const s = formatDecimal(value, 8)
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s
}

/** Signed amount with an explicit +/- so profit and loss never rely on colour alone. */
export function formatSigned(value: string, dp = 2): string {
  const s = formatDecimal(value, dp)
  return s.startsWith('-') || /^0(\.0+)?$/.test(s) ? s : '+' + s
}

export const isNegative = (value: string) => value.startsWith('-') && /[1-9]/.test(value)

/** Same shape the server enforces for amounts: plain decimal string, bounded digits. */
export const AMOUNT_RE = /^\d{1,28}(\.\d{1,18})?$/
/**
 * Reads an amount the way people type it and returns the plain form AMOUNT_RE accepts:
 * ".535" -> "0.535", "5." -> "5", "25,000.50" and "1,25,000" lose their grouping commas, a lone
 * comma that cannot be grouping is a decimal point ("0,535"), and Urdu/Arabic digits become 0-9.
 * Anything else comes back unchanged (trimmed), so it still fails AMOUNT_RE.
 */
export function toPlainAmount(typed: string): string {
  const raw = typed.trim()
  let s = raw
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/\u066b/g, '.')
    .replace(/\u066c/g, ',')
    .replace(/\s/g, '')
  if (/^[1-9]\d{0,2}(,\d{2,3})*,\d{3}(\.\d*)?$/.test(s)) s = s.replace(/,/g, '')
  else if (/^\d*,\d+$/.test(s)) s = s.replace(',', '.')
  if (/^\.\d+$/.test(s)) s = `0${s}`
  else if (/^\d+\.$/.test(s)) s = s.slice(0, -1)
  return AMOUNT_RE.test(s) ? s : raw
}
export const isZeroAmount = (s: string) => /^0+(\.0+)?$/.test(s)
