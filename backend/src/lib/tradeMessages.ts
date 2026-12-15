// Kill switch for the Trustpilot review nudge (bell + RupChain Official thread), mirroring the frontend TrustpilotPrompt's own
// NEXT_PUBLIC_TRUSTPILOT_URL="off" escape hatch. Without this the nudge
// had no way to be turned off short of a code change, even when an operator
// had already disabled the on-page prompt. Set TRUSTPILOT_CHAT_NUDGE_ENABLED=false
// on Railway to suppress it.
export const TRUSTPILOT_CHAT_NUDGE_ENABLED = process.env.TRUSTPILOT_CHAT_NUDGE_ENABLED !== 'false'
