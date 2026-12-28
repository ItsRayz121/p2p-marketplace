import { describe, expect, it } from 'vitest'
import { usesOfficialName } from '../officialName'

describe('usesOfficialName', () => {
  it.each(['RupChain Official', 'rup chain support', 'R.u.p.C.h.a.i.n', 'Rupcha1n', 'Ruр\u0421h\u0430in News', 'ＲｕｐＣｈａｉｎ'])('catches %s', (n) => {
    expect(usesOfficialName(n)).toBe(true)
  })
  it.each(['Ali Crypto', 'Rupee Chain', 'Chain news', 'اردو چینل'])('allows %s', (n) => {
    expect(usesOfficialName(n)).toBe(false)
  })
})
