import { BlockList, isIP } from 'node:net'

// Published at https://www.cloudflare.com/ips/. These rarely change.
const V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
]
const V6 = ['2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32']

const list = new BlockList()
for (const [cidrs, family] of [[V4, 'ipv4'], [V6, 'ipv6']] as const) {
  for (const c of cidrs) {
    const [net = '', bits = ''] = c.split('/')
    list.addSubnet(net, Number(bits), family)
  }
}

/**
 * A Cloudflare address in a stored IP is the proxy in front of the site, shared by every visitor routed
 * through it, not the person. Older sign-ups were saved with it, so it proves nothing about who is behind them.
 */
export function isCloudflareIp(ip: string): boolean {
  const kind = isIP(ip.trim())
  return kind !== 0 && list.check(ip.trim(), kind === 4 ? 'ipv4' : 'ipv6')
}
