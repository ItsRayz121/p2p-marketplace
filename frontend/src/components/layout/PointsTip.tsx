'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'

/** Points to the tasks and rewards while someone waits. Appears only when a screen is slow to load. */
export default function PointsTip({ delayMs = 1200 }: { delayMs?: number }) {
  const [show, setShow] = useState(false)
  useEffect(() => {
    const path = window.location.pathname
    if (path.startsWith('/admin') || path === '/points') return
    const id = setTimeout(() => setShow(true), delayMs)
    return () => clearTimeout(id)
  }, [delayMs])

  if (!show) return null
  return (
    <p className="px-4 text-center text-xs text-text-muted">
      <Link href="/points?tab=tasks" className="underline-offset-2 hover:text-text-secondary hover:underline">
        Complete tasks in Points &amp; Tasks, earn points, swap them for rewards
      </Link>
    </p>
  )
}
