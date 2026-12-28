/** Characters that look like a Latin letter, so "RuрСhаin" with Cyrillic letters or "Rupcha1n" is still caught. */
const LOOKALIKES: Record<string, string> = {}
const looksLike = (latin: string, twins: string) => { for (const c of twins) LOOKALIKES[c] = latin }
looksLike('r', 'гʀ')
looksLike('u', 'υսцᴜ')
looksLike('p', 'рρᴘ')
looksLike('c', 'сϲᴄ')
looksLike('h', 'нһհʜ')
looksLike('a', 'аαɑᴀ4@')
looksLike('i', 'іιıɪӏl1!|')
looksLike('n', 'νηпոɴ')

/** Whether a name uses our brand. Only staff may use it, so nobody can pose as RupChain Official or Support. */
export function usesOfficialName(name: string): boolean {
  // Capital Greek eta looks like H but its small form looks like n, so it is read before lowercasing.
  const plain = [...name.normalize('NFKD').replace(/\u0397/g, 'h').toLowerCase()].map((c) => LOOKALIKES[c] ?? c).join('').replace(/[^a-z]/g, '')
  return plain.includes('rupchain')
}

/** Whether this account role may carry the RupChain name. */
export function mayUseOfficialName(role: string | undefined): boolean {
  return !!role && role !== 'user' && role !== 'merchant'
}

/** A name that came from Google, Discord or Telegram: ours is swapped for a neutral one instead of blocking the sign-up. */
export function withoutOfficialName(name: string, fallback: string): string {
  return usesOfficialName(name) ? fallback : name
}
