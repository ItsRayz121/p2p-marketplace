'use client'
import { useEffect } from 'react'

/**
 * Copies each column header's text onto the matching body cells as data-label,
 * so admin tables can restack into labelled cards on phones and tablets (see
 * `.admin-tables` in globals.css). Watches for re-renders, sorting and paging.
 */
function label(root: ParentNode) {
  root.querySelectorAll<HTMLTableElement>('table:not(.sr-only):not([data-no-stack])').forEach((table) => {
    const headRow = table.tHead?.rows[table.tHead.rows.length - 1]
    if (!headRow) return
    const names: string[] = []
    for (const th of Array.from(headRow.cells)) {
      const raw = (th.textContent ?? '').replace(/\s+/g, ' ').trim()
      const text = /^actions?$/i.test(raw) ? '' : raw // buttons need no label
      for (let i = 0; i < th.colSpan; i++) names.push(text)
    }
    for (const body of Array.from(table.tBodies)) {
      for (const row of Array.from(body.rows)) {
        let col = 0
        for (const cell of Array.from(row.cells)) {
          const want = cell.colSpan > 1 ? null : names[col] ?? ''
          if (want === null) cell.removeAttribute('data-label')
          else if (cell.getAttribute('data-label') !== want) cell.setAttribute('data-label', want)
          col += cell.colSpan
        }
      }
    }
  })
}

export function AdminTableLabels({ rootId }: { rootId: string }) {
  useEffect(() => {
    const root = document.getElementById(rootId)
    if (!root) return
    let queued = false
    const run = () => { queued = false; label(root) }
    run()
    const mo = new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(run) } })
    // data-label writes are attributes, so observing only childList/text cannot loop.
    mo.observe(root, { childList: true, subtree: true, characterData: true })
    return () => mo.disconnect()
  }, [rootId])
  return null
}
