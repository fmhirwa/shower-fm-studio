import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Layers, Tv, Volume2, VolumeX } from 'lucide-react';
import { APP_CONFIG } from '@/config/app';
import { StudioAudioEngine } from '@/engine/audioEngine';
import { STARTER_WORLDS } from '@/engine/starterWorlds';
import type { MusicalState, TransportSnapshot, VisualViewId } from '@/engine/types';
import { useGoogleCastReceiver, type CastSyncPayload } from '@/hooks/useGoogleCast';
import { NoteHighway3D, type LiveVoiceState } from '@/visuals/NoteHighway3D';
import { BrandLogo } from './BrandLogo';

const VIEW_CYCLE: VisualViewId[] = ['highway', 'orbital', 'ridge', 'matrix'];

interface TvStageViewProps {
  mode: 'tv' | 'cast';
  initialCode?: string;
}

export function TvStageView({ mode, initialCode = '' }: TvStageViewProps) {
  const [roomCode, setRoomCode] = useState<string>(initialCode.toUpperCase().slice(0, 4));
  const [paired, setPaired] = useState(false);
  const [remotePlaying, setRemotePlaying] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [tvMuted, setTvMuted] = useState(false);
  const [copiedPairUrl, setCopiedPairUrl] = useState(false);
  const [state, setState] = useState<MusicalState>(() => structuredClone(STARTER_WORLDS[1]));
  const [activeLyric, setActiveLyric] = useState('');
  const [dropPulseKey, setDropPulseKey] = useState(0);

  const transportRef = useRef<TransportSnapshot>({
    isPlaying: false,
    step: 0,
    bar: 0,
    beat: 0,
    dbLeft: -60,
    dbRight: -60,
    trackActivity: { drums: 0, bass: 0, chords: 0, lead: 0, arp: 0, vocals: 0 },
    queuedBar: null,
  });
  const [transport, setTransport] = useState<TransportSnapshot>(transportRef.current);
  const liveVoiceRef = useRef<LiveVoiceState>({ active: false, level: 0, midi: null });
  const engineRef = useRef<StudioAudioEngine | null>(null);
  const visualFallbackStartRef = useRef<number>(performance.now());
  const stateRef = useRef<MusicalState>(state);
  stateRef.current = state;
  const remotePlayingRef = useRef<boolean>(remotePlaying);
  remotePlayingRef.current = remotePlaying;

  if (!engineRef.current) {
    engineRef.current = new StudioAudioEngine(state);
  }

  useEffect(() => {
    const engine = engineRef.current!;
    const unsub = engine.subscribe((snap) => {
      transportRef.current = snap;
      setTransport(snap);
    });
    return () => {
      unsub();
      engine.pause();
    };
  }, []);

  // Visual step clock: uses real Web Audio clock when TV audio is playing,
  // or a smooth BPM-locked fallback clock when running in silent visual-only projection!
  const getVisualStepFloat = useCallback(() => {
    const engine = engineRef.current;
    if (engine?.getIsPlaying()) {
      const s = engine.getVisualStepFloat();
      if (Number.isFinite(s) && s > 0) return s;
    }
    if (!remotePlayingRef.current) return 0;
    const elapsedSec = (performance.now() - visualFallbackStartRef.current) / 1000;
    const stepsPerSec = (stateRef.current.bpm / 60) * 4;
    const stepFloat = (elapsedSec * stepsPerSec) % 64;
    transportRef.current = {
      ...transportRef.current,
      isPlaying: true,
      step: Math.floor(stepFloat),
      bar: Math.floor(stepFloat / 16) % 4,
      beat: Math.floor((stepFloat % 16) / 4),
    };
    return stepFloat;
  }, []);

  const unlockTvAudio = useCallback(async () => {
    try {
      const engine = engineRef.current!;
      await engine.ensureContext();
      setAudioUnlocked(true);
      setTvMuted(false);
      engine.setMasterMuted(false);
      if (remotePlayingRef.current && !engine.getIsPlaying()) {
        await engine.play();
      }
    } catch {
      // Ignore autoplay blocks
    }
  }, []);

  const applyIncomingSync = useCallback(async (payload: CastSyncPayload) => {
    if (!payload?.state) return;
    const next = structuredClone(payload.state);
    setPaired(true);
    setState(next);
    setActiveLyric(payload.activeLyric || '');
    setRemotePlaying(Boolean(payload.isPlaying));
    if (typeof payload.dropPulseKey === 'number') {
      setDropPulseKey((k) => Math.max(k + 1, payload.dropPulseKey!));
    } else {
      setDropPulseKey((k) => k + 1);
    }

    const engine = engineRef.current!;
    engine.setStateImmediate(next);
    if (payload.isPlaying) {
      try {
        await engine.play();
        setAudioUnlocked(true);
      } catch {
        // Autoplay policy blocked audio before TV user interaction — visual fallback clock keeps 3D synced!
        visualFallbackStartRef.current = performance.now();
      }
    } else {
      engine.pause();
    }
  }, []);

  // Google Cast Custom Web Receiver listener (active only on /cast or ?cast=1)
  useGoogleCastReceiver(mode === 'cast', (payload) => {
    void applyIncomingSync(payload);
  });

  // Universal 4-Letter TV Pair SSE room connection (active on /tv or ?tv=1)
  useEffect(() => {
    if (mode !== 'tv') return;
    let cancelled = false;
    let es: EventSource | null = null;

    const connectRoom = async () => {
      try {
        const res = await fetch('/api/tv/room', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: initialCode }),
        });
        const data = (await res.json()) as { code?: string };
        if (cancelled || !data.code) return;
        const code = data.code;
        setRoomCode(code);

        // Keep code in URL so refreshing the TV keeps the same room code!
        try {
          const url = new URL(window.location.href);
          url.searchParams.set('code', code);
          window.history.replaceState({}, '', url.toString());
        } catch {
          // Ignore
        }

        es = new EventSource(`/api/tv/stream?code=${encodeURIComponent(code)}`);
        es.addEventListener('sync', (ev) => {
          try {
            const parsed = JSON.parse((ev as MessageEvent).data) as CastSyncPayload;
            void applyIncomingSync(parsed);
          } catch {
            // Ignore malformed sync frame
          }
        });
        es.addEventListener('unpair', () => {
          setPaired(false);
          setRemotePlaying(false);
          setActiveLyric('');
          engineRef.current?.pause();
        });
      } catch {
        // Retry cleanly after 2s if server temporarily unreachable
        if (!cancelled) window.setTimeout(() => void connectRoom(), 2000);
      }
    };

    void connectRoom();
    return () => {
      cancelled = true;
      es?.close();
    };
  }, [mode, initialCode, applyIncomingSync]);

  const handleToggleTvMute = () => {
    if (!audioUnlocked) {
      void unlockTvAudio();
      return;
    }
    const nextMuted = !tvMuted;
    setTvMuted(nextMuted);
    engineRef.current?.setMasterMuted(nextMuted);
  };

  const handleLocalViewCycle = () => {
    setState((prev) => {
      const nextView = VIEW_CYCLE[(VIEW_CYCLE.indexOf(prev.view) + 1) % VIEW_CYCLE.length];
      return { ...prev, view: nextView };
    });
  };

  const pairLink =
    typeof window !== 'undefined' && roomCode
      ? `${window.location.origin}/?pair=${roomCode}`
      : '';

  const handleCopyPairUrl = async () => {
    if (!pairLink) return;
    try {
      await navigator.clipboard.writeText(pairLink);
      setCopiedPairUrl(true);
      window.setTimeout(() => setCopiedPairUrl(false), 2000);
    } catch {
      // Ignore
    }
  };

  // Keep top-right bar/chord pill ticking cleanly even when TV runs in silent visual-only mode
  useEffect(() => {
    if (!paired || !remotePlaying) return;
    const id = window.setInterval(() => {
      const barNow = transportRef.current.bar;
      setTransport((prev) => (prev.bar === barNow ? prev : { ...transportRef.current }));
    }, 180);
    return () => window.clearInterval(id);
  }, [paired, remotePlaying]);

  const activeChord = state.chords[transport.bar] || state.key;

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#111014] text-[#F7F5F2]">
      <NoteHighway3D
        state={state}
        isActiveStage={paired}
        activeLyric={activeLyric}
        isThinking={false}
        getVisualStepFloat={getVisualStepFloat}
        transportRef={transportRef}
        liveVoiceRef={liveVoiceRef}
        dropPulseKey={dropPulseKey}
      />

      {/* Minimal Top Projection HUD */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between p-5 sm:p-7">
        <div className="flex items-center gap-2.5">
          <BrandLogo className="h-6 w-6" />
          <span className="text-sm font-bold tracking-tight text-[#F7F5F2] sm:text-base">
            {APP_CONFIG.name}
          </span>
          <span className="rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-stone-300 backdrop-blur-xl">
            {mode === 'cast' ? 'Cast Receiver' : 'TV Display'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {paired && (
            <div className="rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 font-mono text-xs text-stone-100 tabular-nums backdrop-blur-xl">
              0{transport.bar + 1}/04 · {activeChord} · {state.bpm} BPM
              {roomCode ? ` · ${roomCode}` : ''}
            </div>
          )}
        </div>
      </div>

      {/* Waiting-to-Pair Projection Card (fades completely away once phone pairs!) */}
      {!paired && (
        <div className="relative z-30 flex h-full w-full items-center justify-center px-5">
          <div className="w-full max-w-md rounded-3xl border border-white/15 bg-[#14121A]/80 p-7 text-center shadow-2xl backdrop-blur-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[#FF5C35]/40 bg-[#FF5C35]/15 text-[#FF5C35]">
              <Tv className="h-6 w-6" />
            </div>

            {mode === 'tv' ? (
              <>
                <h1 className="mt-4 text-xl font-bold tracking-tight text-[#F7F5F2]">
                  Pair Your Phone
                </h1>
                <p className="mt-1.5 text-xs leading-relaxed text-stone-300">
                  Open <span className="font-semibold text-[#F7F5F2]">Shower FM</span> on your phone, tap{' '}
                  <span className="whitespace-nowrap font-semibold text-[#F7F5F2]">Studio → Sound → Pair TV</span>, and enter:
                </p>

                <div
                  data-testid="tv-pair-code"
                  className="mt-5 rounded-2xl border border-white/15 bg-[#0D0C10] py-4 font-mono text-4xl font-bold tracking-[0.38em] text-[#F7F5F2] pl-[0.38em] shadow-inner"
                >
                  {roomCode || '····'}
                </div>

                <div className="mt-4 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleTvMute}
                    className="flex items-center gap-1.5 rounded-xl bg-[#FF5C35] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#ff6d4a]"
                  >
                    <Volume2 className="h-4 w-4" />
                    <span>{audioUnlocked && !tvMuted ? 'TV Speakers Ready' : 'Enable TV Speakers'}</span>
                  </button>
                  {pairLink && (
                    <button
                      type="button"
                      onClick={() => void handleCopyPairUrl()}
                      className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.08] px-3.5 py-2.5 text-xs font-medium text-stone-200 hover:bg-white/[0.14]"
                    >
                      {copiedPairUrl ? <Check className="h-3.5 w-3.5 text-[#FF5C35]" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedPairUrl ? 'Copied' : 'Copy Link'}</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <h1 className="mt-4 text-xl font-bold tracking-tight text-[#F7F5F2]">
                  Ready for Google Cast
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-stone-300">
                  Cast Receiver standing by on{' '}
                  <code className="whitespace-nowrap rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-[#FFD166]">
                    urn:x-cast:fm.shower.studio
                  </code>
                  . Connect from Shower FM on Chrome to project live 3D audio &amp; visuals.
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {/* Subtle Bottom-Right Controls once Paired */}
      {paired && (
        <div className="fixed bottom-5 right-5 z-30 flex items-center gap-2">
          <button
            type="button"
            onClick={handleLocalViewCycle}
            className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3 py-1.5 text-xs font-medium text-stone-200 backdrop-blur-xl transition-colors hover:bg-white/15"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>View</span>
          </button>
          <button
            type="button"
            onClick={handleToggleTvMute}
            className="flex items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3 py-1.5 text-xs font-medium text-stone-200 backdrop-blur-xl transition-colors hover:bg-white/15"
          >
            {audioUnlocked && !tvMuted ? (
              <>
                <Volume2 className="h-3.5 w-3.5 text-[#FF5C35]" />
                <span>TV Audio On</span>
              </>
            ) : (
              <>
                <VolumeX className="h-3.5 w-3.5 text-stone-400" />
                <span>Tap for TV Audio</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
