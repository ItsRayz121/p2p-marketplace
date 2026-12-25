import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const upload = vi.hoisted(() => vi.fn(async () => 'https://img.example/a.webp'))
vi.mock('@/hooks/useFileUpload', () => ({ useFileUpload: () => ({ upload, uploading: false, progress: null, error: null }) }))
vi.mock('@/lib/blogImages', async (orig) => ({ ...(await orig<object>()), brandImage: async (f: File) => f }))

import { BlogEditor } from '@/components/blog/BlogEditor'
import { bodyImageUrls, stripImageSlots } from '@/lib/blogImages'

const slot = (cls = '') => `<div class="blog-image-slot${cls}"><p>A key &amp; a lock</p><p>Key alt</p><p>Key caption</p></div>`
const addFile = () => fireEvent.change(screen.getByLabelText('Image file'), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } })

describe('image placeholders in the editor', () => {
  it('replaces a placeholder with the image, alt text and caption', async () => {
    const onChange = vi.fn()
    render(<BlogEditor value={`<p>One</p>${slot()}<p>Two</p>`} onChange={onChange} onCover={vi.fn()} />)
    await screen.findByText('A key & a lock')
    addFile()
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    const html = onChange.mock.lastCall![0] as string
    expect(html).toMatch(/^<p>One<\/p><figure.*src="https:\/\/img\.example\/a\.webp" alt="Key alt".*Key caption<\/figcaption><\/figure><p>Two<\/p>$/)
  })
  it('sends a cover to the cover field and removes the placeholder', async () => {
    const onChange = vi.fn(); const onCover = vi.fn()
    render(<BlogEditor value={`${slot(' blog-image-slot-cover')}<p>Two</p>`} onChange={onChange} onCover={onCover} />)
    await screen.findByText('Cover image to add')
    addFile()
    await waitFor(() => expect(onCover).toHaveBeenCalledWith({ url: 'https://img.example/a.webp', alt: 'Key alt', caption: 'Key caption' }))
    await waitFor(() => expect(onChange.mock.lastCall![0]).toBe('<p>Two</p>'))
  })
  it('keeps unfilled placeholders when the article is edited, in the form the server removes', async () => {
    const onChange = vi.fn()
    render(<BlogEditor value={`<p>One</p>${slot()}${slot()}`} onChange={onChange} onCover={vi.fn()} />)
    await screen.findAllByText('A key & a lock')
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]!)
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    const html = onChange.mock.lastCall![0] as string
    expect(html).toContain(slot())
    expect(stripImageSlots(html)).not.toContain('key')
  })
  it('lists body images for search data', () => {
    expect(bodyImageUrls('<img alt="x" src="https://a.example/1.png?x=1&amp;y=2"><img src="data:x">')).toEqual(['https://a.example/1.png?x=1&y=2'])
  })
})
