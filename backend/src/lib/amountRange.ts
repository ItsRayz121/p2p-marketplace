/** "Amount" filter from the query string. Anything that is not a usable number is ignored. */
export function parseAmountRange(min?: string, max?: string): { minAmount?: number; maxAmount?: number } {
  const read = (v?: string) => {
    const n = v ? Number(v) : NaN
    return Number.isFinite(n) && n >= 0 ? n : undefined
  }
  const minAmount = read(min)
  const maxAmount = read(max)
  return { ...(minAmount !== undefined ? { minAmount } : {}), ...(maxAmount !== undefined ? { maxAmount } : {}) }
}
