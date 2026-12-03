'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { ArrowLeftRight, Check, Coins, Fuel, Link2, Paperclip, Pause, Play, Plus } from 'lucide-react'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { EntityLogo } from '@/components/ui/EntityLogo'

// A short, self-playing story of what one account does, told as a trade chat:
// a USDT trade for PKR, a community-token trade, and a gas top-up. The three
// chapter rows double as tabs. Names and amounts are examples, not quotes.
// Plays only while on screen, pauses on hover or focus, has a pause button,
// and under reduced motion shows each chapter whole with no autoplay.

export interface DemoToken { id: string; symbol: string; logoUrl?: string | null }
export interface DemoChain { id: string; slug: string; name: string; logoUrl?: string | null }

type Tone = 'dark' | 'light'
type Side = 'left' | 'right'
type Chip = { icon: 'check' | 'clip' | 'link'; text: string }
type Step =
  | { kind: 'msg'; side: Side; who: string; text: string; chip?: Chip }
  | { kind: 'note'; text: string }
  | { kind: 'catalog' }

const STEP_MS = 1900
const HOLD_MS = 3400

const TONE = {
  dark: {
    row: 'border-white/10',
    rowActive: 'bg-white/[0.06]',
    title: 'text-white',
    text: 'text-white/60',
    accent: 'text-brand-teal',
    tile: 'bg-white/[0.07] text-brand-teal',
    ring: 'ring-brand-navy',
    track: 'bg-white/10',
    bar: 'bg-brand-teal',
    stage: 'bg-white/[0.04] border-white/10',
    caption: 'text-white/55',
    left: 'bg-white/[0.09] text-white',
    right: 'bg-brand-teal/[0.16] text-white',
    chip: 'text-brand-teal',
    note: 'bg-white/[0.06] text-white/75',
    fade: 'from-[#111f2e]',
    btn: 'text-white/60 hover:text-white hover:bg-white/10',
    rowHover: 'hover:bg-white/[0.03]',
  },
  light: {
    row: 'border-border',
    rowActive: 'bg-canvas',
    title: 'text-text-primary',
    text: 'text-text-secondary',
    accent: 'text-primary',
    tile: 'bg-primary/10 text-primary',
    ring: 'ring-surface',
    track: 'bg-border',
    bar: 'bg-primary',
    stage: 'bg-canvas border-border',
    caption: 'text-text-muted',
    left: 'bg-surface text-text-primary border border-border',
    right: 'bg-primary/10 text-text-primary',
    chip: 'text-primary',
    note: 'bg-surface text-text-secondary border border-border',
    fade: 'from-canvas',
    btn: 'text-text-muted hover:text-text-primary hover:bg-surface',
    rowHover: 'hover:bg-canvas/60',
  },
} as const

const AVATAR: Record<string, string> = {
  Ahmed: 'bg-amber-500',
  Bilal: 'bg-sky-500',
  Zara: 'bg-rose-500',
  Hamza: 'bg-violet-500',
  You: 'bg-emerald-600',
}

const sidra = 'SIDRA'

