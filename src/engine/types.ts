export type VisualViewId = 'highway' | 'orbital' | 'ridge' | 'matrix';

export type EnergyState = 'intro' | 'groove' | 'build' | 'drop' | 'break';

export type KitId = 'house909' | 'amapiano' | 'lofi' | 'jazz' | 'disco' | 'cinematic';

export type TrackId = 'drums' | 'bass' | 'chords' | 'lead' | 'arp' | 'vocals';

export type HumTargetRole = 'lead' | 'bass' | 'arp';

export interface NoteEvent {
  /** Step index 0..63 (4 bars * 16 sixteenth-notes) */
  step: number;
  /** MIDI note number (e.g. 60 = C4) */
  midi: number;
  /** Duration in 16th-note steps */
  duration: number;
  /** Velocity 0.0..1.0 */
  velocity: number;
}

export interface DrumStep {
  kick?: number;
  snare?: number;
  hat?: number;
  perc?: number;
}

export interface TrackState {
  id: TrackId;
  label: string;
  enabled: boolean;
  muted: boolean;
  solo: boolean;
  volume: number; // 0..1
  pan: number; // -1..1
  timbre: string;
  notes: NoteEvent[];
}

export interface SuggestionChip {
  id: string;
  label: string;
  prompt: string;
  localAction?: LocalRemixAction;
}

export type LocalRemixAction =
  | 'swap_kit'
  | 'switch_mode'
  | 'energy_build'
  | 'energy_drop'
  | 'half_time'
  | 'mutate_groove'
  | 'add_arp'
  | 'add_bass'
  | 'add_melody'
  | 'new_chords'
  | 'transpose_up'
  | 'transpose_down';

export interface VisualPalette {
  horizonA: string; // warm core glow
  horizonB: string; // deep twilight sky
  horizonC: string; // diagonal accent
  roadColor: string;
  ringColor: string;
}

export interface MusicalState {
  id: string;
  title: string;
  subtitle: string;
  whyItWorks: string;
  bpm: number;
  swing: number; // 0..0.45
  key: string; // e.g. 'D', 'F', 'C', 'G'
  mode: string; // e.g. 'dorian', 'minor', 'major', 'phrygian', 'lydian', 'mixolydian'
  bars: 4;
  chords: [string, string, string, string];
  kit: KitId;
  view: VisualViewId;
  palette: VisualPalette;
  energy: EnergyState;
  reverbMix: number; // 0..0.75
  filterCutoff: number; // 0..1
  lyrics: [string, string, string, string];
  drums: Record<number, DrumStep>;
  tracks: Record<TrackId, TrackState>;
  suggestions: SuggestionChip[];
  lastOutcome?: string;
}

export interface VisualNoteEvent {
  track: TrackId;
  midi: number;
  velocity: number;
  durationSteps: number;
  drumKind?: 'kick' | 'snare' | 'hat' | 'perc';
}

export interface HumContourPoint {
  step: number;
  rawMidi: number;
  snappedMidi: number;
  noteName: string;
  isChordTone: boolean;
}

export interface HumCaptureResult {
  mode: 'melody' | 'rhythm';
  targetRole: HumTargetRole;
  points: HumContourPoint[];
  notes: NoteEvent[];
  drumHits?: Record<number, DrumStep>;
  wavBase64: string;
  summary: string;
}

export interface SavedSketch {
  id: string;
  name: string;
  savedAt: number;
  state: MusicalState;
}

export interface RecentSession {
  id: string;
  title: string;
  updatedAt: number;
  state: MusicalState;
}

export interface TimedLyric {
  start: number;
  end: number;
  text: string;
}

export interface TransportSnapshot {
  isPlaying: boolean;
  step: number; // 0..63
  bar: number; // 0..3
  beat: number; // 0..3
  dbLeft: number; // -60..0
  dbRight: number; // -60..0
  trackActivity: Record<TrackId, number>;
  queuedBar: number | null;
  lyriaActive?: boolean;
  lyriaTime?: number;
  activeVocalLine?: string;
}

export interface GuestBudgetInfo {
  serverHasGuestKey: boolean;
  lifetimeLimitUsd: number;
  lifetimeSpentUsd: number;
  userLimitUsd: number;
  userSpentUsd: number;
  userRemainingUsd: number;
  budgetExhausted: boolean;
  ownerConfigured?: boolean;
  ownerVerified?: boolean;
}

export type ThinkingLevel = 'off' | 'low' | 'medium' | 'high';

export interface ModelOption {
  id: string;
  name: string;
  supportsAudio?: boolean;
  supportsReasoning?: boolean;
}

export interface ProviderConfig {
  mode: 'guest' | 'local' | 'gemini' | 'openrouter';
  geminiApiKey: string;
  openRouterApiKey: string;
  ownerCode: string;
  fastModel: string;
  deepModel: string;
  lyriaModel: string;
  thinkingLevel: ThinkingLevel;
  preferredMicId: string;
  guestBudget: GuestBudgetInfo;
}
