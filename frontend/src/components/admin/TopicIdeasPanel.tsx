'use client'

import { Hint } from '@/components/ui/Hint'
import { useState } from 'react'
import Link from 'next/link'
import { ApiError, blogApi, type TopicIdeas } from '@/lib/api'

// Seen by enough people, but below the top results: improving that page or article pays off fastest.
const nearlyThere = (q: { impressions: number; position: number }) => q.impressions >= 10 && q.position > 4 && q.position <= 30

type Tab = 'open' | 'news' | 'site' | 'covered'

/** Article ideas: open searches, this week's headlines, our own Google searches, and what is already covered. */
export function TopicIdeasPanel() {
  const [data, setData] = useState<TopicIdeas | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('open')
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

  const open = data?.ideas.filter((i) => !i.coveredBy && !i.page?.answers) ?? []
  const covered = data?.ideas.filter((i) => i.coveredBy || i.page?.answers) ?? []
  const siteQueries = data?.site.status === 'ok' ? [...data.site.queries].sort((a, b) => Number(nearlyThere(b)) - Number(nearlyThere(a)) || b.impressions - a.impressions) : []
  const shown = tab === 'covered' ? covered : open
  const tabs: [Tab, string][] = [['open', `Not written (${open.length})`], ['news', `Trending (${(data?.trending.length ?? 0) + (data?.news.length ?? 0)})`], ['site', 'Your site'], ['covered', `Covered (${covered.length})`]]

  async function copy() {
    try {
      await navigator.clipboard.writeText(open.map((i) => `${i.query} (${i.countries.join(', ')})`).join('\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { setError('Could not copy the list') }
  }

  return (
    <section className="mb-5 rounded-xl border border-border bg-surface px-4 py-3" aria-label="Topic ideas">
      <div className="flex items-center justify-between gap-3">
        <h2 className="min-w-0 text-sm font-bold text-text-primary">What people search for
          <Hint className="ml-1.5" title="What people search for">
            Google and YouTube searches, crypto news and your own Google traffic. Updates every Monday and Thursday.
            {data && <p>Last checked {new Date(data.checkedAt).toLocaleDateString()}.</p>}
          </Hint>
        </h2>
        {data ? (
          <button type="button" onClick={() => void copy()} disabled={open.length === 0} className="shrink-0 px-3 py-1.5 rounded-lg border border-border text-sm font-semibold text-text-primary hover:bg-surface-alt disabled:opacity-50">
            {copied ? 'Copied' : 'Copy list'}
          </button>
        ) : (
          <button type="button" onClick={() => void load()} disabled={loading} className="shrink-0 px-3 py-1.5 rounded-lg border border-border text-sm font-semibold text-text-primary hover:bg-surface-alt disabled:opacity-50">
            {loading ? 'Searching…' : 'Find topics'}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      {data && (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {tabs.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)}
                className={`px-3 py-1 rounded-lg text-xs font-medium border ${tab === value ? 'bg-primary text-white border-primary' : 'border-border text-text-secondary hover:bg-surface-alt'}`}>
                {label}
              </button>
            ))}
          </div>
          {tab === 'site' && data.site.status !== 'ok' ? (
            <p className="mt-3 text-sm text-text-secondary">
              {data.site.status === 'error' ? data.site.message : 'Search Console is not connected yet. Once it is, the real searches that bring people to your site show here.'}
            </p>
          ) : (
            <ul className="mt-3 max-h-80 overflow-y-auto divide-y divide-border">
              {tab === 'news' && data.trending.map((t) => (
                <li key={`${t.country}-${t.query}`} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
                  <span className="text-text-primary">{t.query}<span className="ml-2 text-xs font-semibold text-success">Trending search</span></span>
                  <span className="text-xs text-text-muted">{t.traffic && `${t.traffic} searches · `}{t.country}</span>
                </li>
              ))}
              {tab === 'news' && data.news.map((n) => (
                <li key={n.link} className="py-2 text-sm">
                  <a href={n.link} target="_blank" rel="noopener noreferrer" className="text-text-primary hover:text-primary hover:underline">{n.title}</a>
                  <p className="text-xs text-text-muted">{n.source}, {new Date(n.publishedAt).toLocaleDateString()}</p>
                </li>
              ))}
              {tab === 'site' && siteQueries.map((q) => (
                <li key={q.query} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
                  <span className="text-text-primary">{q.query}{nearlyThere(q) && <span className="ml-2 text-xs font-semibold text-success">Close to the top</span>}</span>
                  <span className="text-xs text-text-muted">{q.clicks} clicks, {q.impressions} views, position {q.position}</span>
                </li>
              ))}
              {(tab === 'open' || tab === 'covered') && shown.map((i) => (
                <li key={i.query} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
                  <span className="text-text-primary">{i.query}{i.isNew && <span className="ml-2 text-xs font-semibold text-success">New</span>}</span>
                  {i.coveredBy
                    ? <Link href={`/admin/blog/${i.coveredBy.id}`} className="text-xs text-primary hover:underline">{i.coveredBy.title}</Link>
                    : i.page?.answers
                      ? <Link href={i.page.path} className="text-xs text-primary hover:underline">Price page</Link>
                      : <span className="text-xs text-text-muted">{i.sources.join(', ')} · {i.countries.join(', ')}{i.page && <> · links to <Link href={i.page.path} className="text-primary hover:underline">{i.page.path}</Link></>}</span>}
                </li>
              ))}
              {((tab === 'news' && data.news.length + data.trending.length === 0) || (tab === 'site' && data.site.status === 'ok' && siteQueries.length === 0) || ((tab === 'open' || tab === 'covered') && shown.length === 0)) && (
                <li className="py-3 text-sm text-text-muted">Nothing here.</li>
              )}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
