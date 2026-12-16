/* A section title whose words rise once as it arrives (ref-247 #17), in the
   page's title voice (ref-566 #15). Server-rendered: the words are plain text. */
import type { ElementType } from 'react'

export function RiseTitle({ as: Tag = 'h2', text, className = '', id }: { as?: ElementType; text: string; className?: string; id?: string }) {
  const words = text.split(' ')
  return (
    <Tag id={id} className={`titre-2 rw ${className}`} aria-label={text}>
      {words.map((w, i) => (
        <span key={i} className="w" aria-hidden style={{ ['--i' as string]: i }}>{w}{i < words.length - 1 ? ' ' : ''}</span>
      ))}
    </Tag>
  )
}
