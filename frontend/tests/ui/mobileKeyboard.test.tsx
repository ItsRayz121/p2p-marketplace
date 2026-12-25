import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useMobileKeyboard } from '@/hooks/useMobileKeyboard'

class FakeViewport extends EventTarget { height = 800; offsetTop = 0; scale = 1 }
let vv: FakeViewport
let input: HTMLInputElement
const resize = (height: number, offsetTop = 0) => act(() => { vv.height = height; vv.offsetTop = offsetTop; vv.dispatchEvent(new Event('resize')) })

beforeEach(() => {
  vv = new FakeViewport()
  vi.stubGlobal('visualViewport', vv)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  input = document.body.appendChild(document.createElement('input'))
})
afterEach(() => { input.remove(); vi.unstubAllGlobals() })

describe('useMobileKeyboard', () => {
  it('reports the visible area while typing and clears when the keyboard closes', () => {
    const { result } = renderHook(() => useMobileKeyboard(true))
    expect(result.current).toBeNull()
    input.focus()
    resize(480, 260)
    expect(result.current).toEqual({ top: 260, height: 480 })
    resize(800)
    expect(result.current).toBeNull()
  })

  it('stays open through a blur, so tapping Send does not move the button', () => {
    const { result } = renderHook(() => useMobileKeyboard(true))
    input.focus()
    resize(480)
    input.blur()
    resize(481)
    expect(result.current).toEqual({ top: 0, height: 481 })
  })

  it('ignores browser bars, unfocused resizes and screens that are not chats', () => {
    const { result } = renderHook(() => useMobileKeyboard(true))
    resize(480)
    expect(result.current).toBeNull()
    resize(800); input.focus(); resize(720)
    expect(result.current).toBeNull()
    const off = renderHook(() => useMobileKeyboard(false))
    resize(480)
    expect(off.result.current).toBeNull()
  })
})
