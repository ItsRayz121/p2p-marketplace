import { afterEach, expect, it, vi } from 'vitest'
import { getTonEndpoints } from '../tonWalletService'

const config = vi.hoisted(() => ({
  TON_ENDPOINT_URL: 'https://operator.invalid/',
  TON_API_KEY: 'test',
  TON_V4_ENDPOINT_URL: 'https://v4.invalid',
}))
vi.mock('../../env', () => ({ env: config }))
vi.mock('../gasWalletService', () => ({ gasWalletIsConfigured: () => false }))

afterEach(() => {
  config.TON_ENDPOINT_URL = 'https://operator.invalid/'
  vi.unstubAllGlobals()
})

it('builds the fallback list offline and scopes the key to the operator', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const endpoints = await getTonEndpoints()
  expect(fetch).not.toHaveBeenCalled()
  expect(endpoints.map(e => [e.jsonRpcUrl, e.kind, e.apiKey])).toEqual([
    ['https://operator.invalid/api/v2/jsonRPC', 'jsonrpc-v2', 'test'],
    ['https://toncenter.com/api/v2/jsonRPC', 'jsonrpc-v2', undefined],
    ['https://v4.invalid', 'v4', undefined],
  ])
})

it('keeps the keyed primary when it already uses TON Center', async () => {
  config.TON_ENDPOINT_URL = 'https://toncenter.com/'
  const endpoints = await getTonEndpoints()
  expect(endpoints.map(e => e.label)).toEqual(['operator', 'tonhub-v4'])
  expect(endpoints[0]?.apiKey).toBe('test')
})
