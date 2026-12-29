import { redirect } from 'next/navigation'

/** Alerts link to one run; the list page shows it in a window. */
export default async function ReconciliationRunPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params
  redirect(`/admin/gas/reconciliation?run=${encodeURIComponent(runId)}`)
}
