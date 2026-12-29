'use client'
import { addressPattern } from '@/lib/addressRisk'
import { FullAddress } from '@/components/ui/AddressText'
import { Hint } from '@/components/ui/Hint'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useGasCtx, PHASE } from './GasContext'
import { CardHeader, validateAddress, ChainLogo, TokenLogo } from './GasPrimitives'

export function GasAddressStep() {
  const {
    selectedChain, selectedToken, setPhase,
    address, setAddress, addressError,
    validateAddressField, networkFee,
    amount, amountNum, priceUsd, gasValueUsd, platformFeeUsdt,
    computedUsd, computedPkr,
  } = useGasCtx()

  if (!selectedChain || !selectedToken) return null

  return (
    <div className="p-5 space-y-4">
      <CardHeader onBack={() => setPhase(PHASE.AMOUNT)} title="Gas destination" />

      <div>
        <div className="mb-1.5 flex items-center gap-1.5">
          <label htmlFor="gas-wallet" className="text-xs font-semibold text-text-secondary">{selectedChain.networkLabel} wallet address</label>
          <Hint title="Avoid wallet scams">Copy the address from your wallet’s Receive screen. A lookalike in transaction history can belong to a scammer. Never fund a wallet if someone else gave you its recovery phrase. Compare every character: recent transfers can contain lookalikes.</Hint>
        </div>
        <Input
          id="gas-wallet" autoCapitalize="none" autoComplete="off" spellCheck={false}
          aria-invalid={Boolean(addressError)} aria-describedby="gas-address-feedback"
          placeholder={selectedChain.addressType === 'TRC20' ? 'T... (34 characters)' : selectedChain.addressType === 'EVM' ? '0x... (42 characters)' : 'Enter wallet address'}
          value={address}
          onChange={e => { setAddress(e.target.value); if (addressError) validateAddressField(e.target.value) }}
          onBlur={() => validateAddressField(address)}
        />
        <div id="gas-address-feedback" className="mt-2 text-xs" aria-live="polite">
          {addressError ? <p className="text-red-500">{addressError}</p> :
            address && validateAddress(address, selectedChain.addressType) ? (
              <div className="space-y-1.5 rounded-lg border border-border px-3 py-1.5 text-text-primary">
                <bdi dir="ltr" className="block"><FullAddress value={address.trim()} max={14} copy={false} /></bdi>
                {addressPattern(address)?.level === 'doubtful' && <p className="rounded-md bg-warning/10 px-2 py-1.5 font-semibold text-warning">{addressPattern(address)?.reason}</p>}
              </div>
            ) : <p className="text-text-muted">Only fund a wallet you control. Never use a stranger’s recovery phrase.</p>}
        </div>
      </div>

      {/* Order Summary */}
      <div className="bg-surface-alt rounded-xl p-4 space-y-2 text-xs">
        <p className="font-bold text-text-muted mb-1">Order Summary</p>
        <div className="flex justify-between items-center"><span className="text-text-muted">Network</span><span className="font-semibold text-text-primary flex items-center gap-1.5"><ChainLogo chain={selectedChain} sizeCls="w-4 h-4" />{selectedChain.name}</span></div>
        <div className="flex justify-between items-center"><span className="text-text-muted">Token</span><span className="font-semibold text-text-primary flex items-center gap-1.5"><TokenLogo token={selectedToken} cat={selectedChain.category} chainLogoUrl={selectedChain.logoUrl} sizeCls="w-4 h-4" />{selectedToken.symbol}</span></div>
        <div className="flex justify-between">
          <span className="text-text-muted">Amount</span>
          <span className="font-semibold text-text-primary">
            {amount} {selectedToken.symbol}
            {priceUsd > 0 && amountNum > 0 && <span className="text-text-muted font-normal"> (≈ ${gasValueUsd.toFixed(2)})</span>}
          </span>
        </div>
        {priceUsd > 0 && amountNum > 0 && (
          <div className="flex justify-between">
            <span className="text-text-muted">Market Price</span>
            <span className="font-semibold text-text-primary">${priceUsd.toFixed(4)} / {selectedToken.symbol}</span>
          </div>
        )}
        {priceUsd > 0 && amountNum > 0 && (
          <div className="flex justify-between">
            <span className="text-text-muted">Token Value</span>
            <span className="font-semibold text-text-primary">${gasValueUsd.toFixed(2)} USDT</span>
          </div>
        )}
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1 text-text-muted">
            Service fee
            <Hint title="What the service fee covers">
              <p>RupChain service and the {selectedChain.name} network fee we pay to send your gas{networkFee?.supported && networkFee.estimatedFeeUsd != null && networkFee.estimatedFeeUsd > 0 ? ` (now about $${networkFee.estimatedFeeUsd < 0.01 ? networkFee.estimatedFeeUsd.toFixed(4) : networkFee.estimatedFeeUsd.toFixed(2)})` : ''}.</p>
              <p>Nothing else is added by us.</p>
            </Hint>
          </span>
          <span className="font-semibold text-text-primary">${platformFeeUsdt.toFixed(2)} USDT</span>
        </div>
        <div className="flex justify-between pt-2 border-t border-border">
          <span className="text-text-secondary font-semibold">You Pay</span>
          <span className="whitespace-nowrap">
            <span className="font-bold text-primary">${computedUsd.toFixed(2)} USDT</span>
            <span className="text-text-muted"> ≈ PKR {computedPkr.toFixed(0)}</span>
          </span>
        </div>
      </div>

      <Button
        className="w-full"
        disabled={Boolean(addressError) || !validateAddress(address, selectedChain.addressType)}
        onClick={() => { if (validateAddressField(address)) setPhase(PHASE.PAY_METHOD) }}
      >
        Proceed to Payment <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
      </Button>
    </div>
  )
}
