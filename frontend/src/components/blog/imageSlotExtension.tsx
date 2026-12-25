'use client'

import { Node } from '@tiptap/core'
import { ReactNodeViewRenderer, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { UploadProgress } from '@/components/ui/UploadProgress'
import { useFileUpload } from '@/hooks/useFileUpload'
import { brandImage } from '@/lib/blogImages'

export interface CoverImage { url: string; alt: string; caption: string }

/**
 * Marks where an image still has to go and holds the prompt to make it, with the alt text and caption ready.
 * Adding the image replaces the placeholder. Readers never see one: the server removes it (lib/imageSlots.ts).
 */
export const ImageSlot = Node.create<{ onCover: (image: CoverImage) => void }>({
  name: 'imageSlot',
  group: 'block',
  atom: true,
  draggable: true,

  addOptions() {
    return { onCover: () => {} }
  },

  addAttributes() {
    const line = (n: number) => ({ default: '', rendered: false, parseHTML: (el: HTMLElement) => el.querySelectorAll('p')[n]?.textContent ?? '' })
    return {
      prompt: line(0),
      alt: line(1),
      caption: line(2),
      cover: { default: false, rendered: false, parseHTML: (el: HTMLElement) => el.classList.contains('blog-image-slot-cover') },
    }
  },

  parseHTML() {
    return [{ tag: 'div.blog-image-slot' }]
  },

  renderHTML({ node }) {
    const { prompt, alt, caption, cover } = node.attrs as Record<string, string>
    return ['div', { class: `blog-image-slot${cover ? ' blog-image-slot-cover' : ''}` }, ['p', {}, prompt], ['p', {}, alt], ['p', {}, caption]]
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageSlotView)
  },
})

function ImageSlotView({ node, editor, getPos, deleteNode, extension }: NodeViewProps) {
  const { prompt, alt, caption, cover } = node.attrs as { prompt: string; alt: string; caption: string; cover: boolean }
  const fileRef = useRef<HTMLInputElement>(null)
  const { upload, progress } = useFileUpload('blog-image')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(work: () => Promise<void>, fallback: string) {
    setError(null); setBusy(true)
    try { await work() } catch (err) { setError(err instanceof Error && err.message ? err.message : fallback) } finally { setBusy(false) }
  }

  async function add(file: File) {
    const url = await upload(await brandImage(file))
    if (cover) {
      (extension.options as { onCover: (image: CoverImage) => void }).onCover({ url, alt, caption })
      deleteNode()
      return
    }
    const pos = getPos()
    if (pos === undefined) return
    editor.chain().focus().insertContentAt({ from: pos, to: pos + node.nodeSize }, { type: 'image', attrs: { src: url, alt, caption } }).run()
  }

  async function paste() {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith('image/'))
      if (type) return add(new File([await item.getType(type)], 'pasted', { type }))
    }
    throw new Error('Copy an image first, then press Paste image')
  }

  return (
    <NodeViewWrapper className="my-6 rounded-xl border border-dashed border-border bg-surface-alt p-4 text-sm" contentEditable={false}>
      <p className="font-semibold text-text-primary">{cover ? 'Cover image to add' : 'Image to add here'}</p>
      <p className="mt-2 select-text text-text-secondary">{prompt}</p>
      <p className="mt-2 text-xs text-text-muted">Alt text: {alt}</p>
      <p className="mt-1 text-xs text-text-muted">Caption: {caption}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={() => void run(async () => { await navigator.clipboard.writeText(prompt); setCopied(true) }, 'Could not copy')}>{copied ? 'Copied' : 'Copy prompt'}</Button>
        <Button type="button" size="sm" disabled={busy} onClick={() => void run(paste, 'Could not read the copied image')}>Paste image</Button>
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => fileRef.current?.click()}>Upload image</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={deleteNode}>Remove</Button>
      </div>
      <input
        ref={fileRef} type="file" aria-label="Image file" accept="image/jpeg,image/png,image/webp" className="hidden"
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void run(() => add(file), 'Upload failed') }}
      />
      {progress && <div className="mt-2"><UploadProgress progress={progress} /></div>}
      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    </NodeViewWrapper>
  )
}
