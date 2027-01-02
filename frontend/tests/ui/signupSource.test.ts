import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detectSource } from '@/lib/signupSource'

const at = (referrer: string, url = 'https://rupchain.com/', userAgent = 'Mozilla/5.0') => detectSource({ url, referrer, userAgent })

describe('detectSource', () => {
  it.each([
    ['https://www.google.com/', 'google'],
    ['https://www.google.com.pk/', 'google'],
    ['https://www.google.co.uk/', 'google'],
    ['android-app://com.google.android.googlequicksearchbox/', 'google'],
    ['https://mail.google.com/', 'email'],
    ['https://gemini.google.com/', 'gemini'],
    ['https://chatgpt.com/', 'chatgpt'],
    ['https://t.co/abc', 'twitter'],
    ['https://l.instagram.com/', 'instagram'],
    ['https://lm.facebook.com/', 'facebook'],
    ['https://m.youtube.com/', 'youtube'],
    ['android-app://org.telegram.messenger/', 'telegram'],
    ['https://www.coingecko.com/en/x', 'coingecko.com'],
    ['https://notgoogle.com/', 'notgoogle.com'],
  ])('%s is %s', (ref, want) => expect(at(ref)).toBe(want))

  it('ignores our own pages, sign-in pages and local addresses', () => {
    for (const r of ['', 'https://www.rupchain.com/gas', 'https://accounts.google.com/', 'https://oauth.telegram.org/', 'http://127.0.0.1/', 'http://localhost:3000/']) expect(at(r)).toBeNull()
  })
  it('a return from a failed or finished sign-in is not an arrival', () => {
    expect(at('https://discord.com/', 'https://rupchain.com/login?error=discord_cancelled')).toBeNull()
    expect(at('https://discord.com/', 'https://rupchain.com/auth/google/success?provider=discord')).toBeNull()
  })
  it('a tag beats the referrer, and short forms work', () => {
    expect(at('https://www.google.com/', 'https://rupchain.com/?src=ig')).toBe('instagram')
    expect(at('', 'https://rupchain.com/?utm_source=chatgpt.com')).toBe('chatgpt')
    expect(at('', 'https://rupchain.com/?src=poster-1')).toBe('poster-1')
    expect(at('', 'https://rupchain.com/?src=%3Cscript%3E')).toBeNull()
  })
  it('finds a tag the sign-in gate moved into redirect', () => {
    expect(at('', 'https://rupchain.com/login?redirect=%2Fctm%2Fx%3Fsrc%3Dtelegram')).toBe('telegram')
  })
  it('uses click ids and in-app browsers when there is no referrer', () => {
    expect(at('', 'https://rupchain.com/?gclid=1')).toBe('google')
    expect(at('', 'https://rupchain.com/?fbclid=1', 'Mozilla/5.0 Instagram 300.0')).toBe('instagram')
    expect(at('', 'https://rupchain.com/?fbclid=1')).toBe('facebook')
  })
})

describe('getSignupSource', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
  })
  afterEach(() => vi.unstubAllGlobals())
  const visit = async (referrer: string) => {
    vi.resetModules()
    Object.defineProperty(document, 'referrer', { value: referrer, configurable: true })
    return (await import('@/lib/signupSource')).getSignupSource()
  }
  it('keeps the first known source, and a direct visit does not block a later one', async () => {
    expect(await visit('')).toBeUndefined()
    expect(await visit('https://www.google.com/')).toBe('google')
    expect(await visit('https://t.me/')).toBe('google')
  })
})
