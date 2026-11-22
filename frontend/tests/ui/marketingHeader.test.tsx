import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const nav = vi.hoisted(() => ({ pathname: '/' }))
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }))
vi.mock('@/components/ui/BrandLogo', () => ({ BrandLogo: () => <span /> }))
vi.mock('@/components/ui/ThemeToggle', () => ({ ThemeToggle: () => <button type="button">Theme</button> }))

import { MarketingHeader } from '@/components/layout/MarketingHeader'
import { useAuthStore } from '@/store/auth.store'

beforeEach(() => { nav.pathname = '/'; useAuthStore.setState({ user: null, isLoading: false }) })
afterEach(cleanup)

const menuButton = () => screen.getByRole('button', { name: /menu/i })
const menu = () => document.getElementById('marketing-menu') as HTMLElement

describe('marketing header mobile menu', () => {
  it('is closed by default, labelled, and wired to the panel with aria-controls', () => {
    render(<MarketingHeader />)
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton()).toHaveAttribute('aria-controls', 'marketing-menu')
    expect(menuButton()).toHaveAccessibleName('Open menu')
    expect(menu().className).toContain('invisible') // out of the tab order and accessibility tree while closed
  })

  it('opens, moves focus to the first link and lists only the existing routes', async () => {
    const user = userEvent.setup()
    render(<MarketingHeader />)
    await user.click(menuButton())
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')
    expect(menuButton()).toHaveAccessibleName('Close menu')
    expect(menu().className).not.toContain('invisible')
    const links = Array.from(menu().querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')])
    expect(links).toEqual([
      ['Marketplace', '/marketplace'], ['Community Tokens', '/ctm'], ['Gas Fees', '/gas'], ['Community', '/community'], ['Log In', '/login'],
    ])
    await waitFor(() => expect(document.activeElement).toBe(menu().querySelector('a')))
  })

  it('Escape closes it and puts focus back on the menu button', async () => {
    const user = userEvent.setup()
    render(<MarketingHeader />)
    await user.click(menuButton())
    await user.keyboard('{Escape}')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(document.activeElement).toBe(menuButton())
  })

  it('closes when the user taps outside it or tabs out of it', async () => {
    const user = userEvent.setup()
    render(<><MarketingHeader /><button type="button">Outside</button></>)
    await user.click(menuButton())
    await user.click(screen.getByRole('button', { name: 'Outside' }))
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    await user.click(menuButton())
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')
    act(() => screen.getByRole('button', { name: 'Outside' }).focus())
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
  })

  it('marks the current page in the menu', async () => {
    nav.pathname = '/gas/tron'
    const user = userEvent.setup()
    render(<MarketingHeader />)
    await user.click(menuButton())
    const current = Array.from(menu().querySelectorAll('a[aria-current="page"]')).map((a) => a.textContent)
    expect(current).toEqual(['Gas Fees'])
  })

  it('does not touch sign-in: signed-in users get the dashboard link and no Log In', () => {
    useAuthStore.setState({ user: { id: 'u' } as never, isLoading: false })
    render(<MarketingHeader />)
    expect(screen.getByRole('link', { name: 'Go to Dashboard' })).toHaveAttribute('href', '/dashboard')
    expect(screen.queryByRole('link', { name: 'Log In' })).toBeNull()
  })

  it('uses no animation outside reduced-motion control', () => {
    render(<MarketingHeader />)
    expect(menu().className).toContain('motion-reduce:transition-none')
  })
})
