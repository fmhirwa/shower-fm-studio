import { useEffect, useState } from 'react';
import { Tabs } from '@base-ui/react/tabs';
import {
  Bookmark,
  Brain,
  Cast,
  Check,
  ChevronDown,
  Clock,
  Download,
  KeyRound,
  Link2,
  Lock,
  Monitor,
  Music2,
  Play,
  Sliders,
  Sparkles,
  Trash2,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { listAudioInputs, type AudioInputOption } from '@/engine/humPipeline';
import { STARTER_WORLDS } from '@/engine/starterWorlds';
import { LevelMeter } from './audio/LevelMeter';
import { cn } from '@/lib/utils';
import type {
  EnergyState,
  ModelOption,
  MusicalState,
  ProviderConfig,
  RecentSession,
  SavedSketch,
  ThinkingLevel,
  TrackId,
  VisualViewId,
} from '@/engine/types';

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

interface StudioSheetProps {
  open: boolean;
  initialTab?: string;
  state: MusicalState;
  dbLeft: number;
  dbRight: number;
  recentSessions: RecentSession[];
  sketches: SavedSketch[];
  provider: ProviderConfig;
  availableModels: ModelOption[];
  availableLyriaModels: string[];
  activeProvider: 'gemini' | 'openrouter' | 'guest' | 'offline';
  lastModelUsed: string;
  keyVerifyState: 'idle' | 'checking' | 'valid' | 'invalid';
  keyVerifyMessage: string;
  ownerVerifyError: string;
  exportingWav: boolean;
  lyriaClipUrl: string | null;
  renderingLyria: boolean;
  tvPairCode: string;
  tvPairError: string;
  tvPairBusy: boolean;
  phoneMuted: boolean;
  castConfigured: boolean;
  castAvailable: boolean;
  castConnected: boolean;
  castDeviceName: string;
  onClose: () => void;
  onUpdateState: (updater: (prev: MusicalState) => MusicalState) => void;
  onSelectStarterWorld: (world: MusicalState) => void;
  onStartDemo: () => void;
  onResumeSession: (session: RecentSession) => void;
  onDeleteRecentSession: (id: string) => void;
  onSaveSketch: (name?: string) => void;
  onLoadSketch: (sketch: SavedSketch) => void;
  onDeleteSketch: (id: string) => void;
  onDownloadWav: () => void;
  onDownloadMidi: () => void;
  onRenderLyria: () => void;
  onCopyShareLink: () => Promise<void>;
  onCopyProjectorLink: () => Promise<void>;
  onPairTv: (code: string) => Promise<boolean>;
  onDisconnectTv: () => void;
  onTogglePhoneMute: () => void;
  onRequestCast: () => Promise<void>;
  onStopCast: () => void;
  onUpdateProvider: (patch: Partial<ProviderConfig>) => void;
  onRequestPaidAccess: (email: string, note: string) => Promise<boolean>;
}

const ENERGIES: EnergyState[] = ['intro', 'groove', 'build', 'drop', 'break'];

const THINKING_LEVELS: Array<{ id: ThinkingLevel; label: string; hint: string }> = [
  { id: 'off', label: 'Minimal', hint: 'Fastest · minimal reasoning tokens (best for live jamming)' },
  { id: 'low', label: 'Low', hint: 'Balanced · ~1k tokens / low effort for tighter harmony' },
  { id: 'medium', label: 'Med', hint: 'Deeper · ~4k tokens / medium effort for richer 4-bar phrasing' },
  { id: 'high', label: 'High', hint: 'Maximum · ~8k tokens / high effort for complex arrangements' },
];

const STAGE_VIEWS: Array<{ id: VisualViewId; label: string; caption: string }> = [
  { id: 'highway', label: 'Tunnel', caption: '360° Ribbon' },
  { id: 'orbital', label: 'Orbit', caption: '16-Step Clock' },
  { id: 'ridge', label: 'Prism', caption: 'Pitch Towers' },
  { id: 'matrix', label: 'Grid', caption: '2D LED Matrix' },
];

export function StudioSheet({
  open,
  initialTab = 'mix',
  state,
  dbLeft,
  dbRight,
  recentSessions,
  sketches,
  provider,
  availableModels,
  availableLyriaModels,
  activeProvider,
  lastModelUsed,
  keyVerifyState,
  keyVerifyMessage,
  ownerVerifyError,
  exportingWav,
  lyriaClipUrl,
  renderingLyria,
  tvPairCode,
  tvPairError,
  tvPairBusy,
  phoneMuted,
  castConfigured,
  castAvailable,
  castConnected,
  castDeviceName,
  onClose,
  onUpdateState,
  onSelectStarterWorld,
  onStartDemo,
  onResumeSession,
  onDeleteRecentSession,
  onSaveSketch,
  onLoadSketch,
  onDeleteSketch,
  onDownloadWav,
  onDownloadMidi,
  onRenderLyria,
  onCopyShareLink,
  onCopyProjectorLink,
  onPairTv,
  onDisconnectTv,
  onTogglePhoneMute,
  onRequestCast,
  onStopCast,
  onUpdateProvider,
  onRequestPaidAccess,
}: StudioSheetProps) {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedProjector, setCopiedProjector] = useState(false);
  const [tvCodeDraft, setTvCodeDraft] = useState('');
  const [sketchName, setSketchName] = useState('');
  const [accessEmail, setAccessEmail] = useState('');
  const [accessSent, setAccessSent] = useState(false);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [ownerDraft, setOwnerDraft] = useState('');
  const [micDevices, setMicDevices] = useState<AudioInputOption[]>([]);

  useEffect(() => {
    if (open) void listAudioInputs().then(setMicDevices);
  }, [open]);

  if (!open) return null;

  const trackIds: TrackId[] = ['drums', 'bass', 'chords', 'lead', 'arp', 'vocals'];

  const handleCopy = async () => {
    await onCopyShareLink();
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleCopyProjector = async () => {
    await onCopyProjectorLink();
    setCopiedProjector(true);
    window.setTimeout(() => setCopiedProjector(false), 2000);
  };

  const handleTvSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = tvCodeDraft.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (clean.length !== 4) return;
    const ok = await onPairTv(clean);
    if (ok) setTvCodeDraft('');
  };

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessEmail.trim()) return;
    const ok = await onRequestPaidAccess(accessEmail.trim(), '');
    if (ok) {
      setAccessSent(true);
      setAccessEmail('');
    }
  };

  const handleOwnerUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    const code = ownerDraft.trim();
    if (!code) return;
    onUpdateProvider({ ownerCode: code });
    setOwnerDraft('');
  };

  const budget = provider.guestBudget;

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/65 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      {/* Fixed-height sheet so switching tabs never jumps height */}
      <div
        className="flex h-[72dvh] max-h-[600px] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-white/12 bg-[#1A1820] shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Minimal Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/8 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-[#FF5C35]" />
            <span className="text-sm font-semibold text-[#F7F5F2]">Studio</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-stone-400 transition-colors hover:bg-white/10 hover:text-[#F7F5F2]"
            aria-label="Close studio"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Base UI Tabs with Content on Top and Tab Bar Anchored at Bottom */}
        <Tabs.Root defaultValue={initialTab} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 overflow-y-auto p-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {/* TAB 1: MIX */}
            <Tabs.Panel value="mix" className="space-y-3">
              <div className="rounded-2xl border border-white/8 bg-[#111014] px-3.5 py-2.5">
                <LevelMeter dbLeft={dbLeft} dbRight={dbRight} />
              </div>

              <div className="space-y-2">
                {trackIds.map((id) => {
                  const tr = state.tracks[id];
                  const hasContent =
                    id === 'drums'
                      ? Object.keys(state.drums).length > 0
                      : id === 'vocals'
                        ? state.lyrics.some((l) => l.trim().length > 0)
                        : tr.notes.length > 0;
                  const isMuted = !tr.enabled || tr.muted;

                  return (
                    <div
                      key={id}
                      className={cn(
                        'flex items-center gap-3 rounded-2xl border border-white/8 bg-[#24222C]/70 px-3.5 py-2.5 transition-opacity',
                        !hasContent && 'opacity-40'
                      )}
                    >
                      <span className="w-16 shrink-0 text-xs font-semibold text-[#F7F5F2]">
                        {tr.label}
                      </span>
                      {hasContent ? (
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={tr.volume}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            onUpdateState((prev) => ({
                              ...prev,
                              tracks: {
                                ...prev.tracks,
                                [id]: { ...prev.tracks[id], volume: val, enabled: true, muted: false },
                              },
                            }));
                          }}
                          className="studio-fader flex-1"
                          aria-label={`${tr.label} volume`}
                        />
                      ) : (
                        <span className="flex-1 font-mono text-[10px] uppercase tracking-wider text-stone-500">
                          Empty
                        </span>
                      )}
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={!hasContent}
                          onClick={() =>
                            onUpdateState((prev) => {
                              const cur = prev.tracks[id];
                              const currentlyMuted = !cur.enabled || cur.muted;
                              return {
                                ...prev,
                                tracks: {
                                  ...prev.tracks,
                                  [id]: currentlyMuted
                                    ? { ...cur, enabled: true, muted: false }
                                    : { ...cur, muted: true, solo: false },
                                },
                              };
                            })
                          }
                          aria-label={`Mute ${tr.label}`}
                          className={cn(
                            'h-7 w-7 rounded-lg border text-[11px] font-semibold transition-colors disabled:pointer-events-none',
                            hasContent && isMuted
                              ? 'border-stone-500 bg-stone-600 text-white'
                              : 'border-white/10 bg-[#111014] text-stone-400 hover:text-stone-200'
                          )}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          disabled={!hasContent}
                          onClick={() =>
                            onUpdateState((prev) => {
                              const cur = prev.tracks[id];
                              const nextSolo = !cur.solo;
                              return {
                                ...prev,
                                tracks: {
                                  ...prev.tracks,
                                  [id]: nextSolo
                                    ? { ...cur, solo: true, enabled: true, muted: false }
                                    : { ...cur, solo: false },
                                },
                              };
                            })
                          }
                          aria-label={`Solo ${tr.label}`}
                          className={cn(
                            'h-7 w-7 rounded-lg border text-[11px] font-semibold transition-colors disabled:pointer-events-none',
                            tr.solo
                              ? 'border-[#FF5C35] bg-[#FF5C35] text-white'
                              : 'border-white/10 bg-[#111014] text-stone-400 hover:text-stone-200'
                          )}
                        >
                          S
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Tabs.Panel>

            {/* TAB 2: SOUND & 3D STAGE */}
            <Tabs.Panel value="sound" className="space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-stone-400">3D Projection View</span>
                  <button
                    type="button"
                    onClick={handleCopyProjector}
                    className="flex items-center gap-1 rounded-full border border-white/10 bg-[#111014] px-2.5 py-0.5 text-[10px] font-medium text-stone-300 transition-colors hover:border-white/25 hover:text-white"
                  >
                    {copiedProjector ? (
                      <Check className="h-3 w-3 text-[#FF5C35]" />
                    ) : (
                      <Monitor className="h-3 w-3 text-stone-400" />
                    )}
                    <span>{copiedProjector ? 'Projector URL Copied' : 'Projector Mode'}</span>
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {STAGE_VIEWS.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() =>
                        onUpdateState((prev) => ({
                          ...prev,
                          view: v.id,
                          lastOutcome: `${v.label} · ${v.caption}`,
                        }))
                      }
                      className={cn(
                        'flex flex-col rounded-xl border px-3 py-2 text-left transition-colors',
                        state.view === v.id
                          ? 'border-[#FF5C35]/75 bg-[#FF5C35]/18 text-[#F7F5F2]'
                          : 'border-white/8 bg-[#111014] text-stone-300 hover:border-white/20'
                      )}
                    >
                      <span className="text-xs font-semibold">{v.label}</span>
                      <span className="mt-0.5 font-mono text-[10px] text-stone-400">{v.caption}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Universal TV / Projector Pair + Google Cast Card */}
              <div className="space-y-2.5 rounded-2xl border border-white/10 bg-[#111014] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs font-semibold text-[#F7F5F2]">
                    <Tv className="h-3.5 w-3.5 text-[#FF5C35]" />
                    <span>TV &amp; Projector Pair</span>
                  </span>
                  <a
                    href="/tv"
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full border border-white/10 bg-[#1A1820] px-2.5 py-0.5 font-mono text-[10px] text-stone-300 transition-colors hover:border-white/25 hover:text-white"
                  >
                    Open /tv ↗
                  </a>
                </div>

                {tvPairCode ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-emerald-200">
                        ● Live on TV · <span className="font-mono tracking-wider">{tvPairCode}</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={onTogglePhoneMute}
                        title={phoneMuted ? 'Unmute phone audio' : 'Mute phone speaker (TV audio only)'}
                        className="flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-[11px] text-stone-100 hover:bg-white/20"
                      >
                        {phoneMuted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                        <span>{phoneMuted ? 'Phone Muted' : 'Mute Phone'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onDisconnectTv}
                        className="rounded-lg bg-white/10 px-2 py-1 text-[11px] text-stone-200 hover:bg-white/20"
                      >
                        Unpair
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleTvSubmit} className="flex gap-2">
                    <input
                      type="text"
                      value={tvCodeDraft}
                      onChange={(e) =>
                        setTvCodeDraft(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))
                      }
                      placeholder="4-letter TV code (e.g. K7QM)"
                      maxLength={4}
                      autoCapitalize="characters"
                      autoCorrect="off"
                      className="flex-1 rounded-xl border border-white/10 bg-[#1A1820] px-3 py-1.5 font-mono text-xs uppercase tracking-widest text-[#F7F5F2] placeholder:tracking-normal placeholder:normal-case placeholder:text-stone-500 focus:border-white/30 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={tvPairBusy || tvCodeDraft.length !== 4}
                      className="shrink-0 rounded-xl bg-[#F7F5F2] px-3.5 py-1.5 text-xs font-semibold text-[#111014] hover:bg-white disabled:opacity-45"
                    >
                      {tvPairBusy ? 'Pairing…' : 'Pair'}
                    </button>
                  </form>
                )}

                {tvPairError && !tvPairCode && (
                  <div className="text-[11px] text-red-300">{tvPairError}</div>
                )}

                {/* Google Cast Sender row (auto-activates when CAST_APP_ID is set on server) */}
                <div className="flex items-center justify-between gap-2 border-t border-white/8 pt-2.5">
                  <span className="flex items-center gap-1.5 text-[11px] text-stone-400">
                    <Cast className="h-3.5 w-3.5 text-stone-400" />
                    <span>
                      {castConnected
                        ? `Casting to ${castDeviceName || 'Chromecast'}`
                        : castConfigured
                          ? castAvailable
                            ? 'Chromecast found on Wi-Fi'
                            : 'Chromecast ready on Chrome'
                          : 'Chromecast SDK prepped (/cast)'}
                    </span>
                  </span>
                  {castConnected ? (
                    <button
                      type="button"
                      onClick={onStopCast}
                      className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-stone-200 hover:bg-white/20"
                    >
                      Stop Cast
                    </button>
                  ) : castConfigured ? (
                    <button
                      type="button"
                      onClick={() => void onRequestCast()}
                      className="rounded-lg bg-[#FF5C35] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#ff6d4a]"
                    >
                      Cast
                    </button>
                  ) : (
                    <span className="font-mono text-[10px] text-stone-500">CAST_APP_ID</span>
                  )}
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-stone-400">Genres</div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {STARTER_WORLDS.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => onSelectStarterWorld(w)}
                      className={cn(
                        'flex flex-col justify-between rounded-xl border px-2.5 py-2 text-left transition-colors',
                        state.id === w.id
                          ? 'border-[#FF5C35]/70 bg-[#FF5C35]/18 text-[#F7F5F2]'
                          : 'border-white/8 bg-[#111014] text-stone-300 hover:border-white/20'
                      )}
                    >
                      <span className="line-clamp-1 text-xs font-semibold">{w.title}</span>
                      <span className="mt-1 font-mono text-[10px] text-stone-400">{w.bpm} BPM</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-stone-400">Energy</div>
                <div className="mt-2 grid grid-cols-5 gap-1.5">
                  {ENERGIES.map((en) => (
                    <button
                      key={en}
                      type="button"
                      onClick={() =>
                        onUpdateState((prev) => ({
                          ...prev,
                          energy: en,
                          filterCutoff: en === 'break' ? 0.45 : en === 'drop' ? 0.94 : 0.84,
                        }))
                      }
                      className={cn(
                        'rounded-xl border py-2 text-xs font-medium capitalize transition-colors',
                        state.energy === en
                          ? 'border-[#F7F5F2] bg-[#F7F5F2] text-[#111014]'
                          : 'border-white/8 bg-[#111014] text-stone-400 hover:text-stone-200'
                      )}
                    >
                      {en}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3.5 rounded-2xl border border-white/8 bg-[#111014] p-4">
                <div className="flex items-center gap-3">
                  <span className="w-16 text-xs text-stone-400">Warmth</span>
                  <input
                    type="range"
                    min={0.18}
                    max={1}
                    step={0.02}
                    value={state.filterCutoff}
                    onChange={(e) =>
                      onUpdateState((prev) => ({ ...prev, filterCutoff: parseFloat(e.target.value) }))
                    }
                    className="studio-fader flex-1"
                  />
                  <span className="w-9 text-right font-mono text-xs text-stone-400 tabular-nums">
                    {Math.round(state.filterCutoff * 100)}%
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-16 text-xs text-stone-400">Space</span>
                  <input
                    type="range"
                    min={0.05}
                    max={0.7}
                    step={0.02}
                    value={state.reverbMix}
                    onChange={(e) =>
                      onUpdateState((prev) => ({ ...prev, reverbMix: parseFloat(e.target.value) }))
                    }
                    className="studio-fader flex-1"
                  />
                  <span className="w-9 text-right font-mono text-xs text-stone-400 tabular-nums">
                    {Math.round(state.reverbMix * 100)}%
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-16 text-xs text-stone-400">Swing</span>
                  <input
                    type="range"
                    min={0}
                    max={0.4}
                    step={0.02}
                    value={state.swing}
                    onChange={(e) =>
                      onUpdateState((prev) => ({ ...prev, swing: parseFloat(e.target.value) }))
                    }
                    className="studio-fader flex-1"
                  />
                  <span className="w-9 text-right font-mono text-xs text-stone-400 tabular-nums">
                    {Math.round(state.swing * 100)}%
                  </span>
                </div>
              </div>
            </Tabs.Panel>

            {/* TAB 3: SAVE & EXPORT */}
            <Tabs.Panel value="share" className="space-y-3.5">
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={exportingWav}
                  onClick={onDownloadWav}
                  className="flex flex-col items-center gap-1.5 rounded-2xl bg-[#F7F5F2] px-3 py-3 text-[#111014] transition-opacity hover:bg-white disabled:opacity-50"
                >
                  <Download className="h-4 w-4" />
                  <span className="text-xs font-semibold">
                    {exportingWav ? 'Saving…' : 'Audio .WAV'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onDownloadMidi}
                  className="flex flex-col items-center gap-1.5 rounded-2xl border border-white/10 bg-[#24222C] px-3 py-3 text-[#F7F5F2] hover:border-white/25"
                >
                  <Music2 className="h-4 w-4 text-stone-300" />
                  <span className="text-xs font-medium">MIDI .MID</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="flex flex-col items-center gap-1.5 rounded-2xl border border-white/10 bg-[#24222C] px-3 py-3 text-[#F7F5F2] hover:border-white/25"
                >
                  {copiedLink ? (
                    <Check className="h-4 w-4 text-[#FF5C35]" />
                  ) : (
                    <Link2 className="h-4 w-4 text-stone-300" />
                  )}
                  <span className="text-xs font-medium">{copiedLink ? 'Copied' : 'Share Link'}</span>
                </button>
              </div>

              {/* Auto-Saved Recent Sessions (Reload-Safe History) */}
              {recentSessions.length > 0 && (
                <div className="rounded-2xl border border-white/8 bg-[#111014] p-3.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-[#F7F5F2]">
                    <div className="flex items-center gap-2">
                      <Clock className="h-3.5 w-3.5 text-[#FF5C35]" />
                      <span>Recent Sessions</span>
                    </div>
                    <span className="font-mono text-[10px] font-normal text-stone-500">
                      Auto-saved
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-1.5">
                    {recentSessions.map((sess) => (
                      <div
                        key={sess.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#1A1820] px-3 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => onResumeSession(sess)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-[#F7F5F2]">
                            <Play className="h-3 w-3 translate-x-[0.5px] fill-current" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-[#F7F5F2]">
                              {sess.title}
                            </div>
                            <div className="font-mono text-[10px] text-stone-400 tabular-nums">
                              {sess.state.key} {sess.state.mode} · {sess.state.bpm} BPM · {formatRelativeTime(sess.updatedAt)}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRecentSession(sess.id)}
                          className="rounded-lg p-1 text-stone-500 hover:bg-white/10 hover:text-stone-200"
                          aria-label={`Remove ${sess.title} from history`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Save Sketch */}
              <div className="rounded-2xl border border-white/8 bg-[#111014] p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F7F5F2]">
                  <Bookmark className="h-3.5 w-3.5 text-stone-400" />
                  <span>Saved Sketches</span>
                </div>
                <div className="mt-2.5 flex gap-2">
                  <input
                    type="text"
                    value={sketchName}
                    onChange={(e) => setSketchName(e.target.value)}
                    placeholder={state.title}
                    className="flex-1 rounded-xl border border-white/10 bg-[#1A1820] px-3 py-1.5 text-xs text-[#F7F5F2] placeholder:text-stone-500 focus:border-white/30 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onSaveSketch(sketchName || state.title);
                      setSketchName('');
                    }}
                    className="rounded-xl bg-[#F7F5F2] px-3.5 py-1.5 text-xs font-semibold text-[#111014] hover:bg-white"
                  >
                    Save
                  </button>
                </div>

                {sketches.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-white/8 pt-2.5">
                    {sketches.map((sk) => (
                      <div
                        key={sk.id}
                        className="flex items-center justify-between rounded-xl border border-white/8 bg-[#1A1820] px-3 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => onLoadSketch(sk)}
                          className="flex-1 text-left"
                        >
                          <div className="text-xs font-semibold text-[#F7F5F2]">{sk.name}</div>
                          <div className="font-mono text-[10px] text-stone-400">
                            {sk.state.bpm} BPM · {sk.state.key} {sk.state.mode}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSketch(sk.id)}
                          className="rounded-lg p-1 text-stone-500 hover:bg-white/10 hover:text-stone-200"
                          aria-label={`Delete ${sk.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Optional Finish: 30s Radio Master */}
              <div className="rounded-2xl border border-white/10 bg-[#111014] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#F7F5F2]">30s Radio Master</div>
                    <div className="text-[11px] text-stone-400">Render a finished studio take</div>
                  </div>
                  <button
                    type="button"
                    disabled={renderingLyria}
                    onClick={onRenderLyria}
                    className="shrink-0 rounded-xl bg-[#FF5C35] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#ff6d4a] disabled:opacity-50"
                  >
                    {renderingLyria ? 'Rendering…' : 'Render'}
                  </button>
                </div>
                {lyriaClipUrl && (
                  <div className="mt-3 flex flex-col gap-2 border-t border-white/8 pt-2.5">
                    <audio controls src={lyriaClipUrl} className="h-8 w-full" />
                    <a
                      href={lyriaClipUrl}
                      download={`shower-fm-master-${state.id}.mp3`}
                      className="text-center text-[11px] font-medium text-[#FF5C35] hover:underline"
                    >
                      Download MP3
                    </a>
                  </div>
                )}
              </div>
            </Tabs.Panel>

            {/* TAB 4: KEYS & MODELS */}
            <Tabs.Panel value="connect" className="space-y-3.5">
              {/* Zero-Token Free Studio & Interactive Demo Card */}
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#FF5C35]/30 bg-[#FF5C35]/10 p-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F7F5F2]">
                    <Sparkles className="h-3.5 w-3.5 text-[#FF5C35]" />
                    <span>No API Key Needed to Play</span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-stone-300">
                    12 genres, 4 stage views (3D + 2D), offline hum, TheoryLens &amp; WAV/MIDI export run 100% free.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartDemo();
                  }}
                  className="shrink-0 rounded-xl bg-[#FF5C35] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#ff6d4a]"
                >
                  Play Demo
                </button>
              </div>

              {/* Instant BYOK Verification Card */}
              <div className="space-y-3 rounded-2xl border border-white/10 bg-[#111014] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-xs font-semibold text-[#F7F5F2]">
                    <KeyRound className="h-3.5 w-3.5 text-[#FF5C35]" />
                    Bring Your Own Key
                  </span>
                  <span className="rounded-full bg-[#24222C] px-2.5 py-0.5 text-[10px] font-medium text-stone-300">
                    {activeProvider === 'openrouter'
                      ? 'OpenRouter'
                      : activeProvider === 'gemini'
                        ? 'Gemini BYOK'
                        : budget.ownerVerified
                          ? 'Owner'
                          : budget.serverHasGuestKey && !budget.budgetExhausted
                            ? 'Free Preview'
                            : 'Offline'}
                  </span>
                </div>

                {/* Explicit Provider Switcher when both keys are saved */}
                {provider.geminiApiKey && provider.openRouterApiKey && (
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#1A1820] p-1">
                    {(['gemini', 'openrouter'] as const).map((pm) => (
                      <button
                        key={pm}
                        type="button"
                        onClick={() =>
                          onUpdateProvider({
                            mode: pm,
                            fastModel: '',
                            deepModel: '',
                          })
                        }
                        className={cn(
                          'rounded-lg py-1.5 text-[11px] font-semibold transition-colors',
                          provider.mode === pm
                            ? 'bg-[#F7F5F2] text-[#111014]'
                            : 'text-stone-400 hover:text-stone-200'
                        )}
                      >
                        {pm === 'gemini' ? 'Use Gemini' : 'Use OpenRouter'}
                      </button>
                    ))}
                  </div>
                )}

                {(provider.geminiApiKey || provider.openRouterApiKey) && (
                  <div
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs',
                      keyVerifyState === 'valid'
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                        : keyVerifyState === 'invalid'
                          ? 'border-red-500/40 bg-red-500/10 text-red-200'
                          : 'border-white/10 bg-[#1A1820] text-stone-300'
                    )}
                  >
                    <span className="truncate font-medium">
                      {keyVerifyState === 'checking'
                        ? 'Verifying key…'
                        : keyVerifyState === 'valid'
                          ? `✓ ${keyVerifyMessage || 'Connected & ready'}`
                          : keyVerifyState === 'invalid'
                            ? `✕ ${keyVerifyMessage || 'Key rejected'}`
                            : 'Key saved'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateProvider({
                          geminiApiKey: '',
                          openRouterApiKey: '',
                          fastModel: '',
                          deepModel: '',
                          mode: 'guest',
                        })
                      }
                      className="shrink-0 rounded-lg bg-white/10 px-2 py-0.5 text-[11px] text-stone-200 hover:bg-white/20"
                    >
                      Clear
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] text-stone-400">Gemini API Key</label>
                  <input
                    type="password"
                    value={provider.geminiApiKey}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      onUpdateProvider({
                        geminiApiKey: val,
                        fastModel: '',
                        deepModel: '',
                        mode: val
                          ? 'gemini'
                          : provider.openRouterApiKey
                            ? 'openrouter'
                            : 'guest',
                      });
                    }}
                    placeholder="AIza..."
                    className="mt-1 w-full rounded-xl border border-white/10 bg-[#1A1820] px-3 py-2 font-mono text-xs text-[#F7F5F2] placeholder:text-stone-600 focus:border-white/30 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-stone-400">OpenRouter API Key (Optional)</label>
                  <input
                    type="password"
                    value={provider.openRouterApiKey}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      onUpdateProvider({
                        openRouterApiKey: val,
                        fastModel: '',
                        deepModel: '',
                        mode: val
                          ? 'openrouter'
                          : provider.geminiApiKey
                            ? 'gemini'
                            : 'guest',
                      });
                    }}
                    placeholder="sk-or-v1-..."
                    className="mt-1 w-full rounded-xl border border-white/10 bg-[#1A1820] px-3 py-2 font-mono text-xs text-[#F7F5F2] placeholder:text-stone-600 focus:border-white/30 focus:outline-none"
                  />
                </div>
              </div>

              {/* Models per Task & Thinking Budget Control */}
              {(() => {
                const canSelectModels =
                  Boolean(provider.geminiApiKey || provider.openRouterApiKey || budget.ownerVerified) &&
                  availableModels.length > 0;
                const deepMeta = availableModels.find((m) => m.id === provider.deepModel);
                const activeThinking =
                  THINKING_LEVELS.find((t) => t.id === provider.thinkingLevel) || THINKING_LEVELS[0];
                const isGuestCapped =
                  activeProvider === 'guest' &&
                  !budget.ownerVerified &&
                  (provider.thinkingLevel === 'medium' || provider.thinkingLevel === 'high');

                return (
                  <div className="space-y-3 rounded-2xl border border-white/10 bg-[#111014] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-semibold text-[#F7F5F2]">
                        <Brain className="h-3.5 w-3.5 text-[#FF5C35]" />
                        <span>Models &amp; Thinking</span>
                      </span>
                      {lastModelUsed && (
                        <span className="max-w-[165px] truncate rounded-full bg-[#24222C] px-2 py-0.5 font-mono text-[10px] text-stone-300">
                          Last: {lastModelUsed}
                        </span>
                      )}
                    </div>

                    {/* Per-Task Model Assignment */}
                    <div className="space-y-2.5">
                      {/* 1. Compose & Audio */}
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[11px] font-medium text-stone-300">
                            Compose &amp; Audio
                          </label>
                          <span className="font-mono text-[10px] text-stone-500">
                            {deepMeta
                              ? deepMeta.supportsAudio
                                ? 'Voice + Hum + Track'
                                : 'Text + Pitch-Snap Hum'
                              : 'Voice, Hum & Full Tracks'}
                          </span>
                        </div>
                        {canSelectModels ? (
                          <select
                            aria-label="Compose and Audio model"
                            value={provider.deepModel}
                            onChange={(e) => onUpdateProvider({ deepModel: e.target.value })}
                            className="mt-1 w-full rounded-xl border border-white/10 bg-[#1A1820] px-2.5 py-1.5 font-mono text-[11px] text-[#F7F5F2] focus:border-white/30 focus:outline-none"
                          >
                            {availableModels.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.id}
                                {m.supportsAudio ? ' · Audio' : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="mt-1 truncate rounded-xl border border-white/8 bg-[#1A1820]/75 px-3 py-1.5 font-mono text-[11px] text-stone-300">
                            {provider.deepModel ||
                              (activeProvider === 'offline' ? 'Offline Synth Engine' : 'Auto (Discovering…)')}
                          </div>
                        )}
                      </div>

                      {/* 2. Quick Tweaks */}
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[11px] font-medium text-stone-300">
                            Quick Tweaks
                          </label>
                          <span className="font-mono text-[10px] text-stone-500">
                            Fast tempo &amp; groove edits
                          </span>
                        </div>
                        {canSelectModels ? (
                          <select
                            aria-label="Quick Tweaks model"
                            value={provider.fastModel}
                            onChange={(e) => onUpdateProvider({ fastModel: e.target.value })}
                            className="mt-1 w-full rounded-xl border border-white/10 bg-[#1A1820] px-2.5 py-1.5 font-mono text-[11px] text-[#F7F5F2] focus:border-white/30 focus:outline-none"
                          >
                            {availableModels.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.id}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="mt-1 truncate rounded-xl border border-white/8 bg-[#1A1820]/75 px-3 py-1.5 font-mono text-[11px] text-stone-300">
                            {provider.fastModel ||
                              (activeProvider === 'offline' ? 'Offline Instant Chips' : 'Auto (Discovering…)')}
                          </div>
                        )}
                      </div>

                      {/* 3. Sung Vocals (Lyria) */}
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[11px] font-medium text-stone-300">
                            Sung Vocals &amp; Radio Master
                          </label>
                          <span className="font-mono text-[10px] text-stone-500">Lyria Audio</span>
                        </div>
                        {canSelectModels && availableLyriaModels.length > 0 ? (
                          <select
                            aria-label="Sung Vocals Lyria model"
                            value={provider.lyriaModel}
                            onChange={(e) => onUpdateProvider({ lyriaModel: e.target.value })}
                            className="mt-1 w-full rounded-xl border border-white/10 bg-[#1A1820] px-2.5 py-1.5 font-mono text-[11px] text-[#F7F5F2] focus:border-white/30 focus:outline-none"
                          >
                            {availableLyriaModels.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="mt-1 truncate rounded-xl border border-white/8 bg-[#1A1820]/75 px-3 py-1.5 font-mono text-[11px] text-stone-400">
                            {provider.lyriaModel ||
                              (activeProvider === 'openrouter'
                                ? 'Requires Gemini key (optional)'
                                : activeProvider === 'offline'
                                  ? 'Unavailable offline'
                                  : 'Not available on key')}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Thinking Budget Selector */}
                    <div className="border-t border-white/8 pt-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-stone-300">Thinking Budget</span>
                        <span className="font-mono text-[10px] text-[#FF5C35]">
                          {activeThinking.label}
                        </span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                        {THINKING_LEVELS.map((tl) => (
                          <button
                            key={tl.id}
                            type="button"
                            onClick={() => onUpdateProvider({ thinkingLevel: tl.id })}
                            className={cn(
                              'rounded-xl border py-1.5 text-xs font-medium transition-colors',
                              provider.thinkingLevel === tl.id
                                ? 'border-[#FF5C35]/80 bg-[#FF5C35]/20 text-[#F7F5F2]'
                                : 'border-white/8 bg-[#1A1820] text-stone-400 hover:border-white/20 hover:text-stone-200'
                            )}
                          >
                            {tl.label}
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-[11px] leading-snug text-stone-400">
                        {isGuestCapped
                          ? 'Free preview caps thinking at Low — add a BYOK key or unlock Owner Mode for Med/High.'
                          : activeThinking.hint}
                      </p>
                    </div>
                  </div>
                );
              })()}

              <div className="rounded-2xl border border-white/8 bg-[#111014] p-3.5">
                <label className="block text-xs font-semibold text-[#F7F5F2]">Microphone</label>
                <select
                  value={provider.preferredMicId}
                  onChange={(e) => onUpdateProvider({ preferredMicId: e.target.value })}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-[#1A1820] px-2.5 py-2 text-xs text-stone-200 focus:outline-none"
                >
                  <option value="">Auto (Phone Mic)</option>
                  {micDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Discreet Collapsible Owner Passcode Drawer (never hardcoded — configured via server env var) */}
              <div className="rounded-2xl border border-white/8 bg-[#111014] p-3.5">
                <button
                  type="button"
                  onClick={(e) => {
                    const el = e.currentTarget.parentElement;
                    setOwnerOpen((v) => {
                      const next = !v;
                      if (next && el) {
                        window.setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
                      }
                      return next;
                    });
                  }}
                  className="flex w-full items-center justify-between text-left"
                >
                  <span className="flex items-center gap-2 text-xs font-semibold text-stone-300">
                    <Lock className="h-3.5 w-3.5 text-stone-400" />
                    <span>Owner Passcode</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    {budget.ownerVerified && (
                      <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        Active
                      </span>
                    )}
                    <ChevronDown
                      className={cn(
                        'h-3.5 w-3.5 text-stone-500 transition-transform',
                        (ownerOpen || budget.ownerVerified || Boolean(ownerVerifyError)) && 'rotate-180'
                      )}
                    />
                  </span>
                </button>

                {(ownerOpen || budget.ownerVerified || Boolean(ownerVerifyError)) && (
                  <div className="mt-3 space-y-2 border-t border-white/8 pt-3">
                    {budget.ownerVerified ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                        <span className="font-medium">
                          ✓ Owner Mode Active · ${Math.max(0, budget.lifetimeLimitUsd - budget.lifetimeSpentUsd).toFixed(2)} left
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdateProvider({ ownerCode: '' })}
                          className="shrink-0 rounded-lg bg-white/10 px-2 py-0.5 text-[11px] text-stone-100 hover:bg-white/20"
                        >
                          Lock
                        </button>
                      </div>
                    ) : (
                      <form onSubmit={handleOwnerUnlock} className="flex gap-2">
                        <input
                          type="password"
                          value={ownerDraft}
                          onChange={(e) => setOwnerDraft(e.target.value)}
                          placeholder="Enter host passcode"
                          autoComplete="off"
                          className="flex-1 rounded-xl border border-white/10 bg-[#1A1820] px-3 py-1.5 font-mono text-xs text-[#F7F5F2] placeholder:text-stone-600 focus:border-white/30 focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-xl bg-[#F7F5F2] px-3.5 py-1.5 text-xs font-semibold text-[#111014] hover:bg-white"
                        >
                          Unlock
                        </button>
                      </form>
                    )}
                    {ownerVerifyError && !budget.ownerVerified && (
                      <div className="text-[11px] text-red-300">{ownerVerifyError}</div>
                    )}
                    {budget.ownerConfigured === false && !budget.ownerVerified && (
                      <div className="text-[11px] text-stone-500">
                        No host passcode configured on this server yet.
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-white/8 bg-[#111014] p-3.5">
                <div className="text-xs font-semibold text-[#F7F5F2]">Request Unlimited Access</div>
                {accessSent ? (
                  <div className="mt-2 flex items-center gap-2 text-xs text-stone-200">
                    <Check className="h-3.5 w-3.5 text-[#FF5C35]" />
                    <span>Saved — we&apos;ll reach out soon.</span>
                  </div>
                ) : (
                  <form onSubmit={handleRequestSubmit} className="mt-2 flex gap-2">
                    <input
                      type="text"
                      value={accessEmail}
                      onChange={(e) => setAccessEmail(e.target.value)}
                      placeholder="Email or @handle"
                      required
                      className="flex-1 rounded-xl border border-white/10 bg-[#1A1820] px-3 py-1.5 text-xs text-[#F7F5F2] placeholder:text-stone-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-xl bg-[#F7F5F2] px-3.5 py-1.5 text-xs font-semibold text-[#111014] hover:bg-white"
                    >
                      Join
                    </button>
                  </form>
                )}
              </div>
            </Tabs.Panel>
          </div>

          {/* BOTTOM TAB BAR (Thumb zone, consistent height, high-contrast active state) */}
          <Tabs.List className="grid shrink-0 grid-cols-4 gap-1.5 border-t border-white/10 bg-[#111014] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
            {[
              { value: 'mix', label: 'Mix' },
              { value: 'sound', label: 'Sound' },
              { value: 'share', label: 'Save' },
              { value: 'connect', label: 'Keys' },
            ].map((tab) => (
              <Tabs.Tab
                key={tab.value}
                value={tab.value}
                className="rounded-xl py-2.5 text-xs font-medium text-stone-400 transition-all data-[active]:bg-[#F7F5F2] data-[active]:font-semibold data-[active]:text-[#111014] hover:text-stone-200"
              >
                {tab.label}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs.Root>
      </div>
    </div>
  );
}
