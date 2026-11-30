import { describe, it, expect } from 'vitest'
import { safeNextPath } from '../safeRedirect'

describe('safeNextPath', () => {
  it('keeps on-site paths', () => {
    expect(safeNextPath('/dashboard')).toBe('/dashboard')
    expect(safeNextPath('/giveaway/ABC?x=1')).toBe('/giveaway/ABC?x=1')
  })
  it.each(['//evil.com', '/\\evil.com','/\t/evil.com', '/\n/evil.com', 'https://evil.com', 'javascript:alert(1)', '/.//evil.com', '/..//evil.com', '/%2e//evil.com', '/a/..//evil.com', '', 42, null])(
    'rejects %j', (v) => { expect(safeNextPath(v)).toBeUndefined() },
  )
})
