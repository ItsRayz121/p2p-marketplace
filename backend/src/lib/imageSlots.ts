import { ARTICLE_IMAGES, imagePrompt } from '../content/articleImages'

// Placeholders for images still to be made. Stored in the article, shown in the editor, removed for readers.
// The markup is read back by frontend/src/components/blog/imageSlotExtension.tsx.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function stripImageSlots(html: string): string {
  return html.replace(/<div class="blog-image-slot[^"]*">[\s\S]*?<\/div>\n?/g, '')
}

/** Put an article's image placeholders in place. Unchanged if it already has a placeholder or an image. */
export function withImageSlots(html: string, slug: string, hasCover = false): string {
  if (/blog-image-slot|<img\b/.test(html)) return html
  let out = html
  for (const i of ARTICLE_IMAGES[slug] ?? []) {
    const cover = i.at === 'cover'
    if (cover && hasCover) continue
    const slot = `<div class="blog-image-slot${cover ? ' blog-image-slot-cover' : ''}"><p>${esc(imagePrompt(i))}</p><p>${esc(i.alt)}</p><p>${esc(i.caption)}</p></div>\n`
    if (cover) { out = slot + out; continue }
    const heading = out.indexOf(`>${esc(i.at)}</h2>`)
    if (heading < 0) continue // the admin renamed or removed that section
    const block = /<\/(?:p|ol|ul|table)>\n?/g
    block.lastIndex = heading
    if (!block.exec(out)) continue
    out = out.slice(0, block.lastIndex) + slot + out.slice(block.lastIndex)
  }
  return out
}
