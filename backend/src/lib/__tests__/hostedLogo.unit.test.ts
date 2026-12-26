import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ upload: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() }))
vi.mock('../cloudinary', () => ({ cloudinary: { uploader: { upload: m.upload } }, CLOUDINARY_FOLDERS: { CTM_TOKEN_LOGO: 'logos' } }))
vi.mock('../prisma', () => ({ db: { ctmToken: { findMany: m.findMany, updateMany: m.updateMany } } }))
vi.mock('../logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
import { hostExistingTokenLogos, hostLogo } from '../hostedLogo'

const X = 'https://pbs.twimg.com/media/a.jpg'
const OURS = 'https://res.cloudinary.com/x/image/upload/v1/logos/a.jpg'
beforeEach(() => vi.clearAllMocks())

describe('hostLogo', () => {
  it('copies a logo from another site and returns our address', async () => {
    m.upload.mockResolvedValue({ secure_url: OURS })
    expect(await hostLogo(X)).toBe(OURS)
  })
  it('leaves our own uploads alone', async () => {
    expect(await hostLogo(OURS)).toBe(OURS)
    expect(m.upload).not.toHaveBeenCalled()
  })
  it('keeps the original address when the copy fails, so saving a token still works', async () => {
    m.upload.mockRejectedValue(new Error('timeout'))
    expect(await hostLogo(X)).toBe(X)
  })
})

describe('hostExistingTokenLogos', () => {
  it('updates only a token whose logo is still the one that was copied', async () => {
    m.findMany.mockResolvedValue([{ id: 't', symbol: 'ITLG', logoUrl: X }])
    m.upload.mockResolvedValue({ secure_url: OURS })
    await hostExistingTokenLogos()
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: 't', logoUrl: X }, data: { logoUrl: OURS } })
  })
  it('writes nothing when the copy fails', async () => {
    m.findMany.mockResolvedValue([{ id: 't', symbol: 'ITLG', logoUrl: X }])
    m.upload.mockRejectedValue(new Error('no'))
    await hostExistingTokenLogos()
    expect(m.updateMany).not.toHaveBeenCalled()
  })
})
