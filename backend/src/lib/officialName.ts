/** Characters that look like a Latin letter, so "RuрСhаin" with Cyrillic letters or "Rupcha1n" is still caught. */
const LOOKALIKES: Record<string, string> = { 'р': 'p', 'с': 'c', 'а': 'a', 'і': 'i', 'н': 'h', 'һ': 'h', 'ρ': 'p', 'α': 'a', 'ι': 'i', 'υ': 'u', '1': 'i', 'l': 'i', '!': 'i', '|': 'i', '4': 'a', '@': 'a' }

/** Whether a name uses our brand. Only staff may use it, so nobody can pose as RupChain Official or Support. */
export function usesOfficialName(name: string): boolean {
  const plain = [...name.normalize('NFKD').toLowerCase()].map((c) => LOOKALIKES[c] ?? c).join('').replace(/[^a-z]/g, '')
  return plain.includes('rupchain')
}
