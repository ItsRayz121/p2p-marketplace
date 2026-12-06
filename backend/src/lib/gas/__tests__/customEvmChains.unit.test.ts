import { describe, it, expect, vi, beforeEach } from 'vitest'

// The registry module imports the DB client and logger; neither is touched by these tests.
vi.mock('../../prisma', () => ({ db: { gasChainConfig: { findMany: vi.fn(async () => []) } } }))
vi.mock('../../logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import {
  toCustomEvmChain, parseRpcList, isBuiltinGasChain,
  getCustomEvmChainSync, isCustomEvmChainSync, __setCustomEvmChainsForTest,
  type CustomEvmChainRow,
} from '../customEvmChains'
import { getRpcUrlsInOrder } from '../rpcFallback'

const PHAROS: CustomEvmChainRow = {
  id: 'cfg_pharos',
  name: 'Pharos',
  slug: 'PHAROS',
  symbol: 'PHRS',
  chainType: 'EVM',
  backendChainId: 'PHAROS',
  evmChainId: 688688,
  nativeDecimals: 18,
  rpcUrl: 'https://rpc.pharos.example',
  rpcUrlFallback: 'https://rpc2.pharos.example, https://rpc3.pharos.example',
  explorerBase: 'https://explorer.pharos.example/',
  tokens: [{ tokenType: 'native', priceSymbol: 'phrs' }],
}

describe('parseRpcList', () => {
  it('splits commas/whitespace, keeps http(s) only, de-duplicates, keeps order', () => {
    expect(parseRpcList('https://a.x', 'https://b.x, https://a.x  wss://c.x ftp://d.x\nhttp://e.x'))
      .toEqual(['https://a.x', 'https://b.x', 'http://e.x'])
  })
  it('ignores null/empty', () => {
    expect(parseRpcList(null, undefined, '')).toEqual([])
  })
})

describe('toCustomEvmChain', () => {
  it('builds a runtime chain from a complete EVM row', () => {
    const c = toCustomEvmChain(PHAROS)!
    expect(c.key).toBe('PHAROS')
    expect(c.evmChainId).toBe(688688)
    expect(c.rpcUrls).toEqual(['https://rpc.pharos.example', 'https://rpc2.pharos.example', 'https://rpc3.pharos.example'])
    expect(c.priceSymbol).toBe('PHRS')
    expect(c.explorerBase).toBe('https://explorer.pharos.example')
    expect(c.viemChain.id).toBe(688688)
    expect(c.viemChain.nativeCurrency).toEqual({ name: 'PHRS', symbol: 'PHRS', decimals: 18 })
  })

  it('never claims a built-in chain', () => {
    expect(toCustomEvmChain({ ...PHAROS, backendChainId: 'BSC' })).toBeNull()
    expect(toCustomEvmChain({ ...PHAROS, backendChainId: 'eth' })).toBeNull()
  })

  it('requires EVM type, a chain id, a key and an RPC', () => {
    expect(toCustomEvmChain({ ...PHAROS, chainType: 'SOLANA' })).toBeNull()
    expect(toCustomEvmChain({ ...PHAROS, evmChainId: null })).toBeNull()
    expect(toCustomEvmChain({ ...PHAROS, evmChainId: 0 })).toBeNull()
    expect(toCustomEvmChain({ ...PHAROS, backendChainId: null })).toBeNull()
    expect(toCustomEvmChain({ ...PHAROS, rpcUrl: null, rpcUrlFallback: 'not a url' })).toBeNull()
  })

  it('falls back to the chain symbol for pricing and to 18 decimals for bad values', () => {
    const c = toCustomEvmChain({ ...PHAROS, tokens: [], nativeDecimals: 0 })!
    expect(c.priceSymbol).toBe('PHRS')
    expect(c.decimals).toBe(18)
  })

  it('normalises the key to upper case', () => {
    expect(toCustomEvmChain({ ...PHAROS, backendChainId: 'pharos' })!.key).toBe('PHAROS')
  })
})

describe('isBuiltinGasChain', () => {
  it('covers DB and legacy spellings', () => {
    for (const k of ['TRON', 'BSC', 'OPBNB', 'ETH', 'ETHEREUM', 'BASE', 'ARB', 'OP', 'MATIC', 'AVAX', 'SOL', 'TON', 'SUI', 'APT', 'APTOS']) {
      expect(isBuiltinGasChain(k)).toBe(true)
    }
    expect(isBuiltinGasChain('PHAROS')).toBe(false)
  })
})

describe('registry snapshot + RPC failover hook', () => {
  beforeEach(() => { __setCustomEvmChainsForTest([toCustomEvmChain(PHAROS)!]) })

  it('resolves by key, case-insensitively', () => {
    expect(getCustomEvmChainSync('pharos')?.symbol).toBe('PHRS')
    expect(isCustomEvmChainSync('PHAROS')).toBe(true)
    expect(isCustomEvmChainSync('BSC')).toBe(false)
    expect(getCustomEvmChainSync(null)).toBeNull()
  })

  it('feeds the chain RPC list into the shared failover', () => {
    // Primary first, then the admin-configured fallbacks.
    expect(getRpcUrlsInOrder('PHAROS' as never, 'https://rpc.pharos.example'))
      .toEqual(['https://rpc.pharos.example', 'https://rpc2.pharos.example', 'https://rpc3.pharos.example'])
  })

  it('does not add custom URLs to a built-in chain', () => {
    const urls = getRpcUrlsInOrder('BSC', 'https://my-bsc.example')
    expect(urls[0]).toBe('https://my-bsc.example')
    expect(urls.some((u) => u.includes('pharos'))).toBe(false)
  })
})