function chapters() {
  return [
    {
      key: 'p2p',
      caption: 'Ahmed sells 100 USDT · Bilal pays in rupees',
      steps: [
        { kind: 'msg', side: 'right', who: 'Bilal', text: 'I’ll buy your 100 USDT for Rs 28,000.', chip: { icon: 'check', text: 'Trade opened · JazzCash' } },
        { kind: 'msg', side: 'right', who: 'Bilal', text: 'Sent Rs 28,000 to your JazzCash.', chip: { icon: 'clip', text: 'payment-proof.jpg' } },
        { kind: 'msg', side: 'left', who: 'Ahmed', text: 'Rs 28,000 is in my account. Sending the USDT.', chip: { icon: 'check', text: 'Payment confirmed' } },
        { kind: 'msg', side: 'left', who: 'Ahmed', text: '100 USDT sent to your wallet.', chip: { icon: 'link', text: 'Tx hash checked on chain' } },
        { kind: 'note', text: 'Done. Bilal has 100 USDT, Ahmed has Rs 28,000. Fee: 0%' },
      ] as Step[],
    },
    {
      key: 'ctm',
      caption: `Zara sells ${sidra} · Hamza buys it with rupees`,
      steps: [
        { kind: 'msg', side: 'left', who: 'Zara', text: `Selling 1,000 ${sidra}. Who wants it?`, chip: { icon: 'check', text: 'Sell request posted' } },
        { kind: 'msg', side: 'right', who: 'Hamza', text: `I’ll take all 1,000 ${sidra} for Rs 9,500.`, chip: { icon: 'check', text: 'Bid accepted' } },
        { kind: 'msg', side: 'right', who: 'Hamza', text: 'Paid Rs 9,500 by Easypaisa.', chip: { icon: 'clip', text: 'payment-proof.jpg' } },
        { kind: 'msg', side: 'left', who: 'Zara', text: `Got it. 1,000 ${sidra} sent to your wallet.`, chip: { icon: 'link', text: 'Tx hash shared' } },
        { kind: 'note', text: 'Done. Buying works the same way: post a request, pick the best offer.' },
      ] as Step[],
    },
    {
      key: 'gas',
      caption: 'An airdrop landed, but there’s no TRX to move it',
      steps: [
        { kind: 'msg', side: 'right', who: 'You', text: 'I got an airdrop on TRON, but I have 0 TRX for fees.' },
        { kind: 'msg', side: 'left', who: 'RupChain', text: 'Pick TRON, choose how much TRX, paste your wallet.', chip: { icon: 'check', text: 'TRON · 15 TRX' } },
        { kind: 'msg', side: 'right', who: 'You', text: 'Paid Rs 1,200 by JazzCash.', chip: { icon: 'clip', text: 'payment-proof.jpg' } },
        { kind: 'msg', side: 'left', who: 'RupChain', text: '15 TRX delivered. Your airdrop can move now.', chip: { icon: 'link', text: 'Sent on chain' } },
        { kind: 'catalog' },
      ] as Step[],
    },
  ]
}

