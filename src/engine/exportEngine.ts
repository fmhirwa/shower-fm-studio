import { Midi } from '@tonejs/midi';
import LZString from 'lz-string';
import { APP_CONFIG } from '@/config/app';
import type { MusicalState, RecentSession, SavedSketch, TrackId } from './types';

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'session';
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Encode a MusicalState into a stateless compressed URL hash (#j=...)
 */
export function encodeShareLink(state: MusicalState): string {
  const json = JSON.stringify(state);
  const compressed = LZString.compressToEncodedURIComponent(json);
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#j=${compressed}`;
}

export function decodeShareLink(hash: string): MusicalState | null {
  try {
    if (!hash || !hash.includes('j=')) return null;
    const raw = hash.split('j=')[1].split('&')[0];
    const json = LZString.decompressFromEncodedURIComponent(raw);
    if (!json) return null;
    const parsed = JSON.parse(json) as MusicalState;
    if (!parsed || typeof parsed.bpm !== 'number' || !parsed.tracks) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Local Sketch Library (Save / Load / Delete in localStorage)
 */
const SKETCHES_KEY = `${APP_CONFIG.storageKeyPrefix}_sketches`;
const RECENT_SESSIONS_KEY = `${APP_CONFIG.storageKeyPrefix}_recent_sessions_v1`;
const MAX_RECENT_SESSIONS = 8;

export function hasMusicalContent(state: MusicalState): boolean {
  if (Object.keys(state.drums || {}).length > 0) return true;
  if (state.lyrics?.some((l) => l.trim().length > 0)) return true;
  return (['bass', 'chords', 'lead', 'arp', 'vocals'] as const).some(
    (id) => (state.tracks?.[id]?.notes?.length ?? 0) > 0
  );
}

export function loadRecentSessions(): RecentSession[] {
  try {
    const raw = localStorage.getItem(RECENT_SESSIONS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as RecentSession[];
    if (!Array.isArray(list)) return [];
    return list.filter(
      (item) => item && typeof item.id === 'string' && item.state && typeof item.state.bpm === 'number'
    );
  } catch {
    return [];
  }
}

export function upsertRecentSession(sessionId: string, state: MusicalState): RecentSession[] {
  if (!hasMusicalContent(state)) return loadRecentSessions();
  try {
    const existing = loadRecentSessions().filter((s) => s.id !== sessionId);
    const entry: RecentSession = {
      id: sessionId,
      title: state.title?.trim() || 'Untitled Session',
      updatedAt: Date.now(),
      state: structuredClone(state),
    };
    const updated = [entry, ...existing].slice(0, MAX_RECENT_SESSIONS);
    localStorage.setItem(RECENT_SESSIONS_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return loadRecentSessions();
  }
}

export function deleteRecentSession(id: string): RecentSession[] {
  try {
    const updated = loadRecentSessions().filter((s) => s.id !== id);
    localStorage.setItem(RECENT_SESSIONS_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return [];
  }
}

export function loadSavedSketches(): SavedSketch[] {
  try {
    const raw = localStorage.getItem(SKETCHES_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as SavedSketch[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveSketchToLibrary(state: MusicalState, customName?: string): SavedSketch[] {
  const existing = loadSavedSketches();
  const sketch: SavedSketch = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: customName?.trim() || state.title || 'Untitled Sketch',
    savedAt: Date.now(),
    state: structuredClone(state),
  };
  const updated = [sketch, ...existing].slice(0, 20);
  localStorage.setItem(SKETCHES_KEY, JSON.stringify(updated));
  return updated;
}

export function deleteSketchFromLibrary(id: string): SavedSketch[] {
  const updated = loadSavedSketches().filter((s) => s.id !== id);
  localStorage.setItem(SKETCHES_KEY, JSON.stringify(updated));
  return updated;
}

/**
 * Export multi-track DAW-ready MIDI (.mid) file
 */
export function exportMidiBlob(state: MusicalState): Blob {
  const midi = new Midi();
  midi.name = state.title;
  midi.header.setTempo(state.bpm);

  const secPer16th = 60 / state.bpm / 4;

  // Drums track (Channel 10 = index 9)
  const drumTrack = midi.addTrack();
  drumTrack.name = 'Drums';
  drumTrack.channel = 9;
  for (let step = 0; step < 64; step++) {
    const hit = state.drums[step];
    if (!hit) continue;
    const time = step * secPer16th;
    if (hit.kick) drumTrack.addNote({ midi: 36, time, duration: secPer16th, velocity: hit.kick });
    if (hit.snare) drumTrack.addNote({ midi: 38, time, duration: secPer16th, velocity: hit.snare });
    if (hit.hat) drumTrack.addNote({ midi: 42, time, duration: secPer16th * 0.5, velocity: hit.hat });
    if (hit.perc) drumTrack.addNote({ midi: 47, time, duration: secPer16th, velocity: hit.perc });
  }

  (['bass', 'chords', 'lead', 'arp', 'vocals'] as const).forEach((tid) => {
    const t = state.tracks[tid];
    if (!t.enabled || t.muted || t.notes.length === 0) return;
    const tr = midi.addTrack();
    tr.name = t.label;
    for (const n of t.notes) {
      tr.addNote({
        midi: n.midi,
        time: n.step * secPer16th,
        duration: Math.max(0.05, n.duration * secPer16th * 0.9),
        velocity: Math.max(0.1, Math.min(1, n.velocity * t.volume)),
      });
    }
  });

  const arr = midi.toArray();
  return new Blob([new Uint8Array(arr)], { type: 'audio/midi' });
}

/**
 * Offline stereo WAV bounce (renders 2 full 4-bar loops = 8 bars) using OfflineAudioContext.
 */
export async function renderStereoWavBlob(state: MusicalState, loops = 2): Promise<Blob> {
  const sampleRate = 44100;
  const secPer16th = 60 / Math.max(55, Math.min(185, state.bpm)) / 4;
  const totalSteps = 64 * loops;
  const totalSec = totalSteps * secPer16th + 1.0;

  const ctx = new OfflineAudioContext(2, Math.ceil(totalSec * sampleRate), sampleRate);
  const masterFilter = ctx.createBiquadFilter();
  masterFilter.type = 'lowpass';
  masterFilter.frequency.value = 320 * Math.pow(50, Math.max(0.02, Math.min(1, state.filterCutoff)));

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.ratio.value = 5;
  masterFilter.connect(comp);
  comp.connect(ctx.destination);

  const anySolo = Object.values(state.tracks).some((t) => t.solo);
  const isAudible = (id: TrackId) => {
    const t = state.tracks[id];
    return t.enabled && !t.muted && (!anySolo || t.solo);
  };

  for (let loop = 0; loop < loops; loop++) {
    for (let step = 0; step < 64; step++) {
      const globalStep = loop * 64 + step;
      const swingShift = step % 2 === 1 ? state.swing * secPer16th * 0.45 : 0;
      const time = globalStep * secPer16th + swingShift;

      if (isAudible('drums')) {
        const hit = state.drums[step];
        const vol = state.tracks.drums.volume;
        if (hit?.kick) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.frequency.setValueAtTime(140, time);
          osc.frequency.exponentialRampToValueAtTime(44, time + 0.09);
          g.gain.setValueAtTime(Math.max(0.001, hit.kick * vol * 0.58), time);
          g.gain.exponentialRampToValueAtTime(0.0001, time + 0.25);
          osc.connect(g);
          g.connect(masterFilter);
          osc.start(time);
          osc.stop(time + 0.26);
        }
        if (hit?.snare || hit?.hat) {
          const isSnare = Boolean(hit.snare);
          const dur = isSnare ? 0.14 : 0.045;
          const buf = ctx.createBuffer(1, Math.floor(sampleRate * dur), sampleRate);
          const d = buf.getChannelData(0);
          for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
          const src = ctx.createBufferSource();
          src.buffer = buf;
          const flt = ctx.createBiquadFilter();
          flt.type = isSnare ? 'bandpass' : 'highpass';
          flt.frequency.value = isSnare ? 2000 : 6500;
          const g = ctx.createGain();
          const amt = isSnare ? (hit.snare || 0) * 0.24 : (hit.hat || 0) * 0.11;
          g.gain.setValueAtTime(Math.max(0.001, amt * vol), time);
          g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
          src.connect(flt);
          flt.connect(g);
          g.connect(masterFilter);
          src.start(time);
          src.stop(time + dur);
        }
      }

      (['bass', 'chords', 'lead', 'arp', 'vocals'] as const).forEach((tid) => {
        if (!isAudible(tid)) return;
        const tr = state.tracks[tid];
        for (const n of tr.notes) {
          if (n.step !== step) continue;
          const dur = Math.max(0.06, n.duration * secPer16th * 0.9);
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          const pan = ctx.createStereoPanner();
          pan.pan.value = tr.pan;
          osc.type = tid === 'bass' ? 'triangle' : tid === 'chords' ? 'sine' : 'triangle';
          osc.frequency.setValueAtTime(midiToFreq(n.midi), time);
          const peak = Math.max(0.001, n.velocity * tr.volume * (tid === 'chords' ? 0.13 : tid === 'bass' ? 0.32 : 0.18));
          g.gain.setValueAtTime(0.0001, time);
          g.gain.linearRampToValueAtTime(peak, time + 0.008);
          g.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.05);
          osc.connect(g);
          g.connect(pan);
          pan.connect(masterFilter);
          osc.start(time);
          osc.stop(time + dur + 0.06);
        }
      });
    }
  }

  const rendered = await ctx.startRendering();
  return audioBufferToStereoWavBlob(rendered);
}

function audioBufferToStereoWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = 2;
  const length = buffer.length * numChannels * 2;
  const out = new ArrayBuffer(44 + length);
  const view = new DataView(out);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, length, true);

  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }
  return new Blob([out], { type: 'audio/wav' });
}

export function triggerFileDownload(blob: Blob, title: string, ext: 'wav' | 'mid') {
  const filename = `${APP_CONFIG.exportPrefix}-${slugify(title)}.${ext}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
