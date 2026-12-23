import {
  buildDiatonicProgression,
  getChordMidis,
  getChordRootMidi,
  getScaleInfo,
  snapMidiToChromas,
  transposeChordSymbol,
} from './theory';
import type {
  DrumStep,
  KitId,
  LocalRemixAction,
  MusicalState,
  NoteEvent,
  SuggestionChip,
  VisualPalette,
} from './types';

export const PALETTES: Record<string, VisualPalette> = {
  twilight: {
    horizonA: '#ff7b54',
    horizonB: '#161326',
    horizonC: '#4a2c5a',
    roadColor: '#ff9a76',
    ringColor: '#ffd2b8',
  },
  parisian: {
    horizonA: '#ff5277',
    horizonB: '#121833',
    horizonC: '#35256b',
    roadColor: '#6be3ff',
    ringColor: '#ff9ec4',
  },
  lagos: {
    horizonA: '#ff9642',
    horizonB: '#1a1412',
    horizonC: '#5e2c1c',
    roadColor: '#ffd166',
    ringColor: '#ffb570',
  },
  velvet: {
    horizonA: '#d97757',
    horizonB: '#131620',
    horizonC: '#2b3a4a',
    roadColor: '#a8dadc',
    ringColor: '#f1faee',
  },
  obsidian: {
    horizonA: '#ff3b5c',
    horizonB: '#100d14',
    horizonC: '#3a1326',
    roadColor: '#ff6b81',
    ringColor: '#ffd6de',
  },
  amber: {
    horizonA: '#e9a95a',
    horizonB: '#171310',
    horizonC: '#422c1d',
    roadColor: '#f4d399',
    ringColor: '#fff1d6',
  },
  neon: {
    horizonA: '#ff3ec9',
    horizonB: '#100c24',
    horizonC: '#2f165c',
    roadColor: '#38e8ff',
    ringColor: '#ff9ce6',
  },
  emerald: {
    horizonA: '#2ee6a6',
    horizonB: '#0c1816',
    horizonC: '#153b34',
    roadColor: '#7cf7d4',
    ringColor: '#d0ffef',
  },
  coastal: {
    horizonA: '#4cc9b0',
    horizonB: '#10181c',
    horizonC: '#203b46',
    roadColor: '#f6d198',
    ringColor: '#fff3db',
  },
  tangerine: {
    horizonA: '#ff7a29',
    horizonB: '#181020',
    horizonC: '#4b2048',
    roadColor: '#ffd166',
    ringColor: '#ffe8b0',
  },
  aurora: {
    horizonA: '#60a5fa',
    horizonB: '#0a101d',
    horizonC: '#1c2b4a',
    roadColor: '#93c5fd',
    ringColor: '#e0f2fe',
  },
  coral: {
    horizonA: '#ff5d6c',
    horizonB: '#1a1014',
    horizonC: '#4d1f2e',
    roadColor: '#ffbe76',
    ringColor: '#ffe3c4',
  },
};

type DrumPatternId =
  | 'lofi'
  | 'house'
  | 'amapiano'
  | 'rnb'
  | 'trap'
  | 'jazz'
  | 'synthwave'
  | 'ukg'
  | 'bossa'
  | 'funk'
  | 'ambient'
  | 'reggaeton';

