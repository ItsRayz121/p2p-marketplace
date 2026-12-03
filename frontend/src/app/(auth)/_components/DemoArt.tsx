'use client'
import { useId } from 'react'

// Small flat illustrations for the sign-in demo: a portrait for each example
// trader and a rupee badge. Drawn inline so they never load late or 404, and
// so the example people are clearly illustrations, not real users.

type Person = {
  bg: string
  skin: string
  shade: string
  shirt: string
  hair: string
  style: 'short' | 'side' | 'curly' | 'scarf'
  beard?: boolean
  glasses?: boolean
}

const PEOPLE: Record<string, Person> = {
  Ahmed: { bg: '#f59e0b', skin: '#c98d62', shade: '#a8714b', shirt: '#1e3a5f', hair: '#1f1712', style: 'short', beard: true },
  Bilal: { bg: '#38bdf8', skin: '#b97f56', shade: '#966040', shirt: '#334155', hair: '#18120e', style: 'side', glasses: true },
  Hamza: { bg: '#8b5cf6', skin: '#d29a6f', shade: '#b07c55', shirt: '#0f766e', hair: '#2a1d15', style: 'curly' },
  Zara: { bg: '#fb7185', skin: '#d9a47b', shade: '#b8845d', shirt: '#9f1239', hair: '#be123c', style: 'scarf' },
}

export function hasPortrait(who: string) {
  return who in PEOPLE
}

export function Portrait({ who, size = 28, className = '' }: { who: string; size?: number; className?: string }) {
  const clip = `pc${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const p = PEOPLE[who]
  if (!p) return null
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden className={`shrink-0 rounded-full ${className}`}>
      <defs>
        <clipPath id={clip}><circle cx="20" cy="20" r="20" /></clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect width="40" height="40" fill={p.bg} />
        {p.style === 'scarf' ? (
          <>
            {/* dupatta over the hair and shoulders */}
            <path d="M20 6.5c-6.6 0-10.6 5-10.6 11.2 0 3.6 1.3 6.6 3.4 8.7C8.4 28.3 5 32.4 5 40h30c0-7.6-3.4-11.7-7.8-13.6 2.1-2.1 3.4-5.1 3.4-8.7C30.6 11.5 26.6 6.5 20 6.5z" fill={p.hair} />
            <ellipse cx="20" cy="18.6" rx="6.1" ry="7.2" fill={p.skin} />
            <path d="M13.8 16.2c1-4.2 3.4-6.2 6.2-6.2s5.2 2 6.2 6.2c-1.6-1.9-3.8-2.9-6.2-2.9s-4.6 1-6.2 2.9z" fill="#881337" />
          </>
        ) : (
          <>
            <path d="M4 40c0-7.6 6.6-12.6 16-12.6S36 32.4 36 40z" fill={p.shirt} />
            <path d="M16.6 23h6.8v5.6c-1 1.2-2.2 1.8-3.4 1.8s-2.4-.6-3.4-1.8z" fill={p.shade} />
            <path d="M17 28.2l3 3.2 3-3.2" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="1.1" strokeLinejoin="round" />
            <ellipse cx="12.9" cy="18.4" rx="1.3" ry="1.9" fill={p.shade} />
            <ellipse cx="27.1" cy="18.4" rx="1.3" ry="1.9" fill={p.shade} />
            <ellipse cx="20" cy="17.4" rx="7" ry="8" fill={p.skin} />
            {p.beard && (
              <path d="M13.1 17.6c.1 5.4 3.1 8.6 6.9 8.6s6.8-3.2 6.9-8.6c-.8 2-1.9 3.1-3.1 3.3-1.1.2-2.3-.7-3.8-.7s-2.7.9-3.8.7c-1.2-.2-2.3-1.3-3.1-3.3z" fill={p.hair} />
            )}
            {p.style === 'short' && (
              <path d="M12.8 16.4c-.6-5.6 2.6-9.4 7.4-9.4 4.9 0 7.8 3.6 7 9.4-.6-2.4-1.8-3.9-3.4-4.5-2.4 1.2-6.2 1.4-8.8.6-1.1.9-1.9 2.2-2.2 3.9z" fill={p.hair} />
            )}
            {p.style === 'side' && (
              <path d="M12.7 16.8c-.9-6 2.6-10 7.6-10 4.6 0 7.8 3.2 7.1 9.6-.4-2.3-1.4-3.8-2.8-4.6-3.6.4-7.9-.2-10.2-1.9-.9 1.9-1.4 4.2-1.7 6.9z" fill={p.hair} />
            )}
            {p.style === 'curly' && (
              <path d="M12.6 17c-1.6-3.3-.6-6.6 1.8-7.9.6-2.4 3.3-3.6 5.6-2.7 2.4-.9 5 .3 5.7 2.6 2.6 1.2 3.4 4.6 1.8 8-.5-2.3-1.6-3.9-3.2-4.6-1.2.9-2.7 1.1-4.3.6-1.6.5-3.2.3-4.5-.6-1.4.9-2.4 2.4-2.9 4.6z" fill={p.hair} />
            )}
            {p.glasses && (
              <g fill="none" stroke="#0f172a" strokeWidth="1">
                <rect x="14.6" y="15.6" width="4.4" height="3.2" rx="1.2" />
                <rect x="21" y="15.6" width="4.4" height="3.2" rx="1.2" />
                <path d="M19 17h2" />
              </g>
            )}
          </>
        )}
      </g>
    </svg>
  )
}

// Rupee badge: the flag of Pakistan in a coin, the usual way fiat currencies
// are marked next to token logos.
const STAR = (() => {
  const cx = 17.3, cy = 8.4, R = 2.1, r = 0.85, pts: string[] = []
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2 + 0.35
    const rad = i % 2 === 0 ? R : r
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`)
  }
  return pts.join(' ')
})()

export function PkrBadge({ size = 16, className = '' }: { size?: number; className?: string }) {
  const id = `pkr${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className={`shrink-0 rounded-full ring-1 ring-black/10 ${className}`}>
      <defs>
        <clipPath id={`${id}c`}><circle cx="12" cy="12" r="12" /></clipPath>
        <mask id={`${id}m`}>
          <rect width="24" height="24" fill="#fff" />
          <circle cx="16.6" cy="10.2" r="4.6" fill="#000" />
        </mask>
      </defs>
      <g clipPath={`url(#${id}c)`}>
        <rect width="24" height="24" fill="#01411c" />
        <rect width="6" height="24" fill="#fff" />
        <circle cx="14.8" cy="12.6" r="5.6" fill="#fff" mask={`url(#${id}m)`} />
        <polygon points={STAR} fill="#fff" />
      </g>
    </svg>
  )
}
