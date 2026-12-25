/**
 * How long a public page keeps the backend data it was rendered with.
 *
 * Every rebuild of a cached page costs CPU on the frontend host, and the free plan pauses the whole site
 * when the monthly CPU runs out, so this is minutes and not seconds. Screens people act on (listings,
 * orders, balances, live charts) read the API from the browser and are not affected.
 *
 * A production build often cannot reach the backend and renders empty pages, so those are replaced after a minute.
 */
export const isBuilding = () => process.env.NEXT_PHASE === 'phase-production-build'
export const publicRevalidate = () => (isBuilding() ? 60 : 300)

/** The backend answered that this record does not exist (or the address is not a valid one). An outage is not that. */
export const isMissing = (status: number) => [400, 404, 410, 422].includes(status)
