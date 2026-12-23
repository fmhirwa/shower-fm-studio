# Shower FM Studio

**Hum like nobody's listening.** A mobile-first, open-source 3D live AI & offline music composer studio.

Live app: **[shower-fm.cloud.run](https://shower-fm.cloud.run)**

## What's Inside

- **Zero-Token Interactive Demo & Offline Studio** — Play immediately with no API key required:
  - One-tap **Demo Mode** builds a 4-stage live track across all 3 projection worlds at \$0.00 cost.
  - **12 curated genre templates** (*Lo-Fi, House, Afrobeat, R&B, Trap, Jazz, Synthwave, UK Garage, Bossa Nova, Funk, Ambient, Reggaeton*) with distinct kits, pads, basses, and reverb/delay sends.
  - **Smart offline producer chips** (`Add bassline`, `Add melody`, `Build drop`, `New chords`, `Half-time`, `Swap kit`), **offline pitch-snapped humming**, **TheoryLens** (live key, scale, chord audition, BPM), **Mix** (volume/mute/solo), **Sound FX** (Warmth filter, Stereo Plate Reverb + Dotted-8th Tape Delay, Swing), and **WAV / MIDI / Share Link export**.
- **3 Projection-Grade 3D Stage Worlds** (all locked at 0.00ms to the Web Audio lookahead clock):
  1. **Tunnel** — Unified 360° Circular Ribbon Tunnel with Playhead Ring arcs, 4-lane floor piano tiles, wall drum ribbons, ceiling melody arch, and synced 3D lyrics.
  2. **Orbit** — 16-Step Radial Sequencer Clock + 12-Tone Chromatic Harmonic Constellation polygon + 4-Bar outer measure ring + center chord emblem.
  3. **Prism** — 16 curved 3D Pitch Spectrum Monoliths with analog peak-hold caps, 4-bar horizon playhead rail, and overhead concert light beams.
  - Add `?projector=1&view=highway|orbital|ridge` (or tap **Projector Mode** in `Studio → Sound`) for a clean full-screen projection feed for TVs or projectors.
- **Bring Your Own Key (BYOK) + Optional Hosted AI**:
  - Paste a **Gemini** or **OpenRouter** API key in `Studio → Keys` (kept strictly in your browser's `localStorage` and forwarded only to `/api/*` proxy routes — never stored on the server).
  - Supports multimodal voice/hum composition and beat-locked Lyria solo a cappella vocal layering with deterministic RMS normalization and bar-downbeat triggering.

---

## Run Locally (Zero Keys Required)

Requires **Node.js 22+**.

```bash
git clone https://github.com/fmhirwa/shower-fm-studio.git
cd shower-fm-studio
npm install
npm run build
npm start
```

Open `http://127.0.0.1:8080`. Everything in Demo Mode, all 12 genres, all 3 projection views, TheoryLens, Mix, Sound FX, offline humming, and WAV/MIDI export works out of the box with zero environment variables.

For hot-reload frontend development alongside the Node server:

```bash
npm run dev
```

---

## Security & Self-Hosting Environment Variables

Zero API keys or secrets are stored in this repository. If you host your own instance (e.g., on Cloud Run, Fly.io, or Railway), configure keys strictly via runtime environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP server port |
| `GUEST_GEMINI_API_KEY` | *(empty)* | Optional server-side Gemini key for guest preview / owner mode. Leave unset for pure BYOK + Offline mode. |
| `GUEST_LIFETIME_BUDGET_USD` | `1.00` | Hard total lifetime spend ceiling (USD) across **all** server-key calls (guests + owner combined). |
| `GUEST_PER_USER_BUDGET_USD` | `0.05` | Per-IP guest allowance (USD) before guests are prompted to use Offline Studio or BYOK. |
| `OWNER_ACCESS_CODE_HASH` | *(empty)* | Optional salted `scrypt` hash (`scrypt:<saltHex>:<keyHex>`) letting the host unlock owner mode from `Studio → Keys` (bypasses per-IP guest throttle while still respecting `GUEST_LIFETIME_BUDGET_USD`). Verified with `crypto.timingSafeEqual` + 5-attempt / 15-min IP lockout. |
| `OWNER_ONLY_SERVER_KEY` | `false` | Set to `true` to disable guest server-key usage completely while still allowing the host to unlock the server key via `OWNER_ACCESS_CODE_HASH`. Visitors still get full Demo Mode, Offline Studio, and BYOK. |
| `CAST_APP_ID` | *(empty)* | Optional Google Cast Custom Web Receiver Application ID (pointing to `https://<your-domain>/cast`). Enables native Chromecast casting inside Chrome. |

### TV / Projector Pair Mode & Google Cast

- **Universal TV / Projector Pair (Works Everywhere, Zero Setup):**
  1. Open **`/tv`** (e.g. `https://shower-fm.cloud.run/tv`) on any Smart TV browser, laptop, iPad, or projector to get a 4-letter room code (e.g. `K7QM`).
  2. On your phone, open **Studio → Sound → TV & Projector Pair**, enter the 4-letter code, and tap **Pair** (or open the direct `/?pair=K7QM` link).
  3. Toggle **Mute Phone** if you want full audio playing solely through the TV/projector speakers while using your phone as a wireless remote.
- **Google Cast Receiver Prep (`/cast`):**
  1. In the [Google Cast SDK Developer Console](https://cast.google.com/publish/), register a **Custom Receiver** pointing to `https://<your-domain>/cast`.
  2. Copy your generated Application ID and set `CAST_APP_ID` in your hosting environment:
     ```bash
     gcloud run services update <your-service-name> \
       --region=<your-region> \
       --update-env-vars="CAST_APP_ID=YOUR_CAST_APP_ID"
     ```
  3. Shower FM automatically loads the Cast Sender SDK in Chrome and broadcasts live 3D studio state over namespace `urn:x-cast:fm.shower.studio`.

### Generating a Secure Salted Owner Passcode Hash

Never put a plain passcode in source code. Generate a salted `scrypt` hash locally with Node 22:

```bash
node -e '
const crypto = require("node:crypto");
const code = process.argv[1];
const salt = crypto.randomBytes(16).toString("hex");
const key = crypto.scryptSync(code, Buffer.from(salt, "hex"), 32).toString("hex");
console.log(`scrypt:${salt}:${key}`);
' "YOUR-PRIVATE-PASSCODE"
```

Then set it in your hosting environment without redeploying code:

```bash
gcloud run services update <your-service-name> \
  --region=<your-region> \
  --update-env-vars="OWNER_ACCESS_CODE_HASH=scrypt:...,GUEST_LIFETIME_BUDGET_USD=1.00"
```

To make the server key **owner-only** (so public guests use Demo Mode, Offline Studio, or their own BYOK key):

```bash
gcloud run services update <your-service-name> \
  --region=<your-region> \
  --update-env-vars="OWNER_ONLY_SERVER_KEY=true"
```

---

## Testing

```bash
# Deterministic vocal DSP & auth unit tests ($0.00 API cost)
node --experimental-strip-types test/vocalSync.test.mjs

# Production build + server & offline API smoke test ($0.00 API cost)
npm run build && npm test
```

## License

MIT — see [LICENSE](./LICENSE).
