import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Clock,
  Layers,
  Mic,
  Pause,
  Play,
  Sliders,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { APP_CONFIG } from '@/config/app';
import { StudioAudioEngine } from '@/engine/audioEngine';
import {
  deleteRecentSession,
  deleteSketchFromLibrary,
  decodeShareLink,
  encodeShareLink,
  exportMidiBlob,
  hasMusicalContent,
  loadRecentSessions,
  loadSavedSketches,
  renderStereoWavBlob,
  saveSketchToLibrary,
  triggerFileDownload,
  upsertRecentSession,
} from '@/engine/exportEngine';
import { analyzeHumToMusic, OnDemandMicRecorder } from '@/engine/humPipeline';
import {
  applyLocalRemix,
  createBlankState,
  getSmartOfflineChips,
  reharmonizeStateToMode,
  setKeyDirect,
  STARTER_WORLDS,
} from '@/engine/starterWorlds';
import type {
  GuestBudgetInfo,
  ModelOption,
  MusicalState,
  ProviderConfig,
  RecentSession,
  SavedSketch,
  SuggestionChip,
  ThinkingLevel,
  TimedLyric,
  TransportSnapshot,
  VisualViewId,
} from '@/engine/types';
import { useGoogleCastSender } from '@/hooks/useGoogleCast';
import { useWakeLockAndMedia } from '@/hooks/useWakeLockAndMedia';
import { NoteHighway3D, type LiveVoiceState } from '@/visuals/NoteHighway3D';
import { BrandLogo } from '@/components/BrandLogo';
import { StudioSheet } from '@/components/StudioSheet';
import { TheoryLens } from '@/components/TheoryLens';
import { TvStageView } from '@/components/TvStageView';
import { VoiceDock } from '@/components/VoiceDock';
import { cn } from '@/lib/utils';

const PROVIDER_STORAGE_KEY = `${APP_CONFIG.storageKeyPrefix}_provider_v22`;

const DEFAULT_BUDGET: GuestBudgetInfo = {
  serverHasGuestKey: false,
  lifetimeLimitUsd: 1,
  lifetimeSpentUsd: 0,
  userLimitUsd: 0.05,
  userSpentUsd: 0,
  userRemainingUsd: 0.05,
  budgetExhausted: false,
  ownerConfigured: false,
  ownerVerified: false,
};

const VIEW_CYCLE: VisualViewId[] = ['highway', 'orbital', 'ridge', 'matrix'];
const VIEW_LABEL: Record<VisualViewId, string> = {
  highway: 'Tunnel',
  orbital: 'Orbit',
  ridge: 'Prism',
  matrix: 'Grid',
};

function loadInitialProvider(): ProviderConfig {
  try {
    const raw = localStorage.getItem(PROVIDER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ProviderConfig>;
      const savedMode =
        parsed.mode === 'openrouter' && parsed.openRouterApiKey
          ? 'openrouter'
          : parsed.mode === 'gemini' && parsed.geminiApiKey
            ? 'gemini'
            : parsed.geminiApiKey
              ? 'gemini'
              : parsed.openRouterApiKey
                ? 'openrouter'
                : 'guest';
      const tl = parsed.thinkingLevel;
      const thinkingLevel: ThinkingLevel =
        tl === 'low' || tl === 'medium' || tl === 'high' || tl === 'off' ? tl : 'off';
      return {
        mode: savedMode,
        geminiApiKey: parsed.geminiApiKey || '',
        openRouterApiKey: parsed.openRouterApiKey || '',
        ownerCode: parsed.ownerCode || '',
        fastModel: parsed.fastModel || '',
        deepModel: parsed.deepModel || '',
        lyriaModel: parsed.lyriaModel || '',
        thinkingLevel,
        preferredMicId: parsed.preferredMicId || '',
        guestBudget: DEFAULT_BUDGET,
      };
    }
  } catch {
    // Ignore storage error
  }
  return {
    mode: 'guest',
    geminiApiKey: '',
    openRouterApiKey: '',
    ownerCode: '',
    fastModel: '',
    deepModel: '',
    lyriaModel: '',
    thinkingLevel: 'off',
    preferredMicId: '',
    guestBudget: DEFAULT_BUDGET,
  };
}

function shortMode(mode: string): string {
  const map: Record<string, string> = {
    dorian: 'dor',
    minor: 'min',
    major: 'maj',
    lydian: 'lyd',
    mixolydian: 'mix',
    phrygian: 'phr',
  };
  return map[mode.toLowerCase()] || mode.slice(0, 3);
}

async function readJsonSafe<T>(res: Response): Promise<T & { error?: string }> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T & { error?: string };
  } catch {
    return { error: res.ok ? 'Invalid response from server' : `Request failed (${res.status})` } as T & {
      error?: string;
    };
  }
}

/**
 * Stage-aware guiding chips so users naturally compose element-by-element (both AI & Zero-Token Offline).
 */
function getGuidingChips(state: MusicalState, canCallAI: boolean): SuggestionChip[] {
  if (!canCallAI) return getSmartOfflineChips(state);
  const hasDrums = Object.keys(state.drums).length > 0;
  const hasChords = state.tracks.chords.notes.length > 0;
  const hasBass = state.tracks.bass.notes.length > 0;

  if (!hasDrums && !hasChords && !hasBass) {
    return [
      { id: 'g-chords', label: 'Warm chords', prompt: 'Add ONLY warm Wurlitzer electric piano chords in D Dorian at 104 BPM' },
      { id: 'g-drums', label: 'Drum groove', prompt: 'Add ONLY a warm dusty drum groove at 104 BPM' },
      { id: 'g-full', label: 'Full lo-fi vibe', prompt: 'Build a full warm neo-soul lo-fi groove at 90 BPM with drums, bass, and Rhodes chords' },
    ];
  }
  if (hasChords && !hasDrums && !hasBass) {
    return [
      { id: 'g-add-drums', label: 'Add drums', prompt: 'Layer ONLY a warm studio drum pocket that fits these chords' },
      { id: 'g-add-bass', label: 'Add bassline', prompt: 'Layer ONLY a warm finger bassline following these chords' },
      { id: 'g-add-vox', label: 'Add lyrics', prompt: 'Add 4 short poetic lyric lines and a gentle vocal melody over these chords' },
    ];
  }
  return state.suggestions.slice(0, 3);
}

