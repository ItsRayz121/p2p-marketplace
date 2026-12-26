import { expect, it, vi } from 'vitest'

const toBlob = vi.fn(async (..._a: unknown[]) => new Blob(['x']))
vi.mock('html-to-image', () => ({ toBlob }))

it('never alters logo addresses while saving a card (X answers 404 to an added query)', async () => {
  const { captureCardAsPngBlob } = await import('@/lib/cardImageExport')
  await captureCardAsPngBlob(document.createElement('div'))
  const opts = toBlob.mock.calls[0]![1] as { cacheBust?: boolean; fetchRequestInit?: RequestInit }
  expect(opts.cacheBust).toBeFalsy()
  expect(opts.fetchRequestInit).toEqual({ cache: 'reload' })
})
