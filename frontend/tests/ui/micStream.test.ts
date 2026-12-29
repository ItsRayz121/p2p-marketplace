import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openMic, parkMic, stopMic, stopParkedMic } from '@/lib/micStream'

const track = () => { const t = { readyState: 'live', muted: false, enabled: true, stop: vi.fn(() => { t.readyState = 'ended' }) }; return t }
let ask: ReturnType<typeof vi.fn>
const device = (ua: string) => vi.stubGlobal('navigator', { userAgent: ua, platform: '', maxTouchPoints: 5, mediaDevices: { getUserMedia: ask } })

beforeEach(() => {
  vi.useFakeTimers()
  ask = vi.fn(async () => { const t = [track()]; return { getTracks: () => t, getAudioTracks: () => t } })
  device('iPhone')
})
afterEach(() => { stopMic(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('microphone on an iPhone', () => {
  it('asks once for several messages in a row, and is muted in between', async () => {
    const s = await openMic()
    parkMic()
    expect(s.getAudioTracks()[0]!.enabled).toBe(false)
    expect(await openMic()).toBe(s)
    expect(s.getAudioTracks()[0]!.enabled).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
  })
  it('switches off after 3 minutes', async () => {
    const s = await openMic()
    parkMic()
    vi.advanceTimersByTime(3 * 60_000)
    expect(s.getTracks()[0]!.stop).toHaveBeenCalled()
  })
  it('switches off before playback, but never during a recording', async () => {
    const s = await openMic()
    stopParkedMic()
    expect(s.getTracks()[0]!.stop).not.toHaveBeenCalled()
    parkMic(); stopParkedMic()
    expect(s.getTracks()[0]!.stop).toHaveBeenCalled()
  })
  it('opens a new one when the phone took the kept one away', async () => {
    const s = await openMic()
    parkMic()
    ;(s.getAudioTracks()[0] as unknown as { readyState: string }).readyState = 'ended'
    expect(await openMic()).not.toBe(s)
  })
})
it('switches off at once on Android', async () => {
  device('Android')
  const s = await openMic()
  parkMic()
  expect(s.getTracks()[0]!.stop).toHaveBeenCalled()
})
