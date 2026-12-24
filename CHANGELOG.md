# Changelog

All notable changes to **Shower FM Studio** are documented in this file.
This project follows [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-23

### Added
- **Zero-Token Mobile-First Studio & Interactive Demo Mode** — One-tap 4-stage live Demo, 12 curated genre templates (*Lo-Fi, House, Afrobeat, R&B, Trap, Jazz, Synthwave, UK Garage, Bossa Nova, Funk, Ambient, Reggaeton*), smart offline producer chips, offline pitch-snapped humming, TheoryLens, Mix, Sound FX, and WAV/MIDI/Share Link export with zero API key required.
- **4 Synchronized Projection Stage Views (3D + 2D)** locked at 0ms to the Web Audio clock:
  - **Tunnel** (3D) — 360° circular ribbon tunnel with floor piano tiles, wall drum ribbons, ceiling melody arch, and synced 3D lyrics.
  - **Orbit** (3D) — 16-step radial drum clock, 12-tone chromatic harmonic constellation, and 4-bar outer measure ring.
  - **Prism** (3D) — 16 curved pitch spectrum monoliths with analog peak-hold caps, feathered concert light beams, and 4-bar horizon playhead rail.
  - **Grid** (2D) — Launchpad / Tenori-on inspired 16×8 illuminated LED step matrix with radial shockwave ripples and live bar/chord header.
- **Native Web Audio Studio FX Engine** — Stereo Plate Reverb (`ConvolverNode`), tempo-synced dotted-8th tape delay, Warmth low-pass sweep, Swing control, and per-genre multi-kit/synth timbres.
- **Universal 4-Letter TV / Projector Pair (`/tv`) & Google Cast Prep (`/cast`)** — Pair any phone as a wireless remote to any TV/projector browser over Server-Sent Events (`/api/tv/*`), with Phone Speaker Mute toggle and optional Google Cast Custom Web Receiver (`CAST_APP_ID`).
- **BYOK, Verified OpenRouter, Model Pickers & Thinking Budget** — Browser-local Gemini and OpenRouter BYOK (verified live against OpenRouter `/api/v1/key` with dynamic capability-aware model catalog), transparent per-task model visibility/pickers (*Compose & Audio*, *Quick Tweaks*, *Sung Vocals*), 4-level **Thinking Budget** control (`Minimal`, `Low`, `Med`, `High` mapped cleanly to Gemini `thinkingLevel`/`thinkingBudget` and OpenRouter `reasoning`), configurable spend ceilings (`GUEST_LIFETIME_BUDGET_USD`), and timing-safe salted `scrypt` Owner Passcode authentication (`OWNER_ACCESS_CODE_HASH`) with 5-attempt / 15-minute IP lockout.
