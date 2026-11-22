// Fail-closed isolation for Vercel Preview deployments.
//
// A branch push creates a Vercel Preview build (the repo has had them before). The frontend reaches the
// backend only through NEXT_PUBLIC_API_URL (browser) and BACKEND_ORIGIN_URL (server rendering). If the
// Vercel project exposes the production values to Preview, a preview would let anyone with the URL sign in
// to, and trade on, the live platform. So on a Preview build both are replaced, before Next inlines them,
// with a host under the reserved `.invalid` TLD that can never resolve: the preview renders, every API call
// fails closed, and nothing can reach api.rupchain.com or the Railway backend.
//
// Opt out deliberately (for example when the owner points Preview at a staging backend) by setting
// ALLOW_PREVIEW_LIVE_API=1 in the Vercel Preview environment. Production and local builds are unaffected.
//
// VERCEL_ENV is a Vercel system variable ("production" | "preview" | "development"). If the project has
// "Automatically expose System Environment Variables" turned off it is absent and this guard cannot tell
// a preview from a local build, so the owner must keep that setting on (see docs/ux-audit).

export const PREVIEW_API_PLACEHOLDER = 'https://preview-api-disabled.invalid'

/**
 * @param {Record<string, string | undefined>} env  defaults to process.env; mutated when isolating
 * @returns {boolean} true when the environment was isolated
 */
export function applyPreviewIsolation(env = process.env) {
  if (env.VERCEL_ENV !== 'preview') return false
  if (env.ALLOW_PREVIEW_LIVE_API === '1') return false
  env.NEXT_PUBLIC_API_URL = PREVIEW_API_PLACEHOLDER
  env.BACKEND_ORIGIN_URL = PREVIEW_API_PLACEHOLDER
  // Analytics from throwaway previews would pollute production data.
  env.NEXT_PUBLIC_POSTHOG_KEY = ''
  return true
}
