'use client'
import { useCallback, useEffect, useState } from 'react'
import { BellRing, CheckCircle2 } from 'lucide-react'
import { Hint } from '@/components/ui/Hint'
import { useSSE } from '@/hooks/useSSE'
import { supportChatApi, type UrgentHelpState } from '@/lib/supportChat'
import { toast } from '@/lib/toast'

/** "Need urgent help" above the support composer. Only shown to someone with a live trade, dispute or paid gas order. */
export function UrgentHelpBar({ onSent }: { onSent: () => void }) {
  const [state, setState] = useState<UrgentHelpState | null>(null)
  const [sending, setSending] = useState(false)

  const load = useCallback(() => { supportChatApi.urgentState().then(setState).catch(() => {}) }, [])
  // The minute refresh picks up a trade that started, or a request that ran out, while the chat is open.
  useEffect(() => {
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 60_000)
    return () => clearInterval(t)
  }, [load])
  useSSE(useCallback((e: { type: string }) => { if (e.type === 'support_urgent') load() }, [load]))

  if (!state) return null

  if (state.status) {
    const seen = state.status === 'seen'
    const Icon = seen ? CheckCircle2 : BellRing
    return (
      <p role="status" className={`flex items-center gap-1.5 px-3 pt-2 text-xs font-semibold ${seen ? 'text-success' : 'text-warning'}`}>
        <Icon size={14} className="shrink-0" aria-hidden />{seen ? 'Admin has seen this' : 'Admin alerted'}
      </p>
    )
  }

  if (!state.reason) return null

  async function send() {
    if (!window.confirm(`Alert an admin now about your ${state!.reason}? Use this only when it cannot wait.`)) return
    setSending(true)
    try {
      setState(await supportChatApi.requestUrgent())
      onSent()
    } catch (e) {
      toast.error('Could not alert an admin', e instanceof Error ? e.message : 'Please try again')
      load()
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex items-center gap-1.5 px-3 pt-2">
      <button type="button" onClick={() => void send()} disabled={sending} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-danger/30 bg-danger/10 px-3 text-xs font-semibold text-danger hover:bg-danger/15 disabled:opacity-50">
        <BellRing size={14} aria-hidden />{sending ? 'Alerting…' : 'Need urgent help'}
      </button>
      <Hint title="Urgent help">Alerts our admins straight away and reminds them until one opens your chat. You can use it once every 30 minutes.</Hint>
    </div>
  )
}
