/**
 * Ask Cloudinary for a small square version of an uploaded image (2x for sharp screens) in the best format the
 * browser takes. Originals are often 50-250 KB for something shown at 32px. Any other address, or one that
 * already carries a transform, is returned untouched. `pad` keeps the whole image on white instead of cropping it.
 */
export function cloudinarySquare(url: string, px: number, fit: 'fill' | 'pad' = 'fill'): string {
  const m = url.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(v\d+\/.+)$/)
  if (!m) return url
  const d = px * 2
  return `${m[1]}${fit === 'pad' ? 'c_pad,b_white' : 'c_fill,g_auto'},w_${d},h_${d},f_auto,q_auto/${m[2]}`
}

/** One size for every token/chain logo, so each logo is resized once and then cached for all screens. */
export const LOGO_PX = 64
