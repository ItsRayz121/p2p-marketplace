'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import {
  buildBackup, buildCsv, downloadTextFile, exportFileName, type ExportData,
} from '@/lib/portfolio/exportFile'

/** Shared look of the buttons in the row under the holdings. */
export const TOOL_BUTTON = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-surface px-3 py-2 text-xs font-semibold text-text-primary hover:bg-surface-hover disabled:opacity-60'

interface Props {
  load: () => Promise<ExportData>
  /** The JSON backup is only useful where the user can bring it back (the on-device tracker). */
  includeBackup?: boolean
}

/** Buttons (no wrapper, so they sit in the caller's row) that download everything the user recorded. Files are built in the browser from the user's own data. */
export function ExportMenu({ load, includeBackup = true }: Props) {
  const [busy, setBusy] = useState<'csv' | 'json' | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(kind: 'csv' | 'json') {
    setBusy(kind)
    setError(null)
    try {
      const data = await load()
      if (kind === 'csv') downloadTextFile(exportFileName('csv'), buildCsv(data), 'text/csv')
      else downloadTextFile(exportFileName('json'), buildBackup(data), 'application/json')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not prepare the file. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <button type="button" disabled={busy !== null} onClick={() => run('csv')} className={TOOL_BUTTON}>
        <Download className="h-4 w-4" aria-hidden />{busy === 'csv' ? 'Preparing…' : 'Export CSV'}
      </button>
      {includeBackup && (
        <button type="button" disabled={busy !== null} onClick={() => run('json')} className={TOOL_BUTTON}>
          <Download className="h-4 w-4" aria-hidden />{busy === 'json' ? 'Preparing…' : 'Download backup (JSON)'}
        </button>
      )}
      {error && <span role="alert" className="text-xs text-danger">{error}</span>}
    </>
  )
}
