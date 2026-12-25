import { redirect } from 'next/navigation'
import { transactionsHref } from '@/lib/adminRoutes'

// Legacy route — Withdrawals now live in the unified Deposits & Withdrawals view.
export default async function WithdrawalsRedirect({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams
  redirect(`${transactionsHref('out')}&view=queue${typeof tab === 'string' ? `&tab=${encodeURIComponent(tab)}` : ''}`)
}