function buildDrums(pattern: DrumPatternId): Record<number, DrumStep> {
  const drums: Record<number, DrumStep> = {};
  for (let bar = 0; bar < 4; bar++) {
    const o = bar * 16;
    if (pattern === 'lofi') {
      drums[o + 0] = { kick: 0.88, hat: 0.48 };
      drums[o + 2] = { hat: 0.3 };
      drums[o + 4] = { snare: 0.78, hat: 0.45 };
      drums[o + 6] = { hat: 0.28 };
      drums[o + 7] = { kick: 0.48, snare: 0.22 };
      drums[o + 8] = { hat: 0.42 };
      drums[o + 10] = { kick: 0.82, hat: 0.36 };
      drums[o + 12] = { snare: 0.82, hat: 0.48 };
      drums[o + 14] = { hat: 0.34, perc: bar % 2 === 1 ? 0.45 : 0 };
      if (bar === 3) drums[o + 15] = { snare: 0.38 };
    } else if (pattern === 'house') {
      for (let s = 0; s < 16; s += 4) drums[o + s] = { kick: 0.9 };
      for (let s = 2; s < 16; s += 4) drums[o + s] = { ...(drums[o + s] || {}), hat: 0.62 };
      drums[o + 4] = { ...(drums[o + 4] || {}), snare: 0.76 };
      drums[o + 12] = { ...(drums[o + 12] || {}), snare: 0.8 };
      drums[o + 14] = { ...(drums[o + 14] || {}), kick: bar % 2 === 1 ? 0.45 : 0, hat: 0.32 };
      drums[o + 15] = { perc: 0.42 };
    } else if (pattern === 'amapiano') {
      drums[o + 0] = { kick: 0.86, hat: 0.42 };
      drums[o + 2] = { hat: 0.3 };
      drums[o + 3] = { perc: 0.68 };
      drums[o + 4] = { kick: 0.78, hat: 0.46 };
      drums[o + 6] = { hat: 0.36, perc: 0.58 };
      drums[o + 8] = { kick: 0.84, hat: 0.44 };
      drums[o + 10] = { hat: 0.34, perc: 0.64 };
      drums[o + 12] = { kick: 0.8, snare: 0.5, hat: 0.46 };
      drums[o + 14] = { perc: 0.7, hat: 0.38 };
    } else if (pattern === 'rnb') {
      drums[o + 0] = { kick: 0.86, hat: 0.38 };
      drums[o + 3] = { kick: 0.54 };
      drums[o + 4] = { snare: 0.76, hat: 0.42 };
      drums[o + 8] = { hat: 0.36 };
      drums[o + 9] = { kick: 0.66 };
      drums[o + 12] = { snare: 0.8, hat: 0.44 };
      drums[o + 14] = { hat: 0.32 };
    } else if (pattern === 'trap') {
      drums[o + 0] = { kick: 0.92, hat: 0.46 };
      drums[o + 2] = { hat: 0.38 };
      drums[o + 4] = { hat: 0.44 };
      drums[o + 6] = { kick: 0.76, hat: 0.36 };
      drums[o + 8] = { snare: 0.86, hat: 0.5 };
      drums[o + 10] = { hat: 0.42 };
      drums[o + 11] = { hat: 0.34 };
      drums[o + 12] = { hat: 0.44 };
      drums[o + 14] = { kick: bar % 2 === 1 ? 0.72 : 0, hat: 0.46 };
      drums[o + 15] = { hat: 0.36 };
    } else if (pattern === 'synthwave') {
      drums[o + 0] = { kick: 0.92, hat: 0.42 };
      drums[o + 2] = { hat: 0.38 };
      drums[o + 4] = { snare: 0.9, hat: 0.44 };
      drums[o + 6] = { hat: 0.36 };
      drums[o + 8] = { kick: 0.88, hat: 0.42 };
      drums[o + 10] = { kick: 0.62, hat: 0.38 };
      drums[o + 12] = { snare: 0.92, hat: 0.44 };
      drums[o + 14] = { hat: 0.4, perc: bar === 3 ? 0.65 : 0 };
    } else if (pattern === 'ukg') {
      // Classic skippy 2-step UK Garage pocket
      drums[o + 0] = { kick: 0.9 };
      drums[o + 2] = { hat: 0.58 };
      drums[o + 4] = { snare: 0.82 };
      drums[o + 6] = { hat: 0.52 };
      drums[o + 7] = { kick: 0.56 };
      drums[o + 10] = { kick: 0.86, hat: 0.56 };
      drums[o + 12] = { snare: 0.84 };
      drums[o + 14] = { hat: 0.52, perc: 0.48 };
      drums[o + 15] = { hat: 0.36 };
    } else if (pattern === 'bossa') {
      // Authentic Bossa Nova 3-2 clave rimshot + light surdo pulse
      drums[o + 0] = { kick: 0.66, hat: 0.38, perc: 0.62 };
      drums[o + 2] = { hat: 0.32 };
      drums[o + 3] = { perc: 0.56 };
      drums[o + 4] = { hat: 0.36 };
      drums[o + 6] = { hat: 0.32, perc: 0.58 };
      drums[o + 7] = { kick: 0.48 };
      drums[o + 8] = { kick: 0.64, hat: 0.38 };
      drums[o + 10] = { hat: 0.32, perc: 0.58 };
      drums[o + 12] = { hat: 0.36 };
      drums[o + 14] = { hat: 0.32, perc: 0.52 };
      drums[o + 15] = { kick: 0.45 };
    } else if (pattern === 'funk') {
      drums[o + 0] = { kick: 0.92, hat: 0.5 };
      drums[o + 2] = { hat: 0.42 };
      drums[o + 4] = { snare: 0.88, hat: 0.5 };
      drums[o + 6] = { kick: 0.64, hat: 0.4 };
      drums[o + 8] = { hat: 0.46 };
      drums[o + 10] = { kick: 0.86, hat: 0.48 };
      drums[o + 12] = { snare: 0.9, hat: 0.5 };
      drums[o + 14] = { hat: 0.42, perc: 0.46 };
      drums[o + 15] = { kick: 0.52 };
    } else if (pattern === 'ambient') {
      drums[o + 0] = { kick: 0.54 };
      drums[o + 6] = { perc: 0.38 };
      drums[o + 12] = { hat: 0.34 };
    } else if (pattern === 'reggaeton') {
      // Classic Dembow rhythm (kick on 0,4,8,12; snare on 3,6,11,14)
      drums[o + 0] = { kick: 0.92, hat: 0.38 };
      drums[o + 3] = { snare: 0.82 };
      drums[o + 4] = { kick: 0.88, hat: 0.36 };
      drums[o + 6] = { snare: 0.78, perc: 0.48 };
      drums[o + 8] = { kick: 0.92, hat: 0.38 };
      drums[o + 11] = { snare: 0.82 };
      drums[o + 12] = { kick: 0.88, hat: 0.36 };
      drums[o + 14] = { snare: 0.8, perc: 0.5 };
    } else {
      drums[o + 0] = { kick: 0.72, hat: 0.5 };
      drums[o + 4] = { snare: 0.55, hat: 0.44 };
      drums[o + 6] = { hat: 0.38 };
      drums[o + 8] = { hat: 0.48 };
      drums[o + 10] = { kick: 0.58 };
      drums[o + 12] = { snare: 0.6, hat: 0.46 };
      drums[o + 14] = { hat: 0.36 };
    }
  }
  return drums;
}

function buildChordsNotes(chords: [string, string, string, string], style: 'lush' | 'disco' | 'bounce'): NoteEvent[] {
  const events: NoteEvent[] = [];
  chords.forEach((sym, bar) => {
    const midis = getChordMidis(sym, 3);
    const o = bar * 16;
    if (style === 'lush') {
      midis.forEach((m) => events.push({ step: o + 0, midi: m, duration: 12, velocity: 0.64 }));
      midis.slice(1).forEach((m) => events.push({ step: o + 12, midi: m, duration: 4, velocity: 0.42 }));
    } else if (style === 'disco') {
      [0, 6, 10, 14].forEach((s, i) => {
        midis.forEach((m) =>
          events.push({ step: o + s, midi: m, duration: i === 0 ? 4 : 2, velocity: i === 0 ? 0.74 : 0.56 })
        );
      });
    } else {
      [0, 3, 10].forEach((s, i) => {
        midis.forEach((m) =>
          events.push({ step: o + s, midi: m, duration: i === 1 ? 5 : 3, velocity: i === 0 ? 0.7 : 0.58 })
        );
      });
    }
  });
  return events;
}

