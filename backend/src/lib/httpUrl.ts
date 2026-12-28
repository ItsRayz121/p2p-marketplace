import { z } from 'zod'

const HTTP = /^https?:\/\//i

/**
 * A web link sent in by a client. Plain `.url()` also accepts `javascript:` and `data:` links,
 * which would run in the browser of whoever clicks them, often an admin.
 */
export const httpUrl = () => z.string().trim().url().regex(HTTP, 'Link must start with http:// or https://')
