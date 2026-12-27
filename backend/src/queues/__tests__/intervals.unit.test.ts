import { expect, it } from 'vitest'
import { fixedInterval } from '../intervals'

it.each([60_000, 300_000, 1_800_000, 86_400_000])('keeps the existing %i ms queue cadence', every => {
  expect(fixedInterval(every * 2 + 1, { every })).toBe(3 * every)
  expect(fixedInterval(every * 2, { every })).toBe(3 * every)
  expect(fixedInterval(every * 2 + 1, { every, immediately: true })).toBe(2 * every)
})
it('only accepts fixed intervals', () => {
  expect(() => fixedInterval(0, { pattern: '* * * * *' })).toThrow()
  expect(() => fixedInterval(0, { every: -1 })).toThrow()
})
