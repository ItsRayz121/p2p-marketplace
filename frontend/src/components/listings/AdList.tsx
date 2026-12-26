'use client'
import type { ReactNode } from 'react'
import { useAdLayout } from '@/lib/adLayout'

/** The column of ads. Compact cards sit closer together and, on small phones, use a little of the page margin. */
export function AdList({ legacyClassName, children }: { legacyClassName: string; children: ReactNode }) {
  return <div className={useAdLayout() === 'legacy' ? legacyClassName : 'space-y-2 max-[409px]:-mx-1.5'}>{children}</div>
}