function buildBassNotes(chords: [string, string, string, string], style: 'soul' | 'octave' | 'log'): NoteEvent[] {
  const events: NoteEvent[] = [];
  chords.forEach((sym, bar) => {
    const root = getChordRootMidi(sym, 2);
    const o = bar * 16;
    if (style === 'soul') {
      events.push({ step: o + 0, midi: root, duration: 6, velocity: 0.84 });
      events.push({ step: o + 7, midi: root + 5, duration: 2, velocity: 0.62 });
      events.push({ step: o + 10, midi: root + 7, duration: 4, velocity: 0.74 });
      events.push({ step: o + 14, midi: root + 3, duration: 2, velocity: 0.58 });
    } else if (style === 'octave') {
      [0, 3, 6, 8, 10, 14].forEach((s, i) => {
        events.push({
          step: o + s,
          midi: i % 2 === 1 ? root + 12 : root,
          duration: 2,
          velocity: i === 0 ? 0.88 : 0.74,
        });
      });
    } else {
      events.push({ step: o + 0, midi: root, duration: 3, velocity: 0.88 });
      events.push({ step: o + 6, midi: root + 5, duration: 2, velocity: 0.78 });
      events.push({ step: o + 10, midi: root, duration: 2, velocity: 0.86 });
      events.push({ step: o + 13, midi: root + 7, duration: 2, velocity: 0.8 });
    }
  });
  return events;
}

function buildLeadNotes(chords: [string, string, string, string], style: 'vibes' | 'melodic' | 'arp'): NoteEvent[] {
  const events: NoteEvent[] = [];
  chords.forEach((sym, bar) => {
    const midis = getChordMidis(sym, 4);
    const o = bar * 16;
    if (style === 'vibes') {
      events.push({ step: o + 2, midi: midis[midis.length - 1], duration: 5, velocity: 0.58 });
      events.push({ step: o + 9, midi: midis[1] + 12, duration: 3, velocity: 0.52 });
      if (bar % 2 === 1) {
        events.push({ step: o + 13, midi: midis[0] + 12, duration: 3, velocity: 0.48 });
      }
    } else if (style === 'melodic') {
      const steps = [0, 3, 6, 10, 14];
      steps.forEach((s, idx) => {
        events.push({
          step: o + s,
          midi: midis[(idx + bar) % midis.length] + (idx === 3 ? 12 : 0),
          duration: 3,
          velocity: 0.62,
        });
      });
    } else {
      for (let s = 0; s < 16; s += 2) {
        events.push({
          step: o + s,
          midi: midis[(s / 2 + bar) % midis.length],
          duration: 2,
          velocity: 0.48,
        });
      }
    }
  });
  return events;
}

/**
 * Blank canvas for "Start from Scratch" — clean, silent, ready for your first hum, spoken vibe, or prompt.
 */
export function createBlankState(): MusicalState {
  const chords: [string, string, string, string] = ['Dm9', 'G13', 'Dm7', 'Cmaj7'];
  return {
    id: 'scratch-canvas',
    title: 'Blank Canvas',
    subtitle: 'D Dorian · Ready to create',
    whyItWorks: 'Hum a melody, speak a vibe, or type a song reference to start building.',
    bpm: 108,
    swing: 0.14,
    key: 'D',
    mode: 'dorian',
    bars: 4,
    chords,
    kit: 'lofi',
    view: 'highway',
    palette: PALETTES.twilight,
    energy: 'groove',
    reverbMix: 0.34,
    filterCutoff: 0.84,
    lyrics: ['', '', '', ''],
    drums: {},
    tracks: {
      drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.84, pan: 0, timbre: 'TR-808', notes: [] },
      bass: { id: 'bass', label: 'Bass', enabled: true, muted: false, solo: false, volume: 0.82, pan: 0, timbre: 'Finger Bass', notes: [] },
      chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.78, pan: -0.1, timbre: 'Wurlitzer', notes: [] },
      lead: { id: 'lead', label: 'Lead', enabled: true, muted: false, solo: false, volume: 0.68, pan: 0.12, timbre: 'Soft Vibes', notes: [] },
      arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.5, pan: 0.18, timbre: 'Marimba', notes: [] },
      vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.66, pan: 0, timbre: '8-Voice Choir', notes: [] },
    },
    suggestions: [
      { id: 'b1', label: 'Warm sunset lo-fi', prompt: 'Create a warm dusty neo-soul lo-fi groove in D Dorian at 86 BPM with Wurlitzer chords and soft vibraphone', localAction: 'swap_kit' },
      { id: 'b2', label: 'French disco bounce', prompt: 'Build a smooth Parisian disco house groove at 120 BPM with funky octave bass and lush electric piano', localAction: 'energy_drop' },
      { id: 'b3', label: 'Add dreamy lyrics', prompt: 'Create a moody midnight R&B track with warm chords, gentle 808s, and 4 bars of poetic late-night lyrics', localAction: 'add_arp' },
    ],
  };
}

