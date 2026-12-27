/** tronweb 6 exports an object, not the class: `new (require('tronweb'))()` throws, and TRON refunds never left. */
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, resolve } from 'path'
import { expect, it } from 'vitest'

const SRC = resolve(__dirname, '../../..')
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f)
  if (statSync(p).isDirectory()) return f === '__tests__' ? [] : files(p)
  return p.endsWith('.ts') ? [p] : []
})

it('every use of tronweb takes the TronWeb class from the module', () => {
  const uses = files(SRC).flatMap((p) => readFileSync(p, 'utf8').split('\n').filter((l) => l.includes("require('tronweb')")).map((l) => `${p}: ${l.trim()}`))
  expect(uses.length).toBeGreaterThan(0)
  expect(uses.filter((l) => !/\{ TronWeb(: \w+)? \} = require/.test(l))).toEqual([])
})

it('the class builds a client and reads addresses', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { TronWeb } = require('tronweb')
  expect(new TronWeb({ fullHost: 'http://127.0.0.1:1' })).toBeTruthy()
  expect(TronWeb.address.fromHex('41a614f803b6fd780986a42c78ec9c7f77e6ded13c')).toBe('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')
}, 120_000)
