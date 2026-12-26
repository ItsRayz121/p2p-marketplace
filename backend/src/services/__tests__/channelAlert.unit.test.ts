import { describe, expect, it, vi } from 'vitest'

vi.mock('../../lib/prisma', () => ({ db: {} }))
vi.mock('../platformFlags.service', () => ({}))
vi.mock('../chatThread.service', () => ({}))
vi.mock('../blog.service', () => ({ slugify: (s: string) => s }))
vi.mock('../../lib/notify', () => ({ notify: vi.fn() }))
vi.mock('../../lib/upload', () => ({ assertCloudinaryUrl: vi.fn() }))
vi.mock('../../lib/logger', () => ({ logger: {} }))

import { channelAlertIcon, describeSharedListing } from '../channel.service'

describe('describeSharedListing', () => {
  it('names the token and shows old to new price, with decimals for cheap tokens', () => {
    expect(describeSharedListing({ side: 'sell', coin: 'ITLG' }, '0.5', '0.45')).toBe('ITLG price: PKR 0.45 → 0.5 (▲ 11.1%) · Selling')
    expect(describeSharedListing({ side: 'buy', coin: 'RUBI' }, '0.0045', '0.005')).toBe('RUBI price: PKR 0.005 → 0.0045 (▼ 10.0%) · Buying')
  })

  it('announces a new listing', () => {
    expect(describeSharedListing({ side: 'sell', coin: 'USDT' }, '285')).toBe('New listing: Selling USDT at PKR 285')
  })
})

describe('channelAlertIcon', () => {
  const C = 'https://res.cloudinary.com/demo/image/upload'
  it('puts the token logo on the channel picture', () => {
    expect(channelAlertIcon(`${C}/v1/a/pic.jpg`, `${C}/v2/ctm/logo.png`)).toBe(
      `${C}/c_fill,g_auto,w_192,h_192/l_ctm:logo,c_fill,w_92,h_92,r_max,bo_6px_solid_white/fl_layer_apply,g_south_east/f_png/v1/a/pic.jpg`)
  })
  it('uses the one it has, or none', () => {
    expect(channelAlertIcon(null, `${C}/v2/ctm/logo.png`)).toBe(`${C}/c_fill,g_auto,w_192,h_192/f_png/v2/ctm/logo.png`)
    expect(channelAlertIcon(`${C}/v1/a/pic.jpg`, 'https://pbs.twimg.com/x.png')).toBe(`${C}/c_fill,g_auto,w_192,h_192/f_png/v1/a/pic.jpg`)
    expect(channelAlertIcon(null, null)).toBeUndefined()
  })
})
