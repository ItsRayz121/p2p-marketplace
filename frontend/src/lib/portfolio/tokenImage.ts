/** Token icons are shown at 48px or less, so 256px is sharp on any screen and only a few KB to store. */
const SIZE = 256
const MAX_BYTES = 10 * 1024 * 1024
export const TOKEN_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']

export function checkTokenImage(file: File): string | null {
  if (!TOKEN_IMAGE_TYPES.includes(file.type)) return 'Use a PNG, JPG or WebP image.'
  if (file.size > MAX_BYTES) return 'Image must be 10 MB or less.'
  return null
}

/** Shrinks a picked image before upload, keeping transparency (most token logos have it). */
export async function shrinkTokenImage(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, SIZE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()
    // Browsers without WebP encoding hand back a PNG here, which is fine too.
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9))
    if (!blob || !TOKEN_IMAGE_TYPES.includes(blob.type) || (scale === 1 && blob.size >= file.size)) return file
    return new File([blob], blob.type === 'image/webp' ? 'token.webp' : 'token.png', { type: blob.type })
  } catch {
    return file
  }
}
