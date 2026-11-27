/**
 * netsim-webrtc — make a real WebRTC call behave like a bad network, from the browser.
 *
 *   const pc = createPeerConnection()          // same as new RTCPeerConnection(), with what netsim needs
 *   const sim = netsim(pc, profiles['3g-rural'])
 *   sim.set({ loss: 0.08 })                     // change conditions live
 *   sim.stop()
 *
 * How:
 *  - bandwidth  → RTCRtpSender.setParameters({ maxBitrate })
 *  - delay, jitter, loss → an encoded transform on each sender, running in a worker:
 *    frames are held back, released in order, or dropped.
 *
 * Limits (read before trusting numbers): loss is applied to whole encoded frames,
 * not to packets, so it is harsher than real packet loss (no NACK/FEC can recover it).
 * Use it to compare apps and settings under the same conditions, not to model a network exactly.
 */

export type Conditions = {
  /** cap for the outgoing media, in kbit/s (undefined = no cap) */
  kbps?: number
  /** added one-way delay, ms */
  delayMs?: number
  /** random variation around the delay, ± ms */
  jitterMs?: number
  /** share of frames dropped, 0…1 */
  loss?: number
}

export type Profile = Conditions & { label: string }

/** rough, illustrative presets — measure your own network and make your own */
export const profiles = {
  none: { label: 'no simulation' },
  '4g': { label: '4G, good signal', kbps: 8000, delayMs: 40, jitterMs: 10, loss: 0.002 },
  '3g': { label: '3G, town', kbps: 1500, delayMs: 120, jitterMs: 40, loss: 0.01 },
  '3g-rural': { label: '3G, rural, weak signal', kbps: 500, delayMs: 250, jitterMs: 120, loss: 0.03 },
  edge: { label: '2G / EDGE', kbps: 200, delayMs: 400, jitterMs: 150, loss: 0.05 },
  satellite: { label: 'geostationary satellite', kbps: 2000, delayMs: 600, jitterMs: 50, loss: 0.01 },
} satisfies Record<string, Profile>

export type ProfileName = keyof typeof profiles

export type Netsim = {
  /** change conditions while the call is running */
  set(c: Conditions): void
  /** current conditions */
  readonly conditions: Conditions
  /** attach to a sender added after netsim() was called (done automatically on negotiationneeded) */
  attach(sender: RTCRtpSender): void
  /** remove the bandwidth cap and let frames through untouched */
  stop(): void
}

type LegacySender = RTCRtpSender & { createEncodedStreams?: () => { readable: ReadableStream; writable: WritableStream } }

const hasScriptTransform = typeof globalThis !== 'undefined' && 'RTCRtpScriptTransform' in globalThis

/**
 * new RTCPeerConnection(), plus the flag Chrome's older API needs
 * when RTCRtpScriptTransform is not available.
 */
export function createPeerConnection(config: RTCConfiguration = {}): RTCPeerConnection {
  const extra = hasScriptTransform ? {} : { encodedInsertableStreams: true }
  return new RTCPeerConnection({ ...config, ...extra } as RTCConfiguration)
}

// the worker: holds frames back, releases them in order, drops some
const WORKER = `
let cfg = { delayMs: 0, jitterMs: 0, loss: 0 };
let last = 0;
function pipe(readable, writable) {
  const reader = readable.getReader();
  const writer = writable.getWriter();
  (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (cfg.loss > 0 && Math.random() < cfg.loss) continue;
      const wait = Math.max(0, (cfg.delayMs || 0) + (Math.random() * 2 - 1) * (cfg.jitterMs || 0));
      const now = performance.now();
      const at = Math.max(last, now + wait);
      last = at;
      const d = at - now;
      if (d < 1) writer.write(value);
      else setTimeout(() => writer.write(value), d);
    }
  })();
}
onmessage = (e) => {
  if (e.data.type === 'config') cfg = e.data.cfg;
  else if (e.data.type === 'streams') pipe(e.data.readable, e.data.writable);
};
onrtctransform = (e) => pipe(e.transformer.readable, e.transformer.writable);
`

/** start simulating on every sender of this connection */
export function netsim(pc: RTCPeerConnection, initial: Conditions | ProfileName = 'none'): Netsim {
  const url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }))
  const worker = new Worker(url)
  const attached = new WeakSet<RTCRtpSender>()
  let conditions: Conditions = typeof initial === 'string' ? strip(profiles[initial]) : initial

  const push = () => worker.postMessage({ type: 'config', cfg: { delayMs: conditions.delayMs ?? 0, jitterMs: conditions.jitterMs ?? 0, loss: conditions.loss ?? 0 } })

  const capBitrate = async () => {
    const videos = pc.getSenders().filter((s) => s.track?.kind === 'video')
    // keep ~32 kbit/s for each audio track, share the rest between video tracks
    const audioCount = pc.getSenders().filter((s) => s.track?.kind === 'audio').length
    const budget = conditions.kbps ? Math.max(30, conditions.kbps - 32 * audioCount) / Math.max(1, videos.length) : undefined
    for (const s of videos) {
      const p = s.getParameters()
      if (!p.encodings?.length) continue
      p.encodings.forEach((enc) => {
        if (budget) enc.maxBitrate = Math.round(budget * 1000)
        else delete enc.maxBitrate
      })
      await s.setParameters(p).catch(() => {})
    }
  }

  const attach = (sender: RTCRtpSender) => {
    if (attached.has(sender) || !sender.track) return
    attached.add(sender)
    if (hasScriptTransform) {
      sender.transform = new RTCRtpScriptTransform(worker, {})
    } else {
      const legacy = sender as LegacySender
      if (typeof legacy.createEncodedStreams !== 'function') {
        console.warn('[netsim-webrtc] encoded transforms are not supported here: only bandwidth is simulated')
        return
      }
      const { readable, writable } = legacy.createEncodedStreams()
      worker.postMessage({ type: 'streams', readable, writable }, [readable as unknown as Transferable, writable as unknown as Transferable])
    }
    void capBitrate()
  }

  const attachAll = () => pc.getSenders().forEach(attach)
  pc.addEventListener('negotiationneeded', attachAll)
  attachAll()
  push()

  return {
    get conditions() {
      return conditions
    },
    set(c) {
      conditions = { ...conditions, ...c }
      push()
      void capBitrate()
    },
    attach,
    stop() {
      conditions = {}
      push()
      void capBitrate()
      pc.removeEventListener('negotiationneeded', attachAll)
    },
  }
}

function strip({ label: _label, ...c }: Profile): Conditions {
  return c
}
