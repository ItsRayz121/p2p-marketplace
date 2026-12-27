'use client'
import type { ReactNode } from 'react'
import { BadgeCheck, MessageCircle } from 'lucide-react'
import { BadgeChip, type TraderBadge } from '@/components/ui/TraderLevelCard'
import { CopyButton } from '@/components/ui/CopyButton'

interface Props {
  avatar: ReactNode
  name: string
  /** Trader level. Leave out when the card isn't about a trader (an admin looking in). */
  badge?: TraderBadge | null
  kycVerified?: boolean
  /** Right side of the first row. Give it `whitespace-nowrap` parts: they stack when the row is tight. */
  aside?: ReactNode
  /** The full trade ID, shown and copied as is. */
  tradeId: string
  hint?: ReactNode
  chatLabel: string
  chatOpen: boolean
  unreadChat: boolean
  onOpenChat: () => void
}

/** Top card of both trade rooms (USDT and community tokens): who you trade with, then the trade ID and chat. */
export function TradeHeaderCard({ avatar, name, badge, kycVerified, aside, tradeId, hint, chatLabel, chatOpen, unreadChat, onOpenChat }: Props) {
  return (
    <div className="mb-4 rounded-xl border border-border bg-surface shadow-card">
      <div className="flex min-h-[44px] items-center gap-1.5 px-2.5 py-2 sm:px-4">
        {/* Room for the level ring, which is drawn outside the avatar. */}
        <span className="mx-0.5 inline-flex flex-shrink-0">{avatar}</span>
        {/* A long name takes the full width and pushes its badges to a second line. */}
        <div className="flex min-w-0 flex-1 basis-auto flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <h1 className="min-w-0 max-w-full truncate text-[15px] font-bold leading-tight text-text-primary sm:text-lg" title={name}>{name}</h1>
          {(badge || kycVerified) && (
            <span className="inline-flex shrink-0 items-center gap-1.5">
              {badge && <BadgeChip badge={badge} className="gap-0.5 px-1.5 text-[10px] sm:text-xs" />}
              {kycVerified && (
                <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-success sm:text-xs" title="KYC verified">
                  <BadgeCheck size={13} aria-hidden /> KYC
                </span>
              )}
            </span>
          )}
        </div>
        {/* Gives up width before the name does, so its parts stack and are never cut off. */}
        {aside && (
          <div className="flex shrink-[9999] flex-wrap items-center justify-end gap-x-1 text-right text-[11px] leading-tight text-text-secondary sm:text-sm">
            {aside}
          </div>
        )}
      </div>
      <div className="flex min-h-[36px] items-center gap-1 rounded-b-[11px] bg-primary-light px-2.5 dark:bg-primary/20 sm:px-4">
        <span className="min-w-0 break-all font-mono text-xs text-primary sm:text-sm">#{tradeId}</span>
        <CopyButton text={tradeId} size="sm" label="Copy trade ID" className="flex-shrink-0 text-primary hover:text-primary" />
        {hint}
        {/* Mobile only: on wide screens the chat is already open beside the trade. */}
        <button
          type="button"
          onClick={onOpenChat}
          aria-pressed={chatOpen}
          aria-label={unreadChat ? `${chatLabel}, new messages` : chatLabel}
          className="relative -mr-1.5 ml-auto inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-primary transition-colors hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:hidden"
        >
          <MessageCircle size={19} aria-hidden />
          {unreadChat && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-danger" />}
        </button>
      </div>
    </div>
  )
}
