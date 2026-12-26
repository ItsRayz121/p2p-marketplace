'use client'
import { useRef, useState } from 'react'
import { Check, ChevronDown, MessageSquarePlus } from 'lucide-react'
import { AnchoredMenu } from '@/components/ui/AnchoredMenu'

/** Quick-feedback tags for a finished trade: the two most used stay visible, the rest sit under "More". */
const COMMON_TAGS = ['Fast Payment', 'Smooth Trade']
const MORE_TAGS = ['Good Communication', 'Trustworthy', 'Patient']

const chip = (on: boolean) =>
  `px-2.5 py-1 text-xs rounded-full border transition-colors ${on ? 'bg-primary/10 text-primary border-primary/40 font-medium' : 'border-border text-text-secondary hover:border-primary/40'}`

export function RatingTagPicker({ value, onChange, commentOpen, onAddComment }: {
  value: string[]
  onChange: (tags: string[]) => void
  /** The comment box is already showing, so the menu stops offering it. */
  commentOpen?: boolean
  onAddComment?: () => void
}) {
  const anchorRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const toggle = (tag: string) => onChange(value.includes(tag) ? value.filter((t) => t !== tag) : [...value, tag])
  const picked = MORE_TAGS.filter((t) => value.includes(t)).length

  return (
    <div className="flex flex-wrap gap-1.5">
      {COMMON_TAGS.map((tag) => (
        <button key={tag} type="button" aria-pressed={value.includes(tag)} onClick={() => toggle(tag)} className={chip(value.includes(tag))}>
          {tag}
        </button>
      ))}
      <button
        ref={anchorRef}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1 ${chip(picked > 0)}`}
      >
        More{picked > 0 && ` (${picked})`}
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      <AnchoredMenu anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} align="end" width={200}>
        <div className="bg-surface border border-border rounded-lg shadow-card py-1">
          {MORE_TAGS.map((tag) => {
            const on = value.includes(tag)
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(tag)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm text-left hover:bg-surface-alt ${on ? 'text-primary font-medium' : 'text-text-primary'}`}
              >
                {tag}
                {on && <Check size={15} aria-hidden />}
              </button>
            )
          })}
          {onAddComment && !commentOpen && (
            <button
              type="button"
              onClick={() => { setOpen(false); onAddComment() }}
              className="w-full flex items-center justify-between gap-2 border-t border-border px-3 py-2.5 text-sm text-left text-text-primary hover:bg-surface-alt"
            >
              Add a comment
              <MessageSquarePlus size={15} className="text-text-muted" aria-hidden />
            </button>
          )}
        </div>
      </AnchoredMenu>
    </div>
  )
}
