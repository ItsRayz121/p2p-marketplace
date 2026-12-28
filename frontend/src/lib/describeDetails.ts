import { humanize } from '@/lib/fmt'

const words = (key: string) => humanize(key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase())

function text(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (Array.isArray(value)) return value.length ? value.map(text).join(', ') : 'none'
  if (typeof value === 'object') return Object.entries(value).map(([k, v]) => `${words(k)} ${text(v)}`).join(', ')
  return String(value)
}

/** Turns the saved details of an admin action into label and value pairs, so no screen has to print JSON. */
export function describeDetails(details: unknown): Array<{ label: string; value: string }> {
  if (!details || typeof details !== 'object') return []
  // `changes` only wraps the fields that were sent; show those fields directly.
  return Object.entries(details).flatMap(([key, value]) =>
    key === 'changes' && value && typeof value === 'object' && !Array.isArray(value)
      ? describeDetails(value)
      : [{ label: words(key), value: text(value) }])
}
