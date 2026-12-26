import { db } from '../lib/prisma'
import { deleteCloudinaryAsset } from '../lib/cloudinary'

/** Free the storage of an image no token uses any more. Best effort: a leftover file must never fail the request. */
export async function dropTokenImage(url: string | null | undefined) {
  if (!url) return
  try {
    if (await db.portfolioAsset.count({ where: { logoUrl: url } }) === 0) await deleteCloudinaryAsset(url)
  } catch { /* leftover file only */ }
}
