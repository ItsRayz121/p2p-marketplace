'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ApiError, blogApi, type TopicIdeas } from '@/lib/api'

/** What people search for on Google, split into "not written yet" and "already covered". */
export function TopicIdeasPanel() {
  const [data, setData] = useState<TopicIdeas | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showCovered, setShowCovered] = useState(false)
  const [copied, setCopied] = useState(false)

  async function load() {
    setLoading(true); setError(null)
    try {
      setData(await blogApi.adminTopicIdeas())
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the topics')
    } finally {
      setLoading(false)
    }
  }

  const open = data?.ideas.filter((i) => !i.coveredBy) ?? []
  const covered = data?.ideas.filter((i) => i.coveredBy) ?? []
  const shown = showCovered ? covered : open

  async function copy() {
    try {
      await navigator.clipboard.writeText(open.map((i) => `${i.query} (${i.countries.join(', ')})`).join('\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { setError('Could not copy the list') }
  }

  return (
    <section className="mb-5 rounded-xl border border-border bg-surface p-4" aria-label="Topic ideas">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-text-primary">What people search for</h2>
          <p className="text-xs text-text-muted">
            {data ? `From Google suggestions, ${new Date(data.checkedAt).toLocaleDateString()}. Updates weekly.` : 'Google searches with no article on our blog yet.'}
          </p>
        </div>
        {data ? (
          <button type="button" onClick={() => void copy()} disabled={open.length === 0} className="px-3 py-1.5 rounded-lg border border-border text-sm font-semibold text-text-primary hover:bg-surface-alt disabled:opacity-50">
            {copied ? 'Copied' : 'Copy list'}
          </button>
        ) : (
          <button type="button" onClick={() => void load()} disabled={loading} className="px-3 py-1.5 rounded-lg border border-border text-sm font-semibold text-text-primary hover:bg-surface-alt disabled:opacity-50">
            {loading ? 'Searching…' : 'Find topics'}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      {data && (
        <>
          <div className="mt-3 flex gap-2">
            {([[false, `Not written (${open.length})`], [true, `Covered (${covered.length})`]] as const).map(([value, label]) => (
              <button key={label} type="button" aria-pressed={showCovered === value} onClick={() => setShowCovered(value)}
                className={`px-3 py-1 rounded-lg text-xs font-medium border ${showCovered === value ? 'bg-primary text-white border-primary' : 'border-border text-text-secondary hover:bg-surface-alt'}`}>
                {label}
              </button>
            ))}
          </div>
          <ul className="mt-3 max-h-80 overflow-y-auto divide-y divide-border">
            {shown.map((i) => (
              <li key={i.query} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
                <span className="text-text-primary">{i.query}</span>
                {i.coveredBy
                  ? <Link href={`/admin/blog/${i.coveredBy.id}`} className="text-xs text-primary hover:underline">{i.coveredBy.title}</Link>
                  : <span className="text-xs text-text-muted">{i.countries.join(', ')}</span>}
              </li>
            ))}
            {shown.length === 0 && <li className="py-3 text-sm text-text-muted">Nothing here.</li>}
          </ul>
        </>
      )}
    </section>
  )
}
