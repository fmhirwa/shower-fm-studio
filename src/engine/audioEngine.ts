import {
  CacheStorage,
  DrumMachine,
  ElectricPiano,
  Mallet,
  Soundfont,
} from 'smplr';
import type { MusicalState, TimedLyric, TrackId, TransportSnapshot, VisualNoteEvent } from './types';
import {
  analyzeAndQuantizeVocalStem,
  computeKeyDetuneCents,
  type AnalyzedVocalStem,
  type QuantizedVocalPhrase,
} from './vocalSync';

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * StudioAudioEngine v2.4:
 * - Lean, fast-loading sampled studio core via `smplr` (TR-808, Wurlitzer, Finger Bass, Soft Vibraphone)
 *   cached in browser CacheStorage — avoids mobile CPU/memory spikes on startup.
 * - Clean native Web Audio warmth bus (gentle low-mid body, silky high-shelf roll-off, warm glue
 *   compressor, and sidechain kick breathing) with zero Dattorro convolver suspend/resume noise.
 * - Clean background/lockscreen suspend & resume with voice flushing so returning never causes noise bursts.
 */
export class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterInput: GainNode | null = null;
  private sidechainGain: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private delaySend: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private masterFilter: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private meterBufL = new Float32Array(256);
  private meterBufR = new Float32Array(256);

  // Sampled Studio Instruments (cached in browser CacheStorage)
  private drums808: DrumMachine | null = null;
  private drumsLm2: DrumMachine | null = null;
  private wurlitzer: ElectricPiano | null = null;
  private cp80: ElectricPiano | null = null;
  private fingerBass: Soundfont | null = null;
  private vibes: Mallet | null = null;
  private loadingSamples = false;
  private loadedFlags = {
    drums808: false,
    drumsLm2: false,
    wurlitzer: false,
    cp80: false,
    fingerBass: false,
    vibes: false,
  };

  private state: MusicalState;
  private queuedState: MusicalState | null = null;
  private isPlaying = false;
  private wasPlayingBeforeBackground = false;
  private currentStep = 0;
  private nextNoteTime = 0;
  private timerId: number | null = null;
  private stepTimeline: Array<{ step: number; time: number }> = [];
  private frozenStepFloat = 0;
  private trackActivity: Record<TrackId, number> = {
    drums: 0,
    bass: 0,
    chords: 0,
    lead: 0,
    arp: 0,
    vocals: 0,
  };

  private onStepListeners = new Set<(snap: TransportSnapshot) => void>();
  private onVisualNoteListeners = new Set<(ev: VisualNoteEvent) => void>();
  private onStateApplied: ((state: MusicalState) => void) | null = null;
  private onInterrupted: ((interrupted: boolean) => void) | null = null;

  constructor(initialState: MusicalState) {
    this.state = initialState;
  }

  public setCallbacks(opts: {
    onStateApplied?: (state: MusicalState) => void;
    onInterrupted?: (interrupted: boolean) => void;
  }) {
    this.onStateApplied = opts.onStateApplied ?? null;
    this.onInterrupted = opts.onInterrupted ?? null;
  }

  public subscribe(listener: (snap: TransportSnapshot) => void): () => void {
    this.onStepListeners.add(listener);
    return () => this.onStepListeners.delete(listener);
  }

  public subscribeVisualNotes(listener: (ev: VisualNoteEvent) => void): () => void {
    this.onVisualNoteListeners.add(listener);
    return () => this.onVisualNoteListeners.delete(listener);
  }

  public getState(): MusicalState {
    return this.state;
  }

  public setStateImmediate(next: MusicalState) {
    this.state = next;
    this.applyMasterControls();
    // Immediately silence ringing sustain tails if a track was muted or solo-excluded
    try {
      if (!this.isTrackAudible('chords')) {
        this.wurlitzer?.stop();
        this.cp80?.stop();
      }
      if (!this.isTrackAudible('bass')) this.fingerBass?.stop();
      if (!this.isTrackAudible('lead') && !this.isTrackAudible('arp')) this.vibes?.stop();
      if (!this.isTrackAudible('vocals')) {
        this.stopActiveVocalPhrase(0.025);
        this.activeVocalLine = '';
      }
    } catch {
      // Ignore stop errors before sample packs finish loading
    }
  }

  public queueStateChange(next: MusicalState) {
    if (!this.isPlaying) {
      this.state = next;
      this.applyMasterControls();
      this.onStateApplied?.(next);
      return;
    }
    this.queuedState = next;
    this.emitSnapshot();
  }

  private lyriaBuffer: AudioBuffer | null = null;
  private lyriaSource: AudioBufferSourceNode | null = null;
  private lyriaGain: GainNode | null = null;
  private lyriaActive = false;
  private lyriaOverlay = true;
  private lyriaStartCtxTime = 0;
  private lyriaPauseOffset = 0;

  // Deterministic Bar-Locked Studio Vocal Bus (HPF + Warm LPF + Soft Comp + RMS Normalization)
  private vocalAnalysis: AnalyzedVocalStem | null = null;
  private vocalBusInput: GainNode | null = null;
  private vocalBusGain: GainNode | null = null;
  private activeVocalSource: AudioBufferSourceNode | null = null;
  private activeVocalEnvGain: GainNode | null = null;
  private activeVocalLine = '';
  private activeVocalTimers: number[] = [];
  private loopCycle = 0;

  private masterMuted = false;
  private micDucked = false;

  private applyMasterOutputGain(rampSec = 0.05) {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.masterMuted ? 0.0001 : this.micDucked ? 0.38 : 0.9;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, rampSec);
  }

  public setMasterMuted(muted: boolean) {
    this.masterMuted = muted;
    this.applyMasterOutputGain(0.03);
  }

  public setMicDucking(ducked: boolean) {
    this.micDucked = ducked;
    this.applyMasterOutputGain(ducked ? 0.04 : 0.08);
  }

  private ensureVocalBus(): GainNode | null {
    if (!this.ctx || !this.masterInput) return null;
    if (this.vocalBusInput && this.vocalBusGain) return this.vocalBusInput;

    const input = this.ctx.createGain();
    input.gain.value = 1.0;

    // Strip low rumble (<175Hz) so voice never clashes with kick/bass
    const hpf = this.ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = 175;
    hpf.Q.value = 0.7;

    // Silky studio top-end roll-off (no harsh broadcast sibilance)
    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = 9200;
    lpf.Q.value = 0.6;

    // Gentle glue compressor so vocal dynamics sit inside the pocket
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.008;
    comp.release.value = 0.14;

    const busGain = this.ctx.createGain();
    busGain.gain.value = this.getTargetVocalBusGain();

    input.connect(hpf);
    hpf.connect(lpf);
    lpf.connect(comp);
    comp.connect(busGain);
    busGain.connect(this.masterInput);
    if (this.reverbSend) {
      const vocalRev = this.ctx.createGain();
      vocalRev.gain.value = 0.28;
      busGain.connect(vocalRev);
      vocalRev.connect(this.reverbSend);
    }

    this.vocalBusInput = input;
    this.vocalBusGain = busGain;
    return input;
  }

  private getTargetVocalBusGain(): number {
    if (!this.isTrackAudible('vocals')) return 0.0001;
    const vol = this.state.tracks.vocals?.volume ?? 0.72;
    const norm = this.vocalAnalysis?.normalizationGain ?? 0.32;
    // Deterministic RMS-matched mix level (sits naturally inside the beat, never blasting)
    return Math.max(0.0001, Math.min(0.85, vol * norm * 1.05));
  }

  private clearVocalTimers() {
    for (const id of this.activeVocalTimers) window.clearTimeout(id);
    this.activeVocalTimers = [];
  }

  private stopActiveVocalPhrase(fadeSec = 0.025) {
    this.clearVocalTimers();
    const src = this.activeVocalSource;
    const env = this.activeVocalEnvGain;
    this.activeVocalSource = null;
    this.activeVocalEnvGain = null;
    if (!src) return;

    try {
      if (this.ctx && env) {
        const now = this.ctx.currentTime;
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
        env.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
        src.stop(now + fadeSec + 0.01);
      } else {
        src.stop();
      }
    } catch {
      // Ignore already-stopped source
    }
  }

  private triggerQuantizedVocalPhrase(phrase: QuantizedVocalPhrase, time: number) {
    if (!this.ctx || !this.lyriaBuffer || !this.vocalAnalysis) return;
    const bus = this.ensureVocalBus();
    if (!bus) return;

    this.stopActiveVocalPhrase(0.02);

    const renderedBpm = this.vocalAnalysis.renderedBpm || this.state.bpm;
    const bpmScale = this.state.bpm / Math.max(58, Math.min(180, renderedBpm));
    const rate = Math.max(0.85, Math.min(1.18, phrase.basePlaybackRate * bpmScale));

    // Exact bar slot duration at CURRENT live BPM so phrase NEVER bleeds into the next downbeat
    const currentSlotSec = (phrase.slotBeats * 60) / Math.max(58, Math.min(180, this.state.bpm));
    const maxAudioDur = Math.min(phrase.durationSec, Math.max(0.25, this.lyriaBuffer.duration - phrase.startSec));
    const playWallSec = Math.min(maxAudioDur / rate, currentSlotSec * 0.96);
    const playSourceDur = Math.max(0.2, playWallSec * rate);

    const src = this.ctx.createBufferSource();
    src.buffer = this.lyriaBuffer;
    src.playbackRate.setValueAtTime(rate, time);

    const detuneCents = computeKeyDetuneCents(this.vocalAnalysis.renderedKey, this.state.key);
    if (detuneCents !== 0) {
      src.detune.setValueAtTime(detuneCents, time);
    }

    const env = this.ctx.createGain();
    const fadeIn = Math.min(0.018, playWallSec * 0.15);
    const fadeOut = Math.min(0.075, playWallSec * 0.25);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(1.0, time + fadeIn);
    env.gain.setValueAtTime(1.0, Math.max(time + fadeIn, time + playWallSec - fadeOut));
    env.gain.linearRampToValueAtTime(0.0001, time + playWallSec);

    src.connect(env);
    env.connect(bus);

    src.start(time, phrase.startSec, playSourceDur);
    src.stop(time + playWallSec + 0.02);
    this.activeVocalSource = src;
    this.activeVocalEnvGain = env;
    this.trackActivity.vocals = 1;

    const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
    const showId = window.setTimeout(() => {
      if (this.isPlaying && this.isTrackAudible('vocals')) {
        this.activeVocalLine = phrase.text;
        this.emitSnapshot();
      }
    }, delayMs);
    const hideId = window.setTimeout(() => {
      if (this.activeVocalLine === phrase.text) {
        this.activeVocalLine = '';
        this.emitSnapshot();
      }
    }, delayMs + Math.max(250, playWallSec * 1000));
    this.activeVocalTimers.push(showId, hideId);
  }

  private updateLyriaMixParams() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.vocalBusGain) {
      this.vocalBusGain.gain.setTargetAtTime(this.getTargetVocalBusGain(), now, 0.03);
    }
    if (this.activeVocalSource && this.vocalAnalysis) {
      const detuneCents = computeKeyDetuneCents(this.vocalAnalysis.renderedKey, this.state.key);
      this.activeVocalSource.detune.setTargetAtTime(detuneCents, now, 0.05);
    }
  }

  private stopLyriaNode(saveOffset = true) {
    this.stopActiveVocalPhrase(0.02);
    if (this.lyriaSource) {
      if (saveOffset && this.ctx && this.lyriaBuffer) {
        const elapsed = Math.max(0, this.ctx.currentTime - this.lyriaStartCtxTime);
        this.lyriaPauseOffset = (this.lyriaPauseOffset + elapsed) % Math.max(0.1, this.lyriaBuffer.duration);
      }
      try {
        this.lyriaSource.stop();
        this.lyriaSource.disconnect();
      } catch {
        // Ignore
      }
      this.lyriaSource = null;
    }
    if (this.lyriaGain) {
      try {
        this.lyriaGain.disconnect();
      } catch {
        // Ignore
      }
      this.lyriaGain = null;
    }
  }

  // Used only for full-mix 30s Radio Master preview (overlay = false)
  private startLyriaNode(fadeSec = 0.16) {
    if (!this.ctx || !this.masterInput || !this.lyriaBuffer || this.lyriaOverlay) return;
    this.stopLyriaNode(false);
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.lyriaBuffer;
    src.loop = true;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.75, now + fadeSec);

    src.connect(g);
    g.connect(this.masterInput);

    const offset = this.lyriaPauseOffset % Math.max(0.1, this.lyriaBuffer.duration);
    src.start(now, offset);
    this.lyriaStartCtxTime = now;
    this.lyriaSource = src;
    this.lyriaGain = g;
  }

  public clearLyriaStage() {
    this.lyriaActive = false;
    this.lyriaOverlay = true;
    this.lyriaPauseOffset = 0;
    this.vocalAnalysis = null;
    this.activeVocalLine = '';
    this.stopLyriaNode(false);
    this.lyriaBuffer = null;
    this.emitSnapshot();
  }

  public setLyriaStageActive(active: boolean) {
    if (!this.lyriaBuffer) {
      this.lyriaActive = false;
      return;
    }
    this.lyriaActive = active;
    if (active) {
      if (!this.lyriaOverlay) {
        try {
          this.wurlitzer?.stop();
          this.fingerBass?.stop();
          this.vibes?.stop();
        } catch {
          // Ignore
        }
        if (this.isPlaying) this.startLyriaNode(0.18);
      }
    } else {
      this.stopLyriaNode(true);
      this.activeVocalLine = '';
    }
    this.emitSnapshot();
  }

  public async loadLyriaStageBase64(
    base64: string,
    opts?: { overlay?: boolean; bpm?: number; key?: string; timedLyrics?: TimedLyric[] }
  ): Promise<boolean> {
    const ctx = await this.ensureContext();
    try {
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const decoded = await ctx.decodeAudioData(bytes.buffer.slice(0));
      this.stopLyriaNode(false);
      this.lyriaBuffer = decoded;
      this.lyriaOverlay = opts?.overlay ?? true;
      this.activeVocalLine = '';

      if (this.lyriaOverlay) {
        const monoSamples = decoded.getChannelData(0);
        this.vocalAnalysis = analyzeAndQuantizeVocalStem(
          monoSamples,
          decoded.sampleRate,
          opts?.timedLyrics || [],
          opts?.bpm ?? this.state.bpm,
          opts?.key ?? this.state.key
        );
        this.ensureVocalBus();
        this.updateLyriaMixParams();
        this.loopCycle = 0;
        this.lyriaActive = true;
        if (!this.isPlaying) {
          await this.play();
        }
      } else {
        this.vocalAnalysis = null;
        this.lyriaPauseOffset = 0;
        try {
          this.wurlitzer?.stop();
          this.fingerBass?.stop();
          this.vibes?.stop();
        } catch {
          // Ignore
        }
        this.lyriaActive = true;
        if (!this.isPlaying) {
          await this.play();
        } else {
          this.startLyriaNode(0.18);
        }
      }
      this.emitSnapshot();
      return true;
    } catch {
      return false;
    }
  }

  private getLyriaCurrentTime(): number {
    if (!this.lyriaBuffer || this.lyriaOverlay) return 0;
    if (!this.lyriaActive || !this.isPlaying || !this.ctx || !this.lyriaSource) {
      return this.lyriaPauseOffset % Math.max(0.1, this.lyriaBuffer.duration);
    }
    const elapsed = Math.max(0, this.ctx.currentTime - this.lyriaStartCtxTime);
    return (this.lyriaPauseOffset + elapsed) % Math.max(0.1, this.lyriaBuffer.duration);
  }

  public async ensureContext(): Promise<AudioContext> {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback';
    } catch {
      // Ignore
    }

    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      this.ctx.onstatechange = () => {
        const st = this.ctx?.state;
        if (st === 'interrupted' || (st === 'suspended' && this.isPlaying)) {
          this.onInterrupted?.(true);
        } else if (st === 'running') {
          this.onInterrupted?.(false);
        }
      };

      const masterInput = this.ctx.createGain();
      masterInput.gain.value = 1.0;

      // Sidechain ducking bus for keys/chords/pads so kick breathes naturally
      const sidechainGain = this.ctx.createGain();
      sidechainGain.gain.value = 1.0;

      // Warm mastering EQ: gentle low-mid body + silky high-shelf roll-off (eliminates harshness!)
      const lowBody = this.ctx.createBiquadFilter();
      lowBody.type = 'peaking';
      lowBody.frequency.value = 180;
      lowBody.Q.value = 0.8;
      lowBody.gain.value = 2.2;

      const silkyShelf = this.ctx.createBiquadFilter();
      silkyShelf.type = 'highshelf';
      silkyShelf.frequency.value = 7800;
      silkyShelf.gain.value = -3.8;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 11500;
      filter.Q.value = 0.65;

      // Warm glue compressor
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 16;
      comp.ratio.value = 4.5;
      comp.attack.value = 0.006;
      comp.release.value = 0.16;

      const master = this.ctx.createGain();
      master.gain.value = 0.9;

      // Warm Stereo Algorithmic Plate Reverb (pure native ConvolverNode, generated in 2ms, zero noise bugs)
      const reverbSend = this.ctx.createGain();
      reverbSend.gain.value = 0.28;
      const revLen = Math.floor(this.ctx.sampleRate * 1.45);
      const revBuf = this.ctx.createBuffer(2, revLen, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const data = revBuf.getChannelData(ch);
        for (let i = 0; i < revLen; i++) {
          const decay = Math.pow(1 - i / revLen, 2.8);
          data[i] = (Math.random() * 2 - 1) * decay * 0.45;
        }
      }
      const convolver = this.ctx.createConvolver();
      convolver.buffer = revBuf;
      const revTone = this.ctx.createBiquadFilter();
      revTone.type = 'lowpass';
      revTone.frequency.value = 3400;
      const revReturn = this.ctx.createGain();
      revReturn.gain.value = 0.52;
      reverbSend.connect(convolver);
      convolver.connect(revTone);
      revTone.connect(revReturn);
      revReturn.connect(masterInput);

      // Tempo-Synced Warm Dotted-8th Tape Delay (adds lush stereo width to keys, leads, and vocals)
      const delaySend = this.ctx.createGain();
      delaySend.gain.value = 0.16;
      const delayNode = this.ctx.createDelay(1.2);
      delayNode.delayTime.value = Math.min(0.85, (0.75 * 60) / Math.max(58, this.state.bpm));
      const delayTone = this.ctx.createBiquadFilter();
      delayTone.type = 'lowpass';
      delayTone.frequency.value = 2300;
      const delayFeedback = this.ctx.createGain();
      delayFeedback.gain.value = 0.26;
      const delayReturn = this.ctx.createGain();
      delayReturn.gain.value = 0.42;
      delaySend.connect(delayNode);
      delayNode.connect(delayTone);
      delayTone.connect(delayFeedback);
      delayFeedback.connect(delayNode);
      delayTone.connect(delayReturn);
      delayReturn.connect(masterInput);

      // Stereo L/R metering
      const splitter = this.ctx.createChannelSplitter(2);
      const aL = this.ctx.createAnalyser();
      const aR = this.ctx.createAnalyser();
      aL.fftSize = 256;
      aR.fftSize = 256;

      sidechainGain.connect(masterInput);
      sidechainGain.connect(reverbSend);
      sidechainGain.connect(delaySend);
      masterInput.connect(lowBody);
      lowBody.connect(silkyShelf);
      silkyShelf.connect(filter);
      filter.connect(comp);
      comp.connect(master);
      master.connect(this.ctx.destination);
      master.connect(splitter);
      splitter.connect(aL, 0);
      splitter.connect(aR, 1);

      this.masterInput = masterInput;
      this.sidechainGain = sidechainGain;
      this.reverbSend = reverbSend;
      this.delaySend = delaySend;
      this.delayNode = delayNode;
      this.masterFilter = filter;
      this.masterGain = master;
      this.analyserL = aL;
      this.analyserR = aR;

      this.applyMasterControls();
      this.loadStudioSamplesInBackground();
    }

    if (this.ctx.state !== 'running') {
      await this.ctx.resume();
    }
    this.onInterrupted?.(false);
    return this.ctx;
  }

  private loadStudioSamplesInBackground() {
    if (!this.ctx || !this.masterInput || !this.sidechainGain || this.loadingSamples) return;
    this.loadingSamples = true;
    const storage = new CacheStorage('shower-fm-samples-v3');
    const ctx = this.ctx;
    const bus = this.masterInput;
    const scBus = this.sidechainGain;

    try {
      // Core sampled kits & studio instruments (cached persistently in browser CacheStorage)
      const d808 = new DrumMachine(ctx, { instrument: 'TR-808', destination: bus, storage, volume: 96 });
      d808.load.then(() => { this.drums808 = d808; this.loadedFlags.drums808 = true; }).catch(() => {});

      const lm2 = new DrumMachine(ctx, { instrument: 'LM-2', destination: bus, storage, volume: 96 });
      lm2.load.then(() => { this.drumsLm2 = lm2; this.loadedFlags.drumsLm2 = true; }).catch(() => {});

      const wurl = new ElectricPiano(ctx, { instrument: 'WurlitzerEP200', destination: scBus, storage, volume: 88 });
      wurl.load.then(() => { this.wurlitzer = wurl; this.loadedFlags.wurlitzer = true; }).catch(() => {});

      const cp = new ElectricPiano(ctx, { instrument: 'CP80', destination: scBus, storage, volume: 86 });
      cp.load.then(() => { this.cp80 = cp; this.loadedFlags.cp80 = true; }).catch(() => {});

      const bass = new Soundfont(ctx, { instrument: 'electric_bass_finger', destination: bus, storage, volume: 94 });
      bass.load.then(() => { this.fingerBass = bass; this.loadedFlags.fingerBass = true; }).catch(() => {});

      const vib = new Mallet(ctx, { instrument: 'Vibraphone - Soft Mallets', destination: scBus, storage, volume: 84 });
      vib.load.then(() => { this.vibes = vib; this.loadedFlags.vibes = true; }).catch(() => {});
    } catch {
      // Clean warm fallback continues seamlessly
    }
  }

  public applyMasterControls() {
    if (!this.ctx || !this.masterFilter) return;
    const now = this.ctx.currentTime;
    const cutoffHz = 360 * Math.pow(36, Math.max(0.05, Math.min(1, this.state.filterCutoff)));
    this.masterFilter.frequency.setTargetAtTime(cutoffHz, now, 0.035);
    if (this.reverbSend) {
      this.reverbSend.gain.setTargetAtTime(Math.max(0.04, Math.min(0.7, this.state.reverbMix ?? 0.32)), now, 0.05);
    }
    if (this.delayNode) {
      const dotted8th = Math.min(0.85, (0.75 * 60) / Math.max(58, Math.min(180, this.state.bpm)));
      this.delayNode.delayTime.setTargetAtTime(dotted8th, now, 0.08);
    }
    if (this.delaySend) {
      const wet = this.state.kit === 'cinematic' || this.state.kit === 'lofi' ? 0.22 : 0.13;
      this.delaySend.gain.setTargetAtTime(wet, now, 0.06);
    }
    this.updateLyriaMixParams();
  }

  public async play() {
    const ctx = await this.ensureContext();
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.nextNoteTime = ctx.currentTime + 0.04;
    if (this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(ctx.currentTime);
      this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), ctx.currentTime);
      this.masterGain.gain.linearRampToValueAtTime(this.masterMuted ? 0.0001 : 0.9, ctx.currentTime + 0.02);
    }
    if (this.lyriaActive && this.lyriaBuffer) {
      this.startLyriaNode(0.12);
    }
    this.timerId = window.setInterval(() => this.scheduler(), 25);
    this.emitSnapshot();
  }

  public pause() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.stopLyriaNode(true);
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);
      this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.025);
    }
    this.emitSnapshot();
  }

  public async togglePlay(): Promise<boolean> {
    if (this.isPlaying) {
      this.pause();
      return false;
    }
    await this.play();
    return true;
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public async auditionNote(midi: number) {
    const ctx = await this.ensureContext();
    const now = ctx.currentTime;
    if (this.loadedFlags.wurlitzer && this.wurlitzer) {
      this.wurlitzer.start({ note: midi, time: now, duration: 0.45, velocity: 82 });
    } else {
      this.playWarmFallbackNote(ctx, midi, now, 0.42, 0.55, 'chords', 0);
    }
  }

  public async auditionChord(midis: number[]) {
    const ctx = await this.ensureContext();
    const now = ctx.currentTime;
    midis.forEach((m, idx) => {
      const t = now + idx * 0.018; // gentle human strum
      if (this.loadedFlags.wurlitzer && this.wurlitzer) {
        this.wurlitzer.start({ note: m, time: t, duration: 0.75, velocity: 74 });
      } else {
        this.playWarmFallbackNote(ctx, m, t, 0.7, 0.48, 'chords', 0);
      }
    });
  }

  public getSnapshot(): TransportSnapshot {
    const { dbLeft, dbRight } = this.getMeterLevels();
    for (const key of Object.keys(this.trackActivity) as TrackId[]) {
      this.trackActivity[key] = Math.max(0, this.trackActivity[key] * 0.91);
    }
    return {
      isPlaying: this.isPlaying,
      step: this.currentStep,
      bar: Math.floor(this.currentStep / 16),
      beat: Math.floor((this.currentStep % 16) / 4),
      dbLeft,
      dbRight,
      trackActivity: { ...this.trackActivity },
      queuedBar: this.queuedState ? ((Math.floor(this.currentStep / 16) + 1) % 4) + 1 : null,
      lyriaActive: this.lyriaActive && Boolean(this.lyriaBuffer),
      lyriaTime: this.getLyriaCurrentTime(),
      activeVocalLine: this.activeVocalLine,
    };
  }

  private getMeterLevels(): { dbLeft: number; dbRight: number } {
    if (!this.analyserL || !this.analyserR || !this.isPlaying) {
      return { dbLeft: -60, dbRight: -60 };
    }
    this.analyserL.getFloatTimeDomainData(this.meterBufL);
    this.analyserR.getFloatTimeDomainData(this.meterBufR);
    const rmsL = Math.sqrt(this.meterBufL.reduce((s, v) => s + v * v, 0) / this.meterBufL.length);
    const rmsR = Math.sqrt(this.meterBufR.reduce((s, v) => s + v * v, 0) / this.meterBufR.length);
    const toDb = (r: number) => Math.max(-60, Math.min(0, 20 * Math.log10(Math.max(1e-4, r))));
    return { dbLeft: toDb(rmsL), dbRight: toDb(rmsR) };
  }

  private emitSnapshot() {
    const snap = this.getSnapshot();
    this.onStepListeners.forEach((fn) => fn(snap));
  }

  private emitVisualNote(ev: VisualNoteEvent, delayMs: number) {
    window.setTimeout(() => {
      this.onVisualNoteListeners.forEach((fn) => fn(ev));
    }, Math.max(0, delayMs));
  }

  public suspendForBackground() {
    this.wasPlayingBeforeBackground = this.isPlaying;
    this.stopLyriaNode(true);
    if (!this.ctx) return;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    try {
      this.wurlitzer?.stop();
      this.fingerBass?.stop();
      this.vibes?.stop();
    } catch {
      // Ignore
    }
    if (this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(0.0001, now);
    }
    if (this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  public async resumeFromBackground() {
    if (!this.ctx) return;
    if (!this.wasPlayingBeforeBackground) return;
    this.wasPlayingBeforeBackground = false;
    if (!this.isPlaying) return;
    try {
      if (this.ctx.state !== 'running') {
        await this.ctx.resume();
      }
    } catch {
      return;
    }
    this.nextNoteTime = this.ctx.currentTime + 0.08;
    if (this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(0.0001, now);
      this.masterGain.gain.linearRampToValueAtTime(this.masterMuted ? 0.0001 : 0.9, now + 0.08);
    }
    if (this.lyriaActive && this.lyriaBuffer) {
      this.startLyriaNode(0.14);
    }
    if (this.timerId === null) {
      this.timerId = window.setInterval(() => this.scheduler(), 25);
    }
  }

  private scheduler() {
    if (!this.ctx || !this.isPlaying || document.hidden || this.ctx.state !== 'running') return;
    // Prevent catch-up burst wall of notes when returning from background/lockscreen
    if (this.nextNoteTime < this.ctx.currentTime - 0.18) {
      this.nextNoteTime = this.ctx.currentTime + 0.05;
    }
    const lookahead = 0.11;
    let guard = 0;
    while (this.nextNoteTime < this.ctx.currentTime + lookahead && guard < 4) {
      this.scheduleStep(this.currentStep, this.nextNoteTime);
      this.advanceStep();
      guard++;
    }
  }

  private advanceStep() {
    const secondsPerBeat = 60 / Math.max(58, Math.min(180, this.state.bpm));
    const sixteenth = secondsPerBeat / 4;
    const isOdd = this.currentStep % 2 === 1;
    const swingOffset = this.state.swing * sixteenth * 0.45;
    this.nextNoteTime += isOdd ? sixteenth - swingOffset : sixteenth + swingOffset;
    const prevStep = this.currentStep;
    this.currentStep = (this.currentStep + 1) % 64;
    if (prevStep === 63 && this.currentStep === 0) {
      this.loopCycle = (this.loopCycle + 1) % 64;
    }

    if (this.queuedState) {
      const harmonyChanged =
        this.queuedState.key !== this.state.key ||
        this.queuedState.mode !== this.state.mode ||
        this.queuedState.chords.join('|') !== this.state.chords.join('|');
      const shouldDrop = harmonyChanged ? this.currentStep === 0 : this.currentStep % 16 === 0;
      if (shouldDrop) {
        this.state = this.queuedState;
        this.queuedState = null;
        this.applyMasterControls();
        this.triggerSilkyTransitionBloom(this.nextNoteTime);
        this.onStateApplied?.(this.state);
      }
    }
  }

  private triggerSilkyTransitionBloom(time: number) {
    if (!this.ctx || !this.masterFilter) return;
    const targetHz = 360 * Math.pow(36, Math.max(0.05, Math.min(1, this.state.filterCutoff)));
    const dipHz = Math.max(650, targetHz * 0.42);
    this.masterFilter.frequency.cancelScheduledValues(time);
    this.masterFilter.frequency.setValueAtTime(dipHz, time);
    this.masterFilter.frequency.exponentialRampToValueAtTime(targetHz, time + 0.34);
  }

  private isTrackAudible(id: TrackId): boolean {
    const t = this.state.tracks[id];
    if (!t || !t.enabled || t.muted) return false;
    const anySolo = Object.values(this.state.tracks).some((tr) => tr.solo && tr.enabled && !tr.muted);
    return anySolo ? t.solo : true;
  }

  private getActiveDrumMachine(): DrumMachine | null {
    const useLm2 = this.state.kit === 'disco' || this.state.kit === 'jazz' || this.state.kit === 'house909';
    if (useLm2 && this.loadedFlags.drumsLm2 && this.drumsLm2) return this.drumsLm2;
    if (this.loadedFlags.drums808 && this.drums808) return this.drums808;
    if (this.loadedFlags.drumsLm2 && this.drumsLm2) return this.drumsLm2;
    return null;
  }

  public getVisualStepFloat(): number {
    if (!this.ctx || !this.isPlaying || this.ctx.state !== 'running') {
      return this.frozenStepFloat;
    }
    const now = this.ctx.currentTime;
    const stepDur = 60 / Math.max(58, Math.min(180, this.state.bpm)) / 4;
    const tl = this.stepTimeline;
    if (tl.length === 0) return this.frozenStepFloat;

    let prev: { step: number; time: number } | null = null;
    let next: { step: number; time: number } | null = null;
    for (let i = 0; i < tl.length; i++) {
      if (tl[i].time <= now) {
        prev = tl[i];
      } else {
        next = tl[i];
        break;
      }
    }

    let stepFloat = this.frozenStepFloat;
    if (prev && next) {
      const span = Math.max(0.005, next.time - prev.time);
      const frac = Math.max(0, Math.min(1, (now - prev.time) / span));
      stepFloat = (prev.step + frac) % 64;
    } else if (next) {
      const delta = (next.time - now) / stepDur;
      stepFloat = (((next.step - delta) % 64) + 64) % 64;
    } else if (prev) {
      const delta = (now - prev.time) / stepDur;
      stepFloat = (((prev.step + delta) % 64) + 64) % 64;
    }
    this.frozenStepFloat = stepFloat;
    return stepFloat;
  }

  public resetTransportPosition() {
    this.currentStep = 0;
    this.loopCycle = 0;
    this.stepTimeline = [];
    this.frozenStepFloat = 0;
    this.stopActiveVocalPhrase(0.02);
    this.activeVocalLine = '';
    if (this.ctx && this.isPlaying) {
      this.nextNoteTime = this.ctx.currentTime + 0.05;
    }
  }

  private scheduleStep(step: number, time: number) {
    if (!this.ctx || !this.masterInput) return;
    // Record exact audio hardware timestamp for 0ms-drift 3D visual sync
    this.stepTimeline.push({ step, time });
    if (this.stepTimeline.length > 20) {
      this.stepTimeline.splice(0, this.stepTimeline.length - 20);
    }

    const secondsPer16th = 60 / Math.max(58, Math.min(180, this.state.bpm)) / 4;
    const delayMs = (time - this.ctx.currentTime) * 1000;
    const silentMidi = this.lyriaActive && Boolean(this.lyriaBuffer) && !this.lyriaOverlay;

    // 0. Deterministic Bar-Locked Vocal Phrase Trigger (fires strictly on exact Bar downbeats!)
    if (
      this.lyriaOverlay &&
      this.lyriaActive &&
      this.lyriaBuffer &&
      this.vocalAnalysis &&
      this.vocalAnalysis.phrases.length > 0 &&
      this.isTrackAudible('vocals') &&
      step % 16 === 0
    ) {
      const cycleMod = this.loopCycle % this.vocalAnalysis.cycleCount;
      const phrase = this.vocalAnalysis.phrases.find(
        (p) => p.triggerStep === step && p.cycleIndex === cycleMod
      );
      if (phrase) {
        this.triggerQuantizedVocalPhrase(phrase, time);
      }
    }

    // 1. Sampled Studio Drums
    if (this.isTrackAudible('drums')) {
      const vol = this.state.tracks.drums.volume;
      const hit = this.state.drums[step];
      const dm = this.getActiveDrumMachine();
      const humanize = (Math.random() - 0.5) * 0.008;
      const t = Math.max(this.ctx.currentTime, time + humanize);

      if (hit?.kick) {
        if (!silentMidi) {
          if (dm) {
            dm.start({ note: 'kick', time: t, velocity: Math.round(hit.kick * vol * 115) });
          } else {
            this.playWarmKick(this.ctx, t, hit.kick * vol);
          }
          if (this.sidechainGain && hit.kick > 0.65) {
            this.sidechainGain.gain.cancelScheduledValues(t);
            this.sidechainGain.gain.setValueAtTime(0.76, t);
            this.sidechainGain.gain.exponentialRampToValueAtTime(1.0, t + secondsPer16th * 2.2);
          }
        }
        this.trackActivity.drums = 1;
        this.emitVisualNote({ track: 'drums', midi: 36, velocity: hit.kick, durationSteps: 2, drumKind: 'kick' }, delayMs);
      }

      if (hit?.snare) {
        if (!silentMidi) {
          if (dm) {
            dm.start({ note: 'snare', time: t, velocity: Math.round(hit.snare * vol * 108) });
          } else {
            this.playWarmSnare(this.ctx, t, hit.snare * vol);
          }
        }
        this.trackActivity.drums = Math.max(this.trackActivity.drums, 0.85);
        this.emitVisualNote({ track: 'drums', midi: 38, velocity: hit.snare, durationSteps: 1, drumKind: 'snare' }, delayMs);
      }

      if (hit?.hat) {
        if (!silentMidi) {
          if (dm) {
            dm.start({ note: 'hihat-close', time: t, velocity: Math.round(hit.hat * vol * 88) });
          } else {
            this.playWarmHat(this.ctx, t, hit.hat * vol * 0.55);
          }
        }
        this.trackActivity.drums = Math.max(this.trackActivity.drums, 0.45);
        this.emitVisualNote({ track: 'drums', midi: 42, velocity: hit.hat, durationSteps: 1, drumKind: 'hat' }, delayMs);
      }

      if (hit?.perc) {
        if (!silentMidi) {
          if (dm) {
            dm.start({ note: 'clap', time: t, velocity: Math.round(hit.perc * vol * 86) });
          } else {
            this.playWarmPerc(this.ctx, t, hit.perc * vol);
          }
        }
        this.trackActivity.drums = Math.max(this.trackActivity.drums, 0.65);
        this.emitVisualNote({ track: 'drums', midi: 47, velocity: hit.perc, durationSteps: 1, drumKind: 'perc' }, delayMs);
      }
    }

    // 2. Melodic & Harmonic Instrument Tracks
    (['bass', 'chords', 'lead', 'arp'] as const).forEach((trackId) => {
      if (!this.isTrackAudible(trackId)) return;
      const track = this.state.tracks[trackId];
      const stepNotes = track.notes.filter((n) => n.step === step);
      if (stepNotes.length === 0) return;

      this.trackActivity[trackId] = 1;
      stepNotes.forEach((note, idx) => {
        const durSec = Math.max(0.08, note.duration * secondsPer16th * 0.94);
        const vel = Math.max(0.08, Math.min(1, note.velocity * track.volume));
        const strum = trackId === 'chords' ? idx * 0.014 : (Math.random() - 0.5) * 0.006;
        const t = Math.max(this.ctx!.currentTime, time + strum);
        const velMidi = Math.round(vel * 105);

        this.emitVisualNote(
          { track: trackId, midi: note.midi, velocity: vel, durationSteps: note.duration },
          delayMs
        );

        if (silentMidi) return;

        const timbre = track.timbre || '';
        if (trackId === 'chords') {
          if (/synth|pad|juno|analog|brass|string/i.test(timbre) || this.state.kit === 'cinematic') {
            this.playAnalogSynthPad(this.ctx!, note.midi, t, durSec, vel, track.pan);
            return;
          }
          const preferCp80 =
            /cp80|grand|piano/i.test(timbre) || this.state.kit === 'disco' || this.state.kit === 'jazz';
          if (preferCp80 && this.loadedFlags.cp80 && this.cp80) {
            this.cp80.start({ note: note.midi, time: t, duration: durSec, velocity: velMidi });
            return;
          }
          if (this.loadedFlags.wurlitzer && this.wurlitzer) {
            this.wurlitzer.start({ note: note.midi, time: t, duration: durSec, velocity: velMidi });
            return;
          }
        } else if (trackId === 'bass') {
          const preferSub =
            /808|sub|log|reese|synth/i.test(timbre) ||
            this.state.kit === 'amapiano' ||
            this.state.kit === 'house909';
          if (preferSub) {
            this.playDeepSubBass(this.ctx!, note.midi, t, durSec, vel, /log/i.test(timbre) || this.state.kit === 'amapiano');
            return;
          }
          if (this.loadedFlags.fingerBass && this.fingerBass) {
            this.fingerBass.start({ note: note.midi, time: t, duration: durSec, velocity: velMidi });
            return;
          }
        } else if (trackId === 'lead' || trackId === 'arp') {
          if (/synth|pluck|saw|analog|brass/i.test(timbre) || this.state.kit === 'cinematic') {
            this.playAnalogPluckLead(this.ctx!, note.midi, t, durSec, vel, track.pan);
            return;
          }
          if (this.loadedFlags.vibes && this.vibes) {
            this.vibes.start({ note: note.midi, time: t, duration: durSec, velocity: velMidi });
            return;
          }
        }

        // Warm soft fallback while samples finish caching (<400ms on first load)
        this.playWarmFallbackNote(this.ctx!, note.midi, t, durSec, vel, trackId, track.pan);
      });
    });

    window.setTimeout(() => this.emitSnapshot(), Math.max(0, delayMs));
  }

  // Lush detuned Juno-style analog poly-synth pad (for Synthwave, Ambient, Cinematic, Trap pads)
  private playAnalogSynthPad(
    ctx: AudioContext,
    midi: number,
    time: number,
    duration: number,
    velocity: number,
    panValue: number
  ) {
    if (!this.sidechainGain) return;
    const freq = midiToFreq(midi);
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.0045, time); // Warm analog chorus detune

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(620, time);
    filter.frequency.exponentialRampToValueAtTime(1950, time + Math.min(0.28, duration * 0.4));
    filter.frequency.exponentialRampToValueAtTime(840, time + duration + 0.14);

    const gain = ctx.createGain();
    const peak = Math.max(0.001, velocity * 0.095);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + Math.min(0.09, duration * 0.25));
    gain.gain.setValueAtTime(peak * 0.85, time + duration);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration + 0.22);

    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, panValue));

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(pan);
    pan.connect(this.sidechainGain);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + duration + 0.25);
    osc2.stop(time + duration + 0.25);
  }

  // Silky resonant analog synth lead / arp pluck
  private playAnalogPluckLead(
    ctx: AudioContext,
    midi: number,
    time: number,
    duration: number,
    velocity: number,
    panValue: number
  ) {
    if (!this.sidechainGain) return;
    const freq = midiToFreq(midi);
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 2.6;
    filter.frequency.setValueAtTime(3400, time);
    filter.frequency.exponentialRampToValueAtTime(920, time + Math.min(0.22, duration));

    const gain = ctx.createGain();
    const peak = Math.max(0.001, velocity * 0.12);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration + 0.12);

    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, panValue));

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(pan);
    pan.connect(this.sidechainGain);

    osc.start(time);
    osc.stop(time + duration + 0.15);
  }

  // Punchy 808 Sub or Amapiano Log Drum bass (warm sine + triangle harmonic body)
  private playDeepSubBass(
    ctx: AudioContext,
    midi: number,
    time: number,
    duration: number,
    velocity: number,
    isLogDrum: boolean
  ) {
    if (!this.masterInput) return;
    const freq = midiToFreq(midi);
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    osc.type = 'sine';
    overtone.type = 'triangle';

    if (isLogDrum) {
      osc.frequency.setValueAtTime(freq * 1.55, time);
      osc.frequency.exponentialRampToValueAtTime(freq, time + 0.052);
      overtone.frequency.setValueAtTime(freq * 2.0, time);
    } else {
      osc.frequency.setValueAtTime(freq * 1.18, time);
      osc.frequency.exponentialRampToValueAtTime(freq, time + 0.032);
      overtone.frequency.setValueAtTime(freq * 2.0, time);
    }

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(isLogDrum ? 560 : 380, time);

    const gain = ctx.createGain();
    const peak = Math.max(0.001, velocity * (isLogDrum ? 0.44 : 0.42));
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration + 0.12);

    const ovGain = ctx.createGain();
    ovGain.gain.value = isLogDrum ? 0.24 : 0.16;

    osc.connect(filter);
    overtone.connect(ovGain);
    ovGain.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterInput);

    osc.start(time);
    overtone.start(time);
    osc.stop(time + duration + 0.14);
    overtone.stop(time + duration + 0.14);
  }

  private playWarmFallbackNote(
    ctx: AudioContext,
    midi: number,
    time: number,
    duration: number,
    velocity: number,
    trackId: TrackId,
    panValue: number
  ) {
    if (!this.masterInput || !this.sidechainGain) return;
    const freq = midiToFreq(midi);
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, panValue));

    osc.type = trackId === 'bass' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    if (trackId === 'bass' && this.state.kit === 'amapiano') {
      osc.frequency.setValueAtTime(freq * 1.4, time);
      osc.frequency.exponentialRampToValueAtTime(freq, time + 0.05);
    }

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(trackId === 'bass' ? 420 : trackId === 'vocals' ? 1400 : 1850, time);

    const peak = Math.max(0.001, velocity * (trackId === 'chords' ? 0.12 : trackId === 'bass' ? 0.36 : 0.16));
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + (trackId === 'vocals' ? 0.045 : 0.012));
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration + 0.08);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(pan);
    pan.connect(trackId === 'bass' ? this.masterInput : this.sidechainGain);
    osc.start(time);
    osc.stop(time + duration + 0.1);
  }

  private playWarmKick(ctx: AudioContext, time: number, gainVal: number) {
    if (!this.masterInput) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(124, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.085);
    g.gain.setValueAtTime(Math.max(0.001, gainVal * 0.56), time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.24);
    osc.connect(g);
    g.connect(this.masterInput);
    osc.start(time);
    osc.stop(time + 0.26);
  }

  // Soft tonal rimshot (zero white-noise static!)
  private playWarmSnare(ctx: AudioContext, time: number, gainVal: number) {
    if (!this.masterInput) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(280, time);
    osc.frequency.exponentialRampToValueAtTime(140, time + 0.055);
    g.gain.setValueAtTime(Math.max(0.001, gainVal * 0.2), time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.075);
    osc.connect(g);
    g.connect(this.masterInput);
    osc.start(time);
    osc.stop(time + 0.085);
  }

  // Soft muted metallic tick (zero white-noise static!)
  private playWarmHat(ctx: AudioContext, time: number, gainVal: number) {
    if (!this.masterInput) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1480, time);
    osc.frequency.exponentialRampToValueAtTime(920, time + 0.025);
    g.gain.setValueAtTime(Math.max(0.001, gainVal * 0.07), time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.03);
    osc.connect(g);
    g.connect(this.masterInput);
    osc.start(time);
    osc.stop(time + 0.035);
  }

  private playWarmPerc(ctx: AudioContext, time: number, gainVal: number) {
    if (!this.masterInput) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, time);
    osc.frequency.exponentialRampToValueAtTime(98, time + 0.06);
    g.gain.setValueAtTime(Math.max(0.001, gainVal * 0.24), time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.08);
    osc.connect(g);
    g.connect(this.masterInput);
    osc.start(time);
    osc.stop(time + 0.09);
  }
}
