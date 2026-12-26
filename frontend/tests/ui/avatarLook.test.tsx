import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { avatarLook } from '@/lib/shopBadges'
import { cloudinarySquare } from '@/lib/cloudinaryUrl'

describe('avatarLook', () => {
  it('draws the bought frame at the size the top bar uses', () => {
    const { container } = render(<UserAvatar name="Ali Khan" size="sm" {...avatarLook({ equippedCosmetics: { frame: 'frame_aurora' } })} />)
    expect(container.querySelector('.from-teal-400')).not.toBeNull()
  })
  it('is safe for people with no stats or nothing equipped', () => {
    expect(avatarLook(null)).toEqual({ equipped: null, frame: undefined })
    expect(avatarLook({ equippedCosmetics: { bubble: 'bubble_mint' } }).frame).toBeUndefined()
  })
})

describe('logo delivery', () => {
  const up = 'https://res.cloudinary.com/x/image/upload/v1/rupchain/gas/logos/a.png'
  it('asks for a small version of our own uploads and leaves other addresses alone', () => {
    expect(cloudinarySquare(up, 64)).toBe('https://res.cloudinary.com/x/image/upload/c_fill,g_auto,w_128,h_128,f_auto,q_auto/v1/rupchain/gas/logos/a.png')
    expect(cloudinarySquare('https://pbs.twimg.com/media/a.jpg', 64)).toBe('https://pbs.twimg.com/media/a.jpg')
  })
  it('falls back to the original upload if the small version fails', async () => {
    const { fireEvent } = await import('@testing-library/react')
    render(<EntityLogo type="token" slug="ZZTEST" logoUrl={up} />)
    fireEvent.error(screen.getByAltText('ZZTEST'))
    expect(screen.getByAltText('ZZTEST')).toHaveAttribute('src', up)
  })
})
