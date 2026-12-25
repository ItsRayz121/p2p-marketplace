/**
 * Keeps the focused field above the on-screen keyboard.
 *
 * Android Chrome resizes the layout for the keyboard (viewport `interactiveWidget:
 * 'resizes-content'`), but iOS Safari and in-app WebViews only shrink the *visual*
 * viewport, so a field low on the page, or inside a fixed sheet with its own scroller,
 * can end up under the keyboard. When a text field gains focus, or the visual viewport
 * shrinks while one has focus, scroll it to the middle of what is still visible.
 */
const TEXT_INPUT = /^(text|search|email|number|tel|url|password|date|datetime-local|time)$/

export function isTextField(el: Element | null): el is HTMLElement {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement) return true
  if (el instanceof HTMLInputElement) return TEXT_INPUT.test(el.type || 'text')
  return el instanceof HTMLElement && el.isContentEditable
}

function reveal(el: HTMLElement) {
  const vv = window.visualViewport
  const viewTop = vv ? vv.offsetTop : 0
  const viewH = vv ? vv.height : window.innerHeight
  const r = el.getBoundingClientRect()
  // Already comfortably visible: leave the page alone.
  if (r.top >= viewTop + 8 && r.bottom <= viewTop + viewH - 8) return
  el.scrollIntoView({ block: 'center', inline: 'nearest' })
}

export function installKeepFocusVisible(): () => void {
  if (typeof window === 'undefined') return () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    clearTimeout(timer)
    // Wait for the keyboard animation to settle before measuring.
    timer = setTimeout(() => {
      const el = document.activeElement
      if (isTextField(el)) reveal(el)
    }, 250)
  }
  const onFocus = (e: FocusEvent) => { if (isTextField(e.target as Element)) schedule() }
  document.addEventListener('focusin', onFocus)
  window.visualViewport?.addEventListener('resize', schedule)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('focusin', onFocus)
    window.visualViewport?.removeEventListener('resize', schedule)
  }
}
