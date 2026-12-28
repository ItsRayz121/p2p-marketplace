import { afterEach, describe, expect, it, vi } from 'vitest'
import { X_PROVIDERS, X_PROVIDER_IDS, parseTweet } from '../xProviders'

// Answers copied from each provider's docs, shortened. No provider is called.
const ROUTES: Record<string, unknown> = {
  'https://api.getxapi.com/twitter/tweet/detail?id=20': { data: { id: '20', text: 'hi', createdAt: 'Thu Feb 05 04:18:34 +0000 2026', isReply: true, media: [], entities: { urls: [] }, author: { userName: 'ali' } } },
  'https://api.getxapi.com/twitter/user/info?userName=ali': { data: { id: '1', userName: 'ali', description: 'RC-1' } },
  'https://api.getxapi.com/twitter/user/info?userName=banned': { data: { unavailable: true } },
  'https://api.getxapi.com/twitter/user/check_follow_relationship?source_user_name=ali&target_user_name=rup': { data: { sourceFollowsTarget: true, targetFollowsSource: false } },
  'https://api.getxapi.com/account/me': { credits_remaining: 2.26, balance_total: 29.83 },
  'https://api.socialdata.tools/twitter/tweets/20': { id: 1549281861687451648, id_str: '20', text: null, full_text: 'hi', tweet_created_at: '2022-07-19T06:35:54+00:00', user: { screen_name: 'ali' }, entities: { urls: [] }, in_reply_to_status_id_str: '19', retweeted_status: null },
  'https://api.socialdata.tools/twitter/user/ali': { id_str: '1', screen_name: 'ali', description: 'RC-1' },
  'https://api.socialdata.tools/twitter/user/rup': { id_str: '2', screen_name: 'rup', description: '' },
  'https://api.socialdata.tools/twitter/user/1/following/2': { status: 'success', is_following: true },
  'https://api.socialdata.tools/user/balance': { balance_usd: 29.83 },
  'https://api.twitterapis.com/twitter/tweet/detail?id=20': { id: '20', tweet: { id: '20', text: 'hi', created_at: 'Tue Feb 20 14:02:11 +0000 2026', is_reply: true, author: { username: 'ali' }, entities: { urls: [] } } },
  'https://api.twitterapis.com/twitter/user/info?username=ali': { user: { username: 'ali', description: 'RC-1' } },
  'https://api.twitterapis.com/twitter/user/check_follow_relationship?source_username=ali&target_username=rup': { relationship: { following: true, followed_by: false } },
  'https://api.twitterapis.com/twitter/account/me': { credits_remaining: 29.83 },
}
const stub = () => vi.stubGlobal('fetch', vi.fn(async (u: string) => (u in ROUTES ? new Response(JSON.stringify(ROUTES[u])) : new Response('{}', { status: 404 }))))
afterEach(() => vi.unstubAllGlobals())

describe.each(X_PROVIDER_IDS)('%s', (id) => {
  it('reads a post, a bio, a follow and the balance', async () => {
    stub()
    const p = X_PROVIDERS[id].make('k')
    const post = await p.getPost('20')
    expect(post).toMatchObject({ id: '20', text: 'hi', authorHandle: 'ali', urls: [], isReply: true, isRetweet: false })
    expect(post!.createdAt).toBeInstanceOf(Date)
    expect(await p.getProfileBio('ali')).toBe('RC-1')
    expect(await p.isFollowing('ali', 'rup')).toBe(true)
    expect(await p.getBalance()).toBe(29.83)
  })
  it('answers null for a post or account that does not exist, and fails on an outage', async () => {
    stub()
    const p = X_PROVIDERS[id].make('k')
    expect(await p.getPost('404')).toBeNull()
    expect(await p.getProfileBio('nobody')).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 410 })))
    await expect(X_PROVIDERS[id].make('k').getPost('20')).rejects.toMatchObject({ kind: 'transient' })
  })
})

it('reads a protected SocialData post as missing, but a refused key as a key problem', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })))
  expect(await X_PROVIDERS.socialdata.make('k').getPost('20')).toBeNull()
  await expect(X_PROVIDERS.socialdata.make('k').getProfileBio('ali')).rejects.toMatchObject({ kind: 'auth' })
})
it('treats a suspended GetXAPI account as missing', async () => {
  stub()
  expect(await X_PROVIDERS.getxapi.make('k').getProfileBio('banned')).toBeNull()
})
it('never uses a rounded numeric id when the text id is there', () => {
  expect(parseTweet({ id: 1549281861687451648, id_str: '1549281861687451648', text: 'x' })!.id).toBe('1549281861687451648')
})
