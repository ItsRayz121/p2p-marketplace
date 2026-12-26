'use client'
/* One example trade confirming link by link, beside the rate calculator.
   Parts: ref-456 #1 (step progress: a spring line, done steps fill and draw
   their check, the current one pops) and ref-403 #1 (slide to confirm: the
   thumb wipes ink across the pill, past 90 % it floods, spins, then turns
   teal). The words are the trade room's own (app/(platform)/trade/[id]). The
   values are an example and the card says so. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, BadgeCheck, Check, Pause, Play } from 'lucide-react'
import { Portrait } from '@/app/(auth)/_components/DemoArt'

const NAMES = ['Paid', 'Confirmed', 'On chain', 'Completed']
const LINES = [
  <>Waiting for your payment · <b>Rs 29,200</b></>,
  <><img src="/logos/payment/jazzcash.png" alt="" /> <span><b>You paid Rs 29,200</b> by JazzCash · proof shared</span></>,
  <><span><b>Bilal.trades</b> sent 100 USDT</span> <img src="/logos/chain/bsc.svg" alt="" className="round" /> <span>BEP20</span></>,
  <><span><b>Completed</b> · 100 USDT in your wallet</span></>,
]
const THUMB = 48
const INSET = 3

/** How long the finished trade stays before the example starts over. */
const REST_MS = 5000

type Slide = 'idle' | 'busy' | 'done'

/** Small damped spring, integrated in sub-steps (stiffness, damping, mass 1). */
function springTo(from: number, to: number, v0: number, k: number, c: number, onFrame: (x: number) => void, done?: () => void) {
  let x = from, v = v0, last = performance.now(), id = 0
  const tick = (now: number) => {
    const dt = Math.min((now - last) / 1000, 1 / 30); last = now
    for (let i = 0; i < 4; i++) { const a = -k * (x - to) - c * v; v += a * (dt / 4); x += v * (dt / 4) }
    onFrame(x)
    if (Math.abs(x - to) < 0.3 && Math.abs(v) < 2) { onFrame(to); done?.(); return }
    id = requestAnimationFrame(tick)
  }
  id = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(id)
}

function tween(ms: number, ease: (t: number) => number, onFrame: (t: number) => void, done?: () => void) {
  const t0 = performance.now(); let id = 0
  const tick = (now: number) => {
    const t = Math.min(1, (now - t0) / ms); onFrame(ease(t))
    if (t < 1) id = requestAnimationFrame(tick); else done?.()
  }
  id = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(id)
}
const inOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)
const outQuart = (t: number) => 1 - Math.pow(1 - t, 4)

