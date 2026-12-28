import { describe, expect, it } from 'vitest'
import { describeDetails } from '@/lib/describeDetails'

describe('describeDetails', () => {
  it('turns saved details into readable pairs', () => {
    expect(describeDetails({ changes: { platform: 'telegram', verified: true }, maxLinks: 5 })).toEqual([
      { label: 'Platform', value: 'telegram' }, { label: 'Verified', value: 'yes' }, { label: 'Max links', value: '5' },
    ])
  })
  it('handles nested, empty and missing values', () => {
    expect(describeDetails({ features: ['trade', 'withdraw'], paused: { ads: 2 }, note: null })).toEqual([
      { label: 'Features', value: 'trade, withdraw' }, { label: 'Paused', value: 'Ads 2' }, { label: 'Note', value: 'none' },
    ])
    expect(describeDetails(null)).toEqual([])
    expect(describeDetails('text')).toEqual([])
  })
})