export const STARTER_WORLDS: MusicalState[] = [
  (() => {
    const chords: [string, string, string, string] = ['Dm9', 'G13', 'Dm7', 'Cmaj7'];
    return {
      id: 'genre-lofi',
      title: 'Lo-Fi',
      subtitle: 'D Dorian · Bare-bones pocket',
      whyItWorks: 'Minimal dusty drums and warm Rhodes chords — wide space to hum or layer.',
      bpm: 86,
      swing: 0.2,
      key: 'D',
      mode: 'dorian',
      bars: 4,
      chords,
      kit: 'lofi',
      view: 'highway',
      palette: PALETTES.twilight,
      energy: 'groove',
      reverbMix: 0.34,
      filterCutoff: 0.82,
      lyrics: ['', '', '', ''],
      drums: buildDrums('lofi'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.76, pan: 0, timbre: 'TR-808', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: false, muted: false, solo: false, volume: 0.8, pan: 0, timbre: 'Finger Bass', notes: buildBassNotes(chords, 'soul') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.78, pan: -0.06, timbre: 'Wurlitzer', notes: buildChordsNotes(chords, 'lush') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.64, pan: 0.12, timbre: 'Soft Vibes', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.48, pan: 0.18, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.64, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 's1', label: 'Add warm bass', prompt: 'Layer ONLY a warm finger bassline following these chords', localAction: 'mutate_groove' },
        { id: 's2', label: 'Add midnight lyrics', prompt: 'Add 4 short midnight lyric lines and a gentle vocal melody', localAction: 'add_arp' },
        { id: 's3', label: 'Sparkle vibes', prompt: 'Layer ONLY a sparse soft vibraphone melody over the chords', localAction: 'add_arp' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Fm9', 'Dbmaj7', 'Bbm9', 'C7'];
    return {
      id: 'genre-house',
      title: 'House',
      subtitle: 'F Minor · Bare-bones pulse',
      whyItWorks: 'Clean four-on-the-floor kick and open chord foundation ready for your bass or melody.',
      bpm: 120,
      swing: 0.08,
      key: 'F',
      mode: 'minor',
      bars: 4,
      chords,
      kit: 'disco',
      view: 'highway',
      palette: PALETTES.parisian,
      energy: 'groove',
      reverbMix: 0.28,
      filterCutoff: 0.84,
      lyrics: ['', '', '', ''],
      drums: buildDrums('house'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.82, pan: 0, timbre: 'LM-2', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: false, muted: false, solo: false, volume: 0.82, pan: 0, timbre: 'Finger Bass', notes: buildBassNotes(chords, 'octave') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.76, pan: -0.06, timbre: 'CP80 Grand', notes: buildChordsNotes(chords, 'disco') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.62, pan: 0.14, timbre: 'Analog Synth Pluck', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.48, pan: -0.16, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'p1', label: 'Add octave bass', prompt: 'Layer ONLY a funky French house octave bassline following these chords', localAction: 'mutate_groove' },
        { id: 'p2', label: 'Add house lyrics', prompt: 'Add 4 short uplifting house lyric lines and a gentle vocal melody', localAction: 'add_arp' },
        { id: 'p3', label: 'Half-time break', prompt: 'Drop the tempo into a dreamy half-time R&B feel', localAction: 'half_time' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Gm9', 'Ebmaj7', 'Cm9', 'D7'];
    return {
      id: 'genre-afrobeat',
      title: 'Afrobeat',
      subtitle: 'G Minor · Bare-bones groove',
      whyItWorks: 'Syncopated Afro/Amapiano drum pocket and light chords with wide room to sing.',
      bpm: 112,
      swing: 0.16,
      key: 'G',
      mode: 'minor',
      bars: 4,
      chords,
      kit: 'amapiano',
      view: 'highway',
      palette: PALETTES.lagos,
      energy: 'groove',
      reverbMix: 0.3,
      filterCutoff: 0.84,
      lyrics: ['', '', '', ''],
      drums: buildDrums('amapiano'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.8, pan: 0, timbre: 'TR-808', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: true, muted: false, solo: false, volume: 0.84, pan: 0, timbre: 'Log Sub', notes: buildBassNotes(chords, 'log') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.76, pan: -0.06, timbre: 'Wurlitzer', notes: buildChordsNotes(chords, 'bounce') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.64, pan: 0.14, timbre: 'Soft Vibes', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.46, pan: 0.18, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'l1', label: 'Drop log drum bass', prompt: 'Layer ONLY a bouncy Amapiano log drum bassline following these chords', localAction: 'mutate_groove' },
        { id: 'l2', label: 'Add sunset lyrics', prompt: 'Add 4 short warm Afrobeats chorus lyric lines with a vocal melody', localAction: 'add_arp' },
        { id: 'l3', label: 'Add kalimba riff', prompt: 'Layer ONLY a gentle syncopated marimba/kalimba riff over the groove', localAction: 'add_arp' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Ebmaj9', 'Cm9', 'Fm9', 'Bb13'];
    return {
      id: 'genre-rnb',
      title: 'R&B',
      subtitle: 'Eb Major · Slow velvet pocket',
      whyItWorks: 'Laid-back R&B pocket and warm maj9/m9 chords built for slow hooks.',
      bpm: 76,
      swing: 0.18,
      key: 'Eb',
      mode: 'major',
      bars: 4,
      chords,
      kit: 'lofi',
      view: 'highway',
      palette: PALETTES.velvet,
      energy: 'groove',
      reverbMix: 0.42,
      filterCutoff: 0.8,
      lyrics: ['', '', '', ''],
      drums: buildDrums('rnb'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.78, pan: 0, timbre: 'TR-808', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: false, muted: false, solo: false, volume: 0.82, pan: 0, timbre: 'Finger Bass', notes: buildBassNotes(chords, 'soul') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.8, pan: -0.06, timbre: 'Wurlitzer', notes: buildChordsNotes(chords, 'lush') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.64, pan: 0.12, timbre: 'Soft Vibes', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.46, pan: 0.16, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'r1', label: 'Add deep bass', prompt: 'Layer ONLY a smooth subby R&B bassline following these chords', localAction: 'mutate_groove' },
        { id: 'r2', label: 'Add R&B lyrics', prompt: 'Add 4 short late-night soulful R&B lyric lines', localAction: 'add_arp' },
        { id: 'r3', label: 'Soft bell melody', prompt: 'Layer ONLY a sparse dreamy vibraphone top melody', localAction: 'add_arp' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Cm9', 'Abmaj7', 'Fm9', 'G7'];
    return {
      id: 'genre-trap',
      title: 'Trap',
      subtitle: 'C Minor · Half-time 808 bounce',
      whyItWorks: 'Crisp half-time trap drums, dark Juno analog pad, and deep 808 sub.',
      bpm: 140,
      swing: 0.06,
      key: 'C',
      mode: 'minor',
      bars: 4,
      chords,
      kit: 'house909',
      view: 'highway',
      palette: PALETTES.obsidian,
      energy: 'groove',
      reverbMix: 0.36,
      filterCutoff: 0.84,
      lyrics: ['', '', '', ''],
      drums: buildDrums('trap'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.84, pan: 0, timbre: 'TR-808', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: true, muted: false, solo: false, volume: 0.86, pan: 0, timbre: '808 Sub', notes: buildBassNotes(chords, 'soul') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.74, pan: -0.05, timbre: 'Juno Analog Pad', notes: buildChordsNotes(chords, 'lush') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.66, pan: 0.12, timbre: 'Analog Synth Pluck', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.5, pan: -0.14, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 't1', label: 'Drop 808 bass', prompt: 'Layer ONLY a heavy sliding 808 trap bassline following these chords', localAction: 'mutate_groove' },
        { id: 't2', label: 'Add hook lyrics', prompt: 'Add 4 short rhythmic melodic trap hook lines', localAction: 'add_arp' },
        { id: 't3', label: 'Dark bell arp', prompt: 'Layer ONLY a haunting sparse bell arp over the chords', localAction: 'add_arp' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Cm9', 'F13', 'Bbmaj9', 'Gm9'];
    return {
      id: 'genre-jazz',
      title: 'Jazz',
      subtitle: 'Bb Major · Swung ii-V-I pocket',
      whyItWorks: 'Classic swung jazz drum pocket over warm ii-V-I-vi extensions.',
      bpm: 96,
      swing: 0.28,
      key: 'Bb',
      mode: 'major',
      bars: 4,
      chords,
      kit: 'jazz',
      view: 'highway',
      palette: PALETTES.amber,
      energy: 'groove',
      reverbMix: 0.34,
      filterCutoff: 0.82,
      lyrics: ['', '', '', ''],
      drums: buildDrums('jazz'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.74, pan: 0, timbre: 'LM-2', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: false, muted: false, solo: false, volume: 0.82, pan: 0, timbre: 'Finger Bass', notes: buildBassNotes(chords, 'soul') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.8, pan: -0.06, timbre: 'CP80 Grand', notes: buildChordsNotes(chords, 'lush') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.66, pan: 0.14, timbre: 'Soft Vibes', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.48, pan: 0.16, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.68, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'j1', label: 'Walking bass', prompt: 'Layer ONLY a warm walking jazz bassline following these chords', localAction: 'mutate_groove' },
        { id: 'j2', label: 'Vibe solo', prompt: 'Layer ONLY a relaxed soft vibraphone jazz melody over these chords', localAction: 'add_arp' },
        { id: 'j3', label: 'Add lounge lyrics', prompt: 'Add 4 short warm late-night jazz lounge lyric lines', localAction: 'add_arp' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Am9', 'Fmaj7', 'C', 'G'];
    return {
      id: 'genre-synthwave',
      title: 'Synthwave',
      subtitle: 'A Minor · Neon analog drive',
      whyItWorks: 'Lush detuned Juno analog pads over punchy LinnDrum gated snare.',
      bpm: 108,
      swing: 0.04,
      key: 'A',
      mode: 'minor',
      bars: 4,
      chords,
      kit: 'disco',
      view: 'highway',
      palette: PALETTES.neon,
      energy: 'groove',
      reverbMix: 0.46,
      filterCutoff: 0.86,
      lyrics: ['', '', '', ''],
      drums: buildDrums('synthwave'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.84, pan: 0, timbre: 'LM-2', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: true, muted: false, solo: false, volume: 0.78, pan: 0, timbre: 'Synth Sub', notes: buildBassNotes(chords, 'octave') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.78, pan: -0.05, timbre: 'Juno Analog Pad', notes: buildChordsNotes(chords, 'lush') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.68, pan: 0.12, timbre: 'Analog Synth Pluck', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.54, pan: -0.14, timbre: 'Analog Synth Pluck', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'sw1', label: 'Neon synth arp', prompt: 'Layer ONLY a shimmering 80s analog synth arpeggio over these chords', localAction: 'add_arp' },
        { id: 'sw2', label: 'Add midnight vocals', prompt: 'Add 4 dreamy 80s synthwave midnight vocal lines', localAction: 'add_arp' },
        { id: 'sw3', label: 'Driving lead', prompt: 'Layer ONLY a nostalgic soaring analog synth melody', localAction: 'mutate_groove' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Cm9', 'Abmaj7', 'Fm9', 'Gm7'];
    return {
      id: 'genre-ukg',
      title: 'UK Garage',
      subtitle: 'C Minor · Skippy 2-step pocket',
      whyItWorks: 'Syncopated 2-step drums with warm Rhodes stabs and tight sub bass.',
      bpm: 132,
      swing: 0.22,
      key: 'C',
      mode: 'minor',
      bars: 4,
      chords,
      kit: 'lofi',
      view: 'highway',
      palette: PALETTES.emerald,
      energy: 'groove',
      reverbMix: 0.28,
      filterCutoff: 0.86,
      lyrics: ['', '', '', ''],
      drums: buildDrums('ukg'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.84, pan: 0, timbre: 'TR-808', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: true, muted: false, solo: false, volume: 0.82, pan: 0, timbre: '808 Sub', notes: buildBassNotes(chords, 'log') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.76, pan: -0.06, timbre: 'Wurlitzer', notes: buildChordsNotes(chords, 'bounce') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.64, pan: 0.14, timbre: 'Soft Vibes', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.48, pan: -0.14, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'uk1', label: 'Add UKG vocals', prompt: 'Add 4 soulful London UK garage chorus vocal lines', localAction: 'add_arp' },
        { id: 'uk2', label: 'Chopped organ lead', prompt: 'Layer ONLY a syncopated bright UK garage top riff', localAction: 'mutate_groove' },
        { id: 'uk3', label: 'Heavier sub', prompt: 'Make the UK garage sub bass deeper and bouncier', localAction: 'energy_drop' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Fmaj9', 'G13', 'Gm9', 'C13'];
    return {
      id: 'genre-bossa',
      title: 'Bossa Nova',
      subtitle: 'F Major · Coastal clave sway',
      whyItWorks: 'Warm acoustic grand chords gliding over a gentle Rio 3-2 clave.',
      bpm: 124,
      swing: 0.1,
      key: 'F',
      mode: 'major',
      bars: 4,
      chords,
      kit: 'jazz',
      view: 'highway',
      palette: PALETTES.coastal,
      energy: 'groove',
      reverbMix: 0.34,
      filterCutoff: 0.84,
      lyrics: ['', '', '', ''],
      drums: buildDrums('bossa'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'LM-2', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: true, muted: false, solo: false, volume: 0.76, pan: 0, timbre: 'Finger Bass', notes: buildBassNotes(chords, 'soul') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.78, pan: -0.06, timbre: 'CP80 Grand', notes: buildChordsNotes(chords, 'bounce') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.64, pan: 0.14, timbre: 'Soft Vibes', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.46, pan: 0.16, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'bn1', label: 'Soft vibe melody', prompt: 'Layer ONLY a sunny breezy vibraphone Bossa Nova melody', localAction: 'add_arp' },
        { id: 'bn2', label: 'Add coastal lyrics', prompt: 'Add 4 soft warm sunset Bossa Nova vocal lines', localAction: 'add_arp' },
        { id: 'bn3', label: 'Richer jazz chords', prompt: 'Voice the chords with lush jazz 9th and 13th extensions', localAction: 'mutate_groove' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Em9', 'A13', 'Em9', 'Bm7'];
    return {
      id: 'genre-funk',
      title: 'Funk',
      subtitle: 'E Minor · Tight pocket bounce',
      whyItWorks: 'Snappy LinnDrum backbeat locked to staccato Wurlitzer stabs and finger bass.',
      bpm: 110,
      swing: 0.14,
      key: 'E',
      mode: 'dorian',
      bars: 4,
      chords,
      kit: 'disco',
      view: 'highway',
      palette: PALETTES.tangerine,
      energy: 'groove',
      reverbMix: 0.22,
      filterCutoff: 0.9,
      lyrics: ['', '', '', ''],
      drums: buildDrums('funk'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.84, pan: 0, timbre: 'LM-2', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: true, muted: false, solo: false, volume: 0.84, pan: 0, timbre: 'Finger Bass', notes: buildBassNotes(chords, 'octave') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.76, pan: -0.06, timbre: 'Wurlitzer', notes: buildChordsNotes(chords, 'disco') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.66, pan: 0.14, timbre: 'Analog Synth Pluck', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.48, pan: -0.14, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'fk1', label: 'Synth lead hook', prompt: 'Layer ONLY a funky syncopated analog synth lead riff', localAction: 'add_arp' },
        { id: 'fk2', label: 'Add funk vocals', prompt: 'Add 4 groovy feel-good funk chorus vocal lines', localAction: 'add_arp' },
        { id: 'fk3', label: 'Slappier bass', prompt: 'Make the funk finger bassline more syncopated with octave jumps', localAction: 'mutate_groove' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Dmaj9', 'E', 'Bm9', 'A'];
    return {
      id: 'genre-ambient',
      title: 'Ambient',
      subtitle: 'D Lydian · Floating sky drift',
      whyItWorks: 'Wide Juno analog pads bathed in plate reverb and dotted-8th delay.',
      bpm: 72,
      swing: 0.08,
      key: 'D',
      mode: 'lydian',
      bars: 4,
      chords,
      kit: 'cinematic',
      view: 'highway',
      palette: PALETTES.aurora,
      energy: 'intro',
      reverbMix: 0.62,
      filterCutoff: 0.78,
      lyrics: ['', '', '', ''],
      drums: buildDrums('ambient'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.52, pan: 0, timbre: 'TR-808', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: '808 Sub', notes: buildBassNotes(chords, 'soul') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.8, pan: 0, timbre: 'Juno Analog Pad', notes: buildChordsNotes(chords, 'lush') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.62, pan: 0.16, timbre: 'Soft Vibes', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.5, pan: -0.16, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'am1', label: 'Glass bell arp', prompt: 'Layer ONLY a sparse shimmering Lydian vibraphone arpeggio', localAction: 'add_arp' },
        { id: 'am2', label: 'Ethereal vocals', prompt: 'Add 4 soft ethereal floating ambient vocal lines', localAction: 'add_arp' },
        { id: 'am3', label: 'Warm sub swell', prompt: 'Layer ONLY a deep gentle sub bass beneath these pads', localAction: 'mutate_groove' },
      ],
    };
  })(),
  (() => {
    const chords: [string, string, string, string] = ['Gm9', 'Ebmaj7', 'Cm9', 'D7'];
    return {
      id: 'genre-reggaeton',
      title: 'Reggaeton',
      subtitle: 'G Minor · Dembow bounce',
      whyItWorks: 'Driving dembow drum bounce paired with punchy sub bass and warm off-beat keys.',
      bpm: 94,
      swing: 0.06,
      key: 'G',
      mode: 'minor',
      bars: 4,
      chords,
      kit: 'house909',
      view: 'highway',
      palette: PALETTES.coral,
      energy: 'groove',
      reverbMix: 0.26,
      filterCutoff: 0.88,
      lyrics: ['', '', '', ''],
      drums: buildDrums('reggaeton'),
      tracks: {
        drums: { id: 'drums', label: 'Drums', enabled: true, muted: false, solo: false, volume: 0.86, pan: 0, timbre: 'TR-808', notes: [] },
        bass: { id: 'bass', label: 'Bass', enabled: true, muted: false, solo: false, volume: 0.84, pan: 0, timbre: '808 Sub', notes: buildBassNotes(chords, 'log') },
        chords: { id: 'chords', label: 'Keys', enabled: true, muted: false, solo: false, volume: 0.76, pan: -0.05, timbre: 'Wurlitzer', notes: buildChordsNotes(chords, 'bounce') },
        lead: { id: 'lead', label: 'Lead', enabled: false, muted: false, solo: false, volume: 0.66, pan: 0.12, timbre: 'Analog Synth Pluck', notes: [] },
        arp: { id: 'arp', label: 'Arp', enabled: false, muted: false, solo: false, volume: 0.48, pan: -0.14, timbre: 'Soft Vibes', notes: [] },
        vocals: { id: 'vocals', label: 'Vocals', enabled: false, muted: false, solo: false, volume: 0.72, pan: 0, timbre: 'Vocals', notes: [] },
      },
      suggestions: [
        { id: 'rg1', label: 'Pluck hook', prompt: 'Layer ONLY a catchy tropical pluck synth melody over this dembow groove', localAction: 'add_arp' },
        { id: 'rg2', label: 'Add club lyrics', prompt: 'Add 4 catchy late-night reggaeton chorus vocal lines', localAction: 'add_arp' },
        { id: 'rg3', label: 'Darker chords', prompt: 'Switch chords to a moodier late-night minor progression', localAction: 'mutate_groove' },
      ],
    };
  })(),
];

const CHROMATIC_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const ENHARMONIC_INDEX: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

export function setKeyDirect(prev: MusicalState, targetKey: string): MusicalState {
  const fromIdx = ENHARMONIC_INDEX[prev.key] ?? 0;
  const toIdx = ENHARMONIC_INDEX[targetKey] ?? 0;
  let diff = toIdx - fromIdx;
  if (diff > 6) diff -= 12;
  if (diff < -6) diff += 12;
  if (diff === 0) return prev;
  const next = transposeState(prev, diff);
  next.key = CHROMATIC_KEYS[toIdx] || targetKey;
  return next;
}

export function reharmonizeStateToMode(prev: MusicalState, mode: string): MusicalState {
  const next = structuredClone(prev);
  next.mode = mode;
  next.chords = buildDiatonicProgression(next.key, mode);
  const scale = getScaleInfo(next.key, mode);

  // Actually rebuild Chords & Bass notes so changing mode is immediately audible!
  if (next.tracks.chords.notes.length > 0 || next.tracks.chords.enabled) {
    next.tracks.chords.notes = buildChordsNotes(next.chords, next.kit === 'amapiano' ? 'bounce' : 'lush');
  }
  if (next.tracks.bass.notes.length > 0) {
    next.tracks.bass.notes = buildBassNotes(next.chords, next.kit === 'amapiano' ? 'log' : next.kit === 'disco' ? 'octave' : 'soul');
  }
  (['lead', 'arp', 'vocals'] as const).forEach((tid) => {
    next.tracks[tid].notes = next.tracks[tid].notes.map((n) => ({
      ...n,
      midi: snapMidiToChromas(n.midi, scale.chromas, 52, 82),
    }));
  });
  next.subtitle = `${scale.name} · ${next.bpm} BPM`;
  next.lastOutcome = `Shifted to ${scale.name}`;
  return next;
}

export const LOCAL_REMIX_CHIPS: SuggestionChip[] = [
  { id: 'loc-1', label: 'Add bassline', prompt: '', localAction: 'add_bass' },
  { id: 'loc-2', label: 'Add melody', prompt: '', localAction: 'add_melody' },
  { id: 'loc-3', label: 'Build drop', prompt: '', localAction: 'energy_drop' },
];

export function getSmartOfflineChips(state: MusicalState): SuggestionChip[] {
  const hasDrums = Object.keys(state.drums).length > 0 && state.tracks.drums.enabled && !state.tracks.drums.muted;
  const hasChords = state.tracks.chords.notes.length > 0 && state.tracks.chords.enabled && !state.tracks.chords.muted;
  const hasBass = state.tracks.bass.notes.length > 0 && state.tracks.bass.enabled && !state.tracks.bass.muted;
  const hasLead = state.tracks.lead.notes.length > 0 && state.tracks.lead.enabled && !state.tracks.lead.muted;

  const chips: SuggestionChip[] = [];
  if (!hasDrums) {
    chips.push({ id: 'off-drums', label: 'Add drums', prompt: '', localAction: 'swap_kit' });
  }
  if (!hasChords) {
    chips.push({ id: 'off-chords', label: 'Add chords', prompt: '', localAction: 'new_chords' });
  }
  if (!hasBass) {
    chips.push({ id: 'off-bass', label: 'Add bassline', prompt: '', localAction: 'add_bass' });
  }
  if (!hasLead) {
    chips.push({ id: 'off-melody', label: 'Add melody', prompt: '', localAction: 'add_melody' });
  }

  const fallbacks: SuggestionChip[] = [
    { id: 'off-drop', label: 'Build drop', prompt: '', localAction: 'energy_drop' },
    { id: 'off-groove', label: 'Mutate groove', prompt: '', localAction: 'mutate_groove' },
    { id: 'off-chords2', label: 'New chords', prompt: '', localAction: 'new_chords' },
    { id: 'off-half', label: 'Half-time', prompt: '', localAction: 'half_time' },
    { id: 'off-kit', label: 'Swap kit', prompt: '', localAction: 'swap_kit' },
  ];
  for (const fb of fallbacks) {
    if (chips.length >= 3) break;
    if (!chips.some((c) => c.localAction === fb.localAction)) chips.push(fb);
  }
  return chips.slice(0, 3);
}

export function transposeState(prev: MusicalState, semitones: number): MusicalState {
  const next = structuredClone(prev);
  const keys = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const idx = Math.max(0, keys.indexOf(prev.key));
  const nextIdx = (idx + semitones + 120) % 12;
  next.key = keys[nextIdx];
  next.chords = prev.chords.map((c) => transposeChordSymbol(c, semitones)) as [string, string, string, string];

  (['bass', 'chords', 'lead', 'arp', 'vocals'] as const).forEach((tid) => {
    next.tracks[tid].notes = next.tracks[tid].notes.map((n) => ({
      ...n,
      midi: Math.max(33, Math.min(84, n.midi + semitones)),
    }));
  });
  next.subtitle = `${next.key} ${next.mode.charAt(0).toUpperCase() + next.mode.slice(1)} · ${next.bpm} BPM`;
  next.lastOutcome = `Key shifted ${semitones > 0 ? `+${semitones}` : semitones} → ${next.key} ${next.mode}`;
  return next;
}

const KIT_ORDER: KitId[] = ['lofi', 'disco', 'amapiano', 'jazz'];
const MODE_ORDER = ['dorian', 'minor', 'lydian', 'major', 'mixolydian', 'phrygian'];

export function applyLocalRemix(prev: MusicalState, action: LocalRemixAction): MusicalState {
  if (action === 'transpose_up') return transposeState(prev, 2);
  if (action === 'transpose_down') return transposeState(prev, -2);

  const next: MusicalState = structuredClone(prev);
  switch (action) {
    case 'add_bass': {
      const style = next.kit === 'amapiano' ? 'log' : next.kit === 'disco' ? 'octave' : 'soul';
      next.tracks.bass.notes = buildBassNotes(next.chords, style);
      next.tracks.bass.enabled = true;
      next.tracks.bass.muted = false;
      next.lastOutcome = `Dropped ${style} bassline in ${next.key} ${next.mode}`;
      break;
    }
    case 'add_melody': {
      const style = next.kit === 'disco' || next.kit === 'house909' ? 'melodic' : 'vibes';
      next.tracks.lead.notes = buildLeadNotes(next.chords, style);
      next.tracks.lead.enabled = true;
      next.tracks.lead.muted = false;
      next.lastOutcome = `Layered ${next.tracks.lead.timbre} melody`;
      break;
    }
    case 'new_chords': {
      const nextMode = MODE_ORDER[(MODE_ORDER.indexOf(prev.mode) + 1) % MODE_ORDER.length];
      next.mode = nextMode;
      next.chords = buildDiatonicProgression(next.key, nextMode);
      const chordStyle = next.kit === 'disco' ? 'disco' : next.kit === 'amapiano' ? 'bounce' : 'lush';
      next.tracks.chords.notes = buildChordsNotes(next.chords, chordStyle);
      next.tracks.chords.enabled = true;
      next.tracks.chords.muted = false;
      if (next.tracks.bass.enabled && next.tracks.bass.notes.length > 0) {
        next.tracks.bass.notes = buildBassNotes(next.chords, next.kit === 'amapiano' ? 'log' : next.kit === 'disco' ? 'octave' : 'soul');
      }
      const scale = getScaleInfo(next.key, nextMode);
      (['lead', 'arp', 'vocals'] as const).forEach((tid) => {
        next.tracks[tid].notes = next.tracks[tid].notes.map((n) => ({
          ...n,
          midi: snapMidiToChromas(n.midi, scale.chromas, 52, 82),
        }));
      });
      next.subtitle = `${scale.name} · ${next.bpm} BPM`;
      next.lastOutcome = `Fresh ${scale.name} chords (${next.chords.join(' · ')})`;
      break;
    }
    case 'swap_kit': {
      const nextKit = KIT_ORDER[(KIT_ORDER.indexOf(prev.kit) + 1) % KIT_ORDER.length];
      next.kit = nextKit;
      const pattern = nextKit === 'disco' ? 'house' : nextKit === 'amapiano' ? 'amapiano' : nextKit === 'jazz' ? 'jazz' : 'lofi';
      next.drums = buildDrums(pattern);
      next.tracks.drums.enabled = true;
      next.tracks.drums.muted = false;
      next.palette =
        nextKit === 'disco' ? PALETTES.parisian : nextKit === 'amapiano' ? PALETTES.lagos : nextKit === 'jazz' ? PALETTES.velvet : PALETTES.twilight;
      next.lastOutcome = `Swapped kit to ${nextKit.toUpperCase()}`;
      break;
    }
    case 'switch_mode': {
      const nextMode = MODE_ORDER[(MODE_ORDER.indexOf(prev.mode) + 1) % MODE_ORDER.length];
      next.mode = nextMode;
      next.chords = buildDiatonicProgression(next.key, nextMode);
      const scale = getScaleInfo(next.key, nextMode);
      next.tracks.chords.notes = buildChordsNotes(next.chords, 'lush');
      next.tracks.chords.enabled = true;
      next.tracks.bass.notes = buildBassNotes(next.chords, next.kit === 'amapiano' ? 'log' : 'soul');
      next.tracks.bass.enabled = true;
      (['lead', 'arp', 'vocals'] as const).forEach((tid) => {
        next.tracks[tid].notes = next.tracks[tid].notes.map((n) => ({
          ...n,
          midi: snapMidiToChromas(n.midi, scale.chromas, 52, 82),
        }));
      });
      next.whyItWorks = `Reharmonized into ${scale.name} with open 7th/9th voicings.`;
      next.lastOutcome = `Switched scale to ${scale.name}`;
      break;
    }
    case 'energy_build': {
      next.energy = 'build';
      next.tracks.arp.enabled = true;
      next.tracks.arp.muted = false;
      if (next.tracks.arp.notes.length === 0) next.tracks.arp.notes = buildLeadNotes(next.chords, 'arp');
      next.lastOutcome = 'Building energy · Added sparkle arp';
      break;
    }
    case 'energy_drop': {
      next.energy = 'drop';
      next.filterCutoff = 0.94;
      if (Object.keys(next.drums).length === 0) next.drums = buildDrums('house');
      if (next.tracks.chords.notes.length === 0) next.tracks.chords.notes = buildChordsNotes(next.chords, 'disco');
      if (next.tracks.bass.notes.length === 0) next.tracks.bass.notes = buildBassNotes(next.chords, 'octave');
      if (next.tracks.lead.notes.length === 0) next.tracks.lead.notes = buildLeadNotes(next.chords, 'melodic');
      next.tracks.drums.enabled = true;
      next.tracks.drums.muted = false;
      next.tracks.bass.enabled = true;
      next.tracks.bass.muted = false;
      next.tracks.chords.enabled = true;
      next.tracks.chords.muted = false;
      next.tracks.lead.enabled = true;
      next.tracks.lead.muted = false;
      next.lastOutcome = 'Full arrangement drop';
      break;
    }
    case 'half_time': {
      const slow = prev.bpm < 100;
      next.bpm = slow ? Math.min(124, prev.bpm + 22) : Math.max(78, prev.bpm - 22);
      next.energy = slow ? 'groove' : 'break';
      next.reverbMix = slow ? 0.28 : 0.46;
      next.lastOutcome = slow ? `Lifted tempo to ${next.bpm} BPM` : `Half-time feel at ${next.bpm} BPM`;
      break;
    }
    case 'mutate_groove': {
      const styles: Array<'soul' | 'octave' | 'log'> = ['soul', 'octave', 'log'];
      const pick = styles[Math.floor(Math.random() * styles.length)];
      next.tracks.bass.notes = buildBassNotes(next.chords, pick);
      next.tracks.bass.enabled = true;
      next.tracks.bass.muted = false;
      next.swing = next.swing > 0.16 ? 0.08 : 0.2;
      next.lastOutcome = `Mutated bass pocket (${pick})`;
      break;
    }
    case 'add_arp': {
      next.tracks.arp.enabled = !prev.tracks.arp.enabled;
      next.tracks.arp.muted = false;
      if (next.tracks.arp.notes.length === 0) next.tracks.arp.notes = buildLeadNotes(next.chords, 'arp');
      next.lastOutcome = next.tracks.arp.enabled ? 'Layered sparkle arp' : 'Muted arp layer';
      break;
    }
  }
  return next;
}
