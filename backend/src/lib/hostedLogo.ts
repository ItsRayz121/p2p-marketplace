import { cloudinary, CLOUDINARY_FOLDERS } from './cloudinary'
import { db } from './prisma'
import { logger } from './logger'

const OWN_HOST = 'https://res.cloudinary.com/'

/**
 * Copy a logo that lives on someone else's server into our image storage and return the new address.
 * A linked image (e.g. from X) is slow, full size, can be removed at any time, and may refuse to load in the
 * downloaded listing card. If the copy fails the original address is kept, so saving a token never fails here.
 */
export async function hostLogo(url: string): Promise<string> {
  // Web addresses only: the uploader would read anything else as a file on this server.
  if (url.startsWith(OWN_HOST) || !/^https?:\/\//i.test(url)) return url
  try {
    const res = await cloudinary.uploader.upload(url, {
      folder: CLOUDINARY_FOLDERS.CTM_TOKEN_LOGO,
      resource_type: 'image',
      transformation: { width: 512, height: 512, crop: 'limit' },
      timeout: 15_000,
    })
    return res.secure_url
  } catch (err) {
    logger.warn({ err, url }, 'Token logo could not be copied to our storage; keeping the original address')
    return url
  }
}

/** Startup repair for tokens saved before logos were copied. Costs one small query once everything is hosted. */
export async function hostExistingTokenLogos(): Promise<void> {
  try {
    const tokens = await db.ctmToken.findMany({
      where: { AND: [{ logoUrl: { startsWith: 'https://' } }, { NOT: { logoUrl: { startsWith: OWN_HOST } } }] },
      select: { id: true, symbol: true, logoUrl: true },
      take: 50,
    })
    for (const t of tokens) {
      const hosted = await hostLogo(t.logoUrl!)
      if (hosted === t.logoUrl) continue
      // Only if an admin has not changed the logo in the meantime.
      await db.ctmToken.updateMany({ where: { id: t.id, logoUrl: t.logoUrl }, data: { logoUrl: hosted } })
      logger.info({ symbol: t.symbol, from: t.logoUrl, to: hosted }, 'Token logo copied to our storage')
    }
  } catch (err) {
    logger.error({ err }, 'Copying token logos failed')
  }
}
