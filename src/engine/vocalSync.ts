import type { TimedLyric } from './types';

export interface QuantizedVocalPhrase {
  index: number;
  text: string;
  /** Exact trimmed PCM start offset in seconds (snapped to audible vocal onset) */
  startSec: number;
  /** Exact trimmed PCM duration in seconds */
  durationSec: number;
  /** Which 4-bar cycle (0 or 1) this phrase triggers on */
  cycleIndex: number;
  /** Which 16th-note step (0, 16, 32, or 48) inside the 4-bar loop this phrase fires on */
  triggerStep: number;
  /** Slot duration in beats (4 = 1 bar, 8 = 2 bars) */
  slotBeats: number;
  /** Deterministic gentle playbackRate multiplier to fit the bar slot cleanly */
  basePlaybackRate: number;
}

export interface AnalyzedVocalStem {
  /** Measured active vocal RMS (0..1) ignoring silent gaps */
  measuredRms: number;
  /** Deterministic gain multiplier to place vocals cleanly inside the studio beat pocket */
  normalizationGain: number;
  /** Number of 4-bar loops per full vocal cycle (1 = 4 bars, 2 = 8 bars) */
  cycleCount: 1 | 2;
  /** BPM the vocal stem was quantized against */
  renderedBpm: number;
  /** Key root the vocal stem was rendered in (e.g. 'F', 'Bb', 'D') */
  renderedKey: string;
  /** Deterministic beat-locked vocal phrases */
  phrases: QuantizedVocalPhrase[];
}

/**
 * Target RMS for layered vocals so they sit naturally INSIDE the warm Wurlitzer/TR-808 beat
 * (~ -22 dBFS active RMS) instead of blasting +10 dB louder than the instruments.
 */
export const TARGET_VOCAL_RMS = 0.075;
const MIN_NORM_GAIN = 0.12;
const MAX_NORM_GAIN = 0.68;

/**
 * Computes active RMS over non-silent 20ms frames so pauses between lyrics don't inflate gain.
 */
export function measureActiveRms(samples: Float32Array, sampleRate: number): number {
  const frameLen = Math.max(64, Math.floor(sampleRate * 0.02));
  const frameRmsList: number[] = [];

  for (let start = 0; start + frameLen <= samples.length; start += frameLen) {
    let sumSq = 0;
    for (let i = 0; i < frameLen; i++) {
      const v = samples[start + i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / frameLen);
    if (rms >= 0.012) {
      frameRmsList.push(rms);
    }
  }

  if (frameRmsList.length === 0) {
    // Fallback global RMS
    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) sumSq += samples[i] * samples[i];
    return Math.sqrt(sumSq / Math.max(1, samples.length));
  }

  // Use 70th-percentile frame RMS (robust against both quiet breath intros and single loud pops)
  frameRmsList.sort((a, b) => a - b);
  const p70 = frameRmsList[Math.min(frameRmsList.length - 1, Math.floor(frameRmsList.length * 0.7))];
  return p70;
}

/**
 * Deterministic gain trim that brings any vocal recording cleanly to TARGET_VOCAL_RMS.
 */
export function computeVocalNormalizationGain(measuredRms: number): number {
  if (!Number.isFinite(measuredRms) || measuredRms <= 0.002) return 0.35;
  const raw = TARGET_VOCAL_RMS / measuredRms;
  return Math.max(MIN_NORM_GAIN, Math.min(MAX_NORM_GAIN, raw));
}

/**
 * Snaps a coarse [startSec, endSec] lyric window to exact audible vocal onset and release
 * directly on the PCM waveform so phrases strike crisply on Beat 1 with zero dead-air lag.
 */
