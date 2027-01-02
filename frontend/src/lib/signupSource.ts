/**
 * Where a visitor first came from, so a signup can be credited to Google, Telegram, ChatGPT and so on.
 * Only a short name is kept ("google", or a site's domain), never the full link.
 */
const KEY = 'signupSource'

export const SOURCE_LABELS: Record<string, string> = {
  google: 'Google', bing: 'Bing', duckduckgo: 'DuckDuckGo', yahoo: 'Yahoo', yandex: 'Yandex',
  chatgpt: 'ChatGPT', gemini: 'Gemini', perplexity: 'Perplexity', claude: 'Claude', copilot: 'Copilot',
  telegram: 'Telegram', whatsapp: 'WhatsApp', twitter: 'X (Twitter)', youtube: 'YouTube', instagram: 'Instagram',
  facebook: 'Facebook', tiktok: 'TikTok', reddit: 'Reddit', linkedin: 'LinkedIn', discord: 'Discord',
  threads: 'Threads', snapchat: 'Snapchat', pinterest: 'Pinterest', quora: 'Quora', medium: 'Medium',
  trustpilot: 'Trustpilot', email: 'Email', friend: 'Friend invite',
}
export const sourceLabel = (s: string) => SOURCE_LABELS[s] ?? s

/** Domain (or Android app id) → source. A subdomain matches its parent; earlier rows win. */
const HOSTS: Array<[source: string, hosts: string[]]> = [
  ['email', ['mail.google.com', 'com.google.android.gm', 'mail.yahoo.com', 'outlook.live.com', 'outlook.office.com']],
  ['gemini', ['gemini.google.com']],
  ['google', ['com.google.android.googlequicksearchbox']],
  ['copilot', ['copilot.microsoft.com']],
  ['bing', ['bing.com']],
  ['duckduckgo', ['duckduckgo.com']],
  ['yahoo', ['yahoo.com']],
  ['yandex', ['yandex.ru', 'yandex.com', 'ya.ru']],
  ['chatgpt', ['chatgpt.com', 'chat.openai.com']],
  ['perplexity', ['perplexity.ai']],
  ['claude', ['claude.ai']],
  ['telegram', ['t.me', 'telegram.org', 'telegram.me', 'org.telegram.messenger', 'org.telegram.messenger.web']],
  ['whatsapp', ['whatsapp.com', 'wa.me', 'com.whatsapp']],
  ['twitter', ['t.co', 'twitter.com', 'x.com', 'com.twitter.android']],
  ['youtube', ['youtube.com', 'youtu.be', 'com.google.android.youtube']],
  ['instagram', ['instagram.com', 'com.instagram.android']],
  ['facebook', ['facebook.com', 'fb.com', 'fb.me', 'messenger.com', 'com.facebook.katana']],
  ['tiktok', ['tiktok.com']],
  ['reddit', ['reddit.com', 'redd.it', 'com.reddit.frontpage']],
  ['linkedin', ['linkedin.com', 'lnkd.in', 'com.linkedin.android']],
  ['discord', ['discord.com', 'discord.gg', 'discordapp.com']],
  ['threads', ['threads.net', 'threads.com']],
  ['snapchat', ['snapchat.com']],
  ['pinterest', ['pinterest.com', 'pin.it']],
  ['quora', ['quora.com']],
  ['medium', ['medium.com']],
  ['trustpilot', ['trustpilot.com']],
]

/** Short forms people type in ?src= or utm_source. */
const ALIASES: Record<string, string> = {
  x: 'twitter', tg: 'telegram', wa: 'whatsapp', ig: 'instagram', insta: 'instagram', fb: 'facebook', yt: 'youtube',
  tt: 'tiktok', openai: 'chatgpt', newsletter: 'email',
}

/** Sign-in pages a visitor passes through. They are never where someone came from. */
const SIGN_IN_HOSTS = ['accounts.google.com', 'oauth.telegram.org', 'appleid.apple.com']

const under = (host: string, parent: string) => host === parent || host.endsWith('.' + parent)

function fromHost(raw: string): string | null {
  const host = raw.toLowerCase().replace(/^www\./, '')
  if (!host || SIGN_IN_HOSTS.some((h) => under(host, h))) return null
  const known = HOSTS.find(([, hosts]) => hosts.some((h) => under(host, h)))
  if (known) return known[0]
  // Google search runs on a domain per country (google.com.pk, google.ae).
  if (/^(news\.|m\.)?google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host)) return 'google'
  // Other websites keep their domain. IP addresses and local names say nothing useful.
  return /^[a-z0-9][a-z0-9.-]{0,50}\.[a-z]{2,}$/.test(host) ? host : null
}

function fromTag(raw: string | null): string | null {
  const tag = raw?.trim().toLowerCase().replace(/\s+/g, '-')
  if (!tag || tag === 'direct' || !/^[a-z0-9][a-z0-9._-]{0,59}$/.test(tag)) return null
  return ALIASES[tag] ?? (SOURCE_LABELS[tag] ? tag : tag.includes('.') ? fromHost(tag) : tag)
}

/** Apps whose built-in browser hides the page you came from but names itself. */
const IN_APP: Array<[string, RegExp]> = [
  ['instagram', /Instagram/i], ['facebook', /FBAN|FBAV|FB_IAB/], ['tiktok', /musical_ly|BytedanceWebview|TikTok/i],
  ['telegram', /Telegram-Android/i], ['snapchat', /Snapchat/i], ['linkedin', /LinkedInApp/i], ['whatsapp', /WhatsApp/i],
]

/** The source of one page load, or null when nothing tells us. */
export function detectSource({ url, referrer, userAgent }: { url: string; referrer: string; userAgent: string }): string | null {
  let page: URL
  try { page = new URL(url) } catch { return null }
  // Coming back from a sign-in provider is not an arrival.
  if (page.pathname.startsWith('/auth/') || page.searchParams.has('error')) return null

  // The sign-in gate moves the original link into ?redirect=, so look for tags there too.
  let q = page.searchParams
  const gated = q.get('redirect')
  if (gated?.includes('?') && !q.has('src') && !q.has('utm_source')) q = new URLSearchParams(gated.slice(gated.indexOf('?') + 1))

  const tag = fromTag(q.get('src')) ?? fromTag(q.get('utm_source'))
  if (tag) return tag

  try {
    const from = new URL(referrer).hostname
    const site = page.hostname.replace(/^www\./, '')
    if (under(from, site)) return null // moving around our own site
    const source = fromHost(from)
    if (source) return source
  } catch { /* no referrer */ }

  if (q.has('gclid')) return 'google'
  if (q.has('ttclid')) return 'tiktok'
  const app = IN_APP.find(([, re]) => re.test(userAgent))
  if (app) return app[0]
  return q.has('fbclid') ? 'facebook' : null
}

// document.referrer stays the same while the visitor moves between pages, so it is read once per page load.
let checked = false

/** Remembers the first known source. Safe to call more than once. */
export function captureSignupSource(): void {
  if (checked || typeof window === 'undefined') return
  checked = true
  try {
    if (localStorage.getItem(KEY)) return
    const source = detectSource({ url: window.location.href, referrer: document.referrer, userAgent: navigator.userAgent })
    if (source) localStorage.setItem(KEY, source)
  } catch { /* storage blocked: the signup counts as direct */ }
}

/** The remembered source, to send with a signup. */
export function getSignupSource(): string | undefined {
  captureSignupSource()
  try { return localStorage.getItem(KEY) ?? undefined } catch { return undefined }
}
