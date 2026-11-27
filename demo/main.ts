import { createPeerConnection, netsim, profiles, type ProfileName } from '../src'
import './demo.scss'

// a loopback call: two peer connections on the same page, camera (or a canvas) in, video out
const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T

async function source(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 }, audio: true })
  } catch {
    // no camera: an animated canvas
    const c = document.createElement('canvas')
    c.width = 640
    c.height = 360
    const g = c.getContext('2d')!
    // a timer, not requestAnimationFrame: rAF stops when the tab is hidden, and so would the video
    const draw = (t: number) => {
      g.fillStyle = '#111'
      g.fillRect(0, 0, 640, 360)
      g.fillStyle = '#50fa7b'
      g.font = '48px monospace'
      g.fillText(new Date().toISOString().slice(11, 23), 80 + Math.sin(t / 500) * 40, 200)
    }
    setInterval(() => draw(performance.now()), 1000 / 30)
    return c.captureStream(30)
  }
}

async function main() {
  const stream = await source()
  $<HTMLVideoElement>('#local').srcObject = stream

  const a = createPeerConnection()
  const b = createPeerConnection()
  a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate)
  b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate)
  b.ontrack = (e) => ($<HTMLVideoElement>('#remote').srcObject = e.streams[0])
  stream.getTracks().forEach((t) => a.addTrack(t, stream))

  const sim = netsim(a, '3g')

  await a.setLocalDescription()
  await b.setRemoteDescription(a.localDescription!)
  await b.setLocalDescription()
  await a.setRemoteDescription(b.localDescription!)

  const select = $<HTMLSelectElement>('#profile')
  for (const [k, p] of Object.entries(profiles)) select.add(new Option(p.label, k, k === '3g', k === '3g'))
  select.onchange = () => {
    const { label: _label, ...c } = profiles[select.value as ProfileName] as { label: string }
    sim.set({ kbps: undefined, delayMs: 0, jitterMs: 0, loss: 0, ...c })
  }

  // receiver stats, every second
  setInterval(async () => {
    const stats = await b.getStats()
    let out = ''
    stats.forEach((r) => {
      if (r.type === 'inbound-rtp' && r.kind === 'video')
        out += `video  ${r.framesPerSecond ?? 0} fps · ${r.framesDropped ?? 0} dropped · ${r.frameHeight ?? '?'}p · freezes ${r.freezeCount ?? 0}\n`
      if (r.type === 'inbound-rtp' && r.kind === 'audio')
        out += `audio  jitter ${((r.jitter ?? 0) * 1000).toFixed(0)} ms · concealed ${r.concealedSamples ?? 0} samples\n`
    })
    $('#stats').textContent = `${JSON.stringify(sim.conditions)}\n\n${out}`
  }, 1000)
}

main()
