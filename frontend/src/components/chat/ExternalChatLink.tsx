'use client'
import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { ConfirmModal } from '@/components/ui/ConfirmModal'

/** Short host label for a URL ("t.me", "drive.google.com"), without "www.". */
export function linkHost(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./i, '')
  } catch {
    return 'link'
  }
}

/**
 * An outside (non-RupChain) link sent in a chat. Shown as a compact chip with only
 * the site name instead of the raw URL, and opened only after a warning: invite
 * links ("join this channel, send a screenshot, get paid") are a common scam.
 */
export function ExternalChatLink({ href, className }: { href: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const host = linkHost(href)
  return (
    <>
      <button
        type="button"
        title={href}
        onClick={(e) => {
          e.stopPropagation()
          setOpen(true)
        }}
        className={
          className ??
          'mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md border border-current/30 px-1.5 py-px align-baseline text-[0.85em] font-medium underline-offset-2 hover:underline'
        }
      >
        <ExternalLink size={12} aria-hidden className="flex-shrink-0" />
        <span className="truncate">{host} link</span>
      </button>
      {/* The modal portals out of the bubble, but React events still bubble to it: stop them here. */}
      <span className="contents" onClick={(e) => e.stopPropagation()}>
      <ConfirmModal
        isOpen={open}
        onClose={() => setOpen(false)}
        onConfirm={() => {
          window.open(href, '_blank', 'noopener,noreferrer')
          setOpen(false)
        }}
        title={`Open ${host}?`}
        description={`This link leaves RupChain: ${href}. RupChain never asks you to join channels, send screenshots or pay outside a trade. Only open it if you trust the sender.`}
        confirmLabel="Open link"
      />
      </span>
    </>
  )
}
