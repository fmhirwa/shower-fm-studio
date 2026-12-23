import { Minus, Plus, X } from 'lucide-react';
import { getChordMidis, getRomanNumeral, getScaleInfo } from '@/engine/theory';
import { cn } from '@/lib/utils';
import type { MusicalState } from '@/engine/types';

interface TheoryLensProps {
  state: MusicalState;
  activeBar: number;
  onAuditionNote: (midi: number) => void;
  onAuditionChord: (midis: number[]) => void;
  onSelectKey: (key: string) => void;
  onSelectMode: (mode: string) => void;
  onChangeBpm: (bpm: number) => void;
  onClose: () => void;
}

const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const ENHARMONIC_NORM: Record<string, string> = {
  'C#': 'Db', 'D#': 'Eb', 'F#': 'Gb', 'G#': 'Ab', 'A#': 'Bb',
};

const MODES: Array<{ mode: string; label: string }> = [
  { mode: 'dorian', label: 'Dorian' },
  { mode: 'minor', label: 'Minor' },
  { mode: 'major', label: 'Major' },
  { mode: 'lydian', label: 'Lydian' },
  { mode: 'mixolydian', label: 'Mixolydian' },
  { mode: 'phrygian', label: 'Phrygian' },
];

export function TheoryLens({
  state,
  activeBar,
  onAuditionNote,
  onAuditionChord,
  onSelectKey,
  onSelectMode,
  onChangeBpm,
  onClose,
}: TheoryLensProps) {
  const scale = getScaleInfo(state.key, state.mode);
  const activeKeyNorm = ENHARMONIC_NORM[state.key] || state.key;

  return (
    <div className="mx-auto w-full max-w-md rounded-3xl border border-white/15 bg-[#14121A]/82 p-4 shadow-2xl backdrop-blur-2xl">
      {/* Row 1: Scale Title + Tempo Stepper + Close */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-[#F7F5F2]">
            {scale.name}
          </div>
          <div className="whitespace-nowrap font-mono text-[10px] tracking-tight text-stone-400">
            {scale.notes.join(' · ')}
          </div>
        </div>

        <div className="flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2 py-1">
          <button
            type="button"
            onClick={() => onChangeBpm(Math.max(66, state.bpm - 4))}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-[#F7F5F2] hover:bg-white/20 active:scale-95"
            aria-label="Slower tempo"
          >
            <Minus className="h-3 w-3" />
          </button>
          <span className="w-12 text-center font-mono text-[11px] font-semibold text-[#F7F5F2] tabular-nums">
            {state.bpm}
          </span>
          <button
            type="button"
            onClick={() => onChangeBpm(Math.min(164, state.bpm + 4))}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-[#F7F5F2] hover:bg-white/20 active:scale-95"
            aria-label="Faster tempo"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-stone-300 hover:bg-white/20 hover:text-white"
          aria-label="Close theory controls"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Row 2: Direct 12-Key Selector */}
      <div className="mt-3">
        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
          Key
        </div>
        <div className="grid grid-cols-6 gap-1">
          {KEYS.map((k) => {
            const active = activeKeyNorm === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => onSelectKey(k)}
                className={cn(
                  'rounded-xl border py-1.5 font-mono text-xs font-medium transition-all active:scale-95',
                  active
                    ? 'border-[#FF5C35]/70 bg-[#FF5C35]/25 font-semibold text-[#F7F5F2]'
                    : 'border-white/10 bg-white/[0.05] text-stone-300 hover:bg-white/12'
                )}
              >
                {k}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 3: 6 Working Scales / Modes (rebuilds Chords, Bass & Melodies) */}
      <div className="mt-3">
        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
          Mode
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {MODES.map((m) => (
            <button
              key={m.mode}
              type="button"
              onClick={() => onSelectMode(m.mode)}
              className={cn(
                'rounded-xl border py-1.5 text-xs font-medium transition-all active:scale-95',
                state.mode === m.mode
                  ? 'border-white/40 bg-[#F7F5F2]/90 font-semibold text-[#111014]'
                  : 'border-white/10 bg-white/[0.05] text-stone-300 hover:bg-white/12'
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Row 4: 4-Bar Chord Progression (tap to audition each chord) */}
      <div className="mt-3">
        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
          Progression · Tap to hear
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {state.chords.map((chord, idx) => {
            const isCurrent = idx === activeBar;
            const roman = getRomanNumeral(chord, state.key, state.mode);
            return (
              <button
                key={`${chord}-${idx}`}
                type="button"
                onClick={() => onAuditionChord(getChordMidis(chord, 3))}
                className={cn(
                  'rounded-2xl border py-2 text-center transition-all active:scale-95',
                  isCurrent
                    ? 'border-[#FF5C35]/70 bg-[#FF5C35]/20 text-[#F7F5F2]'
                    : 'border-white/10 bg-white/[0.05] text-stone-300 hover:bg-white/12'
                )}
              >
                <div className="font-mono text-xs font-semibold">{chord}</div>
                <div className="mt-0.5 font-mono text-[10px] text-stone-400">{roman}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 5: Playable Scale Notes (Gamme — tap to hear each scale degree) */}
      <div className="mt-3">
        <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
          Scale Notes
        </div>
        <div className="grid grid-cols-7 gap-1">
          {scale.notes.slice(0, 7).map((noteName, i) => {
            const chroma = scale.chromas[i] ?? 0;
            const rootChroma = scale.chromas[0] ?? 0;
            const midi = 60 + chroma + (chroma < rootChroma ? 12 : 0);
            return (
              <button
                key={`${noteName}-${i}`}
                type="button"
                onClick={() => onAuditionNote(midi)}
                className="rounded-xl border border-white/10 bg-white/[0.06] py-1.5 font-mono text-[11px] font-medium text-stone-200 transition-all hover:bg-white/15 active:scale-95 active:border-[#FF5C35]/60 active:bg-[#FF5C35]/25"
              >
                {noteName}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
