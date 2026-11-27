'use client'
import { useId, useState } from 'react'
import Link from 'next/link'
import { ChevronDown } from 'lucide-react'

interface FaqItem {
  question: string
  answer: string
}

export function FaqAccordion({ items }: { items: FaqItem[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const baseId = useId()
  const safeItems = items ?? []

  if (!safeItems.length) return null

  return (
    <section className="border-t border-border bg-surface py-16 lg:py-24">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 lg:px-8">
        <div>
          <h2 className="text-[1.75rem] font-semibold leading-tight tracking-[-0.01em] text-text-primary sm:text-4xl">
            Frequently asked questions
          </h2>
          <p className="mt-4 text-base leading-relaxed text-text-secondary">
            Something not covered here? The <Link href="/help" className="text-primary underline underline-offset-4">help center</Link> has more.
          </p>
        </div>
        <ul className="divide-y divide-border border-y border-border">
          {safeItems.map((item, i) => {
            const open = openIndex === i
            const panelId = `${baseId}-faq-${i}`
            return (
              <li key={i}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-6 py-5 text-left text-base font-medium text-text-primary transition-colors duration-150 hover:text-primary"
                  onClick={() => setOpenIndex(open ? null : i)}
                  aria-expanded={open}
                  aria-controls={panelId}
                >
                  <span>{item.question}</span>
                  <ChevronDown
                    className={`h-5 w-5 shrink-0 text-text-muted transition-transform duration-200 ease-out ${open ? 'rotate-180' : ''}`}
                    strokeWidth={1.75}
                    aria-hidden
                  />
                </button>
                {open && (
                  <div id={panelId} className="animate-fade-in pb-6 pr-10 text-[0.9375rem] leading-relaxed text-text-secondary">
                    {item.answer}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
