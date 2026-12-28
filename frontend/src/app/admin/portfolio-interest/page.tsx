'use client'

import { AddressText } from '@/components/ui/AddressText'
import { useCallback, useEffect, useState } from 'react'
import { ApiError, portfolioAdminApi, type ListingInterestReport } from '@/lib/api'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'
import { AddedTokens } from './AddedTokens'

const TREND_LABEL = { rising: 'Rising', steady: 'Steady', falling: 'Falling' } as const

/**
 * Listing research: anonymous, aggregate interest only. There is deliberately no account list, no
 * holdings, no amounts and no notes here, and nothing below the minimum group size is shown.
 */
export default function AdminPortfolioInterestPage() {
  const [report, setReport] = useState<ListingInterestReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setReport(await portfolioAdminApi.interest())
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'Could not load listing interest.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader
        title="Listing interest"
        hint={<Hint title="Listing interest">Tokens that people tracking a portfolio have asked RupChain to list, as anonymous totals. Tokens people added are listed one by one below, without who added them.
          <p>Suggestions appear once at least {report?.threshold ?? 20} people ask for the same token. Counts are rounded down to a multiple of 5 and refresh about once an hour.</p>
          <p>This is interest people agreed to share. It is not market volume and does not approve a listing.</p>
          {report && <p>Counted at {new Date(report.asOf).toLocaleString()}.</p>}
          <p>Opening this page is recorded in the audit log.</p>
        </Hint>}
      />

      {loading ? (
        <p role="status" className="text-sm text-text-muted">Loading…</p>
      ) : error ? (
        <p role="alert" className="text-sm text-danger">
          {error} <button type="button" onClick={() => void load()} className="font-medium text-primary hover:underline">Try again</button>
        </p>
      ) : report ? (
        <>
          {report.groups.length === 0 ? (
            <p className="text-sm text-text-muted">
              No token has reached the minimum number of suggestions yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border bg-surface">
              <table className="rec w-full text-sm">
                <caption className="sr-only">Tokens people have asked RupChain to list</caption>
                <thead>
                  <tr className="text-left text-xs text-text-muted border-b border-border">
                    <th scope="col" className="px-3 py-2 font-medium">Network</th>
                    <th scope="col" className="px-3 py-2 font-medium">Contract</th>
                    <th scope="col" className="px-3 py-2 font-medium">Commonly called</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">People (at least)</th>
                    <th scope="col" className="px-3 py-2 font-medium">Last 30 days</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {report.groups.map((g) => (
                    <tr key={`${g.network}:${g.contract}`}>
                      <td className="r-4 r-bare r-end r-second px-3 py-2">{g.network}</td>
                      <td className="r-12 r-bare px-3 py-2"><AddressText value={g.contract} /></td>
                      <td className="r-8 r-bare r-first px-3 py-2 font-medium">{g.commonName ?? 'Varies'}</td>
                      <td className="r-6 px-3 py-2 text-right">{g.approxAccounts}</td>
                      <td className="r-6 px-3 py-2">{TREND_LABEL[g.trend]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {report.suppressedGroups > 0 && (
            <p className="text-xs text-text-muted">
              {report.suppressedGroups} more {report.suppressedGroups === 1 ? 'token has' : 'tokens have'} some interest but {report.suppressedGroups === 1 ? 'is' : 'are'} below the minimum and not shown.
            </p>
          )}
        </>
      ) : null}

      <AddedTokens />
    </div>
  )
}
