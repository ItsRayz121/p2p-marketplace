'use client'
import { useState } from 'react'
import { Calculator } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useGasCtx, PHASE } from './GasContext'
import { CardHeader, TokenLogo } from './GasPrimitives'
import { GasCalcPopup } from './GasCalcPopup'
import { ShareGasButton } from '@/components/ui/ShareGasButton'
import { openSupportEmail } from '@/lib/contact'

export function GasAmountStep() {
  const {
    selectedChain, selectedToken, setPhase,
    amount, setAmount, amountError, setAmountError,
    validateAmountField,
    priceUsd, pricePkr, gasValueUsd, usdPkrRate, platformFeeUsdt,
    amountNum, maxUsd, minAmount, usdExceeded,
  } = useGasCtx()

  const [calcOpen, setCalcOpen] = useState(false)

  if (!selectedChain || !selectedToken) return null

  return (
    <div className="p-5 space-y-4">
      <CardHeader
        onBack={() => setPhase(PHASE.TOKEN)}
        title="Choose Amount"
        right={
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCalcOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-text-secondary hover:bg-surface-alt hover:text-primary transition-colors"
              aria-label="Open amount calculator"
              title="Calculate PKR / USDT / token amounts"
            >
              <Calculator className="w-3.5 h-3.5" /> Calculator
            </button>
            <ShareGasButton
              compact
              chainSlug={selectedChain.slug}
              chainName={selectedChain.name}
              tokenSymbol={selectedToken.symbol}
              tokenName={selectedToken.name}
              priceUsd={priceUsd}
            />
          </div>
        }
      />

      {calcOpen && (
        <GasCalcPopup
          symbol={selectedToken.symbol}
          priceUsd={priceUsd}
          pkrPerUsd={usdPkrRate}
          platformFeeUsd={platformFeeUsdt}
          onUse={(native) => { setAmount(native); validateAmountField(native) }}
          onClose={() => setCalcOpen(false)}
        />
      )}

      <div className="flex items-center justify-between bg-surface-alt rounded-xl px-4 py-3 text-sm">
        <div className="flex items-center gap-3">
          <TokenLogo token={selectedToken} cat={selectedChain.category} chainLogoUrl={selectedChain.logoUrl} sizeCls="w-9 h-9" />
          <div>
            <span className="text-text-muted">Market Price</span>
            <p className="text-xs text-text-muted mt-0.5">1 {selectedToken.symbol}</p>
          </div>
        </div>
        <div className="text-right">
          <p className="font-bold text-text-primary">${priceUsd.toFixed(4)}</p>
          <p className="text-xs text-text-muted">≈ PKR {pricePkr.toFixed(0)}</p>
        </div>
      </div>

      {/* Preset chips — laid out in a single row (equal columns) so 3 OR 4 presets
          never wrap onto a second line on mobile. Capped at 4 columns. */}
      <div>
        <div className="mb-2 flex items-center justify-between gap-2 whitespace-nowrap text-xs">
          <p className="font-semibold text-text-muted">Quick Select ({selectedToken.symbol})</p>
          <p className="text-[11px] text-text-muted">
            Max <span className="font-semibold text-text-primary">${maxUsd}</span>{' · '}
            <button
              type="button"
              onClick={() => openSupportEmail('Gas Fee Large Order Request')}
              title={`Need more than $${maxUsd}? Email us and we'll help you with a larger gas order.`}
              aria-label="Request a higher limit"
              className="font-semibold text-primary underline-offset-2 hover:underline"
            >
              Need more?
            </button>
          </p>
        </div>
        <div
          className="grid gap-2"
          style={{ gridTemplateColumns: `repeat(${Math.min(selectedToken.presetAmounts.length, 4)}, minmax(0, 1fr))` }}
        >
          {selectedToken.presetAmounts.map(preset => {
            const usdVal = preset * priceUsd
            const tooHigh = usdVal > maxUsd
            const active  = amount === String(preset) && !tooHigh
            return (
              <button
                key={preset}
                onClick={() => {
                  if (!tooHigh) {
                    setAmount(String(preset))
                    if (usdVal > maxUsd) setAmountError(`Exceeds $${maxUsd} limit`)
                    else setAmountError('')
                  }
                }}
                disabled={tooHigh}
                aria-label={`${preset} ${selectedToken.symbol}`}
                className={`min-w-0 px-1 py-2 rounded-xl text-sm font-bold border-2 transition flex flex-col items-center ${
                  active    ? 'border-primary bg-primary text-white shadow-card'
                  : tooHigh ? 'border-border text-text-disabled bg-surface-alt cursor-not-allowed'
                  :           'border-border bg-surface text-text-secondary hover:border-primary/30'
                }`}
              >
                <span className={String(preset).length > 6 ? 'text-xs leading-5' : ''}>{preset}</span>
                {priceUsd > 0 && (
                  <span className={`text-[10px] font-medium mt-0.5 ${active ? 'text-white/70' : tooHigh ? 'text-text-disabled' : 'text-text-muted'}`}>
                    ≈ ${usdVal.toFixed(2)}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* Custom input */}
      <div>
        <label className="block text-xs font-semibold text-text-secondary mb-1.5">Custom Amount ({selectedToken.symbol})</label>
        <Input
          type="number"
          placeholder={`Min ${minAmount}`}
          value={amount}
          onChange={e => { const v = e.target.value; setAmount(v); if (v) validateAmountField(v); else setAmountError('') }}
          onBlur={() => { if (amount) validateAmountField(amount) }}
          min={minAmount}
          step="any"
        />
        {amountError && <p className="text-xs text-red-500 mt-1">{amountError}</p>}
        {amountNum > 0 && !amountError && (
          <div className={`text-xs mt-1.5 space-y-0.5 ${usdExceeded ? 'text-red-500' : 'text-text-muted'}`}>
            <div className="flex gap-2">
              <span>≈ <span className="font-semibold">${gasValueUsd.toFixed(4)}</span> market value</span>
              <span className="text-text-muted">≈ PKR {(gasValueUsd * usdPkrRate).toFixed(0)}</span>
            </div>
            {usdExceeded && <span className="font-semibold">— exceeds ${maxUsd} limit</span>}
          </div>
        )}
      </div>

      <Button
        className="w-full"
        disabled={!amount || !!amountError || usdExceeded}
        onClick={() => { if (validateAmountField(amount)) setPhase(PHASE.ADDRESS) }}
      >
        Continue <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
      </Button>
    </div>
  )
}
