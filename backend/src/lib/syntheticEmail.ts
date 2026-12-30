// Telegram accounts have no email, so they get a unique, clearly-non-deliverable address on the
// reserved .invalid TLD. The exact suffix is the source of truth for "this user has not set a real
// email yet" (drives the Settings "Add Email" prompt) and for detecting empty Telegram stub accounts
// during account-linking, so it MUST stay a single shared constant. Changing it would silently break
// stub detection and linking.
export const SYNTHETIC_EMAIL_DOMAIN = 'users.rupchain.invalid'

export function buildSyntheticEmail(telegramId: number | bigint): string {
  return `telegram_${telegramId}@${SYNTHETIC_EMAIL_DOMAIN}`
}

export function isSyntheticEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`)
}
