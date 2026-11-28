import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// Resolve from this file, not process.cwd(), so the test also passes when run from the repo root.
const FRONTEND_ROOT = path.resolve(__dirname, '../..')

// Regression guard for the shared text colour tokens: every text token that carries
// information must stay at WCAG AA (4.5:1) on every background token, in both themes.
const css = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/app/globals.css'), 'utf8')

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no ${selector} block`)
  return css.slice(start, css.indexOf('\n  }', start))
}
function token(b: string, name: string): [number, number, number] {
  const m = b.match(new RegExp(`--color-${name}:\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)`))
  if (!m) throw new Error(`token ${name} not found`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}
const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const lum = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
const ratio = (a: number[], b: number[]) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

const themes = { light: block(':root'), dark: block('.dark') }
const texts = ['text-primary', 'text-secondary', 'text-muted']
const backgrounds = ['canvas', 'surface', 'surface-alt']

describe('design tokens meet WCAG AA', () => {
  for (const [name, b] of Object.entries(themes)) {
    for (const t of texts) {
      for (const bg of backgrounds) {
        it(`${name}: ${t} on ${bg} is at least 4.5:1`, () => {
          expect(ratio(token(b, t), token(b, bg))).toBeGreaterThanOrEqual(4.5)
        })
      }
    }
    it(`${name}: muted stays visually dimmer than secondary`, () => {
      const surface = token(b, 'surface')
      expect(Math.abs(lum(token(b, 'text-muted')) - lum(surface))).toBeLessThan(Math.abs(lum(token(b, 'text-secondary')) - lum(surface)))
    })
  }
})
