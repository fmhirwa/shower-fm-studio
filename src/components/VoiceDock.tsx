import { useEffect, useRef, useState } from 'react';
import { Keyboard, Mic, RotateCcw, Send, Undo2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SuggestionChip } from '@/engine/types';

const MAX_HOLD_MS = 8000;

interface VoiceDockProps {
  isRecording: boolean;
  micLevel: number;
  liveNotes: string[];
  isThinking: boolean;
  canUndo: boolean;
  hasUsedMicOnce: boolean;
  chips: SuggestionChip[];
  onStartHold: () => void;
  onEndHold: (tooShort: boolean) => void;
  onChipClick: (chip: SuggestionChip) => void;
  onSubmitText: (text: string) => void;
  onUndo: () => void;
  onReset: () => void;
}

export function VoiceDock({
  isRecording,
  micLevel,
  liveNotes,
  isThinking,
  canUndo,
  hasUsedMicOnce,
  chips,
  onStartHold,
  onEndHold,
  onChipClick,
  onSubmitText,
  onUndo,
  onReset,
}: VoiceDockProps) {
  const [textOpen, setTextOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [holdProgress, setHoldProgress] = useState(0);
  const holdStartRef = useRef<number>(0);
  const activeHoldRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isRecording) {
      setHoldProgress(0);
      return;
    }
    setHistoryOpen(false);
    const started = performance.now();
    const id = window.setInterval(() => {
      const elapsed = performance.now() - started;
      setHoldProgress(Math.min(1, elapsed / MAX_HOLD_MS));
      if (elapsed >= MAX_HOLD_MS && activeHoldRef.current) {
        activeHoldRef.current = false;
        onEndHold(false);
      }
    }, 50);
    return () => clearInterval(id);
  }, [isRecording, onEndHold]);

  const vibrate = (ms = 12) => {
    try {
      navigator.vibrate?.(ms);
    } catch {
      // Ignore
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    if (isThinking || activeHoldRef.current) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    vibrate(12);
    holdStartRef.current = performance.now();
    activeHoldRef.current = true;
    onStartHold();
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    e.preventDefault();
    if (!activeHoldRef.current) return;
    activeHoldRef.current = false;
    const heldMs = performance.now() - holdStartRef.current;
    vibrate(8);
    onEndHold(heldMs < 240);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    onSubmitText(cleaned);
    setDraft('');
    setTextOpen(false);
  };

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-2.5 px-3 pb-[max(0.9rem,env(safe-area-inset-bottom))]">
      {/* Translucent Text Prompt Bar */}
      {textOpen && (
        <form
          onSubmit={handleFormSubmit}
          className="flex items-center gap-2 rounded-full border border-white/15 bg-[#16141C]/75 p-1.5 pl-4 shadow-xl backdrop-blur-2xl"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add chords, drums, bass, or lyrics..."
            autoFocus
            className="flex-1 bg-transparent text-sm text-[#F7F5F2] placeholder:text-stone-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!draft.trim() || isThinking}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#FF5C35] text-white transition-opacity disabled:opacity-40"
            aria-label="Send prompt"
          >
            <Send className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setTextOpen(false)}
            className="flex h-9 w-9 items-center justify-center rounded-full text-stone-400 hover:bg-white/10 hover:text-white"
            aria-label="Close text input"
          >
            <X className="h-4 w-4" />
          </button>
        </form>
      )}

      {/* Translucent Guiding Chips */}
      {!isRecording && !isThinking && chips.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {chips.slice(0, 3).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => onChipClick(chip)}
              className="rounded-full border border-white/14 bg-white/[0.07] px-3.5 py-1.5 text-xs font-medium text-stone-100 backdrop-blur-xl transition-all hover:bg-white/[0.15] active:scale-95"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {/* Live Reactive Listening Pill */}
      {isRecording && (
        <div className="mx-auto flex items-center gap-2.5 rounded-full border border-[#FF5C35]/50 bg-[#16141C]/75 px-4 py-1.5 shadow-lg backdrop-blur-2xl">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#FF5C35]" />
          {liveNotes.length > 0 ? (
            <span className="font-mono text-xs font-medium text-[#F7F5F2]">
              {liveNotes.slice(-4).join(' · ')}
            </span>
          ) : (
            <span className="text-xs font-medium text-[#F7F5F2]">Listening…</span>
          )}
          <div className="flex h-3.5 items-center gap-0.5">
            {[0.45, 0.8, 1, 0.7, 0.45].map((w, i) => (
              <span
                key={i}
                className="w-0.5 rounded-full bg-[#FF5C35] transition-all duration-75"
                style={{ height: `${Math.max(25, Math.min(100, micLevel * 100 * w + 20))}%` }}
              />
            ))}
          </div>
        </div>
      )}

      {!isRecording && !isThinking && !hasUsedMicOnce && (
        <div className="text-center text-[11px] font-medium text-stone-300/80">
          Hold to speak, hum, or beatbox
        </div>
      )}

      {/* Symmetrical Centered Dock: [Undo/Reset (w-12)]  [Hold Mic (centered!)]  [Type (w-12)] */}
      <div className="flex items-center gap-2.5">
        {/* Combined Undo / Reset button — expands upward on click */}
        <div className="relative shrink-0">
          {historyOpen && (
            <div className="absolute bottom-[calc(100%+0.5rem)] left-0 z-30 flex flex-col gap-1 rounded-2xl border border-white/15 bg-[#16141C]/88 p-1.5 shadow-2xl backdrop-blur-2xl">
              <button
                type="button"
                disabled={!canUndo}
                onClick={() => {
                  onUndo();
                  setHistoryOpen(false);
                }}
                className="flex items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium text-stone-100 transition-colors hover:bg-white/12 disabled:opacity-35"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onReset();
                  setHistoryOpen(false);
                }}
                className="flex items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium text-[#FF8A65] transition-colors hover:bg-white/12"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            disabled={isRecording}
            title="Undo or Reset"
            aria-label="Undo or Reset"
            className={cn(
              'flex h-14 w-12 items-center justify-center rounded-full border backdrop-blur-xl transition-colors disabled:opacity-30',
              historyOpen
                ? 'border-[#FF5C35]/60 bg-[#FF5C35]/25 text-white'
                : 'border-white/14 bg-white/[0.08] text-stone-200 hover:bg-white/15'
            )}
          >
            <Undo2 className="h-4 w-4" />
          </button>
        </div>

        {/* Luminous Translucent Hold-to-Record Mic (Mathematically Centered!) */}
        <button
          type="button"
          disabled={isThinking}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={cn(
            'relative flex h-14 flex-1 touch-none select-none items-center justify-center gap-2 overflow-hidden rounded-full border font-semibold backdrop-blur-2xl transition-all',
            isRecording
              ? 'scale-[0.98] border-[#FF5C35]/70 bg-[#FF5C35]/25 text-[#F7F5F2]'
              : 'border-white/25 bg-white/85 text-[#111014] hover:bg-white/95 active:scale-[0.98]',
            isThinking && 'opacity-55'
          )}
        >
          {isRecording && (
            <span
              className="pointer-events-none absolute inset-y-0 left-0 bg-[#FF5C35]/35 transition-[width] duration-75"
              style={{ width: `${holdProgress * 100}%` }}
            />
          )}
          <Mic
            className={cn(
              'relative z-10 h-5 w-5',
              isRecording ? 'text-[#FF5C35]' : 'text-[#111014]'
            )}
          />
          <span className="relative z-10 text-sm">
            {isThinking ? 'Composing…' : isRecording ? 'Release' : 'Hold to Create'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setHistoryOpen(false);
            setTextOpen((v) => !v);
          }}
          disabled={isRecording}
          title="Type"
          aria-label="Type a prompt"
          className={cn(
            'flex h-14 w-12 shrink-0 items-center justify-center rounded-full border backdrop-blur-xl transition-colors disabled:opacity-30',
            textOpen
              ? 'border-[#FF5C35]/60 bg-[#FF5C35]/25 text-white'
              : 'border-white/14 bg-white/[0.08] text-stone-200 hover:bg-white/15'
          )}
        >
          <Keyboard className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