function createSessionId(): string {
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function App() {
  if (typeof window !== 'undefined') {
    const pathname = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    const params = new URLSearchParams(window.location.search);
    if (pathname === '/tv' || params.get('tv') === '1') {
      return <TvStageView mode="tv" initialCode={params.get('code') || ''} />;
    }
    if (pathname === '/cast' || params.get('cast') === '1') {
      return <TvStageView mode="cast" />;
    }
  }
  return <StudioApp />;
}

function StudioApp() {
  const searchParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const isProjectorMode = searchParams?.get('projector') === '1';
  const initialPairParam = (searchParams?.get('pair') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  const requestedView = searchParams?.get('view') as VisualViewId | null;
  const initialView: VisualViewId | null =
    requestedView === 'highway' ||
    requestedView === 'orbital' ||
    requestedView === 'ridge' ||
    requestedView === 'matrix'
      ? requestedView
      : null;

  const [initialShared] = useState<MusicalState | null>(() =>
    typeof window !== 'undefined' ? decodeShareLink(window.location.hash) : null
  );
  const [recentSessions, setRecentSessions] = useState<RecentSession[]>(() => loadRecentSessions());

  const [state, setState] = useState<MusicalState>(() => {
    const base =
      initialShared ??
      (recentSessions[0] ? structuredClone(recentSessions[0].state) : structuredClone(STARTER_WORLDS[1]));
    if (initialView) base.view = initialView;
    return base;
  });
  const [hasStarted, setHasStarted] = useState<boolean>(isProjectorMode);
  const [history, setHistory] = useState<MusicalState[]>([]);
  const [dropPulseKey, setDropPulseKey] = useState(0);
  const [demoStep, setDemoStep] = useState<number | null>(null);
  const demoTimersRef = useRef<number[]>([]);
  const activeSessionIdRef = useRef<string>(
    !initialShared && recentSessions[0] ? recentSessions[0].id : createSessionId()
  );
  const latestStateRef = useRef<MusicalState>(state);
  latestStateRef.current = state;
  const hasStartedRef = useRef<boolean>(hasStarted);
  hasStartedRef.current = hasStarted;

  // Overlays
  const [theoryOpen, setTheoryOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<string>('mix');
  const [showAllGenres, setShowAllGenres] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [pauseFlash, setPauseFlash] = useState<'play' | 'pause' | null>(null);
  const [outcomeBanner, setOutcomeBanner] = useState<string | null>(null);
  const [audioInterrupted, setAudioInterrupted] = useState(false);

  // TV Pair Remote & Google Cast State
  const [tvPairCode, setTvPairCode] = useState('');
  const [tvPairError, setTvPairError] = useState('');
  const [tvPairBusy, setTvPairBusy] = useState(false);
  const [phoneMuted, setPhoneMuted] = useState(false);
  const [castAppId, setCastAppId] = useState('');
  const cast = useGoogleCastSender(castAppId);

  // Single Unified Hold-to-Record Mic State
  const [isRecording, setIsRecording] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [liveNotes, setLiveNotes] = useState<string[]>([]);
  const [hasUsedMicOnce, setHasUsedMicOnce] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [dragFilterLabel, setDragFilterLabel] = useState<string | null>(null);

  // Real-time 3D voice ref & touch gesture tracking
  const liveVoiceRef = useRef<LiveVoiceState>({ active: false, level: 0, midi: null });
  const stageTouchRef = useRef<{ startY: number; startCutoff: number; dragged: boolean } | null>(null);
  const landingHoldStartRef = useRef<number>(0);
  const landingHoldingRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Sketches, Export & Lyria Studio Clips
  const [sketches, setSketches] = useState<SavedSketch[]>(() => loadSavedSketches());
  const [exportingWav, setExportingWav] = useState(false);
  const [lyriaClipUrl, setLyriaClipUrl] = useState<string | null>(null);
  const [renderingLyria, setRenderingLyria] = useState(false);
  const [timedLyrics, setTimedLyrics] = useState<TimedLyric[]>([]);

  // AI Provider, Owner Passcode, Discovered Models & Instant Key Verification
  const [provider, setProvider] = useState<ProviderConfig>(() => loadInitialProvider());
  const [availableModels, setAvailableModels] = useState<ModelOption[]>([]);
  const [availableLyriaModels, setAvailableLyriaModels] = useState<string[]>([]);
  const [activeProvider, setActiveProvider] = useState<'gemini' | 'openrouter' | 'guest' | 'offline'>('offline');
  const [lastModelUsed, setLastModelUsed] = useState('');
  const [keyVerifyState, setKeyVerifyState] = useState<'idle' | 'checking' | 'valid' | 'invalid'>('idle');
  const [keyVerifyMessage, setKeyVerifyMessage] = useState('');
  const [ownerVerifyError, setOwnerVerifyError] = useState('');

  // Transport telemetry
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

  const engineRef = useRef<StudioAudioEngine | null>(null);
  const recorderRef = useRef<OnDemandMicRecorder | null>(null);
  const outcomeTimerRef = useRef<number | null>(null);

  const showOutcome = useCallback((message: string) => {
    setOutcomeBanner(message);
    if (outcomeTimerRef.current) window.clearTimeout(outcomeTimerRef.current);
    outcomeTimerRef.current = window.setTimeout(() => setOutcomeBanner(null), 3800);
  }, []);

  const stopDemo = useCallback(() => {
    demoTimersRef.current.forEach((id) => window.clearTimeout(id));
    demoTimersRef.current = [];
    setDemoStep(null);
  }, []);

  if (!engineRef.current) {
    engineRef.current = new StudioAudioEngine(state);
  }
  if (!recorderRef.current) {
    recorderRef.current = new OnDemandMicRecorder();
  }

  const getVisualStepFloat = useCallback(() => {
    return engineRef.current?.getVisualStepFloat() ?? 0;
  }, []);

  // Auto-persist active session so reloading never permanently loses work
  useEffect(() => {
    if (!hasStarted || !hasMusicalContent(state)) return;
    const timer = window.setTimeout(() => {
      setRecentSessions(upsertRecentSession(activeSessionIdRef.current, state));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [hasStarted, state]);

  useEffect(() => {
    const engine = engineRef.current!;
    engine.setCallbacks({
      onStateApplied: (applied) => {
        setState(applied);
        setDropPulseKey((k) => k + 1);
        if (applied.lastOutcome) showOutcome(applied.lastOutcome);
      },
      onInterrupted: (interrupted) => setAudioInterrupted(interrupted),
    });

    const unsub = engine.subscribe((snap) => {
      transportRef.current = snap;
      setTransport(snap);
    });

    return () => {
      unsub();
      stopDemo();
      engine.pause();
    };
  }, [showOutcome, stopDemo]);

  // Cleanly recover from screen lock / app switch / tab backgrounding + flush session state
  useEffect(() => {
    const flushSessionNow = () => {
      if (hasStartedRef.current && hasMusicalContent(latestStateRef.current)) {
        upsertRecentSession(activeSessionIdRef.current, latestStateRef.current);
      }
    };

    const cleanupActiveInteractions = () => {
      stageTouchRef.current = null;
      landingHoldingRef.current = false;
      setDragFilterLabel(null);
      if (liveVoiceRef.current.active) {
        liveVoiceRef.current = { active: false, level: 0, midi: null };
        setIsRecording(false);
        setMicLevel(0);
        setLiveNotes([]);
        engineRef.current?.setMicDucking(false);
        void recorderRef.current?.stop();
      }
    };

    const onVisibility = () => {
      if (document.hidden) {
        flushSessionNow();
        cleanupActiveInteractions();
        engineRef.current?.suspendForBackground();
      } else {
        void engineRef.current?.resumeFromBackground();
      }
    };

    const onPageHide = () => {
      flushSessionNow();
      cleanupActiveInteractions();
      engineRef.current?.suspendForBackground();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  // Verify models, pasted BYOK keys & optional Owner Passcode live
  const refreshModels = useCallback(async () => {
    const hasUserKey = Boolean(provider.geminiApiKey || provider.openRouterApiKey);
    const hasOwnerCode = Boolean(provider.ownerCode);
    if (hasUserKey) setKeyVerifyState('checking');
    if (!hasOwnerCode) setOwnerVerifyError('');
    try {
      const headers: Record<string, string> = {};
      if (provider.geminiApiKey) headers['x-gemini-key'] = provider.geminiApiKey;
      if (provider.openRouterApiKey) headers['x-openrouter-key'] = provider.openRouterApiKey;
      if (provider.ownerCode) headers['x-owner-code'] = provider.ownerCode;
      if (provider.mode === 'openrouter' || provider.mode === 'gemini') {
        headers['x-ai-provider'] = provider.mode;
      }
      const res = await fetch('/api/models', { headers });
      const data = await readJsonSafe<{
        models?: string[];
        modelOptions?: ModelOption[];
        lyriaModels?: string[];
        defaultFast?: string;
        defaultDeep?: string;
        defaultLyriaClip?: string;
        keyValid?: boolean;
        activeProvider?: 'gemini' | 'openrouter' | 'guest' | 'offline';
        openRouterKeyInfo?: {
          label?: string;
          limitRemaining?: number | null;
          isFreeTier?: boolean;
        } | null;
        warning?: string;
        castAppId?: string;
        guestBudget?: GuestBudgetInfo;
      }>(res);
      if (typeof data.castAppId === 'string') {
        setCastAppId(data.castAppId);
      }
      if (data.activeProvider) {
        setActiveProvider(data.activeProvider);
      }
      const discoveredOpts: ModelOption[] =
        Array.isArray(data.modelOptions) && data.modelOptions.length > 0
          ? data.modelOptions
          : (data.models || []).map((id) => ({ id, name: id }));
      setAvailableModels(discoveredOpts);
      setAvailableLyriaModels(Array.isArray(data.lyriaModels) ? data.lyriaModels : []);

      const isOpenRouterActive = data.activeProvider === 'openrouter';
      const modelFitsProvider = (m: string) => {
        if (!m) return false;
        return isOpenRouterActive ? m.includes('/') : !m.includes('/');
      };

      setProvider((prev) => ({
        ...prev,
        fastModel:
          prev.fastModel && modelFitsProvider(prev.fastModel)
            ? prev.fastModel
            : data.defaultFast || '',
        deepModel:
          prev.deepModel && modelFitsProvider(prev.deepModel)
            ? prev.deepModel
            : data.defaultDeep || '',
        lyriaModel:
          prev.lyriaModel && (!data.lyriaModels?.length || data.lyriaModels.includes(prev.lyriaModel))
            ? prev.lyriaModel
            : data.defaultLyriaClip || '',
        guestBudget: data.guestBudget || prev.guestBudget,
      }));

      if (!res.ok) {
        if (hasOwnerCode) setOwnerVerifyError(data.warning || data.error || 'Passcode check failed');
        if (hasUserKey) {
          setKeyVerifyState('invalid');
          setKeyVerifyMessage(data.warning || 'Could not verify key');
        }
        return;
      }
      if (hasOwnerCode) {
        if (data.guestBudget?.ownerVerified) {
          setOwnerVerifyError('');
        } else {
          setOwnerVerifyError(data.warning || 'Invalid owner passcode');
        }
      }
      if (hasUserKey) {
        if (data.keyValid) {
          setKeyVerifyState('valid');
          if (isOpenRouterActive) {
            const rem = data.openRouterKeyInfo?.limitRemaining;
            const detail =
              typeof rem === 'number'
                ? `$${rem.toFixed(2)} left`
                : data.openRouterKeyInfo?.isFreeTier
                  ? 'Free tier'
                  : `${discoveredOpts.length} models`;
            setKeyVerifyMessage(`OpenRouter connected · ${detail}`);
          } else {
            setKeyVerifyMessage(`Gemini connected · ${data.defaultDeep || data.models?.[0] || 'Ready'}`);
          }
        } else {
          setKeyVerifyState('invalid');
          setKeyVerifyMessage(data.warning || 'Key rejected — check and retry');
        }
      } else {
        setKeyVerifyState('idle');
        setKeyVerifyMessage('');
      }
    } catch {
      if (hasUserKey) {
        setKeyVerifyState('invalid');
        setKeyVerifyMessage('Network error verifying key');
      }
    }
  }, [provider.geminiApiKey, provider.openRouterApiKey, provider.ownerCode, provider.mode]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshModels();
    }, 320);
    return () => window.clearTimeout(timer);
  }, [refreshModels]);

  const handleUpdateProvider = useCallback((patch: Partial<ProviderConfig>) => {
    setProvider((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(
          PROVIDER_STORAGE_KEY,
          JSON.stringify({
            mode: next.mode,
            geminiApiKey: next.geminiApiKey,
            openRouterApiKey: next.openRouterApiKey,
            ownerCode: next.ownerCode,
            fastModel: next.fastModel,
            deepModel: next.deepModel,
            lyriaModel: next.lyriaModel,
            thinkingLevel: next.thinkingLevel,
            preferredMicId: next.preferredMicId,
          })
        );
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const commitState = useCallback(
    (next: MusicalState, queued = false, recordUndo = true) => {
      if (recordUndo) {
        setHistory((h) => [...h.slice(-14), state]);
      }
      if (queued && engineRef.current?.getIsPlaying()) {
        engineRef.current.queueStateChange(next);
        showOutcome(`Queued · Dropping on Bar ${((transportRef.current.bar + 1) % 4) + 1}`);
      } else {
        setState(next);
        engineRef.current?.setStateImmediate(next);
        setDropPulseKey((k) => k + 1);
        if (next.lastOutcome) showOutcome(next.lastOutcome);
      }
    },
    [state, showOutcome]
  );

  const handleUpdateState = useCallback(
    (updater: (prev: MusicalState) => MusicalState) => {
      setState((prev) => {
        const next = updater(prev);
        engineRef.current?.setStateImmediate(next);
        if (next.lastOutcome && next.lastOutcome !== prev.lastOutcome) {
          showOutcome(next.lastOutcome);
        }
        return next;
      });
    },
    [showOutcome]
  );

  const pushedStageHistoryRef = useRef(false);

  const returnToHomeInternal = useCallback(() => {
    stopDemo();
    if (hasMusicalContent(latestStateRef.current)) {
      setRecentSessions(upsertRecentSession(activeSessionIdRef.current, latestStateRef.current));
    }
    engineRef.current?.pause();
    setSheetOpen(false);
    setTheoryOpen(false);
    setUserPaused(false);
    setHasStarted(false);
    pushedStageHistoryRef.current = false;
  }, [stopDemo]);

  const enterStageHistory = useCallback(() => {
    setHasStarted(true);
    if (!pushedStageHistoryRef.current && typeof window !== 'undefined') {
      try {
        window.history.pushState({ showerView: 'stage' }, '');
        pushedStageHistoryRef.current = true;
      } catch {
        // Ignore history restrictions
      }
    }
  }, []);

  // Browser / Android Back button cleanly returns to Home instead of leaving the app
  useEffect(() => {
    const onPopState = () => {
      if (hasStarted) {
        returnToHomeInternal();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [hasStarted, returnToHomeInternal]);

  const handleStartFromScratch = useCallback(async () => {
    stopDemo();
    const blank = createBlankState();
    activeSessionIdRef.current = createSessionId();
    engineRef.current?.clearLyriaStage();
    engineRef.current?.resetTransportPosition();
    setTimedLyrics([]);
    setLyriaClipUrl(null);
    setState(blank);
    engineRef.current?.setStateImmediate(blank);
    await engineRef.current?.ensureContext();
    enterStageHistory();
    setUserPaused(false);
    setTheoryOpen(false);
  }, [enterStageHistory, stopDemo]);

  const handleStartWorld = useCallback(
    async (world: MusicalState) => {
      stopDemo();
      const clone = structuredClone(world);
      clone.lastOutcome = `${clone.title} · ${clone.bpm} BPM`;
      activeSessionIdRef.current = createSessionId();
      engineRef.current?.clearLyriaStage();
      engineRef.current?.resetTransportPosition();
      setTimedLyrics([]);
      setLyriaClipUrl(null);
      setState(clone);
      engineRef.current?.setStateImmediate(clone);
      setRecentSessions(upsertRecentSession(activeSessionIdRef.current, clone));
      enterStageHistory();
      setUserPaused(false);
      await engineRef.current?.play();
      setDropPulseKey((k) => k + 1);
      showOutcome(clone.lastOutcome);
    },
    [enterStageHistory, showOutcome, stopDemo]
  );

  // Zero-Token Mobile-First Interactive Demo: 4 timed stages showcasing live layering + all 3 projection 3D views ($0.00 cost!)
  const handleStartDemo = useCallback(async () => {
    stopDemo();
    const baseHouse = STARTER_WORLDS.find((w) => w.id === 'genre-house') ?? STARTER_WORLDS[1];
    const stage1 = structuredClone(baseHouse);
    stage1.title = 'Shower FM Demo';
    stage1.view = 'highway';
    stage1.energy = 'groove';
    stage1.filterCutoff = 0.78;
    stage1.tracks.bass.enabled = false;
    stage1.tracks.lead.enabled = false;
    stage1.tracks.arp.enabled = false;
    stage1.lastOutcome = 'Demo 1/4 · Drums & Keys in 360° Tunnel';

    activeSessionIdRef.current = createSessionId();
    engineRef.current?.clearLyriaStage();
    engineRef.current?.resetTransportPosition();
    setTimedLyrics([]);
    setLyriaClipUrl(null);
    setState(stage1);
    engineRef.current?.setStateImmediate(stage1);
    setSheetOpen(false);
    setTheoryOpen(false);
    enterStageHistory();
    setUserPaused(false);
    setDemoStep(1);
    await engineRef.current?.play();
    setDropPulseKey((k) => k + 1);
    showOutcome(stage1.lastOutcome);

    // 4 bars at 120 BPM = 8.0s; keep mobile demo snappy (~4.2s per stage = 16.8s total arc)
    const t2 = window.setTimeout(() => {
      const next2 = applyLocalRemix(latestStateRef.current, 'add_bass');
      next2.filterCutoff = 0.86;
      next2.lastOutcome = 'Demo 2/4 · Octave bass hits the floor';
      setDemoStep(2);
      setState(next2);
      engineRef.current?.setStateImmediate(next2);
      setDropPulseKey((k) => k + 1);
      showOutcome(next2.lastOutcome);
    }, 4000);

    const t3 = window.setTimeout(() => {
      const next3 = applyLocalRemix(latestStateRef.current, 'add_melody');
      next3.view = 'orbital';
      next3.lastOutcome = 'Demo 3/4 · Melody + 16-Step Orbit Clock';
      setDemoStep(3);
      setState(next3);
      engineRef.current?.setStateImmediate(next3);
      setDropPulseKey((k) => k + 1);
      showOutcome(next3.lastOutcome);
    }, 8000);

    const t4 = window.setTimeout(() => {
      const next4 = applyLocalRemix(latestStateRef.current, 'energy_drop');
      next4.view = 'ridge';
      next4.lastOutcome = 'Demo 4/4 · Full Drop + Prism Pitch Towers';
      setDemoStep(4);
      setState(next4);
      engineRef.current?.setStateImmediate(next4);
      setDropPulseKey((k) => k + 1);
      showOutcome(next4.lastOutcome);
    }, 12000);

    const tEnd = window.setTimeout(() => {
      const finalState = structuredClone(latestStateRef.current);
      finalState.view = 'highway';
      finalState.lastOutcome = 'Your turn · Tap any chip, view, or hold Mic';
      setDemoStep(null);
      setState(finalState);
      engineRef.current?.setStateImmediate(finalState);
      showOutcome(finalState.lastOutcome);
    }, 16500);

    demoTimersRef.current = [t2, t3, t4, tEnd];
  }, [enterStageHistory, showOutcome, stopDemo]);

  const handleCycleView = useCallback(() => {
    stopDemo();
    handleUpdateState((prev) => {
      const nextView = VIEW_CYCLE[(VIEW_CYCLE.indexOf(prev.view) + 1) % VIEW_CYCLE.length];
      return {
        ...prev,
        view: nextView,
        lastOutcome: `3D View · ${VIEW_LABEL[nextView]}`,
      };
    });
  }, [handleUpdateState, stopDemo]);

  const handleResumeSession = useCallback(
    async (session: RecentSession) => {
      stopDemo();
      const clone = structuredClone(session.state);
      clone.lastOutcome = `Resumed ${session.title}`;
      activeSessionIdRef.current = session.id;
      engineRef.current?.clearLyriaStage();
      engineRef.current?.resetTransportPosition();
      setTimedLyrics([]);
      setLyriaClipUrl(null);
      setState(clone);
      engineRef.current?.setStateImmediate(clone);
      setSheetOpen(false);
      setTheoryOpen(false);
      enterStageHistory();
      setUserPaused(false);
      await engineRef.current?.play();
      setDropPulseKey((k) => k + 1);
      showOutcome(clone.lastOutcome);
    },
    [enterStageHistory, showOutcome, stopDemo]
  );

  const handleDeleteRecentSession = useCallback((id: string) => {
    setRecentSessions(deleteRecentSession(id));
  }, []);

  const handleGoHome = useCallback(() => {
    stopDemo();
    if (pushedStageHistoryRef.current && typeof window !== 'undefined') {
      window.history.back();
    } else {
      returnToHomeInternal();
    }
  }, [returnToHomeInternal, stopDemo]);

  const handleTogglePlay = useCallback(async () => {
    stopDemo();
    const playing = await engineRef.current!.togglePlay();
    setUserPaused(!playing);
    setPauseFlash(playing ? 'play' : 'pause');
    window.setTimeout(() => setPauseFlash(null), 550);
  }, [stopDemo]);

  useWakeLockAndMedia({
    isPlaying: transport.isPlaying,
    title: state.title,
    subtitle: `${state.key} ${state.mode} · ${state.bpm} BPM`,
    onPlay: () => void engineRef.current?.play(),
    onPause: () => engineRef.current?.pause(),
  });

  const handleUndo = useCallback(() => {
    stopDemo();
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      engineRef.current?.setLyriaStageActive(false);
      setState(last);
      engineRef.current?.setStateImmediate(last);
      showOutcome(`Reverted to ${last.title}`);
      return prev.slice(0, -1);
    });
  }, [showOutcome, stopDemo]);

  const handleReset = useCallback(() => {
    stopDemo();
    if (hasMusicalContent(latestStateRef.current)) {
      setRecentSessions(upsertRecentSession(activeSessionIdRef.current, latestStateRef.current));
    }
    const blank = createBlankState();
    blank.lastOutcome = 'Canvas cleared · Tap Undo to restore';
    engineRef.current?.clearLyriaStage();
    engineRef.current?.resetTransportPosition();
    setTimedLyrics([]);
    setLyriaClipUrl(null);
    commitState(blank, false, true);
  }, [commitState, stopDemo]);

  const canCallAI =
    Boolean(provider.geminiApiKey) ||
    Boolean(provider.openRouterApiKey) ||
    (provider.guestBudget.serverHasGuestKey && !provider.guestBudget.budgetExhausted);

  const handleCancelAI = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsThinking(false);
    setRenderingLyria(false);
    showOutcome('Cancelled');
  }, [showOutcome]);

  // Live Lyria Singing: layers pure solo acapella vocals directly OVER your running beat (never replaces your beat!)
  const triggerLyriaLiveVocals = useCallback(
    async (targetState: MusicalState, promptHint = '', mode: 'acapella' | 'master' = 'acapella') => {
      if (!canCallAI) {
        setSheetTab('connect');
        setSheetOpen(true);
        showOutcome('Connect a Gemini key to sing lyrics');
        return;
      }
      setRenderingLyria(true);
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (provider.geminiApiKey) headers['x-gemini-key'] = provider.geminiApiKey;
        if (provider.ownerCode) headers['x-owner-code'] = provider.ownerCode;
        const res = await fetch('/api/lyria', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            state: targetState,
            prompt: promptHint,
            mode,
            model: provider.lyriaModel || undefined,
          }),
        });
        const data = await readJsonSafe<{
          audioBase64?: string;
          mimeType?: string;
          timedLyrics?: TimedLyric[];
          guestBudget?: GuestBudgetInfo;
        }>(res);
        if (data.guestBudget) {
          setProvider((prev) => ({ ...prev, guestBudget: data.guestBudget! }));
        }
        if (!res.ok || !data.audioBase64) {
          throw new Error(data.error || 'Vocal render unavailable');
        }
        // Keep downloadable MP3 URL for Save tab too
        const bytes = Uint8Array.from(atob(data.audioBase64), (c) => c.charCodeAt(0));
        const blob = new Blob([bytes], { type: data.mimeType || 'audio/mpeg' });
        if (lyriaClipUrl) URL.revokeObjectURL(lyriaClipUrl);
        setLyriaClipUrl(URL.createObjectURL(blob));

        const parsedLyrics = Array.isArray(data.timedLyrics) ? data.timedLyrics : [];
        if (parsedLyrics.length > 0) {
          setTimedLyrics(parsedLyrics);
        }

        // Enable Vocals stem in Mix immediately so volume fader, Mute, and Solo work live!
        const nextWithVocals = structuredClone(latestStateRef.current);
        if (parsedLyrics.length > 0) {
          nextWithVocals.lyrics = [
            parsedLyrics[0]?.text || '',
            parsedLyrics[1]?.text || '',
            parsedLyrics[2]?.text || '',
            parsedLyrics[3]?.text || '',
          ];
        }
        nextWithVocals.tracks.vocals = {
          ...nextWithVocals.tracks.vocals,
          enabled: true,
          muted: false,
          volume: 0.72,
        };
        setState(nextWithVocals);
        engineRef.current?.setStateImmediate(nextWithVocals);

        const loaded = await engineRef.current?.loadLyriaStageBase64(data.audioBase64, {
          overlay: mode === 'acapella',
          bpm: targetState.bpm,
          key: targetState.key,
          timedLyrics: parsedLyrics,
        });
        if (loaded) {
          setDropPulseKey((k) => k + 1);
          showOutcome(mode === 'acapella' ? 'Vocals beat-locked · Entering on next bar' : '30s radio master ready');
        }
      } catch (err) {
        showOutcome(err instanceof Error ? err.message : 'Could not render vocals');
      } finally {
        setRenderingLyria(false);
      }
    },
    [canCallAI, provider.geminiApiKey, provider.ownerCode, provider.lyriaModel, lyriaClipUrl, showOutcome]
  );

  const runAICompose = useCallback(
    async (payload: {
      prompt?: string;
      audioWavBase64?: string;
      humNotes?: Array<{ step: number; midi: number; duration: number; velocity: number }>;
      tier?: 'lite' | 'multimodal';
      baseState?: MusicalState;
    }) => {
      stopDemo();
      if (!canCallAI) {
        setSheetTab('connect');
        setSheetOpen(true);
        showOutcome('No AI tokens active — use offline chips or add a key in BYOK');
        return;
      }

      const current = payload.baseState || state;
      const promptStr = (payload.prompt || '').trim();

      // Direct Lyria Acapella Vocal Layer when user asks for lyrics/vocals/singing via text or chip
      if (!payload.audioWavBase64 && /\b(lyric|lyrics|sing|sung|vocal|vocals|chorus|verse)\b/i.test(promptStr)) {
        await triggerLyriaLiveVocals(current, promptStr, 'acapella');
        return;
      }

      abortControllerRef.current?.abort();
      const ctrl = new AbortController();
      abortControllerRef.current = ctrl;

      const isMechanicalTweak =
        !payload.audioWavBase64 &&
        /^(faster|slower|louder|softer|more swing|less swing|mute|unmute|solo|tempo|bpm)\b/i.test(promptStr);
      const resolvedTier = payload.tier || (isMechanicalTweak ? 'lite' : 'multimodal');

      setIsThinking(true);

      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (provider.geminiApiKey) headers['x-gemini-key'] = provider.geminiApiKey;
        if (provider.openRouterApiKey) headers['x-openrouter-key'] = provider.openRouterApiKey;
        if (provider.ownerCode) headers['x-owner-code'] = provider.ownerCode;
        if (provider.mode === 'openrouter' || provider.mode === 'gemini') {
          headers['x-ai-provider'] = provider.mode;
        }

        const res = await fetch('/api/compose', {
          method: 'POST',
          headers,
          signal: ctrl.signal,
          body: JSON.stringify({
            state: current,
            prompt: promptStr,
            audioWavBase64: payload.audioWavBase64,
            humNotes: payload.humNotes,
            tier: resolvedTier,
            thinkingLevel: provider.thinkingLevel,
            model: resolvedTier === 'lite' ? provider.fastModel || undefined : provider.deepModel || undefined,
          }),
        });

        const data = await readJsonSafe<{
          state?: MusicalState;
          outcome?: string;
          wantsVocals?: boolean;
          vocalPrompt?: string;
          modelUsed?: string;
          guestBudget?: GuestBudgetInfo;
        }>(res);

        if (data.guestBudget) {
          setProvider((prev) => ({ ...prev, guestBudget: data.guestBudget! }));
        }
        if (data.modelUsed) {
          setLastModelUsed(data.modelUsed);
        }

        if (!res.ok || !data.state) {
          throw new Error(data.error || 'AI compose unavailable');
        }

        const nextState: MusicalState = {
          ...data.state,
          lastOutcome: data.outcome || data.state.lastOutcome || `Updated ${data.state.title}`,
        };

        const wantsVocals = Boolean(data.wantsVocals);
        if (wantsVocals) {
          // Commit beat immediately (no queuedState race!) and keep vocals disabled until sung audio actually loads
          nextState.tracks.vocals = { ...nextState.tracks.vocals, enabled: false };
          commitState(nextState, false, true);
          if (!engineRef.current?.getIsPlaying()) {
            await engineRef.current?.play();
          }
          void triggerLyriaLiveVocals(
            nextState,
            data.vocalPrompt || promptStr || nextState.lastOutcome || '',
            'acapella'
          );
        } else if (!engineRef.current?.getIsPlaying()) {
          commitState(nextState, false, true);
          await engineRef.current?.play();
        } else {
          commitState(nextState, true, true);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        showOutcome(err instanceof Error ? err.message : 'Could not reach AI composer');
      } finally {
        setIsThinking(false);
        abortControllerRef.current = null;
      }
    },
    [canCallAI, provider, state, commitState, triggerLyriaLiveVocals, showOutcome]
  );

  // Unified Hold-to-Record Mic: Beat NEVER stops (ducks to 38%), paints live 3D voice orbs in real time!
  const handleStartHoldMic = useCallback(async () => {
    try {
      setLiveNotes([]);
      setIsRecording(true);
      setHasUsedMicOnce(true);
      liveVoiceRef.current = { active: true, level: 0, midi: null };
      engineRef.current?.setMicDucking(true);
      await recorderRef.current!.start({
        preferredDeviceId: provider.preferredMicId || undefined,
        onLevel: (lvl) => {
          setMicLevel(lvl);
          liveVoiceRef.current.level = lvl;
        },
        onLiveNote: (noteName, midi) => {
          liveVoiceRef.current.midi = midi;
          setLiveNotes((prev) => (prev[prev.length - 1] === noteName ? prev : [...prev.slice(-5), noteName]));
        },
      });
    } catch {
      setIsRecording(false);
      liveVoiceRef.current = { active: false, level: 0, midi: null };
      engineRef.current?.setMicDucking(false);
      showOutcome('Microphone permission needed to speak or hum');
    }
  }, [provider.preferredMicId, showOutcome]);

  const handleEndHoldMic = useCallback(
    async (tooShort: boolean, overrideState?: MusicalState) => {
      setIsRecording(false);
      setMicLevel(0);
      liveVoiceRef.current = { active: false, level: 0, midi: null };
      engineRef.current?.setMicDucking(false);

      const { samples, sampleRate, wavBase64 } = await recorderRef.current!.stop();
      setLiveNotes([]);

      if (tooShort || samples.length < sampleRate * 0.25) {
        showOutcome('Hold while speaking or humming');
        return;
      }

      const activeState = overrideState || state;

      if (canCallAI) {
        // Send raw audio directly to Helium WITHOUT speech-derived humNotes (which poisoned spoken requests!)
        await runAICompose({
          audioWavBase64: wavBase64,
          tier: 'multimodal',
          baseState: activeState,
        });
      } else {
        const analyzed = analyzeHumToMusic(samples, sampleRate, wavBase64, activeState, 'lead', false);
        if (analyzed.mode === 'melody' && analyzed.notes.length > 0) {
          const next = structuredClone(activeState);
          next.tracks.lead.enabled = true;
          next.tracks.lead.muted = false;
          next.tracks.lead.notes = analyzed.notes;
          next.lastOutcome = analyzed.summary;
          commitState(next, true, true);
          if (!engineRef.current?.getIsPlaying()) void engineRef.current?.play();
        } else {
          setSheetTab('connect');
          setSheetOpen(true);
        }
      }
    },
    [state, canCallAI, runAICompose, commitState, showOutcome]
  );

  // Landing Screen Big Mic: STAYS IN PLACE while holding, transitions cleanly on release!
  const handleLandingMicDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    landingHoldStartRef.current = performance.now();
    landingHoldingRef.current = true;
    void engineRef.current?.ensureContext();
    void handleStartHoldMic();
  };

  const handleLandingMicUp = (e: React.PointerEvent) => {
    e.preventDefault();
    if (!landingHoldingRef.current) return;
    landingHoldingRef.current = false;
    const heldMs = performance.now() - landingHoldStartRef.current;
    const blank = createBlankState();
    if (heldMs < 240) {
      void handleEndHoldMic(true, blank);
      return;
    }
    void (async () => {
      await handleStartFromScratch();
      await handleEndHoldMic(false, blank);
    })();
  };

  const handleRenderLyria = useCallback(async () => {
    await triggerLyriaLiveVocals(state, '', 'master');
  }, [triggerLyriaLiveVocals, state]);

  const handleChipClick = useCallback(
    (chip: SuggestionChip) => {
      stopDemo();
      if (canCallAI && chip.prompt) {
        void runAICompose({ prompt: chip.prompt, tier: 'multimodal' });
      } else if (chip.localAction) {
        const remixed = applyLocalRemix(state, chip.localAction);
        commitState(remixed, true, true);
        if (!engineRef.current?.getIsPlaying()) void engineRef.current?.play();
      } else {
        const remixed = applyLocalRemix(state, 'mutate_groove');
        commitState(remixed, true, true);
      }
    },
    [canCallAI, runAICompose, state, commitState, stopDemo]
  );

  const handleSelectMode = useCallback(
    (mode: string) => {
      stopDemo();
      commitState(reharmonizeStateToMode(state, mode), false, true);
    },
    [state, commitState, stopDemo]
  );

  const handleSelectKey = useCallback(
    (targetKey: string) => {
      stopDemo();
      const next = setKeyDirect(state, targetKey);
      if (next !== state) {
        commitState(next, false, true);
      }
    },
    [state, commitState, stopDemo]
  );

  const handleChangeBpm = useCallback(
    (bpm: number) => handleUpdateState((prev) => ({ ...prev, bpm })),
    [handleUpdateState]
  );

  const handleSaveSketch = useCallback(
    (name?: string) => {
      const updated = saveSketchToLibrary(state, name);
      setSketches(updated);
      showOutcome(`Saved "${name || state.title}"`);
    },
    [state, showOutcome]
  );

  const handleLoadSketch = useCallback(
    async (sketch: SavedSketch) => {
      stopDemo();
      const clone = structuredClone(sketch.state);
      clone.lastOutcome = `Loaded "${sketch.name}"`;
      activeSessionIdRef.current = createSessionId();
      engineRef.current?.clearLyriaStage();
      engineRef.current?.resetTransportPosition();
      setTimedLyrics([]);
      setLyriaClipUrl(null);
      setSheetOpen(false);
      setTheoryOpen(false);
      enterStageHistory();
      setUserPaused(false);
      commitState(clone, false, true);
      await engineRef.current?.play();
    },
    [commitState, enterStageHistory, stopDemo]
  );

  const handleDeleteSketch = useCallback((id: string) => {
    setSketches(deleteSketchFromLibrary(id));
  }, []);

  const handleDownloadWav = useCallback(async () => {
    setExportingWav(true);
    try {
      const blob = await renderStereoWavBlob(state, 2);
      triggerFileDownload(blob, state.title, 'wav');
      showOutcome(`Exported 8-bar stereo .WAV`);
    } catch {
      showOutcome('Could not bounce WAV');
    } finally {
      setExportingWav(false);
    }
  }, [state, showOutcome]);

  const handleDownloadMidi = useCallback(() => {
    triggerFileDownload(exportMidiBlob(state), state.title, 'mid');
    showOutcome(`Exported multi-track .MID`);
  }, [state, showOutcome]);

  const handleCopyShareLink = useCallback(async () => {
    const url = encodeShareLink(state);
    try {
      await navigator.clipboard.writeText(url);
      showOutcome('Copied shareable remix link');
    } catch {
      window.location.hash = url.split('#')[1] || '';
      showOutcome('Updated URL hash — copy from address bar');
    }
  }, [state, showOutcome]);

  const handleCopyProjectorLink = useCallback(async () => {
    const base = encodeShareLink(state);
    const [prefix, hashPart] = base.split('#');
    const urlObj = new URL(prefix);
    urlObj.searchParams.set('projector', '1');
    urlObj.searchParams.set('view', state.view);
    const projectorUrl = `${urlObj.toString()}${hashPart ? `#${hashPart}` : ''}`;
    try {
      await navigator.clipboard.writeText(projectorUrl);
      showOutcome('Copied Projector / TV URL');
    } catch {
      showOutcome('Projector URL ready (?projector=1)');
    }
  }, [state, showOutcome]);

  const handlePairTv = useCallback(
    async (rawCode: string): Promise<boolean> => {
      const code = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
      if (code.length !== 4) return false;
      setTvPairBusy(true);
      setTvPairError('');
      try {
        const res = await fetch('/api/tv/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            state: latestStateRef.current,
            isPlaying: transportRef.current.isPlaying,
            activeLyric: '',
            dropPulseKey,
          }),
        });
        const data = await readJsonSafe<{ ok?: boolean; code?: string }>(res);
        if (!res.ok) {
          setTvPairError(data.error || 'TV room code not found');
          return false;
        }
        setTvPairCode(code);
        showOutcome(`Paired with TV · ${code}`);
        return true;
      } catch {
        setTvPairError('Could not reach TV relay');
        return false;
      } finally {
        setTvPairBusy(false);
      }
    },
    [dropPulseKey, showOutcome]
  );

  const handleDisconnectTv = useCallback(() => {
    const code = tvPairCode;
    setTvPairCode('');
    setTvPairError('');
    setPhoneMuted(false);
    engineRef.current?.setMasterMuted(false);
    if (code) {
      void fetch('/api/tv/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      }).catch(() => {});
      showOutcome('Disconnected from TV');
    }
  }, [tvPairCode, showOutcome]);

  const handleTogglePhoneMute = useCallback(() => {
    setPhoneMuted((prev) => {
      const next = !prev;
      engineRef.current?.setMasterMuted(next);
      return next;
    });
  }, []);

  const handleRequestCast = useCallback(async () => {
    const ok = await cast.requestCast();
    if (ok) showOutcome(`Casting to ${cast.castDeviceName || 'Chromecast'}`);
  }, [cast, showOutcome]);

  // Auto-pair if phone opened a direct /?pair=XXXX link from a TV screen
  const autoPairTriedRef = useRef(false);
  useEffect(() => {
    if (initialPairParam.length === 4 && !autoPairTriedRef.current) {
      autoPairTriedRef.current = true;
      void handlePairTv(initialPairParam);
    }
  }, [initialPairParam, handlePairTv]);

  const handleRequestPaidAccess = useCallback(async (email: string, note: string) => {
    try {
      const res = await fetch('/api/access-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, note }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }, []);

  const activeChips = getGuidingChips(state, canCallAI);

  // Compute exact timestamp-synced lyric line for big 3D tunnel display (ONLY when live vocal audio is actually singing!)
  const activeLyric = (() => {
    if (!hasStarted || theoryOpen || sheetOpen || !transport.lyriaActive) return '';
    const vTr = state.tracks.vocals;
    const anySolo = Object.values(state.tracks).some((t) => t.solo && t.enabled && !t.muted);
    const vocalsAudible = vTr.enabled && !vTr.muted && (!anySolo || vTr.solo);
    if (!vocalsAudible) return '';
    if (transport.activeVocalLine) return transport.activeVocalLine;
    if (timedLyrics.length > 0 && (transport.lyriaTime ?? 0) > 0) {
      const tNow = transport.lyriaTime ?? 0;
      const found = timedLyrics.find((l) => tNow >= l.start && tNow <= l.end + 0.35);
      return found?.text || '';
    }
    return '';
  })();

  // Live TV Pair & Google Cast State Sync (throttled ~70ms so filter drags & view flips stay buttery smooth)
  useEffect(() => {
    if (!tvPairCode && !cast.castConnected) return;
    const payload = {
      state,
      isPlaying: transport.isPlaying,
      activeLyric,
      dropPulseKey,
    };
    const timer = window.setTimeout(() => {
      if (tvPairCode) {
        void fetch('/api/tv/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: tvPairCode, ...payload }),
        }).catch(() => {});
      }
      if (cast.castConnected) {
        cast.sendCastSync(payload);
      }
    }, 70);
    return () => window.clearTimeout(timer);
  }, [tvPairCode, cast, state, transport.isPlaying, activeLyric, dropPulseKey]);

  const keyBadgeLabel = provider.guestBudget.ownerVerified
    ? 'Owner'
    : provider.geminiApiKey || provider.openRouterApiKey
      ? 'BYOK · Ready'
      : 'BYOK';

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#111014] text-[#F7F5F2]">
      {/* 3 Projection-Grade 3D Stage Worlds: 360° Ribbon Tunnel · 16-Step Orbit Clock · Prism Pitch Towers */}
      <NoteHighway3D
        state={state}
        isActiveStage={hasStarted || isProjectorMode}
        activeLyric={activeLyric}
        isThinking={isThinking || renderingLyria}
        getVisualStepFloat={getVisualStepFloat}
        transportRef={transportRef}
        liveVoiceRef={liveVoiceRef}
        dropPulseKey={dropPulseKey}
      />

      {/* Clean Full-Screen Projector Mode */}
      {isProjectorMode && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between p-6">
          <div className="flex items-center gap-2">
            <BrandLogo className="h-5 w-5" />
            <span className="text-sm font-bold tracking-tight text-[#F7F5F2]">
              {APP_CONFIG.name}
            </span>
          </div>
          <div className="rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 font-mono text-xs text-stone-200 tabular-nums backdrop-blur-xl">
            0{transport.bar + 1}/04 · {state.key} {shortMode(state.mode)} · {state.bpm} BPM
          </div>
        </div>
      )}

      {/* LANDING SCREEN: Logo + [Demo] [BYOK], unobstructed 3D highway, Hold-in-Place Mic hero, Resume + Genres */}
      {!hasStarted && !isProjectorMode && (
        <div className="relative z-30 flex h-full w-full flex-col justify-between bg-gradient-to-b from-[#111014]/45 via-transparent to-[#111014]/88 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
          {/* Top Bar: Shower FM Logo + [Demo] [BYOK] Pills */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BrandLogo className="h-6 w-6" />
              <span className="text-base font-bold tracking-tight text-[#F7F5F2]">
                {APP_CONFIG.name}
              </span>
              {tvPairCode && (
                <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-200">
                  TV · {tvPairCode}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleStartDemo()}
                className="flex items-center gap-1.5 rounded-full border border-[#FF5C35]/45 bg-[#FF5C35]/18 px-3 py-1.5 text-xs font-semibold text-[#F7F5F2] backdrop-blur-xl transition-colors hover:border-[#FF5C35]/75 hover:bg-[#FF5C35]/28 active:scale-95"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#FF5C35]" />
                <span>Demo</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSheetTab('connect');
                  setSheetOpen(true);
                }}
                className="rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-xs font-semibold text-stone-100 backdrop-blur-xl transition-colors hover:border-white/30 hover:bg-white/[0.14] hover:text-white active:scale-95"
              >
                {keyBadgeLabel}
              </button>
            </div>
          </div>

          {/* Lower Thumb Zone */}
          <div className="mx-auto flex w-full max-w-md flex-col items-center">
            <h1 className="text-center text-2xl font-bold tracking-tight text-[#F7F5F2] sm:text-3xl">
              {isRecording
                ? liveNotes.length > 0
                  ? liveNotes.slice(-3).join(' · ')
                  : 'Listening…'
                : `${APP_CONFIG.tagline}.`}
            </h1>

            {initialShared ? (
              <button
                type="button"
                onClick={() => void handleStartWorld(initialShared)}
                className="mt-6 flex h-24 w-24 items-center justify-center rounded-full border border-white/40 bg-white/85 text-[#111014] shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-2xl transition-transform hover:scale-105 active:scale-95"
                aria-label={`Play ${initialShared.title}`}
              >
                <Play className="h-9 w-9 translate-x-0.5 fill-[#111014]" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={handleLandingMicDown}
                  onPointerUp={handleLandingMicUp}
                  onPointerCancel={handleLandingMicUp}
                  aria-label="Hold to speak or hum from scratch"
                  className={cn(
                    'group relative mt-5 flex h-24 w-24 touch-none select-none items-center justify-center rounded-full border shadow-[0_12px_40px_rgba(0,0,0,0.45)] backdrop-blur-2xl transition-all',
                    isRecording
                      ? 'scale-105 border-[#FF5C35]/70 bg-[#FF5C35]/90 text-white'
                      : 'border-white/40 bg-white/85 text-[#111014] hover:scale-105 hover:bg-white/95 active:scale-95'
                  )}
                >
                  <span
                    className={cn(
                      'pointer-events-none absolute -inset-2.5 rounded-full border transition-transform duration-150',
                      isRecording ? 'scale-110 border-[#FF5C35]/70' : 'border-white/25 group-hover:scale-105'
                    )}
                    style={isRecording ? { transform: `scale(${1.05 + micLevel * 0.25})` } : undefined}
                  />
                  <Mic className="h-9 w-9 stroke-[2.2]" />
                </button>
                <span className="mt-2.5 text-xs font-medium text-stone-300/90">
                  {isRecording ? 'Release to start your track' : 'Hold to speak or hum'}
                </span>

                {/* One-tap Resume Bar (only appears when user has auto-saved session history) */}
                {recentSessions.length > 0 && (
                  <div className="mt-4 flex w-full items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleResumeSession(recentSessions[0])}
                      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-[#FF5C35]/35 bg-[#FF5C35]/12 px-3 py-2 text-left backdrop-blur-xl transition-colors hover:border-[#FF5C35]/60 hover:bg-[#FF5C35]/20 active:scale-[0.98]"
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#FF5C35] text-white">
                        <Play className="h-3 w-3 translate-x-[0.5px] fill-current" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-[#F7F5F2]">
                          Resume · {recentSessions[0].title}
                        </div>
                        <div className="font-mono text-[10px] text-stone-300/85 tabular-nums">
                          {recentSessions[0].state.key} {shortMode(recentSessions[0].state.mode)} · {recentSessions[0].state.bpm} BPM
                        </div>
                      </div>
                    </button>
                    {recentSessions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSheetTab('share');
                          setSheetOpen(true);
                        }}
                        aria-label="Open recent session history"
                        className="flex h-[46px] shrink-0 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.07] px-3 text-xs font-semibold text-stone-200 backdrop-blur-xl transition-colors hover:border-white/25 hover:bg-white/[0.13] active:scale-[0.97]"
                      >
                        <Clock className="h-3.5 w-3.5 text-stone-300" />
                        <span className="font-mono tabular-nums">{recentSessions.length}</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Curated Genre Starters (6 featured by default, expandable to all 12) */}
                <div className="mt-4 w-full">
                  <div className="mb-2 flex items-center justify-between px-0.5">
                    <span className="text-[10px] font-semibold uppercase tracking-widest text-stone-400">
                      Or start from a genre
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAllGenres((v) => !v)}
                      className="text-[11px] font-semibold text-stone-300 transition-colors hover:text-[#F7F5F2]"
                    >
                      {showAllGenres ? 'Show 6' : `All ${STARTER_WORLDS.length}`}
                    </button>
                  </div>
                  <div
                    className={cn(
                      'grid w-full grid-cols-3 items-stretch gap-2',
                      showAllGenres && 'max-h-[260px] overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
                    )}
                  >
                    {(showAllGenres ? STARTER_WORLDS : STARTER_WORLDS.slice(0, 6)).map((world) => (
                      <button
                        key={world.id}
                        type="button"
                        onClick={() => void handleStartWorld(world)}
                        className="flex h-full flex-col justify-between rounded-xl border border-white/12 bg-white/[0.07] px-3 py-2 text-left backdrop-blur-xl transition-colors hover:border-white/25 hover:bg-white/[0.13] active:scale-[0.97]"
                      >
                        <span className="line-clamp-1 text-xs font-semibold text-[#F7F5F2]">
                          {world.title}
                        </span>
                        <span className="mt-0.5 font-mono text-[10px] text-stone-300/80 tabular-nums">
                          {world.bpm} BPM
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ACTIVE STUDIO STAGE HUD */}
      {hasStarted && !isProjectorMode && (
        <div className="pointer-events-none relative z-20 flex h-full w-full flex-col justify-between">
          {/* Single-Line Mathematically Dead-Center Top Bar */}
          <header className="pointer-events-auto relative flex items-center justify-between px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <button
              type="button"
              onClick={handleGoHome}
              title="Back to Home"
              className="flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/14 bg-white/[0.08] px-2.5 text-[11px] font-bold tracking-tight text-[#F7F5F2] backdrop-blur-xl transition-colors hover:border-white/28 hover:bg-white/[0.14] active:scale-95 sm:px-3 sm:text-xs"
            >
              <BrandLogo className="h-4 w-4" />
              <span>{APP_CONFIG.name}</span>
              {(tvPairCode || cast.castConnected) && (
                <span className="h-2 w-2 rounded-full bg-emerald-400" title={tvPairCode ? `Live on TV ${tvPairCode}` : 'Casting'} />
              )}
            </button>

            <button
              type="button"
              onClick={() => setTheoryOpen((v) => !v)}
              className={cn(
                'absolute left-1/2 -translate-x-1/2 flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium tabular-nums backdrop-blur-xl transition-colors',
                theoryOpen
                  ? 'border-[#FF5C35]/70 bg-[#FF5C35]/20 text-[#F7F5F2]'
                  : 'border-white/14 bg-white/[0.08] text-stone-100 hover:border-white/28 hover:bg-white/[0.14]'
              )}
            >
              <span className="font-semibold">
                {state.key} {shortMode(state.mode)}
              </span>
              <span className="text-stone-400">·</span>
              <span className="font-mono text-[11px]">{state.bpm}</span>
              <ChevronDown
                className={cn('h-3.5 w-3.5 shrink-0 text-stone-300 transition-transform', theoryOpen && 'rotate-180')}
              />
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleCycleView}
                title={`Switch 3D View (${VIEW_LABEL[state.view]})`}
                aria-label={`Switch 3D View (${VIEW_LABEL[state.view]})`}
                className="flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/14 bg-white/[0.08] px-2.5 text-xs font-medium text-[#F7F5F2] backdrop-blur-xl transition-colors hover:border-white/28 hover:bg-white/[0.14] active:scale-95"
              >
                <Layers className="h-3.5 w-3.5 text-stone-200" />
                <span className="hidden sm:inline">{VIEW_LABEL[state.view]}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSheetTab('mix');
                  setSheetOpen(true);
                }}
                aria-label="Open Studio Console"
                className="flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/14 bg-white/[0.08] px-2.5 text-xs font-medium text-[#F7F5F2] backdrop-blur-xl transition-colors hover:border-white/28 hover:bg-white/[0.14] active:scale-95 sm:px-3"
              >
                <Sliders className="h-3.5 w-3.5 text-stone-200" />
                <span className="hidden sm:inline">Studio</span>
              </button>
            </div>
          </header>

          {/* CENTER STAGE: Touch-Native Vertical Warmth Sweep + Tap to Pause/Play + Theory Drawer */}
          <div className="relative flex flex-1 flex-col items-center justify-center px-3">
            {audioInterrupted && (
              <button
                type="button"
                onClick={() => void engineRef.current?.ensureContext()}
                className="pointer-events-auto z-30 mb-3 flex items-center gap-2 rounded-full border border-white/30 bg-white/85 px-4 py-1.5 text-xs font-semibold text-[#111014] backdrop-blur-xl"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Audio paused · Tap to resume
              </button>
            )}

            {theoryOpen && (
              <div className="pointer-events-auto absolute inset-x-3 top-2 z-30">
                <TheoryLens
                  state={state}
                  activeBar={transport.bar}
                  onAuditionNote={(midi) => void engineRef.current?.auditionNote(midi)}
                  onAuditionChord={(midis) => void engineRef.current?.auditionChord(midis)}
                  onSelectKey={handleSelectKey}
                  onSelectMode={handleSelectMode}
                  onChangeBpm={handleChangeBpm}
                  onClose={() => setTheoryOpen(false)}
                />
              </div>
            )}

            {/* Touch Surface: Tap = Pause/Play · Vertical Drag = Live Warmth/Filter Sweep */}
            {!theoryOpen && !sheetOpen && (
              <div
                role="button"
                tabIndex={0}
                aria-label={transport.isPlaying ? 'Tap to pause or drag vertically to sweep filter' : 'Tap to resume'}
                onPointerDown={(e) => {
                  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                  stageTouchRef.current = {
                    startY: e.clientY,
                    startCutoff: state.filterCutoff,
                    dragged: false,
                  };
                }}
                onPointerMove={(e) => {
                  const st = stageTouchRef.current;
                  if (!st) return;
                  const dy = st.startY - e.clientY;
                  if (Math.abs(dy) > 14) {
                    st.dragged = true;
                    const nextCutoff = Math.max(0.18, Math.min(1, st.startCutoff + dy / 220));
                    handleUpdateState((prev) => ({ ...prev, filterCutoff: nextCutoff }));
                    setDragFilterLabel(`Warmth ${Math.round(nextCutoff * 100)}%`);
                  }
                }}
                onPointerUp={() => {
                  const st = stageTouchRef.current;
                  stageTouchRef.current = null;
                  setDragFilterLabel(null);
                  if (st && !st.dragged) {
                    void handleTogglePlay();
                  }
                }}
                onPointerCancel={() => {
                  stageTouchRef.current = null;
                  setDragFilterLabel(null);
                }}
                className="pointer-events-auto z-10 flex h-64 w-64 touch-none select-none items-center justify-center rounded-full focus:outline-none"
              >
                {dragFilterLabel ? (
                  <div className="rounded-full border border-white/15 bg-white/[0.12] px-4 py-1.5 font-mono text-xs font-medium text-[#F7F5F2] backdrop-blur-xl">
                    {dragFilterLabel}
                  </div>
                ) : (userPaused || pauseFlash !== null) ? (
                  <div className="text-white/75 drop-shadow-[0_6px_28px_rgba(0,0,0,0.65)] transition-all duration-200">
                    {transport.isPlaying ? (
                      <Play className="h-20 w-20 translate-x-1 fill-white/75 stroke-[1.5]" />
                    ) : (
                      <Pause className="h-20 w-20 fill-white/75 stroke-[1.5]" />
                    )}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {/* BOTTOM ZONE: Clean Human Status Slot + Translucent Hold-to-Record Mic Dock */}
          <div className="pointer-events-auto flex flex-col gap-2">
            {(isThinking || renderingLyria) && (
              <div className="mx-auto flex items-center gap-2.5 rounded-full border border-[#FF5C35]/45 bg-[#16141C]/75 px-4 py-1.5 text-xs text-[#F7F5F2] shadow-lg backdrop-blur-2xl">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#FF5C35]" />
                <span className="font-medium">
                  {renderingLyria ? 'Singing your lyrics…' : 'Composing…'}
                </span>
                <button
                  type="button"
                  onClick={handleCancelAI}
                  className="rounded-full bg-white/10 p-1 text-stone-300 hover:bg-white/20 hover:text-white"
                  aria-label="Cancel"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {!isThinking && !renderingLyria && !isRecording && demoStep !== null && (
              <div className="mx-auto flex max-w-sm items-center gap-2.5 rounded-full border border-[#FF5C35]/45 bg-[#16141C]/75 px-3.5 py-1.5 text-xs text-[#F7F5F2] shadow-lg backdrop-blur-2xl">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#FF5C35]" />
                <span className="truncate font-medium">
                  {outcomeBanner || `Interactive Demo ${demoStep}/4`}
                </span>
                <button
                  type="button"
                  onClick={stopDemo}
                  className="shrink-0 rounded-full bg-white/12 px-2 py-0.5 text-[10px] font-semibold text-stone-200 hover:bg-white/20"
                >
                  Take Over
                </button>
              </div>
            )}

            {!isThinking && !renderingLyria && !isRecording && demoStep === null && (transport.queuedBar !== null || outcomeBanner) && (
              <div className="mx-auto flex max-w-sm items-center gap-2 rounded-full border border-white/14 bg-white/[0.09] px-3.5 py-1 text-xs text-stone-100 backdrop-blur-xl">
                {transport.queuedBar !== null && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#FF5C35]" />
                )}
                <span className="truncate">
                  {transport.queuedBar !== null
                    ? `Dropping on Bar ${transport.queuedBar}`
                    : outcomeBanner}
                </span>
              </div>
            )}

            {!isThinking && !renderingLyria && !isRecording && demoStep === null && lyriaClipUrl && transport.queuedBar === null && !outcomeBanner && (
              <button
                type="button"
                onClick={() =>
                  handleUpdateState((prev) => {
                    const cur = prev.tracks.vocals;
                    const muted = !cur.enabled || cur.muted;
                    return {
                      ...prev,
                      tracks: {
                        ...prev.tracks,
                        vocals: muted
                          ? { ...cur, enabled: true, muted: false }
                          : { ...cur, muted: true, solo: false },
                      },
                    };
                  })
                }
                className={cn(
                  'mx-auto flex items-center gap-2 rounded-full border px-3.5 py-1 text-xs font-medium backdrop-blur-xl transition-colors active:scale-95',
                  state.tracks.vocals.enabled && !state.tracks.vocals.muted
                    ? 'border-[#FF5C35]/55 bg-[#FF5C35]/18 text-[#F7F5F2]'
                    : 'border-white/14 bg-white/[0.08] text-stone-300 hover:bg-white/15'
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    state.tracks.vocals.enabled && !state.tracks.vocals.muted
                      ? 'animate-pulse bg-[#FF5C35]'
                      : 'bg-stone-500'
                  )}
                />
                <span>
                  {state.tracks.vocals.enabled && !state.tracks.vocals.muted
                    ? 'Vocals On · Tap to mute'
                    : 'Vocals Muted · Tap to unmute'}
                </span>
              </button>
            )}

            <VoiceDock
              isRecording={isRecording}
              micLevel={micLevel}
              liveNotes={liveNotes}
              isThinking={isThinking || renderingLyria}
              canUndo={history.length > 0}
              hasUsedMicOnce={hasUsedMicOnce}
              chips={activeChips}
              onStartHold={() => void handleStartHoldMic()}
              onEndHold={(tooShort) => void handleEndHoldMic(tooShort)}
              onChipClick={handleChipClick}
              onSubmitText={(txt) => void runAICompose({ prompt: txt })}
              onUndo={handleUndo}
              onReset={handleReset}
            />
          </div>
        </div>
      )}

      {/* FIXED-HEIGHT BOTTOM-TAB STUDIO SHEET */}
      <StudioSheet
        open={sheetOpen}
        initialTab={sheetTab}
        state={state}
        dbLeft={transport.dbLeft}
        dbRight={transport.dbRight}
        recentSessions={recentSessions}
        sketches={sketches}
        provider={provider}
        availableModels={availableModels}
        availableLyriaModels={availableLyriaModels}
        activeProvider={activeProvider}
        lastModelUsed={lastModelUsed}
        keyVerifyState={keyVerifyState}
        keyVerifyMessage={keyVerifyMessage}
        ownerVerifyError={ownerVerifyError}
        exportingWav={exportingWav}
        lyriaClipUrl={lyriaClipUrl}
        renderingLyria={renderingLyria}
        tvPairCode={tvPairCode}
        tvPairError={tvPairError}
        tvPairBusy={tvPairBusy}
        phoneMuted={phoneMuted}
        castConfigured={cast.castConfigured}
        castAvailable={cast.castAvailable}
        castConnected={cast.castConnected}
        castDeviceName={cast.castDeviceName}
        onClose={() => setSheetOpen(false)}
        onUpdateState={handleUpdateState}
        onSelectStarterWorld={(w) => {
          void handleStartWorld(w);
          setSheetOpen(false);
        }}
        onStartDemo={() => void handleStartDemo()}
        onResumeSession={(sess) => void handleResumeSession(sess)}
        onDeleteRecentSession={handleDeleteRecentSession}
        onSaveSketch={handleSaveSketch}
        onLoadSketch={(sk) => void handleLoadSketch(sk)}
        onDeleteSketch={handleDeleteSketch}
        onDownloadWav={() => void handleDownloadWav()}
        onDownloadMidi={handleDownloadMidi}
        onRenderLyria={() => void handleRenderLyria()}
        onCopyShareLink={handleCopyShareLink}
        onCopyProjectorLink={handleCopyProjectorLink}
        onPairTv={handlePairTv}
        onDisconnectTv={handleDisconnectTv}
        onTogglePhoneMute={handleTogglePhoneMute}
        onRequestCast={handleRequestCast}
        onStopCast={cast.stopCast}
        onUpdateProvider={handleUpdateProvider}
        onRequestPaidAccess={handleRequestPaidAccess}
      />
    </div>
  );
}
