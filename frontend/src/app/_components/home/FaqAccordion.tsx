/* Questions. Part: ref-572 #11 (a sticky title column beside plain questions;
   the plus turns 45° into a teal cross when a question is open). Native
   <details>, so it works without script and the browser handles the keys. */
import Link from 'next/link'
import { RiseTitle } from './RiseTitle'

interface FaqItem {
  question: string
  answer: string
}

export function FaqAccordion({ items }: { items: FaqItem[] }) {
  const safeItems = items ?? []
  if (!safeItems.length) return null

  return (
    <section className="scope-faq border-t border-border bg-surface" aria-labelledby="faq-title">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="faq__grid">
          <div className="faq__side">
            <div className="faq__stick">
              <RiseTitle id="faq-title" text="Questions before your first trade" />
              <p>Something not covered here? The <Link href="/help">help center</Link> has more.</p>
            </div>
          </div>
          <div className="faq__list">
            {safeItems.map((item, i) => (
              <details key={i} className="qa">
                <summary>
                  {item.question}
                  <span aria-hidden>
                    <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 1.5v9M1.5 6h9" strokeLinecap="round" /></svg>
                  </span>
                </summary>
                <p>{item.answer}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
