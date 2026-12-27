import type { RepeatStrategy } from 'bullmq'

// All RupChain jobs use numeric intervals. BullMQ 5's default cron path uses
// the removed cron-parser v4 API. Keep the same interval boundaries on both
// producer and worker without ever evaluating an arbitrary cron expression.
export const fixedInterval: RepeatStrategy = (now, options) => {
  const { every, pattern, immediately } = options
  if (pattern || !every || !Number.isSafeInteger(every) || every < 1) {
    throw new Error('Expected a positive whole-millisecond job interval')
  }
  const boundary = Math.floor(now / every) * every
  return immediately ? boundary : boundary + every
}
