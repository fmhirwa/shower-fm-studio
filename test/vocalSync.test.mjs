import assert from 'node:assert/strict';
import {
  analyzeAndQuantizeVocalStem,
  computeKeyDetuneCents,
  computeVocalNormalizationGain,
  measureActiveRms,
  TARGET_VOCAL_RMS,
  trimPhraseToAudioOnset,
} from '../src/engine/vocalSync.ts';

function makeSineBurstBuffer(sampleRate, totalSec, bursts) {
  const buf = new Float32Array(Math.floor(sampleRate * totalSec));
  for (const { start, end, amp } of bursts) {
    const s0 = Math.floor(start * sampleRate);
    const s1 = Math.min(buf.length, Math.floor(end * sampleRate));
    for (let i = s0; i < s1; i++) {
      buf[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * amp;
    }
  }
  return buf;
}

// 1. Deterministic RMS Loudness Normalization (Loud -3dBFS vocal & Quiet -28dBFS vocal converge cleanly)
{
  const sr = 16000;
  const loud = makeSineBurstBuffer(sr, 4, [{ start: 0.5, end: 2.5, amp: 0.8 }]); // RMS ~0.566
  const rmsLoud = measureActiveRms(loud, sr);
  const gainLoud = computeVocalNormalizationGain(rmsLoud);
  const resultingLoudRms = rmsLoud * gainLoud;
  assert.ok(
    Math.abs(resultingLoudRms - TARGET_VOCAL_RMS) < 0.01,
    `Expected normalized loud vocal near ${TARGET_VOCAL_RMS}, got ${resultingLoudRms}`
  );
  assert.ok(gainLoud < 0.25, `Loud mastered vocal must be attenuated heavily, got gain=${gainLoud}`);

  const quiet = makeSineBurstBuffer(sr, 4, [{ start: 0.5, end: 2.5, amp: 0.14 }]); // RMS ~0.099
  const rmsQuiet = measureActiveRms(quiet, sr);
  const gainQuiet = computeVocalNormalizationGain(rmsQuiet);
  assert.ok(gainQuiet > gainLoud * 3, 'Quiet vocal should receive proportionally higher gain than loud vocal');
}

// 2. Deterministic PCM Onset & Release Trimming (strips dead-air lead-in so Beat 1 hits tightly)
{
  const sr = 16000;
  const buf = makeSineBurstBuffer(sr, 6, [{ start: 2.35, end: 4.8, amp: 0.5 }]);
  const trimmed = trimPhraseToAudioOnset(buf, sr, 2.0, 5.5);
  assert.ok(
    Math.abs(trimmed.startSec - 2.35) < 0.03,
    `Expected onset snapped near 2.35s, got ${trimmed.startSec}`
  );
  assert.ok(
    trimmed.endSec >= 4.8 && trimmed.endSec <= 4.92,
    `Expected release tail near 4.86s, got ${trimmed.endSec}`
  );
}

// 3. Deterministic Bar-Grid Phrase Quantization (Reproduces real Lyria 6s-spaced 120 BPM clip -> locked to exact 2-bar downbeats!)
{
  const sr = 16000;
  // Mirrors real Lyria timestamps: [2:6], [8:12], [14:18], [20:24] — 6s spacing (3 bars!) at 120 BPM!
  const buf = makeSineBurstBuffer(sr, 26, [
    { start: 2.15, end: 5.7, amp: 0.65 },
    { start: 8.1, end: 11.8, amp: 0.65 },
    { start: 14.2, end: 17.7, amp: 0.65 },
    { start: 20.1, end: 23.8, amp: 0.65 },
  ]);
  const timedLyrics = [
    { start: 2.0, end: 6.0, text: 'Lost inside this perfect sound' },
    { start: 8.0, end: 12.0, text: 'Dancing under midnight lights' },
    { start: 14.0, end: 18.0, text: 'My world is spinning all around' },
    { start: 20.0, end: 24.0, text: 'Dancing under midnight lights' },
  ];

  const analysis = analyzeAndQuantizeVocalStem(buf, sr, timedLyrics, 120, 'F');
  assert.equal(analysis.phrases.length, 4);
  assert.equal(analysis.cycleCount, 2, '4 phrases of ~3.6s at 120 BPM should map to an 8-bar (2-cycle) grid');

  // Every single phrase MUST land strictly on exact bar downbeats (step 0 or step 32), NEVER off-beat!
  assert.deepEqual(
    analysis.phrases.map((p) => ({ cycle: p.cycleIndex, step: p.triggerStep })),
    [
      { cycle: 0, step: 0 },
      { cycle: 0, step: 32 },
      { cycle: 1, step: 0 },
      { cycle: 1, step: 32 },
    ]
  );

  // Playback rates stay natural (never chipmunk or slowed-down) and phrases never exceed their 2-bar slot
  for (const p of analysis.phrases) {
    assert.ok(p.basePlaybackRate >= 0.88 && p.basePlaybackRate <= 1.14, `Rate out of natural range: ${p.basePlaybackRate}`);
    const slotSec = (p.slotBeats * 60) / 120;
    assert.ok(p.durationSec / p.basePlaybackRate <= slotSec * 0.97, 'Phrase must never bleed into next downbeat');
  }
}

// 4. Key Transposition Detune (nearest semitone path clamped cleanly to ±300 cents)
{
  assert.equal(computeKeyDetuneCents('F', 'F'), 0);
  assert.equal(computeKeyDetuneCents('F', 'G'), 200);
  assert.equal(computeKeyDetuneCents('C', 'B'), -100);
  assert.equal(computeKeyDetuneCents('C', 'F#'), 300); // clamped safely
}

// 5. Deterministic Composer Post-Processor (4-bar auto-tiling + in-scale pitch snap)
{
  const { applyDeltaPatch } = await import('../server.mjs');
  const prev = {
    title: 'House',
    bpm: 120,
    swing: 0.08,
    key: 'F',
    mode: 'minor',
    chords: ['Fm9', 'Dbmaj7', 'Bbm7', 'C7'],
    kit: 'house909',
    energy: 'groove',
    lyrics: ['', '', '', ''],
    drums: { 0: { kick: 0.9 } },
    tracks: {
      drums: { id: 'drums', enabled: true, muted: false, solo: false, volume: 0.8, notes: [] },
      bass: { id: 'bass', enabled: false, muted: false, solo: false, volume: 0.8, notes: [] },
      chords: { id: 'chords', enabled: true, muted: false, solo: false, volume: 0.78, notes: [{ step: 0, midi: 53, duration: 4, velocity: 0.7 }] },
      lead: { id: 'lead', enabled: false, muted: false, solo: false, volume: 0.68, notes: [] },
      arp: { id: 'arp', enabled: false, muted: false, solo: false, volume: 0.5, notes: [] },
      vocals: { id: 'vocals', enabled: false, muted: false, solo: false, volume: 0.7, notes: [] },
    },
  };

  // Simulate model outputting a 1-bar bassline with an out-of-key F# (midi 42) note
  const merged = applyDeltaPatch(prev, {
    tracks: {
      bass: {
        enabled: true,
        notes: [
          [0, 41, 2, 0.85], // F2 (in F minor)
          [4, 42, 2, 0.8],  // F#2 (OUT of F minor! must snap to G2=43 or F2=41)
          [8, 48, 2, 0.82], // C3 (in F minor)
        ],
      },
    },
  });

  // Must auto-tile 1-bar pattern across all 4 bars (3 notes * 4 = 12 notes spanning steps 0..56)
  assert.equal(merged.tracks.bass.notes.length, 12, '1-bar generated bass must auto-tile to 4 bars');
  assert.ok(merged.tracks.bass.notes.some((n) => n.step === 56), 'Must cover bar 4 (step 56)');
  // Out-of-key F# (pc 6) must NOT survive in F minor
  for (const n of merged.tracks.bass.notes) {
    assert.notEqual(n.midi % 12, 6, `Out-of-key F# slipped through: midi=${n.midi}`);
  }
  // Untouched chords track must stay intact
  assert.equal(merged.tracks.chords.notes.length, 1, 'Untouched chords track must be preserved');
}

console.log('ALL DETERMINISTIC VOCAL SYNC & THEORY POST-PROCESSOR TESTS PASSED');