function useReducedMotion() {
  const [reduce, setReduce] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    setReduce(mq.matches)
    const on = () => setReduce(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return reduce
}

function Avatar({ who }: { who: string }) {
  if (who === 'RupChain') return <BrandLogo size={24} className="h-6 w-6 shrink-0" />
  return (
    <span aria-hidden className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-semibold text-white ${AVATAR[who] ?? 'bg-slate-500'}`}>
      {who[0]}
    </span>
  )
}

const CHIP_ICON = { check: Check, clip: Paperclip, link: Link2 }

function Bubble({ step, t }: { step: Extract<Step, { kind: 'msg' }>; t: (typeof TONE)[Tone] }) {
  const Icon = step.chip ? CHIP_ICON[step.chip.icon] : null
  const right = step.side === 'right'
  return (
    <div className={`flex items-end gap-2 ${right ? 'flex-row-reverse' : ''}`}>
      <Avatar who={step.who} />
      <div className={`max-w-[82%] rounded-2xl px-3 py-2 ${right ? `rounded-br-md ${t.right}` : `rounded-bl-md ${t.left}`}`}>
        <span className="sr-only">{step.who}: </span>
        <p className="text-[0.8125rem] leading-snug [text-wrap:pretty]">{step.text}</p>
        {step.chip && Icon && (
          <p className={`mt-1 flex items-center gap-1 text-[0.75rem] font-medium ${t.chip}`}>
            <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
            {step.chip.text}
          </p>
        )}
      </div>
    </div>
  )
}

function Catalog({ tokens, chains, t }: { tokens: DemoToken[]; chains: DemoChain[]; t: (typeof TONE)[Tone] }) {
  return (
    <div className={`rounded-2xl px-3 py-3 ${t.left}`}>
      <p className="text-[0.8125rem] font-semibold">{chains.length > 0 ? `Gas on ${chains.length} chains` : 'Gas on every major chain'}</p>
      {chains.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-hidden>
          {chains.slice(0, 14).map((c) => (
            <EntityLogo key={c.id} type="chain" slug={c.slug} logoUrl={c.logoUrl} size="sm" className="bg-white" />
          ))}
        </div>
      )}
      <p className="mt-3 text-[0.8125rem] font-semibold">{tokens.length > 0 ? `${tokens.length} community tokens` : 'Community tokens'}</p>
      {tokens.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-hidden>
          {tokens.slice(0, 14).map((x) => (
            <EntityLogo key={x.id} type="token" slug={x.symbol} logoUrl={x.logoUrl} size="sm" className="bg-white" />
          ))}
        </div>
      )}
      <p className={`mt-3 flex items-center gap-1 text-[0.75rem] font-medium ${t.chip}`}>
        <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        Missing yours? Request it once you sign up
      </p>
    </div>
  )
}

export function AuthDemo({ tone, tokens, chains, minFee }: { tone: Tone; tokens: DemoToken[]; chains: DemoChain[]; minFee: string | null }) {
  const t = TONE[tone]
  const reduce = useReducedMotion()
  const story = chapters()
  const [chapter, setChapter] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [userPaused, setUserPaused] = useState(false)
  const [hover, setHover] = useState(false)
  const [keyFocus, setKeyFocus] = useState(false)
  const [visible, setVisible] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const stageId = useId()

  const steps = story[chapter].steps
  const total = steps.length * STEP_MS + HOLD_MS
  const playing = !reduce && !userPaused && !hover && !keyFocus && visible

  // Only run while the demo is on screen and the tab is visible: on phones it
  // sits below the form and should start when the reader scrolls to it.
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    let onScreen = false
    const update = () => setVisible(onScreen && !document.hidden)
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; update() }, { threshold: 0.35 })
    io.observe(el)
    document.addEventListener('visibilitychange', update)
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', update) }
  }, [])

  useEffect(() => {
    if (!playing) return
    const id = window.setInterval(() => setElapsed((e) => e + 100), 100)
    return () => window.clearInterval(id)
  }, [playing])

  useEffect(() => {
    if (elapsed < total) return
    setChapter((c) => (c + 1) % story.length)
    setElapsed(0)
  }, [elapsed, total, story.length])

  function pick(i: number) {
    setChapter(i)
    setElapsed(0)
  }

  // The first message shows straight away, so a chapter never opens empty.
  const shown = reduce ? steps.length : Math.min(steps.length, Math.floor(elapsed / STEP_MS) + 1)
  const progress = reduce ? 0 : Math.min(1, elapsed / total)

  const rows = [
    {
      icon: ArrowLeftRight,
      title: 'USDT, peer to peer',
      text: 'Pay or get paid in rupees, directly with the other trader',
      side: <span className={`text-sm font-medium ${t.accent}`}>0% fee</span>,
    },
    {
      icon: Coins,
      title: 'Community tokens',
      text: tokens.length > 0 ? `${tokens.length} listed, new ones the day they launch` : 'New listings the day they launch',
      side: <LogoStack ring={t.ring} items={tokens.slice(0, 4).map((x) => ({ key: x.id, type: 'token' as const, slug: x.symbol, logoUrl: x.logoUrl }))} />,
    },
    {
      icon: Fuel,
      title: chains.length > 0 ? `Gas on ${chains.length} chains` : 'Gas top-ups',
      text: minFee ? `Top up any wallet, fee from ${minFee}` : 'Top up any wallet in minutes',
      side: <LogoStack ring={t.ring} items={chains.slice(0, 4).map((c) => ({ key: c.id, type: 'chain' as const, slug: c.slug, logoUrl: c.logoUrl }))} />,
    },
  ]

  return (
    <div
      ref={rootRef}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHover(true) }}
      onPointerLeave={() => setHover(false)}
      // Keyboard focus pauses so a reader can take their time; a mouse click
      // on a tab only switches chapter and keeps playing.
      onFocusCapture={(e) => setKeyFocus((e.target as HTMLElement).matches(':focus-visible'))}
      onBlurCapture={() => setKeyFocus(false)}
    >
      <div
        id={stageId}
        role="tabpanel"
        aria-label={story[chapter].caption}
        className={`relative overflow-hidden rounded-2xl border ${t.stage}`}
      >
        <div className="flex items-center justify-between gap-2 px-3.5 pt-3">
          <p className={`min-w-0 truncate text-[0.75rem] font-medium ${t.caption}`}>
            <span className="sr-only">Example: </span>{story[chapter].caption}
          </p>
          {!reduce && (
            <button
              type="button"
              onClick={() => setUserPaused((p) => !p)}
              aria-label={userPaused ? 'Play demo' : 'Pause demo'}
              className={`-mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 ${t.btn}`}
            >
              {userPaused ? <Play className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /> : <Pause className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />}
            </button>
          )}
        </div>

        {/* Messages stack from the bottom like a chat; older ones scroll up
            under the top fade. Each new one grows its row and rises in. */}
        <div key={chapter} className={`demo-swap flex flex-col justify-end ${reduce ? '' : 'h-[16.5rem] overflow-hidden'} gap-2 px-3.5 pb-3.5 pt-1 ${reduce ? '' : 'sm:h-[15rem] [@media(min-width:1024px)_and_(max-height:720px)]:h-[10.5rem]'}`}>
          {steps.slice(0, shown).map((s, i) => (
            <div key={i} className="demo-step grid">
              <div className="min-h-0">
                {s.kind === 'msg' && <Bubble step={s} t={t} />}
                {s.kind === 'note' && (
                  <p className={`mx-auto w-fit max-w-[92%] rounded-xl px-3 py-1.5 text-center text-[0.75rem] font-medium leading-snug ${t.note}`}>{s.text}</p>
                )}
                {s.kind === 'catalog' && <Catalog tokens={tokens} chains={chains} t={t} />}
              </div>
            </div>
          ))}
        </div>
        {!reduce && <div aria-hidden className={`pointer-events-none absolute inset-x-0 top-9 h-8 bg-gradient-to-b ${t.fade} to-transparent`} />}
      </div>

      <ul role="tablist" aria-label="What your account does" className="mt-3 flex flex-col gap-1">
        {rows.map((r, i) => {
          const active = i === chapter
          const Icon = r.icon
          return (
            <li key={r.title} role="presentation">
              <button
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={stageId}
                onClick={() => pick(i)}
                className={`relative flex w-full items-center gap-3.5 overflow-hidden rounded-xl px-2.5 py-2.5 text-left [@media(min-width:1024px)_and_(max-height:720px)]:py-1.5 transition-colors duration-150 ${active ? t.rowActive : t.rowHover}`}
              >
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${t.tile}`}>
                  <Icon className="h-5 w-5" strokeWidth={1.75} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-[0.9375rem] font-semibold ${t.title}`}>{r.title}</span>
                  <span className={`mt-0.5 block text-sm leading-snug [text-wrap:pretty] ${t.text} [@media(min-width:1024px)_and_(max-height:820px)]:hidden`}>{r.text}</span>
                </span>
                {r.side}
                {active && !reduce && (
                  <span aria-hidden className={`absolute inset-x-2.5 bottom-0 h-0.5 overflow-hidden rounded-full ${t.track}`}>
                    <span className={`block h-full origin-left rounded-full transition-transform duration-100 ease-linear ${t.bar}`} style={{ transform: `scaleX(${progress})` }} />
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function LogoStack({ items, ring }: { items: { key: string; type: 'token' | 'chain'; slug: string; logoUrl?: string | null }[]; ring: string }) {
  if (items.length === 0) return null
  return (
    <span className="flex shrink-0 pl-1.5" aria-hidden>
      {items.map((i) => (
        <EntityLogo key={i.key} type={i.type} slug={i.slug} logoUrl={i.logoUrl} size="sm" className={`-ml-1.5 bg-white ring-2 ${ring}`} />
      ))}
    </span>
  )
}
