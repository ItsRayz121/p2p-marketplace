import { useState } from 'react'
import { cloudinarySquare, LOGO_PX } from '@/lib/cloudinaryUrl'
import { monogramHue, monogramInitials } from '@/lib/portfolio/monogram'

const SIZES = { sm: 'h-7 w-7 text-[11px]', md: 'h-9 w-9 text-xs', lg: 'h-12 w-12 text-base' } as const

/**
 * Icon for a tracked token: RupChain's own logo for a listed token, the image the user uploaded for one they
 * added, or a neutral initials icon (also the fallback if an image fails). Source links are never fetched for a
 * favicon, and no icon means a token is verified.
 */
export function TokenMonogram({ name, size = 'md', logoUrl }: { name: string; size?: keyof typeof SIZES; logoUrl?: string | null }) {
  const hue = monogramHue(name)
  const [failed, setFailed] = useState(false)
  if (logoUrl && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={cloudinarySquare(logoUrl, LOGO_PX)} alt="" aria-hidden="true" data-testid="token-logo" loading="lazy" referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`inline-block ${SIZES[size]} flex-shrink-0 rounded-full object-cover bg-surface-hover`}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      data-testid="token-monogram"
      className={`inline-flex ${SIZES[size]} flex-shrink-0 items-center justify-center rounded-full font-semibold select-none`}
      style={{ backgroundColor: `hsl(${hue} 12% 90%)`, color: `hsl(${hue} 18% 28%)` }}
    >
      {monogramInitials(name)}
    </span>
  )
}
