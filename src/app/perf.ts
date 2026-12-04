// Timing for the two moments that matter most on a phone:
//   open → amount field ready (and → entry data loaded)
//   Save → server-confirmed
// Values are kept in memory and shown in Settings → Performance.

export type PerfSample = { name: string; ms: number; at: string }
const samples: PerfSample[] = []

function record(name: string, ms: number) {
  samples.push({ name, ms: Math.round(ms), at: new Date().toISOString() })
  if (samples.length > 50) samples.shift()
  ;(window as unknown as { __financePerf: PerfSample[] }).__financePerf = samples
}

let amountReady = false
export function markAmountReady() {
  if (amountReady) return
  amountReady = true
  record('open → amount field ready', performance.now())
}

let entryReady = false
export function markEntryReady() {
  if (entryReady) return
  entryReady = true
  record('open → entry data loaded', performance.now())
}

export function startSave(): () => void {
  const started = performance.now()
  return () => record('Save → confirmed', performance.now() - started)
}

export const perfSamples = () => [...samples]
