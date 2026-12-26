import { describe, expect, it } from 'vitest'
import { STORAGE_GUARD_SCRIPT } from '@/lib/storageGuard'

const run = (win: object) => new Function('window', STORAGE_GUARD_SCRIPT)(win)
const blocked = () => {
  const win = {} as { localStorage: Storage; sessionStorage: Storage }
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(win, name, { configurable: true, get() { throw new Error('SecurityError') } })
  }
  return win
}

describe('storage guard', () => {
  it('gives the page working storage when the browser blocks it', () => {
    const win = blocked()
    expect(() => win.localStorage).toThrow()
    run(win)
    expect(win.localStorage.getItem('a')).toBeNull()
    win.localStorage.setItem('a', 1 as unknown as string)
    expect(win.localStorage.getItem('a')).toBe('1')
    expect(win.localStorage.length).toBe(1)
    expect(win.localStorage.key(0)).toBe('a')
    expect(win.sessionStorage.getItem('a')).toBeNull()
    win.localStorage.removeItem('a')
    expect(win.localStorage.getItem('a')).toBeNull()
    win.localStorage.setItem('b', '2')
    win.localStorage.clear()
    expect(win.localStorage.length).toBe(0)
  })

  it('also covers browsers where storage is null', () => {
    const win = { localStorage: null, sessionStorage: null } as unknown as { localStorage: Storage }
    run(win)
    expect(win.localStorage.getItem('a')).toBeNull()
  })

  it('leaves working storage alone', () => {
    const real = { getItem: () => 'kept' }
    const win = { localStorage: real, sessionStorage: real }
    run(win)
    expect(win.localStorage).toBe(real)
    expect(win.sessionStorage).toBe(real)
  })
})
