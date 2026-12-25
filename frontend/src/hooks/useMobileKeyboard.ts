'use client'
import { useEffect, useState } from 'react'
import { isTextField } from '@/lib/keepFocusVisible'

/** Anything smaller than this is browser chrome sliding in or out, not a keyboard. */
const MIN_KEYBOARD_PX = 150

export interface KeyboardViewport {
  /** Distance from the top of the page to the top of the area still on screen. */
  top: number
  /** Height left above the keyboard. */
  height: number
}

/**
 * The area left on screen while a phone's on-screen keyboard is open, or null when it is closed.
 *
 * iOS never resizes the page for the keyboard: it slides the whole page up, which pushes a chat's
 * header off the top. A full-height screen has to size itself to the visual viewport instead.
 */
export function useMobileKeyboard(enabled: boolean): KeyboardViewport | null {
  const [viewport, setViewport] = useState<KeyboardViewport | null>(null)

  useEffect(() => {
    const vv = window.visualViewport
    if (!enabled || !vv || !window.matchMedia('(pointer: coarse)').matches) return

    let width = window.innerWidth
    let fullHeight = Math.max(vv.height, document.documentElement.clientHeight)
    let open = false

    const update = () => {
      // Pinch-zoom also shrinks the visual viewport; leave the layout alone.
      if (vv.scale > 1.1) return
      if (window.innerWidth !== width) {
        width = window.innerWidth
        fullHeight = 0
      }
      fullHeight = Math.max(fullHeight, vv.height, document.documentElement.clientHeight)
      const shrunk = fullHeight - vv.height > MIN_KEYBOARD_PX
      // Once open, wait for the viewport to grow back rather than for blur: tapping Send blurs the field
      // first, and moving the layout at that moment would make the tap miss the button.
      open = shrunk && (open || isTextField(document.activeElement))
      const { offsetTop: top, height } = vv
      setViewport((prev) => {
        if (!open) return null
        return prev && prev.top === top && prev.height === height ? prev : { top, height }
      })
    }

    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    document.addEventListener('focusin', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      document.removeEventListener('focusin', update)
      setViewport(null)
    }
  }, [enabled])

  return viewport
}
