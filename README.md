# netsim-webrtc

**Test your video call on a weak rural 3G connection without leaving your desk.**

`netsim-webrtc` degrades a real WebRTC call — bandwidth, delay, jitter, loss — from inside the browser. No proxy, no root, no OS tools.

![The demo on the "2G / EDGE" profile: the received video is 1.6 s behind the sent one, 35 frames dropped, 2 freezes](docs/edge.png)

```ts
import { createPeerConnection, netsim, profiles } from 'netsim-webrtc'

const pc = createPeerConnection()        // a normal RTCPeerConnection, ready for netsim
// …add your tracks, negotiate as usual…

const sim = netsim(pc, '3g-rural')
sim.set({ loss: 0.08, delayMs: 400 })    // change conditions live
sim.stop()
```

## Profiles

| name | kbit/s | delay | jitter | loss |
|---|---|---|---|---|
| `4g` | 8 000 | 40 ms | ±10 ms | 0.2 % |
| `3g` | 1 500 | 120 ms | ±40 ms | 1 % |
| `3g-rural` | 500 | 250 ms | ±120 ms | 3 % |
| `edge` | 200 | 400 ms | ±150 ms | 5 % |
| `satellite` | 2 000 | 600 ms | ±50 ms | 1 % |

These are rough, illustrative values. Measure the network you care about and pass your own `{ kbps, delayMs, jitterMs, loss }`.

## How it works

- **Bandwidth** — `RTCRtpSender.setParameters()` caps the video bitrate (about 32 kbit/s kept per audio track).
- **Delay, jitter, loss** — an encoded transform on every sender, running in a worker: frames are held back, released in order, or dropped. Uses `RTCRtpScriptTransform` where available, and Chrome's `createEncodedStreams()` otherwise.

## Know the limits

Loss is applied to **whole encoded frames, not packets**, so it is harsher than real packet loss — NACK and FEC cannot recover a frame that was never sent. Delay is added on the sending side. Use it to **compare apps and settings under the same conditions**, not as an exact network model. For packet-level accuracy, use OS tools (`tc netem`, `dnctl`) — this library trades that accuracy for zero setup.

## Demo

```bash
pnpm install
pnpm dev
```

A loopback call (camera, or an animated canvas): pick a profile and watch the received video and the stats change.

## Roadmap

- [ ] receiver-side mode, and asymmetric up/down conditions
- [ ] bursty loss (Gilbert–Elliott) and connection drops
- [ ] record / replay a real network trace

## License

[MIT](LICENSE) © 2026 Jonathan Gaius Kambire
