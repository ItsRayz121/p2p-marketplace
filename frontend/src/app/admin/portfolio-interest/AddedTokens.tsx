'use client'

import { useCallback, useEffect, useState } from 'react'
import { portfolioAdminApi, type AddedToken } from '@/lib/api'
import { parseSourceUrl, sourceHostname } from '@/lib/portfolio/customAsset'
import { Pager } from '@/components/portfolio/Pager'
import { TokenMonogram } from '@/components/portfolio/TokenMonogram'
import { Hint } from '@/components/ui/Hint'
import { ResponsiveTable } from '@/components/ui/ResponsiveTable'

const PAGE_SIZE = 25

function Website({ href }: { href: string | null }) {
  // Typed in by a user, so it is checked again here before it becomes a link.
  const r = href ? parseSourceUrl(href) : null
  if (!r?.ok) return <>—</>
  return <a href={r.href} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-primary hover:underline">{sourceHostname(r.href)}</a>
}

/** Tokens people added to their portfolio by hand, newest first: the details they entered, never who or how much. */
export function AddedTokens() {
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<{ total: number; items: AddedToken[] } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try { setPage(await portfolioAdminApi.addedTokens(PAGE_SIZE, offset)) } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the added tokens.') }
  }, [offset])
  useEffect(() => { void load() }, [load])

  return (
    <section aria-labelledby="added-tokens-heading" className="space-y-3">
      <h2 id="added-tokens-heading" className="flex items-center gap-1.5 text-base font-semibold text-text-primary">
        Tokens people added
        <Hint title="Tokens people added">
          <p>Custom tokens saved in Portfolio, with the details and image the person entered. Nothing here is verified.</p>
          <p>It does not show who added a token or how much they hold. Tokens added before this list existed are left out, because people were told then that nothing is shared.</p>
        </Hint>
      </h2>
      {error ? (
        <p role="alert" className="text-sm text-danger">{error} <button type="button" onClick={() => void load()} className="font-medium text-primary hover:underline">Try again</button></p>
      ) : page === null ? (
        <p role="status" className="text-sm text-text-muted">Loading…</p>
      ) : page.total === 0 ? (
        <p className="rounded-xl border border-border bg-surface p-4 text-sm text-text-muted">No tokens added yet.</p>
      ) : (
        <>
          <ResponsiveTable
            breakpoint="lg"
            className="rounded-xl border border-border bg-surface max-lg:border-0 max-lg:bg-transparent"
            caption="Tokens people added to their portfolio"
            rows={page.items}
            rowKey={(t) => t.id}
            columns={[
              {
                key: 'token', header: 'Token', primary: true,
                cell: (t) => (
                  <span className="flex min-w-0 items-center gap-2.5">
                    <TokenMonogram name={t.name} logoUrl={t.logoUrl} />
                    <span className="min-w-0 break-words font-medium text-text-primary">{t.name}{t.symbol && <span className="font-normal text-text-muted"> · {t.symbol}</span>}</span>
                  </span>
                ),
              },
              { key: 'network', header: 'Network', cell: (t) => t.network ?? '—' },
              { key: 'contract', header: 'Contract', cell: (t) => (t.contractAddress ? <span className="break-all font-mono text-xs">{t.contractAddress}</span> : '—') },
              { key: 'website', header: 'Website', cell: (t) => <Website href={t.sourceUrl} /> },
              { key: 'added', header: 'Added', className: 'whitespace-nowrap', cell: (t) => new Date(t.sharedAt).toLocaleDateString() },
            ]}
          />
          <Pager offset={offset} pageSize={PAGE_SIZE} total={page.total} onChange={setOffset} />
        </>
      )}
    </section>
  )
}
