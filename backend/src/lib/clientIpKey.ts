import { isIPv6 } from 'node:net'

/**
 * The part of an address that stands for one visitor in limits. A home or phone on IPv6 gets a
 * whole /64 (billions of addresses) and can use a new one for every request, so all of them count
 * as one. IPv4 is used as it is, also when written as ::ffff:1.2.3.4.
 */
export function ipLimitKey(ip: string | null | undefined): string {
  const v = (ip ?? '').trim().toLowerCase()
  if (!v) return 'unknown'
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v)
  if (mapped) return mapped[1]!
  if (!isIPv6(v)) return v
  // Write out the zeros that "::" stands for, then keep the first four groups.
  const [head = '', tail] = v.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const zeros = Array.from({ length: Math.max(0, 8 - left.length - right.length) }, () => '0')
  const groups = tail === undefined ? left : [...left, ...zeros, ...right]
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`
}
