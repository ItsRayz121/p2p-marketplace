import { expect, it } from 'vitest'
import { parseAmountRange } from '../../lib/amountRange'

it('ignores amounts that are not usable numbers', () => {
  expect(parseAmountRange('100', '5000')).toEqual({ minAmount: 100, maxAmount: 5000 })
  expect(parseAmountRange('0', undefined)).toEqual({ minAmount: 0 })
  expect(parseAmountRange('abc', '-5')).toEqual({})
  expect(parseAmountRange('', 'Infinity')).toEqual({})
})
