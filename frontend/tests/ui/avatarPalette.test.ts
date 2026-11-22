import { describe, it, expect } from 'vitest'
import { getAvatarColor } from '@/lib/logoRegistry'

// Tailwind 3.4 default palette values for the shades the avatar fallback may use.
const HEX: Record<string, string> = {
  'bg-blue-700': '#1d4ed8', 'bg-green-700': '#15803d', 'bg-purple-700': '#7e22ce', 'bg-orange-700': '#c2410c',
  'bg-red-700': '#b91c1c', 'bg-indigo-700': '#4338ca', 'bg-pink-700': '#be185d', 'bg-teal-700': '#0f766e',
  'bg-cyan-700': '#0e7490', 'bg-amber-700': '#b45309', 'bg-lime-700': '#4d7c0f', 'bg-rose-700': '#be123c',
}
const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const lum = (h: string) => { const n = parseInt(h.slice(1), 16); return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255) }
const whiteOn = (bg: string) => (1 + 0.05) / (lum(bg) + 0.05)

describe('initials avatar fallback colours', () => {
  // The slug -> colour mapping is a hash, so sample many slugs to reach every colour it can return.
  const used = new Set<string>()
  for (let i = 0; i < 3000; i++) used.add(getAvatarColor(`slug-${i}-${(i * 7919).toString(36)}`))

  it('can return every palette entry and nothing outside the known set', () => {
    expect(used.size).toBe(12)
    for (const c of used) expect(HEX[c], `${c} has no known hex`).toBeDefined()
  })

  it('keeps white initials at WCAG AA (4.5:1) on every colour', () => {
    for (const c of used) expect(whiteOn(HEX[c]), c).toBeGreaterThanOrEqual(4.5)
  })
})
