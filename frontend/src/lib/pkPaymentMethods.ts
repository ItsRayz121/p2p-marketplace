// Shared Pakistani payment method constants used across create-ad, CTM, and payment-method forms.

export interface PaymentMethodGroup {
  label: string
  methods: string[]
}

export const PAYMENT_METHOD_GROUPS: PaymentMethodGroup[] = [
  { label: 'Branchless Wallets', methods: ['JazzCash', 'Easypaisa'] },
  { label: 'Fintech / EMIs', methods: ['SadaPay', 'NayaPay'] },
  {
    label: 'Commercial Banks',
    methods: [
      'HBL', 'MCB', 'UBL', 'Allied Bank', 'Bank Alfalah', 'Meezan Bank',
      'NBP', 'Standard Chartered', 'Askari Bank', 'Faysal Bank', 'JS Bank',
      'Bank of Punjab', 'Silk Bank', 'Soneri Bank',
    ],
  },
]

export const PK_BANKS = [
  'HBL — Habib Bank Limited',
  'MCB — Muslim Commercial Bank',
  'UBL — United Bank Limited',
  'Allied Bank',
  'Bank Alfalah',
  'Meezan Bank (Islamic)',
  'National Bank of Pakistan (NBP)',
  'Standard Chartered Pakistan',
  'Askari Bank',
  'Faysal Bank',
  'JS Bank',
  'Bank of Punjab',
  'Silk Bank',
  'Soneri Bank',
  'Summit Bank',
  'Other / Not Listed',
]

// Mobile-money methods shown as quick-select pills
export const PK_MOBILE_METHODS = ['JazzCash', 'Easypaisa', 'SadaPay', 'NayaPay']

// Full flat list used for pill selectors on create-ad / CTM forms
// Banks appear with short names for the pill label, full name stored in DB
export const PK_BANK_PILLS = [
  'HBL',
  'MCB',
  'UBL',
  'Allied Bank',
  'Bank Alfalah',
  'Meezan Bank',
  'NBP',
  'Standard Chartered',
  'Askari Bank',
  'Faysal Bank',
  'JS Bank',
  'Bank of Punjab',
  'Silk Bank',
  'Soneri Bank',
]

export const ALL_PAYMENT_METHODS = [...PK_MOBILE_METHODS, ...PK_BANK_PILLS]

// Detects opaque internal identifiers (e.g. Prisma CUIDs like
// "cmpjsaw550046b7ohzs6fkfvl") that must never be shown to users in listing
// cards. These look like a long lowercase-alphanumeric run with no spaces.
export function isOpaqueId(value: string): boolean {
  const v = value.trim()
  if (v.includes(' ')) return false
  // CUID / CUID2 style: starts with a letter, 20+ chars, only [a-z0-9]
  return /^[a-z][a-z0-9]{19,}$/.test(v)
}

// Filters a list of payment-method labels down to human-readable names,
// dropping any opaque IDs so raw identifiers never leak into the UI.
export function cleanPaymentLabels<T extends { label: string }>(methods: T[]): T[] {
  return methods.filter((m) => m.label && !isOpaqueId(m.label))
}

// Canonical, properly-cased label for any payment-method string regardless of
// how it was stored. USDT P2P ads persist methods lowercase ("jazzcash") while
// CTM stores them title-cased ("JazzCash"); without normalizing, case-sensitive
// lookups (icon type, chip color) silently fall back to the generic bank glyph.
export function canonicalPaymentLabel(method: string): string {
  if (method === 'bank_transfer') return 'Bank Transfer'
  return ALL_PAYMENT_METHODS.find((m) => m.toLowerCase() === method.toLowerCase()) ?? method
}

// Case-insensitive check for the branchless/fintech mobile wallets so the right
// EntityLogo `type` ('payment_method' vs 'bank') is chosen no matter the casing.
export function isMobileMethod(method: string): boolean {
  return PK_MOBILE_METHODS.some((m) => m.toLowerCase() === method.toLowerCase())
}

// Returns a Tailwind className string for a payment method badge chip.
// Includes dark-mode variants so chips stay readable in both themes.
export function getPaymentMethodColor(method: string): string {
  const m = canonicalPaymentLabel(method)
  if (m === 'JazzCash') return 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300'
  if (m === 'Easypaisa') return 'bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-300'
  if (m === 'SadaPay') return 'bg-teal-100 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300'
  if (m === 'NayaPay') return 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
  return 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300' // banks
}

/**
 * Short label for a payment method chip: "UBL — United Bank Limited" → "UBL".
 * Names without a "CODE — Full name" form are returned unchanged. Show the full
 * name in a title/tooltip next to it.
 */
export function shortMethodLabel(label: string): string {
  const i = label.indexOf(' — ')
  return i > 0 ? label.slice(0, i) : label
}