export function TradeSatellite() {
  // phase: 0 waiting · 1 paid (slide armed) · 2 confirmed, USDT sent · 3 verified on chain · 4 completed
  const [phase, setPhase] = useState(0)
  const [slide, setSlide] = useState<Slide>('idle')
  const [armed, setArmed] = useState(false)
  const [line, setLine] = useState(0)
  const [prevLine, setPrevLine] = useState<number | null>(null)
  const [pop, setPop] = useState(0)

  const root = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLButtonElement>(null)
  const ink = useRef<HTMLDivElement>(null)
  const greyLabel = useRef<HTMLSpanElement>(null)
  const bar = useRef<HTMLSpanElement>(null)

  const timers = useRef(new Set<number>())
  const stops = useRef(new Set<() => void>())
  const xRef = useRef(0)
  const coverRef = useRef(0)
  const phaseRef = useRef(0)
  const slideRef = useRef<Slide>('idle')
  const touched = useRef(false)
  const barL = useRef(0)
  const reduced = useRef(false)
  const [paused, setPaused] = useState(false)
  const [looped, setLooped] = useState(false)
  const pausedRef = useRef(false)
  const visible = useRef(false)
  const waiting = useRef(true) // a run is due as soon as the card is on screen

  const later = (ms: number, fn: () => void) => { const id = window.setTimeout(() => { timers.current.delete(id); fn() }, ms); timers.current.add(id) }
  const clearAll = () => { timers.current.forEach(clearTimeout); timers.current.clear(); stops.current.forEach((s) => s()); stops.current.clear() }
  const run = (stop: () => void) => { stops.current.add(stop); return stop }

  const travel = () => (track.current ? track.current.clientWidth - THUMB - INSET * 2 - 2 : 0)

  // Paint the thumb, the ink and the grey label from x and cover (ref-403 [1.4]).
  const paint = useCallback(() => {
    const w = track.current?.clientWidth ?? 0
    const x = xRef.current, cover = coverRef.current
    if (thumb.current) thumb.current.style.transform = `translateX(${x}px)`
    if (ink.current) {
      // the ink's right edge follows the thumb's centre: R = (1 - cover) × max(0, w − x − 4 − 24)
      ink.current.style.clipPath = `inset(0 ${(1 - cover) * Math.max(0, w - x - (INSET + 1) - THUMB / 2)}px 0 0 round 56px)`
      ink.current.style.opacity = String(Math.min(1, Math.max(cover, x / 20)))
    }
    const p = travel() ? Math.min(1, x / travel()) : 0
    if (greyLabel.current) greyLabel.current.style.opacity = String(1 - Math.max(p, cover))
  }, [])

  const setBar = (target: number) => {
    if (reduced.current) { barL.current = target; if (bar.current) bar.current.style.width = `${target * 100}%`; return }
    run(springTo(barL.current, target, 0, 160, 22, (v) => { barL.current = v; if (bar.current) bar.current.style.width = `${Math.max(0, v) * 100}%` }))
  }

  const lineRef = useRef(0)
  const showLine = (i: number) => { setPrevLine(lineRef.current); lineRef.current = i; setLine(i); later(280, () => setPrevLine(null)) }

  const goPhase = (p: number) => {
    phaseRef.current = p; setPhase(p); setPop((n) => n + 1)
    setBar(Math.min(p, 3) / 3)
  }

  // Commit (ref-403 [1.9]-[1.11]): thumb lands, ink floods, spinner, then done.
  const commit = (v0 = 0) => {
    if (slideRef.current !== 'idle') return
    slideRef.current = 'busy'; setSlide('busy'); setArmed(false)
    const end = travel()
    if (reduced.current) { xRef.current = end; coverRef.current = 1; paint() }
    else {
      run(springTo(xRef.current, end, v0, 520, 42, (x) => { xRef.current = x; paint() }))
      run(tween(360, outQuart, (t) => { coverRef.current = t; paint() }))
    }
    later(reduced.current ? 0 : 800, () => {
      slideRef.current = 'done'; setSlide('done')
      afterConfirm()
    })
  }

  const afterConfirm = () => {
    const d = reduced.current ? 0 : 1
    later(200 * d, () => { goPhase(2); showLine(2) })
    later(1000 * d, () => goPhase(3))
    later(2000 * d, () => { goPhase(4); showLine(3) })
    if (d) later(2000 + REST_MS, again)
  }

  // The example keeps playing for as long as the visitor can see it, and rests when they cannot.
  const again = () => {
    if (pausedRef.current) return
    if (!visible.current || document.hidden) { waiting.current = true; return }
    waiting.current = false
    setLooped(true)
    play()
  }
  const toggle = () => {
    const next = !pausedRef.current
    pausedRef.current = next; setPaused(next)
    waiting.current = false // a run that is due must not restart one the visitor started
    if (next) clearAll(); else play()
  }

  const play = useCallback(() => {
    clearAll()
    touched.current = false
    slideRef.current = 'idle'; setSlide('idle'); setArmed(false)
    xRef.current = 0; coverRef.current = 0; paint()
    phaseRef.current = 0; setPhase(0); lineRef.current = 0; setLine(0); setPrevLine(null)
    barL.current = 0; if (bar.current) bar.current.style.width = '0%'
    later(80, () => setPop((n) => n + 1))
    later(1000, () => { goPhase(1); showLine(1) })
    // the seller slides at 2.2 s unless the visitor has taken the thumb
    later(2200, () => {
      if (touched.current || slideRef.current !== 'idle') return
      const end = travel()
      run(tween(1000, inOut, (t) => { xRef.current = t * end; paint(); if (t > 0.9) setArmed(true) }, () => commit(0)))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paint])

  // Reduced motion: the trade is shown at rest, completed. Otherwise it plays while seen, over and over.
  useEffect(() => {
    reduced.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced.current) {
      phaseRef.current = 4; setPhase(4); lineRef.current = 3; setLine(3)
      slideRef.current = 'done'; setSlide('done')
      requestAnimationFrame(() => { xRef.current = travel(); coverRef.current = 1; paint(); barL.current = 1; if (bar.current) bar.current.style.width = '100%' })
      return
    }
    const el = root.current
    if (!el) return
    const resume = () => {
      if (!visible.current || document.hidden || !waiting.current || pausedRef.current) return
      waiting.current = false
      play()
    }
    const io = new IntersectionObserver((es) => { visible.current = es[es.length - 1]!.isIntersecting; resume() }, { threshold: 0.4 })
    io.observe(el)
    document.addEventListener('visibilitychange', resume)
    const onResize = () => { if (slideRef.current !== 'idle') { xRef.current = travel(); paint() } }
    window.addEventListener('resize', onResize)
    return () => { io.disconnect(); document.removeEventListener('visibilitychange', resume); window.removeEventListener('resize', onResize); clearAll() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Drag (ref-403 [1.6]-[1.8], [1.13]).
  const drag = useRef<{ start: number; x0: number; lastX: number; lastT: number; v: number; moved: boolean } | null>(null)
  const canSlide = phase === 1 && slide === 'idle'

  const onDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!canSlide) return
    touched.current = true
    clearAll()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { start: e.clientX, x0: xRef.current, lastX: e.clientX, lastT: performance.now(), v: 0, moved: false }
  }
  const onMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current; if (!d) return
    const dx = e.clientX - d.start
    if (Math.abs(dx) > 4) d.moved = true
    const now = performance.now(); const dt = Math.max(1, now - d.lastT)
    d.v = ((e.clientX - d.lastX) / dt) * 1000; d.lastX = e.clientX; d.lastT = now
    const end = travel(); let x = d.x0 + dx
    if (x > end) x = end + 8 * (1 - Math.exp(-(x - end) / 40))
    if (x < 0) x = -8 * (1 - Math.exp(x / 40))
    xRef.current = x; paint()
    setArmed(x >= end * 0.9)
  }
  const onUp = () => {
    const d = drag.current; drag.current = null; if (!d) return
    later(REST_MS, () => { if (slideRef.current === 'idle' && !drag.current) again() }) // let go halfway: carry on by itself
    const end = travel(), x = xRef.current
    if (!d.moved) {
      // a tap shows the direction: a 28 px nudge, then home
      run(tween(180, outQuart, (t) => { xRef.current = 28 * t; paint() }, () => run(springTo(28, 0, 0, 520, 42, (v) => { xRef.current = v; paint() }))))
      return
    }
    if (x >= end * 0.9 || (d.v > 900 && x > end * 0.45)) { commit(d.v); return }
    setArmed(false)
    run(springTo(x, 0, d.v, 520, 42, (v) => { xRef.current = v; paint() }))
  }
  const onKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!canSlide || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault(); touched.current = true; clearAll()
    const from = xRef.current, end = travel()
    run(tween(420, inOut, (t) => { xRef.current = from + (end - from) * t; paint() }, () => commit(0)))
  }

  const slideText = slide === 'done' ? 'Payment confirmed' : slide === 'busy' ? 'Confirming…' : 'Seller: slide to confirm payment'

  return (
    <figure ref={root} className="sat" aria-label="An example trade on RupChain, step by step">
      <div className="sat__head">
        <Portrait who="Bilal" size={32} />
        <div className="sat__who">
          <p>Bilal.trades <span className="pill"><BadgeCheck strokeWidth={1.75} aria-hidden />KYC Verified</span></p>
          <p>Example · 100 USDT at Rs 292.00</p>
        </div>
        <button type="button" className="replay" onClick={toggle} hidden={reduced.current} aria-label={paused ? 'Play the example trade' : 'Pause the example trade'}>
          {paused ? <><Play strokeWidth={1.75} aria-hidden /><span className="max-sm:hidden">Play</span></> : <><Pause strokeWidth={1.75} aria-hidden /><span className="max-sm:hidden">Pause</span></>}
        </button>
      </div>

      <div className="steps">
        <div className="track">
          <span ref={bar} className="bar" />
          <div className="dots">
            {NAMES.map((n, i) => {
              const done = i < phase || phase === 4
              const current = !done && i === phase
              return (
                <span
                  key={`${n}-${current ? pop : 0}`}
                  className={`dot${done ? ' is-done' : ''}${current ? ' is-current is-pop' : ''}`}
                  style={{ left: `${(i / 3) * 100}%` }}
                  aria-hidden
                >
                  <span>{i + 1}</span>
                  <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                </span>
              )
            })}
          </div>
        </div>
        <div className="names" aria-hidden>
          {NAMES.map((n, i) => (
            <span key={n} className={i <= phase ? 'on' : ''} style={{ left: `${(i / 3) * 100}%` }}>{n}</span>
          ))}
        </div>
      </div>

      <div className="sat__line" aria-live={looped ? 'off' : 'polite'}>
        {prevLine !== null && prevLine !== line && <p key={`o${prevLine}`} className="out" aria-hidden>{LINES[prevLine]}</p>}
        <LineIn key={line}>{LINES[line]}</LineIn>
      </div>

      <div ref={track} className={`slide${armed ? ' is-armed' : ''}${slide === 'busy' ? ' is-busy' : ''}${slide === 'done' ? ' is-done' : ''}`}>
        <span ref={greyLabel} className="slide__label">{slide === 'idle' ? slideText : ''}</span>
        <div ref={ink} className="slide__ink" aria-hidden><span className="slide__label">{slideText}</span></div>
        <button
          ref={thumb}
          type="button"
          className="slide__thumb"
          disabled={!canSlide}
          aria-label={`${slideText}. Press Enter to confirm.`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onKeyDown={onKey}
        >
          <ArrowRight className="slide__arrow" strokeWidth={2} aria-hidden />
          <svg className="slide__spin" viewBox="0 0 24 24" fill="none" aria-hidden>
            <circle cx="12" cy="12" r="9" stroke="rgb(12 26 41 / .15)" strokeWidth="2.5" />
            <path d="M12 3a9 9 0 0 1 9 9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
          <Check className="slide__check" strokeWidth={2.5} aria-hidden />
        </button>
      </div>

      <div className={`sat__hash${phase >= 2 ? '' : ' wait'}${phase >= 3 ? ' checked' : ''}`}>
        <span>Tx hash <code>0x7a3f…c91e</code></span>
        <span className="ok">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          <span>{phase >= 3 ? 'On-chain verified' : 'Checking on chain…'}</span>
        </span>
      </div>
    </figure>
  )
}

/** A line that rolls in from 8 px below with a 2 px blur (ref-403 [1.10]). */
function LineIn({ children }: { children: React.ReactNode }) {
  const [on, setOn] = useState(false)
  useEffect(() => { const id = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(id) }, [])
  return <p className={on ? '' : 'in'}>{children}</p>
}
