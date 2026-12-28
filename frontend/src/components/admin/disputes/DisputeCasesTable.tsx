'use client'
import { Hint } from '@/components/ui/Hint'
import { UserChip } from '@/components/admin/UserChip'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { fmtDate } from '@/lib/fmt'
import type { DisputeOverviewRow } from '@/lib/api'
import { disputeOutcomeLabel, disputeOutcomeVariant, elapsed, tradeStatusLabel, tradeStatusVariant } from './disputeLabels'

/** Shared case list for both marketplaces. Dispute status and trade status are separate columns. */
export function DisputeCasesTable({
  rows,
  onReview,
}: {
  rows: DisputeOverviewRow[]
  onReview: (row: DisputeOverviewRow) => void
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-card">
      <div className="overflow-x-auto">
        <table className="rec w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left text-xs font-medium text-text-muted">
              <th className="px-4 py-3 lg:px-2.5">Case</th>
              <th className="px-4 py-3 lg:px-2.5">Buyer</th>
              <th className="px-4 py-3 lg:px-2.5">Seller</th>
              <th className="px-4 py-3 lg:px-2.5">Outcome</th>
              <th className="px-4 py-3 lg:px-2.5">Trade</th>
              <th className="px-4 py-3 lg:px-2.5">Opened</th>
              <th className="px-4 py-3 lg:px-2.5">Resolved</th>
              <th className="px-4 py-3 lg:px-2.5">Reviewer</th>
              <th className="px-4 py-3 lg:px-2.5 text-right" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => {
              const closed = r.disputeStatus === 'resolved'
              return (
                <tr key={r.id} className="hover:bg-surface-alt/40 transition-colors">
                  <td className="r-7 r-bare r-first px-4 py-3 lg:px-2.5">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <button type="button" onClick={() => onReview(r)} title={r.tradeRef} className="min-w-0 truncate font-mono text-xs font-semibold text-primary hover:underline">{r.tradeRef}</button>
                      <Hint kind="info" title="About this case">
                        <p>Reason: {r.reason.replace(/_/g, ' ')}</p>
                        <p>{r.evidenceCount} message{r.evidenceCount === 1 ? '' : 's'}, {closed ? `took ${elapsed(r.createdAt, r.resolvedAt)}` : `open for ${elapsed(r.createdAt)}`}</p>
                        <p>Disputes so far: buyer {r.buyer.stats.total}, seller {r.seller.stats.total}</p>
                      </Hint>
                    </span>
                  </td>
                  <td className="r-4 px-4 py-3 lg:px-2.5"><UserChip id={r.buyer.id} name={r.buyer.username} avatarUrl={r.buyer.avatarUrl} /></td>
                  <td className="r-4 px-4 py-3 lg:px-2.5"><UserChip id={r.seller.id} name={r.seller.username} avatarUrl={r.seller.avatarUrl} /></td>
                  <td className="r-5 r-bare r-end r-second px-4 py-3 lg:px-2.5">
                    <Badge variant={disputeOutcomeVariant(r.disputeStatus, r.resolutionType)} size="sm">
                      {disputeOutcomeLabel(r.disputeStatus, r.resolutionType, r.winner)}
                    </Badge>
                  </td>
                  <td className="r-4 px-4 py-3 lg:px-2.5">
                    <span className="max-lg:hidden"><Badge variant={tradeStatusVariant(r.tradeStatus)} size="sm">{tradeStatusLabel(r.tradeStatus)}</Badge></span>
                    <span className="block truncate text-xs text-text-primary lg:hidden" title={tradeStatusLabel(r.tradeStatus)}>{tradeStatusLabel(r.tradeStatus)}</span>
                  </td>
                  <td className="r-4 px-4 py-3 lg:px-2.5 text-text-secondary">{fmtDate(r.createdAt)}</td>
                  <td className={`r-4 px-4 py-3 lg:px-2.5 text-text-secondary ${closed && r.resolvedAt ? '' : 'r-hide'}`}>{fmtDate(r.resolvedAt)}</td>
                  <td className={`r-4 px-4 py-3 lg:px-2.5 text-text-secondary ${closed && r.reviewer ? '' : 'r-hide'}`}>{r.reviewer ?? <span className="text-text-muted">—</span>}</td>
                  <td className={`r-8 r-bare r-end px-4 py-3 lg:px-2.5 text-right ${closed ? 'r-hide' : ''}`}>
                    <Button size="sm" className="rec-btn" variant={closed ? 'ghost' : 'primary'} onClick={() => onReview(r)}>
                      {closed ? 'View' : 'Review'}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
