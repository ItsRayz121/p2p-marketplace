'use client'
import { useCallback, useEffect, useState } from 'react'
import { Bot, ChevronDown, Compass, Globe, Mail, Search, Users } from 'lucide-react'
import { adminApi } from '@/lib/api'
import { sourceLabel } from '@/lib/signupSource'
import { cn } from '@/lib/utils'
import { Hint } from '@/components/ui/Hint'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { EmptyState } from '@/components/ui/EmptyState'
import { PlatformIcon } from '@/components/admin/SocialLinks'
import { BrandIcon } from '@/components/layout/CommunityChannels'
import { DiscordMark, GoogleMark } from '@/app/(auth)/_components/AuthPieces'

type Data = Awaited<ReturnType<typeof adminApi.getSignupSources>>

const TOP = 10
const PERIODS = [{ days: 7, label: '7 days' }, { days: 30, label: '30 days' }, { days: undefined, label: 'All' }] as const

const AI = new Set(['chatgpt', 'gemini', 'perplexity', 'claude', 'copilot'])
const SEARCH = new Set(['bing', 'duckduckgo', 'yahoo', 'yandex'])

function SourceIcon({ source }: { source: string }) {
  const cls = 'h-4 w-4 shrink-0'
  if (source === 'google') return <GoogleMark className={cls} />
  if (source === 'discord') return <DiscordMark className={cls} />
  if (source === 'whatsapp') return <BrandIcon brand="whatsapp" className={cn(cls, 'text-[#25D366]')} />
  const Icon = source === 'friend' ? Users : source === 'email' ? Mail : AI.has(source) ? Bot : SEARCH.has(source) ? Search : Globe
  return <PlatformIcon platform={source} className={cls} fallback={<Icon className={cn(cls, 'text-text-secondary')} aria-hidden />} />
}

function share(count: number, known: number): string {
  const pct = (count / known) * 100
  return pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct)}%`
}

export function ReferralSources() {
  const [days, setDays] = useState<number | undefined>(30)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [showAll, setShowAll] = useState(false)
  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    let stale = false
    setError(null)
    adminApi.getSignupSources(days)
      .then((d) => { if (!stale) setData(d) })
      .catch((e: unknown) => { if (!stale) { setData(null); setError(e instanceof Error ? e.message : 'Failed to load sources') } })
    return () => { stale = true }
  }, [days, attempt])

  const rows = data?.sources ?? []
  const max = rows[0]?.count ?? 1
  const minor = rows.length - TOP
  const unknown = data ? [
    { label: 'Direct / unknown', count: data.direct, hint: 'They typed the address, or their app did not say where they came from.' },
    { label: 'Not recorded', count: data.notRecorded, hint: 'They signed up before sources were recorded.' },
  ].filter((u) => u.count > 0) : []

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center text-sm text-text-secondary">
          {data && <span><b className="font-semibold text-text-primary">{data.total.toLocaleString()}</b> signup{data.total === 1 ? '' : 's'}, {data.known.toLocaleString()} with a known source</span>}
          <Hint className="ml-1.5" title="Sources">
            Where new users first came from. Each user counts once, and shares are of signups with a known source. Some apps hide where a visitor came from, so add a tag to the links you post, for example rupchain.com/?src=instagram.
          </Hint>
        </p>
        <div className="inline-flex rounded-lg border border-border bg-surface p-0.5" role="group" aria-label="Period">
          {PERIODS.map((p) => (
            <button
              key={p.label}
              type="button"
              aria-pressed={days === p.days}
              onClick={() => { setDays(p.days); setShowAll(false) }}
              className={cn('min-h-9 rounded-md px-3 text-xs font-medium transition-colors', days === p.days ? 'bg-surface-alt text-text-primary' : 'text-text-secondary hover:text-text-primary')}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <ErrorState title={error} onRetry={retry} />
      ) : !data ? (
        <LoadingState message="Loading sources…" />
      ) : data.total === 0 ? (
        <EmptyState icon={Compass} title="No signups in this period" description="Pick a longer period to see more." />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-text-muted">No known sources yet. New signups will appear here.</p>
          ) : (
            <ol className="divide-y divide-border">
              {(showAll ? rows : rows.slice(0, TOP)).map((r, i) => (
                <li key={r.source} className="flex items-center gap-2.5 px-3 py-2.5 text-sm sm:px-4">
                  <span className="w-4 shrink-0 text-right text-xs tabular-nums text-text-muted">{i + 1}</span>
                  <SourceIcon source={r.source} />
                  {/* Phones: the bar sits under the name, so it keeps its full width. */}
                  <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2.5">
                    <span className="truncate font-medium leading-tight text-text-primary sm:w-44 sm:shrink-0" title={sourceLabel(r.source)}>{sourceLabel(r.source)}</span>
                    <span className="h-1.5 min-w-0 sm:h-2 sm:flex-1" aria-hidden>
                      <span className="block h-full min-w-[3px] rounded-r bg-primary" style={{ width: `${(r.count / max) * 100}%` }} />
                    </span>
                  </span>
                  <span className="w-14 shrink-0 text-right font-semibold tabular-nums text-text-primary">{r.count.toLocaleString()}</span>
                  <span className="w-9 shrink-0 text-right text-xs tabular-nums text-text-secondary">{share(r.count, data.known)}</span>
                </li>
              ))}
              {showAll && data.rest > 0 && (
                <li className="flex justify-between px-4 py-2.5 text-sm text-text-secondary"><span>All other sources</span><span className="tabular-nums">{data.rest.toLocaleString()}</span></li>
              )}
            </ol>
          )}
          {minor > 0 && (
            <button
              type="button"
              aria-expanded={showAll}
              onClick={() => setShowAll((v) => !v)}
              className="flex min-h-11 w-full items-center justify-center gap-1 border-t border-border text-sm font-medium text-primary hover:bg-surface-alt"
            >
              {showAll ? 'See less' : `See more (${minor} smaller source${minor === 1 ? '' : 's'})`}
              <ChevronDown className={cn('h-4 w-4 transition-transform motion-reduce:transition-none', showAll && 'rotate-180')} aria-hidden />
            </button>
          )}
          {unknown.length > 0 && (
            <dl className="border-t border-border bg-surface-alt/40 px-3 py-2 text-sm sm:px-4">
              {unknown.map((u) => (
                <div key={u.label} className="flex items-center justify-between py-1 text-text-secondary">
                  <dt className="flex items-center">{u.label}<Hint className="ml-1" title={u.label}>{u.hint}</Hint></dt>
                  <dd className="tabular-nums">{u.count.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </div>
  )
}
