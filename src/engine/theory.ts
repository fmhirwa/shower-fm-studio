import { Chord, Note, Scale } from 'tonal';

export const AVAILABLE_MODES = [
  'dorian',
  'minor',
  'major',
  'lydian',
  'mixolydian',
  'phrygian',
] as const;

export const NOTE_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export interface ScaleInfo {
  name: string;
  notes: string[]; // pitch classes e.g. ['D', 'E', 'F', 'G', 'A', 'B', 'C']
  chromas: number[]; // 0..11
}

export function getScaleInfo(key: string, mode: string): ScaleInfo {
  const normalizedMode = mode === 'minor' ? 'minor' : mode;
  const scale = Scale.get(`${key} ${normalizedMode}`);
  const notes = scale.notes.length > 0 ? scale.notes : ['C', 'D', 'Eb', 'F', 'G', 'Ab', 'Bb'];
  const chromas = notes
    .map((n) => Note.chroma(n))
    .filter((c): c is number => typeof c === 'number');
  return {
    name: `${key} ${capitalize(mode)}`,
    notes,
    chromas: chromas.length > 0 ? chromas : [0, 2, 3, 5, 7, 8, 10],
  };
}

export function getChordMidis(chordSymbol: string, baseOctave = 3): number[] {
  const info = Chord.get(chordSymbol);
  const notes = info.notes.length > 0 ? info.notes : ['C', 'Eb', 'G', 'Bb'];
  let lastMidi = -1;
  return notes.map((noteName, idx) => {
    let octave = baseOctave;
    let midi = Note.midi(`${noteName}${octave}`) ?? 48 + idx * 3;
    while (midi <= lastMidi) {
      octave += 1;
      midi = Note.midi(`${noteName}${octave}`) ?? lastMidi + 3;
    }
    lastMidi = midi;
    return midi;
  });
}

export function getChordChromas(chordSymbol: string): number[] {
  const info = Chord.get(chordSymbol);
  const chromas = info.notes
    .map((n) => Note.chroma(n))
    .filter((c): c is number => typeof c === 'number');
  return chromas.length > 0 ? chromas : [0, 3, 7, 10];
}

export function getChordRootMidi(chordSymbol: string, octave = 2): number {
  const info = Chord.get(chordSymbol);
  const tonic = info.tonic || 'C';
  return Note.midi(`${tonic}${octave}`) ?? 36;
}

/**
 * Snap an arbitrary MIDI value to the nearest note in a target pitch-class set.
 */
export function snapMidiToChromas(rawMidi: number, chromas: number[], minMidi = 36, maxMidi = 84): number {
  const clamped = Math.max(minMidi, Math.min(maxMidi, rawMidi));
  let best = Math.round(clamped);
  let bestDist = Infinity;
  const center = Math.round(clamped);

  for (let m = Math.max(minMidi, center - 7); m <= Math.min(maxMidi, center + 7); m++) {
    const chroma = ((m % 12) + 12) % 12;
    if (chromas.includes(chroma)) {
      const dist = Math.abs(m - clamped);
      if (dist < bestDist) {
        bestDist = dist;
        best = m;
      }
    }
  }
  return best;
}

/**
 * Compute lightweight Roman numeral label for a chord relative to key/mode.
 */
export function getRomanNumeral(chordSymbol: string, key: string, mode: string): string {
  const scale = getScaleInfo(key, mode);
  const chord = Chord.get(chordSymbol);
  const rootChroma = chord.tonic ? Note.chroma(chord.tonic) : null;
  if (rootChroma === null || rootChroma === undefined) return chordSymbol;

  const idx = scale.chromas.indexOf(rootChroma);
  const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  const base = idx >= 0 ? numerals[idx] : 'b' + numerals[Math.max(0, Math.min(6, Math.round((rootChroma / 12) * 7)))];

  const isMinor =
    chord.quality === 'Minor' ||
    chordSymbol.includes('m') && !chordSymbol.includes('maj');
  const isDim = chord.quality === 'Diminished' || chordSymbol.includes('dim');
  const ext = chordSymbol.includes('9') ? '9' : chordSymbol.includes('7') ? '7' : '';

  const formatted = isMinor || isDim ? base.toLowerCase() : base;
  return `${formatted}${isDim ? '°' : ''}${ext}`;
}

/**
 * Build a musical 4-chord diatonic progression for any key + mode.
 */
export function buildDiatonicProgression(key: string, mode: string): [string, string, string, string] {
  const scale = getScaleInfo(key, mode);
  const n = scale.notes;
  const safe = (i: number) => n[i % n.length] || key;

  switch (mode) {
    case 'dorian':
      return [`${safe(0)}m9`, `${safe(3)}13`, `${safe(0)}m7`, `${safe(6)}maj7`];
    case 'major':
      return [`${safe(0)}maj7`, `${safe(5)}m7`, `${safe(1)}m9`, `${safe(4)}7`];
    case 'lydian':
      return [`${safe(0)}maj7`, `${safe(1)}7`, `${safe(5)}m7`, `${safe(4)}maj7`];
    case 'mixolydian':
      return [`${safe(0)}9`, `${safe(6)}maj7`, `${safe(3)}maj7`, `${safe(0)}7`];
    case 'phrygian':
      return [`${safe(0)}m7`, `${safe(1)}maj7`, `${safe(6)}m7`, `${safe(0)}m7`];
    case 'minor':
    default:
      return [`${safe(0)}m9`, `${safe(5)}maj7`, `${safe(2)}maj7`, `${safe(6)}7`];
  }
}

export function midiToNoteName(midi: number): string {
  return Note.fromMidi(Math.round(midi)) || 'C4';
}

export function transposeChordSymbol(chordSymbol: string, semitones: number): string {
  const info = Chord.get(chordSymbol);
  if (!info.tonic) return chordSymbol;
  const tonicMidi = Note.midi(`${info.tonic}4`);
  if (tonicMidi === null) return chordSymbol;
  const newPc = Note.pitchClass(Note.fromMidi(tonicMidi + semitones) || info.tonic);
  return chordSymbol.replace(info.tonic, newPc);
}

function capitalize(str: string): string {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}
