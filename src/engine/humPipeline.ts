import { PitchDetector } from 'pitchy';
import { getChordChromas, getScaleInfo, midiToNoteName, snapMidiToChromas } from './theory';
import type { DrumStep, HumCaptureResult, HumContourPoint, HumTargetRole, MusicalState, NoteEvent } from './types';

function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

export interface AudioInputOption {
  deviceId: string;
  label: string;
  isBluetooth: boolean;
}

const BT_REGEX = /bluetooth|hands-free|hfp|headset|airpods|buds|bose|sony|jbl|beats|earbud|wireless/i;
const BUILTIN_REGEX = /built-in|internal|phone|bottom|front|default|microphone array/i;

export async function listAudioInputs(): Promise<AudioInputOption[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Microphone ${idx + 1}`,
        isBluetooth: BT_REGEX.test(d.label || ''),
      }));
  } catch {
    return [];
  }
}

/**
 * Downsample Float32 PCM to 16 kHz mono 16-bit WAV and return base64 string (~96KB per 3s).
 */
export function encodePcmToWavBase64(samples: Float32Array, inputSampleRate: number, targetRate = 16000): string {
  const ratio = inputSampleRate / targetRate;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const buffer = new ArrayBuffer(44 + outLength * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + outLength * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, outLength * 2, true);

  let offset = 44;
  for (let i = 0; i < outLength; i++) {
    const idx = Math.min(samples.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, samples[idx]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * 4-Stage Non-Singer Hum Polish Pipeline (runs locally in <30ms, plus returns wavBase64 for optional AI harmonization).
 */
export function analyzeHumToMusic(
  samples: Float32Array,
  sampleRate: number,
  wavBase64: string,
  state: MusicalState,
  targetRole: HumTargetRole = 'lead',
  strictPitch = false
): HumCaptureResult {
  const frameSize = 1024;
  const hopSize = 512;
  const detector = PitchDetector.forFloat32Array(frameSize);
  const scale = getScaleInfo(state.key, state.mode);

  const trimSamples = Math.min(Math.floor(sampleRate * 0.11), Math.floor(samples.length * 0.15));
  const trimmed = samples.subarray(trimSamples);

  const rawFrames: Array<{ timeSec: number; midi: number | null; rms: number }> = [];
  for (let i = 0; i + frameSize <= trimmed.length; i += hopSize) {
    const slice = trimmed.subarray(i, i + frameSize);
    let sumSq = 0;
    for (let j = 0; j < slice.length; j++) sumSq += slice[j] * slice[j];
    const rms = Math.sqrt(sumSq / slice.length);

    let midi: number | null = null;
    if (rms > 0.015) {
      const [pitch, clarity] = detector.findPitch(slice, sampleRate);
      if (clarity > 0.72 && pitch >= 75 && pitch <= 980) {
        midi = freqToMidi(pitch);
      }
    }
    rawFrames.push({ timeSec: i / sampleRate, midi, rms });
  }

  const pitchedFrames = rawFrames.filter((f) => f.midi !== null) as Array<{
    timeSec: number;
    midi: number;
    rms: number;
  }>;

  const secondsPer16th = 60 / Math.max(58, Math.min(180, state.bpm)) / 4;

  // Rhythm / beatbox fallback
  if (pitchedFrames.length < 4) {
    const drumHits: Record<number, DrumStep> = {};
    let lastOnsetStep = -2;
    const avgRms = rawFrames.reduce((s, f) => s + f.rms, 0) / Math.max(1, rawFrames.length);
    const thresh = Math.max(0.025, avgRms * 1.55);

    rawFrames.forEach((f, idx) => {
      const prevRms = idx > 0 ? rawFrames[idx - 1].rms : 0;
      if (f.rms > thresh && f.rms > prevRms * 1.25) {
        const step = Math.round(f.timeSec / secondsPer16th) % 16;
        if (step !== lastOnsetStep) {
          lastOnsetStep = step;
          for (let bar = 0; bar < 4; bar++) {
            const s = bar * 16 + step;
            drumHits[s] = step % 4 === 0 ? { kick: 0.9 } : step % 4 === 2 ? { snare: 0.78 } : { perc: 0.68, hat: 0.48 };
          }
        }
      }
    });

    const hitCount = Object.keys(drumHits).length / 4;
    return {
      mode: 'rhythm',
      targetRole,
      points: [],
      notes: [],
      drumHits: hitCount > 0 ? drumHits : undefined,
      wavBase64,
      summary:
        hitCount > 0
          ? `Caught ${Math.round(hitCount)} rhythmic hits`
          : 'No clear hum caught — try humming a bit closer',
    };
  }

  const medianRawMidi =
    pitchedFrames.map((f) => f.midi).sort((a, b) => a - b)[Math.floor(pitchedFrames.length / 2)] ?? 60;
  const targetCenter = targetRole === 'bass' ? 43 : targetRole === 'arp' ? 67 : 64;
  const minMidi = targetRole === 'bass' ? 34 : 52;
  const maxMidi = targetRole === 'bass' ? 56 : 82;
  const shift = strictPitch ? 0 : targetCenter - medianRawMidi;

  const stepBuckets = new Map<number, number[]>();
  for (const f of pitchedFrames) {
    const step = Math.min(31, Math.round(f.timeSec / secondsPer16th));
    const qStep = strictPitch ? step : Math.round(step / 2) * 2;
    const arr = stepBuckets.get(qStep) ?? [];
    arr.push(f.midi);
    stepBuckets.set(qStep, arr);
  }

  const sortedSteps = Array.from(stepBuckets.keys()).sort((a, b) => a - b);
  const points: HumContourPoint[] = [];
  const baseNotes: NoteEvent[] = [];

  for (let i = 0; i < sortedSteps.length; i++) {
    const step = sortedSteps[i];
    const values = stepBuckets.get(step)!;
    const avgRaw = values.reduce((a, b) => a + b, 0) / values.length;
    const shifted = avgRaw + shift;

    const barIdx = Math.floor(step / 16) % 4;
    const chordSym = state.chords[barIdx] || state.chords[0];
    const chordChromas = getChordChromas(chordSym);
    const isStrongBeat = step % 4 === 0;
    const targetChromas = !strictPitch && isStrongBeat ? chordChromas : scale.chromas;
    const snapped = snapMidiToChromas(shifted, targetChromas, minMidi, maxMidi);

    const nextStep = i + 1 < sortedSteps.length ? sortedSteps[i + 1] : Math.min(32, step + 3);
    const duration = Math.max(1, Math.min(6, nextStep - step));

    points.push({
      step,
      rawMidi: Math.round(avgRaw * 10) / 10,
      snappedMidi: snapped,
      noteName: midiToNoteName(snapped),
      isChordTone: chordChromas.includes(((snapped % 12) + 12) % 12),
    });

    baseNotes.push({
      step,
      midi: snapped,
      duration,
      velocity: isStrongBeat ? 0.8 : 0.66,
    });
  }

  const loopSpan = Math.max(...sortedSteps, 0) < 16 ? 16 : 32;
  const fullNotes: NoteEvent[] = [];
  for (let offset = 0; offset < 64; offset += loopSpan) {
    for (const n of baseNotes) {
      const targetStep = n.step + offset;
      if (targetStep >= 64) continue;
      const barIdx = Math.floor(targetStep / 16) % 4;
      const chordChromas = getChordChromas(state.chords[barIdx] || state.chords[0]);
      const midi =
        offset > 0 && targetStep % 4 === 0 && !strictPitch
          ? snapMidiToChromas(n.midi, chordChromas, minMidi, maxMidi)
          : n.midi;
      fullNotes.push({ ...n, step: targetStep, midi });
    }
  }

  const uniqueNotes = Array.from(new Set(points.map((p) => p.noteName))).slice(0, 5).join(' · ');
  return {
    mode: 'melody',
    targetRole,
    points,
    notes: fullNotes,
    wavBase64,
    summary: `Polished ${points.length} notes in ${state.key} ${state.mode} (${uniqueNotes})`,
  };
}

/**
 * On-demand mic recorder with Bluetooth A2DP protection:
 * - Prefers built-in phone mic over Bluetooth HFP mics so headphones stay stereo A2DP.
 * - Immediately stops all tracks & restores audioSession="playback" on release.
 */
export class OnDemandMicRecorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 48000;
  private isRecording = false;

  public async start(opts?: {
    preferredDeviceId?: string;
    onLevel?: (level: number) => void;
    onLiveNote?: (noteName: string, midi: number) => void;
  }): Promise<void> {
    if (this.isRecording) return;
    this.chunks = [];

    let chosenDeviceId = opts?.preferredDeviceId || '';
    if (!chosenDeviceId) {
      const inputs = await listAudioInputs();
      const nonBtBuiltIn = inputs.find((d) => !d.isBluetooth && BUILTIN_REGEX.test(d.label));
      const anyNonBt = inputs.find((d) => !d.isBluetooth && d.deviceId && d.deviceId !== 'default');
      chosenDeviceId = nonBtBuiltIn?.deviceId || anyNonBt?.deviceId || '';
    }

    // Disabling echoCancellation, noiseSuppression, and autoGainControl prevents Android Chrome
    // from switching AudioManager into VOICE_COMMUNICATION (muffled Bluetooth HFP call mode).
    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
      ...(chosenDeviceId ? { deviceId: { ideal: chosenDeviceId } } : {}),
    };

    this.stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();
    this.sampleRate = this.ctx.sampleRate;

    const source = this.ctx.createMediaStreamSource(this.stream);
    const processor = this.ctx.createScriptProcessor(2048, 1, 1);
    const liveDetector = PitchDetector.forFloat32Array(2048);

    processor.onaudioprocess = (e) => {
      if (!this.isRecording) return;
      const input = e.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.chunks.push(copy);

      let sum = 0;
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      const rms = Math.sqrt(sum / input.length);
      opts?.onLevel?.(Math.min(1, rms * 5));

      if (opts?.onLiveNote && rms > 0.018) {
        const [pitch, clarity] = liveDetector.findPitch(copy, this.sampleRate);
        if (clarity > 0.78 && pitch >= 80 && pitch <= 920) {
          const midi = Math.round(freqToMidi(pitch));
          opts.onLiveNote(midiToNoteName(midi), midi);
        }
      }
    };

    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    source.connect(processor);
    processor.connect(mute);
    mute.connect(this.ctx.destination);

    this.processor = processor;
    this.isRecording = true;
  }

  public async stop(): Promise<{ samples: Float32Array; sampleRate: number; wavBase64: string }> {
    this.isRecording = false;
    try {
      this.processor?.disconnect();
      this.processor = null;
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
      await this.ctx?.close();
      this.ctx = null;

      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Safe cleanup
    }

    const totalLength = this.chunks.reduce((s, c) => s + c.length, 0);
    const merged = new Float32Array(totalLength);
    let offset = 0;
    for (const c of this.chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    this.chunks = [];

    const wavBase64 = encodePcmToWavBase64(merged, this.sampleRate, 16000);
    return { samples: merged, sampleRate: this.sampleRate, wavBase64 };
  }
}