export function trimPhraseToAudioOnset(
  samples: Float32Array,
  sampleRate: number,
  coarseStartSec: number,
  coarseEndSec: number,
  onsetThreshold = 0.022
): { startSec: number; endSec: number } {
  const totalSec = samples.length / sampleRate;
  const winStart = Math.max(0, Math.min(totalSec, coarseStartSec));
  const winEnd = Math.max(winStart + 0.25, Math.min(totalSec, coarseEndSec));

  const frameLen = Math.max(64, Math.floor(sampleRate * 0.01)); // 10ms resolution
  const startIdx = Math.floor(winStart * sampleRate);
  const endIdx = Math.min(samples.length, Math.floor(winEnd * sampleRate));

  let firstActive = startIdx;
  let foundOnset = false;
  for (let i = startIdx; i + frameLen <= endIdx; i += frameLen) {
    let sumSq = 0;
    for (let j = 0; j < frameLen; j++) {
      const v = samples[i + j];
      sumSq += v * v;
    }
    if (Math.sqrt(sumSq / frameLen) >= onsetThreshold) {
      // Back up 15ms so initial consonant/breath isn't clipped
      firstActive = Math.max(startIdx, i - Math.floor(sampleRate * 0.015));
      foundOnset = true;
      break;
    }
  }

  let lastActive = endIdx;
  if (foundOnset) {
    for (let i = endIdx - frameLen; i >= firstActive; i -= frameLen) {
      let sumSq = 0;
      for (let j = 0; j < frameLen; j++) {
        const v = samples[i + j];
        sumSq += v * v;
      }
      if (Math.sqrt(sumSq / frameLen) >= onsetThreshold * 0.55) {
        // Keep 60ms natural vocal tail
        lastActive = Math.min(endIdx, i + frameLen + Math.floor(sampleRate * 0.06));
        break;
      }
    }
  }

  const trimmedStart = firstActive / sampleRate;
  const trimmedEnd = Math.max(trimmedStart + 0.3, lastActive / sampleRate);
  return { startSec: trimmedStart, endSec: trimmedEnd };
}

/**
 * Fallback automatic phrase detector when a model returns audio without [start:end] timestamps:
 * finds contiguous active vocal islands separated by >= 280ms pauses.
 */
function detectAudioPhrasesFallback(samples: Float32Array, sampleRate: number): TimedLyric[] {
  const frameSec = 0.02;
  const frameLen = Math.max(64, Math.floor(sampleRate * frameSec));
  const activeFlags: boolean[] = [];

  for (let i = 0; i + frameLen <= samples.length; i += frameLen) {
    let sumSq = 0;
    for (let j = 0; j < frameLen; j++) {
      const v = samples[i + j];
      sumSq += v * v;
    }
    activeFlags.push(Math.sqrt(sumSq / frameLen) >= 0.02);
  }

  const minGapFrames = Math.ceil(0.32 / frameSec);
  const minPhraseFrames = Math.ceil(0.55 / frameSec);
  const segments: Array<{ start: number; end: number }> = [];

  let inSeg = false;
  let segStart = 0;
  let silenceRun = 0;

  for (let idx = 0; idx < activeFlags.length; idx++) {
    if (activeFlags[idx]) {
      if (!inSeg) {
        inSeg = true;
        segStart = idx;
      }
      silenceRun = 0;
    } else if (inSeg) {
      silenceRun++;
      if (silenceRun >= minGapFrames) {
        const segEnd = idx - silenceRun;
        if (segEnd - segStart >= minPhraseFrames) {
          segments.push({ start: segStart * frameSec, end: segEnd * frameSec });
        }
        inSeg = false;
        silenceRun = 0;
      }
    }
  }
  if (inSeg && activeFlags.length - segStart >= minPhraseFrames) {
    segments.push({ start: segStart * frameSec, end: activeFlags.length * frameSec });
  }

  return segments.slice(0, 4).map((seg, i) => ({
    start: seg.start,
    end: seg.end,
    text: `Verse ${i + 1}`,
  }));
}

/**
 * Deterministic end-to-end vocal stem analyzer:
 * 1. Measures active vocal RMS and computes exact mix normalization gain.
 * 2. Trims each lyric phrase directly to its PCM onset & release.
 * 3. Maps phrases deterministically onto exact bar downbeats (1-bar or 2-bar slots)
 *    with bounded gentle playbackRate ([0.88, 1.14]) so vocals lock tightly to your BPM & bars.
 */
