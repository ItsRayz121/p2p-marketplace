/**
 * The one place public trust claims are written. Every page, meta tag and image
 * that describes how RupChain keeps a trade honest uses these strings, so the
 * site says the same thing everywhere and a claim can only change here.
 *
 * Each claim must match what the backend does:
 *  - No custody: P2P trades settle directly between the two traders.
 *  - Ad posters: `createAd` requires approved KYC; Level 1 (basic) is capped on
 *    active ads, Level 2 (enhanced) is not.
 *  - On-chain check: the seller's tx hash is checked against the chain
 *    (`txVerificationStatus` on the trade).
 *  - P2P fee: maker and taker fees default to 0% (fee schedule config).
 * Banned phrasings that overstate these live in tests/ui/unsupportedClaims.test.ts.
 */

export const TRUST_CLAIMS = {
  noCustody: {
    title: 'RupChain never holds your money',
    text: 'In a P2P trade the buyer pays the seller directly, and the seller sends the crypto straight to the buyer’s wallet. There is nothing to deposit.',
    short: 'RupChain never holds your money',
  },
  verifiedPosters: {
    title: 'Only verified traders post ads',
    text: 'Every ad poster has passed identity verification with a national ID or passport. Posting more ads takes a second, enhanced check.',
    short: 'Only KYC-verified traders can post ads',
  },
  onChain: {
    title: 'Transfers you can check',
    text: 'The seller shares the transaction hash and RupChain checks it against the blockchain, so both sides can see what was sent.',
    short: 'Crypto transfers checked on the blockchain',
  },
  disputes: {
    title: 'A dispute team you can reach',
    text: 'If a trade goes wrong, real people review the chat, the payment proof and the transaction, then decide.',
    short: 'Real people handle disputes',
  },
  noFee: {
    title: 'No fee on P2P trades',
    text: 'RupChain charges 0% to makers and takers. You trade at the rate the ad shows.',
    short: 'No platform fee on P2P trades',
  },
} as const

/** One-line summary for meta descriptions and social cards. */
export const SITE_DESCRIPTION =
  'Buy and sell USDT with JazzCash, Easypaisa or bank transfer, directly with KYC-verified traders. RupChain never holds your money. Community tokens and gas top-ups too.'

/** Shorter variant where the full one is too long (Twitter card, OG). */
export const SITE_DESCRIPTION_SHORT =
  'P2P crypto marketplace. Trade USDT directly with KYC-verified traders. RupChain never holds your money.'
