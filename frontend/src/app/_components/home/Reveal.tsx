'use client'
/* Arrivals on scroll for the homepage parts: .apparait (ref-566), .monte
   (ref-564) and titles in .rw (ref-247 #17, words rise once when the title's
   top crosses 90 % of the window). Hidden states only apply once this island
   runs (html.reveal-ready), so without script everything stays visible, and
   whatever is already on screen is marked seen in the same frame. */
import { useLayoutEffect } from 'react'

export function Reveal() {
  useLayoutEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>('.apparait, .monte, .rw'))
    const seen = (el: HTMLElement) => {
      const d = Number(el.dataset.delai || 0)
      if (d) window.setTimeout(() => el.classList.add('vu'), d); else el.classList.add('vu')
    }
    const h = window.innerHeight
    els.forEach((el) => { if (el.getBoundingClientRect().top < h * 0.9) el.classList.add('vu') })
    document.documentElement.classList.add('reveal-ready')
    if (!('IntersectionObserver' in window)) { els.forEach((el) => el.classList.add('vu')); return }
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (!e.isIntersecting) return
      seen(e.target as HTMLElement); io.unobserve(e.target)
    }), { rootMargin: '0px 0px -10% 0px' })
    els.filter((el) => !el.classList.contains('vu')).forEach((el) => io.observe(el))
    // at the very bottom, whatever is on screen is revealed too
    const onScroll = () => {
      if (window.innerHeight + window.scrollY < document.documentElement.scrollHeight - 4) return
      els.forEach((el) => { if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add('vu') })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { io.disconnect(); window.removeEventListener('scroll', onScroll); document.documentElement.classList.remove('reveal-ready') }
  }, [])
  return null
}