export function analyzeAndQuantizeVocalStem(
  samples: Float32Array,
  sampleRate: number,
  timedLyrics: TimedLyric[],
  bpm: number,
  key: string
): AnalyzedVocalStem {
  const safeBpm = Math.max(58, Math.min(180, bpm || 112));
  const barSec = (4 * 60) / safeBpm;
  const totalSec = samples.length / Math.max(1, sampleRate);

  const measuredRms = measureActiveRms(samples, sampleRate);
  const normalizationGain = computeVocalNormalizationGain(measuredRms);

  const sourceLyrics =
    Array.isArray(timedLyrics) && timedLyrics.length > 0
      ? timedLyrics.filter((l) => l && l.text.trim() && l.end > l.start + 0.15).slice(0, 4)
      : detectAudioPhrasesFallback(samples, sampleRate);

  const trimmed = sourceLyrics.map((l, idx) => {
    const nextStart = sourceLyrics[idx + 1]?.start ?? totalSec;
    const boundedEnd = Math.min(totalSec, Math.max(l.end, Math.min(nextStart - 0.05, l.end + 0.35)));
    const { startSec, endSec } = trimPhraseToAudioOnset(samples, sampleRate, l.start, boundedEnd);
    return {
      text: l.text.trim(),
      startSec,
      durationSec: Math.max(0.35, endSec - startSec),
    };
  });

  if (trimmed.length === 0) {
    return {
      measuredRms,
      normalizationGain,
      cycleCount: 1,
      renderedBpm: safeBpm,
      renderedKey: key,
      phrases: [],
    };
  }

  // Decide deterministically whether phrases fit 1-bar slots (4-bar cycle) or 2-bar slots (8-bar cycle)
  const medianDur = [...trimmed].map((p) => p.durationSec).sort((a, b) => a - b)[
    Math.floor(trimmed.length / 2)
  ];
  const useTwoBarSlots = medianDur > barSec * 1.18;
  const slotBeats = useTwoBarSlots ? 8 : 4;
  const slotSec = (slotBeats * 60) / safeBpm;
  const cycleCount: 1 | 2 = useTwoBarSlots && trimmed.length > 2 ? 2 : 1;

  const phrases: QuantizedVocalPhrase[] = trimmed.map((p, idx) => {
    const barSlotIndex = useTwoBarSlots ? idx * 2 : idx; // 0, 2, 4, 6 OR 0, 1, 2, 3
    const cycleIndex = Math.floor(barSlotIndex / 4) % cycleCount;
    const barInCycle = barSlotIndex % 4;
    const triggerStep = barInCycle * 16; // ALWAYS exact Bar downbeat: 0, 16, 32, or 48!

    // Fit phrase comfortably inside 92% of its bar slot without chipmunk/slowed artifacts
    let basePlaybackRate = 1.0;
    const maxUnstretched = slotSec * 0.94;
    if (p.durationSec > maxUnstretched) {
      basePlaybackRate = Math.min(1.14, p.durationSec / maxUnstretched);
    } else if (p.durationSec < slotSec * 0.52) {
      basePlaybackRate = Math.max(0.92, p.durationSec / (slotSec * 0.62));
    }

    // Hard-cap playable duration so a phrase can NEVER bleed over the next bar downbeat
    const maxPlayableOriginalDur = (slotSec * 0.96) * basePlaybackRate;
    const finalDur = Math.min(p.durationSec, maxPlayableOriginalDur);

    return {
      index: idx,
      text: p.text,
      startSec: p.startSec,
      durationSec: Math.max(0.3, finalDur),
      cycleIndex,
      triggerStep,
      slotBeats,
      basePlaybackRate,
    };
  });

  return {
    measuredRms,
    normalizationGain,
    cycleCount,
    renderedBpm: safeBpm,
    renderedKey: key,
    phrases,
  };
}

const KEY_TO_SEMITONE: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

/**
 * Computes shortest pitch-shift in cents between renderedKey and currentKey (clamped to ±300 cents
 * so minor key tweaks in TheoryLens keep vocals naturally in tune).
 */
export function computeKeyDetuneCents(renderedKey: string, currentKey: string): number {
  const from = KEY_TO_SEMITONE[renderedKey];
  const to = KEY_TO_SEMITONE[currentKey];
  if (from === undefined || to === undefined) return 0;
  let diff = (to - from + 12) % 12;
  if (diff > 6) diff -= 12;
  const clamped = Math.max(-3, Math.min(3, diff));
  return clamped * 100;
}
