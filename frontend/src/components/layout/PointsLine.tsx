import Link from 'next/link'

/** One small line at the end of a page that points to the tasks and rewards. */
export default function PointsLine({ className = '' }: { className?: string }) {
  return (
    <p className={`px-4 pb-4 pt-8 text-center text-[11px] text-text-muted ${className}`}>
      <Link href="/points?tab=tasks" className="underline-offset-2 hover:text-text-secondary hover:underline">
        Complete tasks in Points &amp; Tasks, earn points, swap them for rewards
      </Link>
    </p>
  )
}
