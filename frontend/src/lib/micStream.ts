/**
 * One microphone stream shared by the voice recorder.
 *
 * iPhones forget "Allow" soon after the microphone is switched off, so stopping it after every voice message
 * made iOS ask again for the next one. There it is kept, muted, for a few minutes instead. Other systems
 * remember the answer, so there it is switched off at once.
 */
const KEEP_MS = 3 * 60_000

let stream: MediaStream | null = null
let parked = false
let timer: ReturnType<typeof setTimeout> | null = null
let listening = false

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

const usable = (s: MediaStream) => s.getAudioTracks().some((t) => t.readyState === 'live' && !t.muted)

/** Switch the microphone off for good. */
export function stopMic(): void {
  if (timer) { clearTimeout(timer); timer = null }
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  parked = false
}

/** Switch it off only if nothing is being recorded: before playing sound, or when the app goes to the background. */
export function stopParkedMic(): void {
  if (parked) stopMic()
}

/** A live microphone: the kept one when there is one, otherwise a new one, which may ask for permission. */
export async function openMic(): Promise<MediaStream> {
  if (stream && parked && usable(stream)) {
    if (timer) { clearTimeout(timer); timer = null }
    parked = false
    stream.getAudioTracks().forEach((t) => { t.enabled = true })
    return stream
  }
  stopMic()
  const opened = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  stream = opened
  return opened
}

/** Recording is over: keep the microphone ready on an iPhone, switch it off elsewhere. Does nothing if it is already off. */
export function parkMic(): void {
  if (!stream) return
  if (!isIos() || document.hidden) { stopMic(); return }
  if (!listening) {
    listening = true
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopParkedMic() })
    window.addEventListener('pagehide', stopParkedMic)
  }
  parked = true
  stream.getAudioTracks().forEach((t) => { t.enabled = false })
  if (timer) clearTimeout(timer)
  timer = setTimeout(stopMic, KEEP_MS)
}
