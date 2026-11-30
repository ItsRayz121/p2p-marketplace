import { describe, it, expect } from 'vitest'
import { safeNextPath } from '@/lib/safeRedirect'

describe('safeNextPath', () => {
  it.each(['/dashboard', '/ctm/listings/abc?ref=X1', '/orders#open', '/gas/orders'])('keeps on-site path %s', (p) => {
    expect(safeNextPath(p)).toBe(p)
  })

  it.each([
    '//evil.com', '/\\evil.com', '/\t/evil.com', '/\n/evil.com', '/\r/evil.com', '\\\\evil.com',
    'https://evil.com', 'javascript:alert(1)', 'evil.com', '', ' /dashboard',
    '/.//evil.com', '/..//evil.com', '/%2e//evil.com', '/a/..//evil.com',
  ])('rejects %j', (p) => {
    expect(safeNextPath(p)).toBeNull()
  })

  it('rejects null and undefined', () => {
    expect(safeNextPath(null)).toBeNull()
    expect(safeNextPath(undefined)).toBeNull()
  })
})
