import { describe, expect, it } from 'vitest'
import { mayUseOfficialName, usesOfficialName, withoutOfficialName } from '../officialName'

describe('usesOfficialName', () => {
  it.each([
    'RupChain Official', 'rup chain support', 'R.u.p.C.h.a.i.n', 'Rupcha1n', 'Ru\u0440\u0421h\u0430in News', 'ＲｕｐＣｈａｉｎ', 'rupchain_help',
    'RUPCHAI\u039D OFFICIAL', 'RUPC\u0397AIN', 'rupchai\u03B7', 'RupCha\u0131n', '\u0433upchain', 'ʀᴜᴘᴄʜᴀɪɴ',
  ])('catches %s', (n) => {
    expect(usesOfficialName(n)).toBe(true)
  })
  it.each(['Ali Crypto', 'Rupee Chain', 'Chain news', 'اردو چینل', 'Группа новостей', 'Νίκος Παπάς'])('allows %s', (n) => {
    expect(usesOfficialName(n)).toBe(false)
  })
})

describe('who may use the name', () => {
  it('is staff only', () => {
    expect(['user', 'merchant', undefined].some(mayUseOfficialName)).toBe(false)
    expect(['support_agent', 'admin', 'super_admin'].every(mayUseOfficialName)).toBe(true)
  })
  it('swaps a sign-in provider name that poses as us and keeps any other', () => {
    expect(withoutOfficialName('RupChain Support', 'User')).toBe('User')
    expect(withoutOfficialName('Ali Khan', 'User')).toBe('Ali Khan')
  })
})
