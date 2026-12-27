import { CheckCircle2, Clock, type LucideIcon } from 'lucide-react'

export interface ProgressStep {
  key: string
  label: string
  Icon: LucideIcon
  /** Who does this step. Shown as a small tag under the label. */
  actor?: 'Buyer' | 'Seller' | null
}

interface Props {
  steps: ProgressStep[]
  /** Index of the current step; -1 when the trade is off the ladder (cancelled, expired). */
  current: number
  /** The current step still waits on someone: show a clock, not its own icon. */
  pending?: boolean
}

/** Progress strip of both trade rooms. Full width, and the connectors flex, so all steps fit any screen. */
export function TradeProgressTracker({ steps, current, pending = false }: Props) {
  return (
    <div className="bg-surface rounded-xl border border-border shadow-card p-3 sm:p-4">
      <div className="flex items-start min-w-0">
        {steps.map((step, i) => {
          const Icon = i < current ? CheckCircle2 : i === current && pending ? Clock : step.Icon
          const isLast = i === steps.length - 1
          return (
            <div key={step.key} className={`flex items-start min-w-0 ${isLast ? '' : 'flex-1'}`}>
              <div className="flex flex-col items-center flex-shrink-0">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                  i < current ? 'bg-success text-white'
                    : i === current ? 'bg-primary text-white ring-4 ring-primary/15'
                    : 'bg-surface-alt text-text-muted border border-border'
                }`}>
                  <Icon size={14} aria-hidden />
                </div>
                <p className={`mt-1.5 w-12 sm:w-16 text-center text-[10px] leading-tight break-words ${
                  i === current ? 'text-primary font-semibold'
                    : i < current ? 'text-success font-medium'
                    : 'text-text-muted'
                }`}>{step.label}</p>
                {step.actor && (
                  <span className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium leading-tight ${
                    i > current ? 'bg-surface-alt text-text-muted'
                      : step.actor === 'Buyer' ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                      : 'bg-orange-500/15 text-orange-600 dark:text-orange-400'
                  }`}>{step.actor}</span>
                )}
                {i === current && pending && <span className="sr-only">Waiting for confirmation</span>}
              </div>
              {!isLast && (
                <div className={`h-0.5 flex-1 min-w-[2px] mt-4 mx-0.5 sm:mx-1 ${i < current ? 'bg-success' : 'bg-border'}`} />
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
