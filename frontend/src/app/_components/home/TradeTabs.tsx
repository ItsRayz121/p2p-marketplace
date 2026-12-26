'use client'
/* How a trade works. Part: ref-572 #4 (a tab list beside a tinted stage; each
   tab plays a short scene of the product for 9 s with a progress bar under it,
   then the next tab opens; Replay restarts the scene; paused off screen).
   The scenes are RupChain's own trade room, rebuilt small, with its real
   button words. Names and amounts are an example. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { BadgeCheck, Check, RotateCcw, ShieldCheck } from 'lucide-react'
import { Portrait } from '@/app/(auth)/_components/DemoArt'

const DURATION = 9000

const TABS = [
  { title: 'Choose an offer', desc: 'Pick a verified trader by their rate, limits and record. You trade at the rate the ad shows.', tint: '#eef3f8' },
  { title: 'Pay and share proof', desc: 'Pay the seller directly with JazzCash, Easypaisa or bank transfer, then upload the payment proof in the chat.', tint: '#fbf1e1' },
  { title: 'Get USDT, checked on chain', desc: 'The seller confirms your payment and sends the USDT. RupChain checks the transaction hash on the blockchain.', tint: '#e6f4f3' },
  { title: 'If something goes wrong', desc: 'Open a dispute from the trade. Real people review the chat, the payment proof and the transaction, then decide.', tint: '#f5eeee' },
] as const

/** Beat clock for a scene: returns how many beats have passed. Restarts when the scene remounts. */
const prefersReduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

