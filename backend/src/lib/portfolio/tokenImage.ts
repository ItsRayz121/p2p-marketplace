import { env } from '../env'
import { CLOUDINARY_FOLDERS } from '../cloudinary'
import { AppError } from '../errors'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

/**
 * Only an image uploaded through our own `token-image` upload is accepted: our cloud, that folder, a raster
 * format. An address elsewhere could be a tracking pixel, or point at another kind of upload.
 */
export function assertTokenImageUrl(url: string): void {
  const base = `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/image/upload/`
  const rest = new RegExp(`^(v\\d+/)?${CLOUDINARY_FOLDERS.PORTFOLIO_TOKEN_IMAGE}/${UUID}\\.(png|jpe?g|webp)$`)
  if (!env.CLOUDINARY_CLOUD_NAME || !url.startsWith(base) || !rest.test(url.slice(base.length))) {
    throw new AppError('INVALID_URL', 'Upload the token image again.', 400)
  }
}
