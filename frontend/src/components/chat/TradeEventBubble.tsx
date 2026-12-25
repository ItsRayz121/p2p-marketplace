import type { ReactNode } from 'react'
import { ShieldCheck, CheckCircle2, Trophy, Star, Clock, AlertTriangle, Info, type LucideIcon } from 'lucide-react'
import type { TradeNoticeTone } from '@/lib/tradeChat'

/**
 * A trade lifecycle event performed by a participant ("Payment proof uploaded…"),
 * shown as a bubble on the actor's side — right when the viewer did it, left when
 * the counterparty did. Shared by the Messages thread and both trade rooms.
 */
export function TradeEventBubble({ mine, senderName, time, children }: {
  mine: boolean
  senderName: string
  time: string
  children: ReactNode
}) {
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[80%] px-3 py-2 rounded-2xl bg-surface border border-border shadow-sm ${mine ? 'rounded-br-sm' : 'rounded-bl-sm'}`}>
        <p className="flex items-center gap-1 text-[11px] font-semibold text-text-secondary mb-1">
          <ShieldCheck size={12} className="flex-shrink-0" aria-hidden />
          {senderName}
        </p>
        <p className="text-sm text-text-primary leading-relaxed break-words whitespace-pre-wrap [unicode-bidi:plaintext]">{children}</p>
        <p className="text-[10px] text-text-muted/60 mt-0.5">{time}</p>
      </div>
    </div>
  )
}

const NOTICE_STYLE: Record<TradeNoticeTone, { icon: LucideIcon; iconCls: string }> = {
  success:   { icon: CheckCircle2,  iconCls: 'text-success' },
  milestone: { icon: Trophy,        iconCls: 'text-warning' },
  review:    { icon: Star,          iconCls: 'text-text-muted' },
  warning:   { icon: Clock,         iconCls: 'text-warning' },
  danger:    { icon: AlertTriangle, iconCls: 'text-danger' },
  info:      { icon: Info,          iconCls: 'text-text-muted' },
}

/**
 * A neutral trade/system line (created, completed, dispute): one slim centered row,
 * signed "RupChain", with a small tone icon. Deliberately quiet so it reads as a
 * platform note, not a chat bubble or a banner.
 */
export function TradeNotice({ time, tone = 'info', children }: { time?: string; tone?: TradeNoticeTone; children: ReactNode }) {
  const { icon: Icon, iconCls } = NOTICE_STYLE[tone]
  return (
    <div className="flex justify-center py-1">
      <p className="flex max-w-[92%] items-start gap-1.5 rounded-full bg-surface-alt/70 px-3 py-1 text-[11px] leading-snug text-text-secondary">
        <Icon size={12} className={`mt-[2px] flex-shrink-0 ${iconCls}`} aria-hidden />
        <span className="break-words">
          <span className="font-semibold text-text-primary">RupChain</span>
          <span aria-hidden> · </span>
          {children}
          {time && <span className="ml-1.5 text-text-muted">{time}</span>}
        </span>
      </p>
    </div>
  )
}
