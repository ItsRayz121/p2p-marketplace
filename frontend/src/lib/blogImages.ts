/** Remove placeholders for images that are still to be made (same rule as backend/src/lib/imageSlots.ts). */
export function stripImageSlots(html: string): string {
  return html.replace(/<div class="blog-image-slot[^"]*">[\s\S]*?<\/div>\n?/g, '')
}

/** Image addresses used in an article body, for the search data. */
export function bodyImageUrls(html: string): string[] {
  return [...html.matchAll(/<img\b[^>]*\ssrc="(https:[^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'))
}

/**
 * Resize an article image, put our logo in the bottom right corner and save it as WebP.
 * Image tools redraw logos wrongly, so the real one is added here.
 */
export async function brandImage(file: File): Promise<File> {
  const logo = new Image()
  logo.src = '/apple-touch-icon.png'
  const [bitmap] = await Promise.all([createImageBitmap(file), logo.decode()])
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser could not prepare the image')
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const size = Math.round(Math.min(canvas.width, canvas.height) * 0.09)
  const gap = Math.round(size * 0.45)
  ctx.beginPath()
  ctx.roundRect(canvas.width - size - gap, canvas.height - size - gap, size, size, size * 0.22)
  ctx.clip()
  ctx.drawImage(logo, canvas.width - size - gap, canvas.height - size - gap, size, size)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.86))
  if (!blob) throw new Error('This browser could not prepare the image')
  return new File([blob], 'article-image.webp', { type: blob.type }) // Safari falls back to PNG, which we also accept
}
