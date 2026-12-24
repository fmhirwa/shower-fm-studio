<div align="center">

![Shower FM Studio](./public/og-card.jpg)

# Shower FM Studio

**Hum like nobody's listening.**  
A mobile-first, open-source 3D & 2D live AI + offline music composer studio.

[![Live Demo](https://img.shields.io/badge/Live_Demo-shower--fm.cloud.run-FF5C35?style=for-the-badge)](https://shower-fm.cloud.run)
[![Version](https://img.shields.io/badge/Version-1.0.0-111015?style=for-the-badge)](./CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-F4A261?style=for-the-badge)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-67E8F9?style=for-the-badge)](https://nodejs.org)

</div>

---

## Why Shower FM?

Most music apps force you to choose between a complex DAW or a black-box prompt box. **Shower FM** keeps the groove playing continuously while you hum, speak, tap producer chips, tweak harmony in real time, or project synchronized visuals onto a TV or wall — **starting immediately with zero API keys required**.

---

## Features

### 1. Four Synchronized Stage Views (3D + 2D)
Every visual view locks at **0.00 ms** to the Web Audio lookahead clock and adapts its lighting palette to the active genre:

| View | Style | What It Shows |
| --- | --- | --- |
| **Tunnel** (`highway`) | 3D Perspective | Unified 360° Circular Ribbon Tunnel with Playhead Ring arcs, 4-lane floor piano tiles (length = exact note duration), wall drum ribbons, ceiling melody arch, and synced 3D tunnel lyrics. |
| **Orbit** (`orbital`) | 3D Radial | 16-Step Radial Drum Sequencer Clock, 12-Tone Chromatic Harmonic Constellation polygon, 4-bar outer measure arc, and center chord emblem. |
| **Prism** (`ridge`) | 3D Acoustic | 16 curved 3D Pitch Spectrum Monoliths with analog peak-hold caps, 4-bar horizon playhead rail, and feathered concert light beams. |
| **Grid** (`matrix`) | 2D Hardware Matrix | Launchpad / Tenori-on inspired 16×8 illuminated LED Step Matrix with radial shockwave ripples, sweeping playhead beam, sustain tails, and active chord/bar deck header. |

<table>
  <tr>
    <td align="center"><img src="./assets/screenshots/tunnel.png" alt="Tunnel 3D view" width="180" /><br /><sub><b>Tunnel</b> (3D Ribbon)</sub></td>
    <td align="center"><img src="./assets/screenshots/orbit.png" alt="Orbit 3D view" width="180" /><br /><sub><b>Orbit</b> (16-Step Clock)</sub></td>
    <td align="center"><img src="./assets/screenshots/prism.png" alt="Prism 3D view" width="180" /><br /><sub><b>Prism</b> (Pitch Towers)</sub></td>
    <td align="center"><img src="./assets/screenshots/grid.png" alt="Grid 2D LED Matrix view" width="180" /><br /><sub><b>Grid</b> (2D LED Matrix)</sub></td>
  </tr>
</table>

Tap the stage view pill at the top (or open **Studio → Sound**) to switch views live. Append `?projector=1&view=highway|orbital|ridge|matrix` for a clean full-screen projection feed.

### 2. Zero-Token Interactive Demo & Full Offline Studio
No account or API key needed to make music right away:
- **One-Tap Demo Mode** — Builds a 4-stage live arrangement across all visual worlds at \$0.00 API cost.
- **12 Distinct Genre Templates** — *Lo-Fi, House, Afrobeat, R&B, Trap, Jazz, Synthwave, UK Garage, Bossa Nova, Funk, Ambient, Reggaeton*, each with bespoke drum synthesis, bass/chord/lead timbres, and spatial FX sends.
- **Offline Pitch-Snapped Humming** — Hold the Mic button to hum a melody; YIN pitch tracking snaps your voice into the active musical key & scale automatically.
- **Smart Offline Producer Chips** — Instant arrangement edits (`Add bassline`, `Add melody`, `Build drop`, `New chords`, `Half-time`, `Swap kit`) that mutate the live loop seamlessly without stopping playback.
- **TheoryLens, Mix & Sound FX** — Live key/scale transposition, chord progression audition, per-stem Mute/Solo/Volume mixer, Warmth low-pass filter, Stereo Plate Reverb, Dotted-8th Tape Delay, Swing, and **WAV / MIDI / Shareable Link** export.

### 3. Universal TV / Projector Pair (`/tv`) & Google Cast (`/cast`)
Use your phone as a wireless stage remote while a TV, laptop, or projector renders the full-screen show:
- **Universal TV Pair (`/tv`)** — Works on any Smart TV browser, laptop, iPad, or projector with zero developer accounts:
  1. Open `/tv` on the big screen to display a 4-letter room code (e.g. `K7QM`).
  2. On your phone, open **Studio → Sound → TV & Projector Pair**, enter the code, and tap **Pair** (or visit `/?pair=K7QM`).
  3. Toggle **Mute Phone** to route full audio to the TV/projector speakers while controlling everything from your pocket.
- **Google Cast Receiver (`/cast`)** — Built-in Cast Sender & Custom Web Receiver (`urn:x-cast:fm.shower.studio`) ready to activate via `CAST_APP_ID`.

<p align="center">
  <img src="./assets/screenshots/tv-pair.png" alt="Shower FM TV Pair 16:9 Orbit Projection" width="760" />
</p>

### 4. Bring Your Own Key (BYOK), Model Controls & Thinking Budget
- **Gemini & Verified OpenRouter BYOK** — Paste a **Gemini** or **OpenRouter** key in **Studio → Keys** (stored strictly in your browser's `localStorage`; forwarded only to `/api/*` proxy routes and never persisted on disk). OpenRouter keys are authenticated live via `/api/v1/key` with real-time capability discovery from `/api/v1/models` (audio-capable vs text-only models, reasoning support, and automatic retry fallbacks).
- **Per-Task Model Visibility & Selection** — Inspect and pick the exact model powering **Compose & Audio** (voice, hum, full tracks), **Quick Tweaks** (fast tempo/groove edits), and **Sung Vocals** (Lyria audio), plus switch cleanly between Gemini and OpenRouter if both keys are saved.
- **Adjustable Thinking Budget** — Choose between **Minimal**, **Low**, **Med**, and **High** reasoning depth in **Studio → Keys**, automatically translated to Gemini `thinkingLevel` / `thinkingBudget` and OpenRouter's unified `reasoning` parameter with scaled output token limits.
- **Beat-Locked Lyria Vocals** — Optional solo a cappella vocal layering and 30s Radio Master rendering with deterministic RMS loudness matching and bar-downbeat triggering.

---

## Quickstart (Zero Keys Required)

Requires **Node.js 22+**.

```bash
git clone https://github.com/fmhirwa/shower-fm-studio.git
cd shower-fm-studio
npm install
npm run build
npm start
```

Open `http://127.0.0.1:8080`. Demo Mode, all 12 genres, all 4 visual views (`Tunnel`, `Orbit`, `Prism`, `Grid`), TheoryLens, Mix, Sound FX, offline humming, TV Pair (`/tv`), and WAV/MIDI export work immediately with zero environment variables.

For hot-reload frontend development alongside the Node server:

```bash
npm run dev
```

---

## Architecture

Zero external runtime server dependencies — a single **Node 22** server serves the compiled Vite/React SPA, proxies optional AI requests with strict budget guards, and relays real-time TV Pair SSE rooms.

```text
shower-fm-studio/
├── server.mjs                    # Node 22 HTTP server: SPA static host, AI proxy, budget & scrypt auth, /api/tv/* SSE relay
├── src/
│   ├── App.tsx                   # Mobile-first stage shell, gesture bar, Demo Mode, TV/Cast sync
│   ├── engine/
│   │   ├── audioEngine.ts        # Lookahead Web Audio synth, 12 genre kits, Plate Reverb, Tape Delay, WAV/MIDI export
│   │   ├── genreTemplates.ts     # 12 curated genre templates + offline producer mutations
│   │   ├── musicTheory.ts        # Scales, chord voicings, pitch-quantized hum transcription
│   │   └── vocalSync.ts          # Deterministic vocal RMS normalization & beat-locked trimming
│   ├── visuals/
│   │   └── NoteHighway3D.tsx     # Three.js Tunnel / Orbit / Prism + HiDPI 2D Grid LED Step Matrix
│   ├── components/
│   │   ├── StudioSheet.tsx       # Sound (4-view picker + TV Pair + Cast), Mix, TheoryLens, Keys, Export
│   │   ├── TvStageView.tsx       # Big-screen /tv & /cast projection stage
│   │   └── HomeStage.tsx         # Zero-clutter landing stage with 1-tap Demo & genre pills
│   └── hooks/
│       └── useGoogleCast.ts      # Chrome Cast Sender SDK hook
├── test/                         # Deterministic unit & API integration tests ($0.00 cost)
├── CHANGELOG.md                  # SemVer release notes
└── public/og-card.jpg            # 1200×630 Open Graph preview card
```

---

## Self-Hosting & Security Configuration

Zero API keys, tokens, or passcodes exist in this repository. Configure optional AI hosting strictly via runtime environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP server port |
| `GUEST_GEMINI_API_KEY` | *(empty)* | Optional server-side Gemini key for guest preview or owner unlock. Leave unset for pure Offline + BYOK mode. |
| `GUEST_LIFETIME_BUDGET_USD` | `1.00` | Hard lifetime spend ceiling (USD) across **all** server-key calls (guests + owner combined). |
| `GUEST_PER_USER_BUDGET_USD` | `0.05` | Per-IP guest allowance (USD) before visitors switch to Offline Studio or BYOK. |
| `OWNER_ACCESS_CODE_HASH` | *(empty)* | Salted `scrypt` hash (`scrypt:<saltHex>:<keyHex>`) allowing the host to unlock owner mode in **Studio → Keys**. Verified via `crypto.timingSafeEqual` with 5-attempt / 15-min IP lockout. |
| `OWNER_ONLY_SERVER_KEY` | `false` | Set to `true` so public guests never consume server-key quota while the host can still unlock it via `OWNER_ACCESS_CODE_HASH`. |
| `CAST_APP_ID` | *(empty)* | Optional Google Cast Custom Web Receiver App ID pointing to `https://<your-domain>/cast`. |

### Generating a Salted Owner Passcode Hash

Never store plaintext passcodes in code or shell history. Generate a salted `scrypt` hash with Node 22:

```bash
node -e '
const crypto = require("node:crypto");
const salt = crypto.randomBytes(16).toString("hex");
const key = crypto.scryptSync(process.argv[1], Buffer.from(salt, "hex"), 32).toString("hex");
console.log(`scrypt:${salt}:${key}`);
' "YOUR-PRIVATE-PASSCODE"
```

Set the resulting hash in your hosting platform (for example, Cloud Run):

```bash
gcloud run services update <your-service-name> \
  --region=<your-region> \
  --update-env-vars="OWNER_ACCESS_CODE_HASH=scrypt:...,GUEST_LIFETIME_BUDGET_USD=1.00"
```

Add `,OWNER_ONLY_SERVER_KEY=true` if you want the server key restricted exclusively to your passcode while visitors enjoy Demo Mode, Offline Studio, and BYOK.

### Activating Google Cast (`/cast`)

1. Register a **Custom Web Receiver** in the [Google Cast SDK Developer Console](https://cast.google.com/publish/) pointing to `https://<your-domain>/cast`.
2. Set `CAST_APP_ID=<YOUR_APP_ID>` in your hosting environment.
3. Chrome desktop/Android automatically surfaces the Cast button in **Studio → Sound** and streams live studio updates over `urn:x-cast:fm.shower.studio`.

---

## Testing

All automated tests run locally at **\$0.00 API cost**:

```bash
# Deterministic vocal DSP & auth unit tests
node --experimental-strip-types test/vocalSync.test.mjs

# Production build + server, TV Pair SSE, and budget/auth integration suite
npm run build && npm test
```

---

## Versioning & Releases

Shower FM follows **Semantic Versioning** (`MAJOR.MINOR.PATCH`):
- `package.json` (`"version"`) is the **single source of truth**, dynamically reported by `GET /api/health`.
- Every release is documented in [CHANGELOG.md](./CHANGELOG.md), tagged in Git (`v1.0.0`, `v1.1.0`, …), and published on [GitHub Releases](https://github.com/fmhirwa/shower-fm-studio/releases).

## License

MIT — see [LICENSE](./LICENSE).
