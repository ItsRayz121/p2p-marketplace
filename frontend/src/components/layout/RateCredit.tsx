// Credit line required by the keyless USD/PKR source (open.er-api.com, see
// backend/src/jobs/usdPkrRate.ts): its terms ask for this link on pages that use its
// rates. Shown on the platform, gas and markets layouts; the site Footer has its own.
// It can go once EXCHANGERATE_API_KEY is set, if the keyed plan's terms don't need it.
export default function RateCredit({ className = '' }: { className?: string }) {
  return (
    <p className={`px-4 pb-4 pt-8 text-center text-[11px] text-text-muted ${className}`}>
      USD/PKR exchange rate:{' '}
      <a
        href="https://www.exchangerate-api.com"
        target="_blank"
        rel="noopener noreferrer"
        className="underline-offset-2 hover:text-text-secondary hover:underline"
      >
        Rates By Exchange Rate API
      </a>
    </p>
  )
}
