/**
 * Sorts what the health check found into problems that need someone now (`critical`) and things to know
 * (`notes`). A network that is switched off sells nothing, so it can never make the platform "critical".
 */
export interface HealthInput {
  redisOk: boolean
  mnemonicConfigured: boolean
  globallyPaused: boolean
  /** Chains customers can order on right now, as backend ids (ETHEREUM, not ETH). */
  activeChains: Set<string>
  wallets: Array<{ chainId: string; status: string }>
  rpc: Record<string, { reachable: boolean; error?: string }>
  deposits: Array<{ chain: string; depositReady: boolean }>
}

export function sortHealthIssues(h: HealthInput): { critical: string[]; notes: string[] } {
  const critical: string[] = []
  const notes: string[] = []
  const add = (chain: string, text: string) => (h.activeChains.has(chain) ? critical : notes).push(h.activeChains.has(chain) ? text : `${text} (network is switched off)`)

  if (!h.redisOk) critical.push('Redis unreachable')
  if (h.globallyPaused) critical.push('Gas system globally paused')
  if (!h.mnemonicConfigured) critical.push('Gas mnemonic not configured, so nothing can be delivered')
  for (const w of h.wallets) if (w.status === 'paused') add(w.chainId, `${w.chainId} wallet is below its pause limit`)
  for (const [chain, rpc] of Object.entries(h.rpc)) if (!rpc.reachable) add(chain, `${chain} network connection failed after a retry: ${rpc.error ?? 'no answer'}`)
  for (const d of h.deposits) if (!d.depositReady) add(d.chain, `${d.chain} deposit address not configured`)
  return { critical, notes }
}