function useBeats(times: number[]) {
  const [n, setN] = useState(0)
  useEffect(() => {
    // reduced motion: the scene is shown at its end, nothing steps
    if (prefersReduced()) { setN(times.length); return }
    const ids = times.map((t, i) => window.setTimeout(() => setN(i + 1), t))
    return () => ids.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return n
}

/** Types `text` letter by letter from `start` ms, `speed` ms a letter. */
function useTyped(text: string, start: number, speed: number) {
  const [k, setK] = useState(0)
  useEffect(() => {
    if (prefersReduced()) { setK(text.length); return }
    const ids: number[] = []
    for (let i = 1; i <= text.length; i++) ids.push(window.setTimeout(() => setK(i), start + i * speed))
    return () => ids.forEach(clearTimeout)
  }, [text, start, speed])
  return { shown: text.slice(0, k), typing: k > 0 && k < text.length, done: k === text.length }
}

const on = (b: boolean, base: string) => `${base}${b ? ' on' : ''}`

function RoomTop({ status, tone }: { status: string; tone?: 'teal' | 'warn' }) {
  return (
    <div className="room__top">
      <Portrait who="Bilal" size={32} />
      <div className="room__who">
        <p>Bilal.trades</p>
        <p>100 USDT · Rs 29,200</p>
      </div>
      <span className={`tag${tone === 'teal' ? ' tag--teal' : tone === 'warn' ? ' tag--warn' : ''}`}>{status}</span>
    </div>
  )
}

function SceneOffers() {
  const b = useBeats([600, 1300, 2000, 3500, 4400, 4700])
  const amount = useTyped('29,200', 2400, 110)
  const rows = [
    { n: 'Usman.exchange', r: '3,017 trades · 99.6%', p: '292.90', rails: ['payment/jazzcash.png', 'bank/_generic.svg'] },
    { n: 'Bilal.trades', r: '1,284 trades · 99.1%', p: '292.00', rails: ['payment/jazzcash.png', 'payment/easypaisa.png'] },
    { n: 'Sana_PK', r: '642 trades · 98.4%', p: '292.60', rails: ['payment/easypaisa.png', 'bank/_generic.svg'] },
  ]
  const hover = b >= 2 ? 1 : b >= 1 ? 0 : -1
  return (
    <div className="demo-in">
      <div className="card offers">
        <div className="offers__head"><b>Buy USDT</b><span>Rate per USDT</span></div>
        {rows.map((r, i) => (
          <div key={r.n} className={`offer${hover === i ? ' hover' : ''}`}>
            <span className="offer__name">{r.n}</span>
            <span className="offer__price">Rs {r.p}</span>
            <span className="offer__rec">{r.r}</span>
            <span className="offer__rails">{r.rails.map((l) => <img key={l} src={`/logos/${l}`} alt="" />)}</span>
          </div>
        ))}
      </div>
      <div className={on(b >= 3, 'card sheet pop-in')}>
        <div className="sheet__row"><span>You pay</span><span>Limit Rs 5,000 – 150,000</span></div>
        <div className="sheet__field">{amount.shown || <span>Amount in PKR</span>}{amount.typing && <i className="caret" />}<span>PKR</span></div>
        <div className={on(b >= 4, 'sheet__row fade-in')}><span>You get</span><b>100.00 USDT</b></div>
        <div className={`act${b === 5 ? ' is-down' : ''}${b >= 6 ? ' done' : ''}`}>{b >= 6 ? 'Trade opened' : 'Buy USDT'}</div>
      </div>
    </div>
  )
}

function SceneProof() {
  const b = useBeats([500, 1500, 2600, 2700, 4300, 4600, 5600])
  return (
    <div className="card room">
      <RoomTop status={b >= 6 ? 'Paid' : 'Waiting for payment'} tone={b >= 6 ? 'teal' : undefined} />
      <div className="room__chat">
        <span className="bub bub--sys turn">Trade opened · 100 USDT for Rs 29,200</span>
        <span className={on(b >= 1, 'bub turn fade-in')}>Send to my<img className="sq" src="/logos/payment/jazzcash.png" alt="" />JazzCash 0300•••4521, Bilal A.</span>
        <span className={on(b >= 2, 'bub bub--me turn fade-in')}>Sending now</span>
        <div className={on(b >= 3, 'proof fade-in')}>
          <img src="/logos/payment/jazzcash.png" alt="" />
          <div className="proof__t">
            <p>Payment proof</p>
            <p>JazzCash · TID 11638294017</p>
            <div className={on(b >= 4, 'proof__bar')}><i /></div>
          </div>
        </div>
        <span className={on(b >= 7, 'bub bub--sys turn fade-in')}><Check strokeWidth={2} aria-hidden />Waiting for the seller to confirm they received your payment.</span>
      </div>
      <div className={`act${b === 5 ? ' is-down' : ''}${b >= 6 ? ' done' : ''}`}>{b >= 6 ? 'Payment proof uploaded' : 'Upload Payment Proof'}</div>
    </div>
  )
}

function SceneChain() {
  const b = useBeats([700, 1000, 1900, 3400, 4800, 5100])
  const hash = useTyped('0x7a3f…c91e', 2000, 70)
  return (
    <div className="card room">
      <RoomTop status={b >= 6 ? 'Completed' : b >= 2 ? 'Payment confirmed' : 'Paid'} tone={b >= 2 ? 'teal' : undefined} />
      <div className="room__chat">
        <span className="bub bub--me turn"><img className="sq" src="/logos/payment/jazzcash.png" alt="" />Paid Rs 29,200 · proof uploaded</span>
        <span className={on(b >= 2, 'bub bub--sys turn fade-in')}><Check strokeWidth={2} aria-hidden />Seller confirmed payment received</span>
        <span className={on(b >= 3, 'bub turn fade-in')}>Sent 100 USDT on<img src="/logos/chain/bsc.svg" alt="" />BEP20</span>
        <div className={on(b >= 3, 'hashrow fade-in')}>
          <span>Tx <code>{hash.shown}{hash.typing && <i className="caret" />}</code></span>
          <span className={b >= 4 ? 'tag tag--teal' : 'tag'}>{b >= 4 ? <><ShieldCheck strokeWidth={1.75} aria-hidden />On-chain verified</> : 'Checking…'}</span>
        </div>
        <span className={on(b >= 6, 'bub bub--sys turn fade-in')}><Check strokeWidth={2} aria-hidden />Completed · 100 USDT in your wallet</span>
      </div>
      <div className={`act${b === 1 ? ' is-down' : ''}${b >= 2 && b < 5 ? ' act--soft' : ''}${b === 5 ? ' is-down' : ''}${b >= 6 ? ' done' : ''}`}>
        {b < 2 ? 'Confirm Payment Received' : b < 6 ? 'I\'ve Received the Crypto — Confirm' : 'Trade completed'}
      </div>
    </div>
  )
}

function SceneDispute() {
  const b = useBeats([800, 1100, 2100, 2900, 3600, 3900, 5000])
  const reasons = ['Payment not received', 'Crypto not sent', 'Wrong amount', 'Fake payment proof', 'Counterparty unresponsive']
  const pick = b >= 4 ? 1 : b >= 3 ? 0 : -1
  return (
    <div className="card room">
      <RoomTop status={b >= 6 ? 'Dispute in progress' : 'Paid'} tone={b >= 6 ? 'warn' : undefined} />
      {b < 2 ? (
        <div className="room__chat">
          <span className="bub bub--me turn"><img className="sq" src="/logos/payment/jazzcash.png" alt="" />Paid Rs 29,200 · proof uploaded</span>
          <span className="bub bub--me">Still waiting for the USDT</span>
          <div className={`act act--soft${b === 1 ? ' is-down' : ''}`}>Open Dispute</div>
        </div>
      ) : (
        <div className="room__chat">
          <p className="offer__name">Why are you opening a dispute?</p>
          <div className="reasons">
            {reasons.map((r, i) => <span key={r} className={`reason${pick === i ? ' on' : ''}`}><i />{r}</span>)}
          </div>
          <div className={`act${b === 5 ? ' is-down' : ''}${b >= 6 ? ' done' : ''}`}>{b >= 6 ? 'Dispute opened' : 'Open Dispute'}</div>
          <span className={on(b >= 7, 'bub bub--sys turn fade-in')}><BadgeCheck strokeWidth={1.75} aria-hidden />The team reviews the chat, the proof and the transaction</span>
        </div>
      )}
    </div>
  )
}

const SCENES = [SceneOffers, SceneProof, SceneChain, SceneDispute]

export function TradeTabs() {
  const [cur, setCur] = useState(0)
  const [take, setTake] = useState(0) // remounts the scene on Replay
  const [down, setDown] = useState(-1)
  const [entering, setEntering] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const fills = useRef<(HTMLSpanElement | null)[]>([])
  const tabsRef = useRef<(HTMLButtonElement | null)[]>([])
  const anim = useRef<Animation | null>(null)
  const visible = useRef(false)
  const seen = useRef(false)
  const curRef = useRef(0)

  const show = useCallback((i: number, pressKey = true) => {
    anim.current?.cancel()
    curRef.current = i
    setCur(i); setTake((t) => t + 1); setEntering(true)
    requestAnimationFrame(() => requestAnimationFrame(() => setEntering(false)))
    if (pressKey) { setDown(i); window.setTimeout(() => setDown(-1), 180) }
    const fill = fills.current[i]
    if (fill && typeof fill.animate === 'function') {
      const a = fill.animate([{ width: '0%' }, { width: '100%' }], { duration: DURATION, easing: 'linear', fill: 'forwards' })
      if (!visible.current) a.pause()
      a.onfinish = () => show((i + 1) % TABS.length)
      anim.current = a
    }
  }, [])

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const el = stage.current
    if (!el) return
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      visible.current = e.isIntersecting && !reduced
      // the scene mounted at page load: play it from its start the first time it is actually seen
      if (visible.current && !seen.current) { seen.current = true; show(curRef.current, false); return }
      if (!anim.current) return
      if (visible.current) anim.current.play(); else anim.current.pause()
    }), { threshold: 0.25 })
    io.observe(el)
    show(0, false)
    return () => { io.disconnect(); anim.current?.cancel() }
  }, [show])

  // Arrow keys move between tabs (WAI-ARIA tabs, automatic activation).
  const onKey = (e: React.KeyboardEvent) => {
    const n = TABS.length
    let next = -1
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (cur + 1) % n
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (cur - 1 + n) % n
    if (e.key === 'Home') next = 0
    if (e.key === 'End') next = n - 1
    if (next < 0) return
    e.preventDefault(); show(next); tabsRef.current[next]?.focus()
  }

  const Scene = SCENES[cur]
  return (
    <div className="tabs" style={{ ['--tint' as string]: TABS[cur].tint }}>
      <div className="tabs__list" role="tablist" aria-label="How a trade works" aria-orientation="vertical" onKeyDown={onKey}>
        {TABS.map((t, i) => (
          <button
            key={t.title}
            ref={(el) => { tabsRef.current[i] = el }}
            type="button"
            role="tab"
            id={`trade-tab-${i}`}
            aria-selected={cur === i}
            aria-controls="trade-stage"
            tabIndex={cur === i ? 0 : -1}
            className={`tab${cur === i ? ' is-on' : ''}`}
            onClick={() => show(i)}
          >
            <span className="tab__row">
              <kbd className={`key${down === i ? ' is-down' : ''}`}>{i + 1}</kbd>
              <span className="tab__title">{t.title}</span>
            </span>
            <span className="tab__more"><span><span className="tab__desc">{t.desc}</span></span></span>
            <span className="tab__track"><span ref={(el) => { fills.current[i] = el }} className="tab__fill" /></span>
          </button>
        ))}
      </div>
      <div ref={stage} className="stage" id="trade-stage" role="tabpanel" aria-labelledby={`trade-tab-${cur}`}>
        <button type="button" className="replay" onClick={() => show(cur, false)}>
          <RotateCcw strokeWidth={1.75} aria-hidden />Replay
        </button>
        <div className={`demo${entering ? ' is-in' : ''}`} key={take}>
          <Scene />
        </div>
      </div>
    </div>
  )
}
