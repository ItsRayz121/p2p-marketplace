'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Menu, X } from 'lucide-react'
import { BrandLogo } from '@/components/ui/BrandLogo'
import { ThemeToggle } from '@/components/ui/ThemeToggle'
import { useAuthStore } from '@/store/auth.store'

// Lightweight header for public marketing pages (homepage). Unlike the
// platform Navbar it has no notification polling or Web3 context, so it can
// render outside the (platform) layout. Guests get Log in / Sign up CTAs;
// authenticated users get a single Dashboard link.
const NAV_LINKS = [
  { href: '/marketplace', label: 'Marketplace' },
  { href: '/ctm', label: 'Community Tokens' },
  { href: '/gas', label: 'Gas Fees' },
  { href: '/community', label: 'Community' },
]

function isActive(pathname: string | null, href: string) {
  return !!pathname && (pathname === href || pathname.startsWith(`${href}/`))
}

export function MarketingHeader() {
  const { user, isLoading } = useAuthStore()
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const firstLinkRef = useRef<HTMLAnchorElement>(null)

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) buttonRef.current?.focus()
  }, [])

  // Navigating (including a link inside the menu) closes it.
  useEffect(() => { setOpen(false) }, [pathname])

  // Move focus into the menu when it opens so keyboard and screen-reader users land on the first link.
  useEffect(() => {
    if (!open) return
    // focus() is ignored while the panel is still hidden, which can last a frame or two after opening
    // (seen with the global reduced-motion rule), so retry for a few frames until it takes.
    let id = 0
    let tries = 0
    const tryFocus = () => {
      const el = firstLinkRef.current
      el?.focus()
      if (el && document.activeElement !== el && tries++ < 10) id = requestAnimationFrame(tryFocus)
    }
    id = requestAnimationFrame(tryFocus)
    return () => cancelAnimationFrame(id)
  }, [open])

  // Escape closes and returns focus to the button; a press or focus outside the menu closes it quietly.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(true) }
    const onPointer = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) close(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open, close])

  return (
    <header className="sticky top-0 z-40 bg-brand-navy border-b border-white/10">
      <div
        ref={wrapRef}
        onBlur={(e) => { if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false) }}
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
        <Link href="/" className="flex items-center gap-2 flex-shrink-0 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0" aria-label="RupChain home">
          <BrandLogo size={32} className="w-8 h-8" />
          {/* Wordmark is hidden only on the narrowest phones so the actions fit; the link keeps its aria-label. */}
          <span className="text-lg font-semibold tracking-[-0.01em] text-white max-[359px]:hidden">RupChain</span>
        </Link>

        <nav className="hidden lg:flex items-center gap-7" aria-label="Main">
          {NAV_LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={isActive(pathname, l.href) ? 'page' : undefined}
              className={`inline-flex min-h-6 items-center whitespace-nowrap text-sm font-medium transition-colors ${isActive(pathname, l.href) ? 'text-white' : 'text-white/70 hover:text-white'}`}
            >
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <ThemeToggle className="text-white/70 hover:text-white hover:bg-white/5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center" />
          {/* While auth hydrates, reserve space without flashing the wrong CTA */}
          {isLoading ? (
            <div className="w-24 min-[420px]:w-28 sm:w-36 h-9" aria-hidden />
          ) : user ? (
            <Link
              href="/dashboard"
              aria-label="Go to dashboard"
              className="px-3 sm:px-4 py-2 min-h-11 inline-flex items-center whitespace-nowrap bg-brand-teal text-brand-navy text-sm font-semibold rounded-lg hover:bg-[#4fd0d1] transition-colors"
            >
              {/* The full label pushes the menu button off narrow phones. */}
              <span className="min-[420px]:hidden">Dashboard</span><span className="max-[419px]:hidden">Go to dashboard</span>
            </Link>
          ) : (
            <>
              {/* On narrow phones (under 420px) Log in moves into the menu so the bar never overflows. */}
              <Link
                href="/login"
                className="px-2 sm:px-4 py-2 min-h-11 inline-flex items-center whitespace-nowrap text-sm font-medium text-white/80 hover:text-white transition-colors max-[419px]:hidden"
              >
                Log in
              </Link>
              <Link
                href="/register"
                className="px-3 sm:px-4 py-2 min-h-11 inline-flex items-center whitespace-nowrap bg-brand-teal text-brand-navy text-sm font-semibold rounded-lg hover:bg-[#4fd0d1] transition-colors"
              >
                Sign up
              </Link>
            </>
          )}
          <button
            ref={buttonRef}
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="marketing-menu"
            aria-label={open ? 'Close menu' : 'Open menu'}
            className="lg:hidden min-w-11 min-h-11 inline-flex items-center justify-center rounded-lg text-white/70 hover:text-white hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            {open ? <X className="w-5 h-5" aria-hidden /> : <Menu className="w-5 h-5" aria-hidden />}
          </button>
        </div>

        {/* Always rendered so it can animate. `invisible` removes it from the tab order and the accessibility tree while closed; the visibility change is instant on open (so focus can move in) and delayed on close (so the fade finishes). */}
        <nav
          id="marketing-menu"
          aria-label="Site menu"
          className={`lg:hidden absolute top-full inset-x-0 bg-brand-navy border-b border-white/10 shadow-card-lg px-4 py-2 ease-out [transition-property:opacity,transform,visibility] [transition-duration:200ms,200ms,0s] motion-reduce:transition-none ${open ? 'visible opacity-100 translate-y-0' : 'invisible opacity-0 -translate-y-2 pointer-events-none [transition-delay:0s,0s,200ms]'}`}
        >
          <ul>
            {NAV_LINKS.map((l, i) => (
              <li key={l.href}>
                <Link
                  ref={i === 0 ? firstLinkRef : undefined}
                  href={l.href}
                  aria-current={isActive(pathname, l.href) ? 'page' : undefined}
                  className={`flex items-center min-h-11 px-2 rounded-lg text-base font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${isActive(pathname, l.href) ? 'text-white bg-white/10' : 'text-white/80 hover:text-white hover:bg-white/5'}`}
                >
                  {l.label}
                </Link>
              </li>
            ))}
            {!isLoading && !user && (
              <li className="min-[420px]:hidden border-t border-white/10 mt-1 pt-1">
                <Link
                  href="/login"
                  className="flex items-center min-h-11 px-2 rounded-lg text-base font-medium text-white/80 hover:text-white hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                >
                  Log in
                </Link>
              </li>
            )}
          </ul>
        </nav>
      </div>
    </header>
  )
}
