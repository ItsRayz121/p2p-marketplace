import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Wrapper for a tab bar (one child element holding the tab buttons or links). On
 * phones the tabs become equal boxes in rows of two or three, so every tab is
 * visible without scrolling (see `.box-tabs` in globals.css). Mark the active tab
 * with aria-current="page" or aria-selected.
 */
export function BoxTabs({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('box-tabs min-w-0', className)}>{children}</div>
}
