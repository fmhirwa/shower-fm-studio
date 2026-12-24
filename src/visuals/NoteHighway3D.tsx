import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import gsap from 'gsap';
import type {
  MusicalState,
  TrackId,
  TransportSnapshot,
} from '@/engine/types';

export interface LiveVoiceState {
  active: boolean;
  level: number;
  midi: number | null;
}

interface NoteHighway3DProps {
  state: MusicalState;
  isActiveStage: boolean;
  activeLyric: string;
  isThinking: boolean;
  getVisualStepFloat: () => number;
  transportRef: React.MutableRefObject<TransportSnapshot>;
  liveVoiceRef: React.MutableRefObject<LiveVoiceState>;
  dropPulseKey: number;
}

/**
 * Unified 360° Circular Ribbon Tunnel Geometry (Portrait-First 390x844 Safe!)
 *
 * Every sound in the mix travels as a sleek luminous ribbon line hugging ONE circular tunnel
 * (radius R = 3.15, centered at y = -0.15) straight into ONE glowing Circular Playhead Ring at HIT_Z:
 *   - Bottom floor (4 lanes inside bottom arc): Chords (warm amber) & Bass (electric cyan) -> 4 Bottom Hit Pads
 *   - Left wall rail (theta = PI ± 0.22):       Snare & Perc lines -> Left Playhead Arc
 *   - Right wall rail (theta = 0 ± 0.22):       Hi-Hat lines       -> Right Playhead Arc
 *   - Top ceiling arch (theta = PI/2 ± 0.55):   Lead, Arp & Live Hum melody lines -> Top Playhead Arc
 *   - Kick:                                     Subtle coral pulse radiating through the whole Playhead Ring
 *
 * Length of EVERY line = exact audible note duration.
 * Impact with the Playhead Ring happens at delta === 0 (0.00ms audio-clock lag!).
 */
const LANE_COUNT = 4;
const TUNNEL_RADIUS = 3.15;
const TUNNEL_CENTER_Y = -0.15;
const FLOOR_Y = TUNNEL_CENTER_Y - TUNNEL_RADIUS + 0.12; // -3.18
const HIGHWAY_WIDTH = 4.6;
const LANE_WIDTH = HIGHWAY_WIDTH / LANE_COUNT; // 1.15
const HIT_Z = -1.1; // Exact Playhead Ring plane — 100% visible inside 390x844 portrait viewport!
const SPAWN_Z = -90;
const LOOKAHEAD_STEPS = 24;
const STEP_SPACING = (HIT_Z - SPAWN_Z) / LOOKAHEAD_STEPS;

function laneToX(lane: number): number {
  const clamped = Math.max(0, Math.min(LANE_COUNT - 1, lane));
  return -HIGHWAY_WIDTH / 2 + LANE_WIDTH * (clamped + 0.5);
}

function midiToFloorLane(midi: number, track: 'bass' | 'chords'): number {
  if (track === 'bass') return midi < 43 ? 0 : 1;
  const norm = Math.max(0, Math.min(1, (midi - 48) / 24));
  return Math.min(3, Math.floor(norm * 4));
}

function isTrackAudible(st: MusicalState, id: TrackId): boolean {
  const tr = st.tracks[id];
  if (!tr || !tr.enabled || tr.muted || tr.volume < 0.08) return false;
  const anySolo = Object.values(st.tracks).some((t) => t.solo && t.enabled && !t.muted);
  return anySolo ? tr.solo : true;
}

function cyclicStepDelta(noteStep: number, duration: number, stepFloat: number): number {
  let delta = (((noteStep - stepFloat) % 64) + 64) % 64;
  if (delta > 64 - duration - 1.5) {
    delta -= 64;
  }
  return delta;
}

const AURORA_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

const AURORA_FRAG = `
  uniform float uTime;
  uniform float uEnergy;
  uniform float uPulse;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv - 0.5;
    p.x *= 1.35;
    float d = length(p);
    float ang = atan(p.y, p.x);

    float w1 = sin(p.x * 2.0 + p.y * 1.5 + uTime * 0.16) * 0.5 + 0.5;
    float w2 = sin(p.x * -1.4 + p.y * 2.3 - uTime * 0.12 + w1 * 1.2) * 0.5 + 0.5;
    float sweep = sin(ang * 2.0 + uTime * 0.18 + d * 1.8) * 0.5 + 0.5;

    vec3 col = mix(uColorB, uColorC, pow(w1, 1.6) * (0.38 + uEnergy * 0.3));
    float core = exp(-d * (2.5 - uEnergy * 0.4));
    col = mix(col, uColorA, clamp(core * 0.78 + w2 * 0.2 * (1.0 - smoothstep(0.15, 1.15, d)), 0.0, 1.0));
    col += uColorA * pow(sweep, 4.5) * smoothstep(0.12, 0.88, d) * (0.09 + uEnergy * 0.13);
    col += vec3(1.0, 0.95, 0.9) * exp(-d * 7.5) * (0.22 + uPulse * 0.34);
    col *= 1.0 - smoothstep(0.55, 1.42, d) * 0.58;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const RING_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RING_FRAG = `
  uniform float uTime;
  uniform float uPhase;
  uniform float uPulse;
  uniform vec3 uColor;
  uniform float uThickness;
  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    float ang = atan(p.y, p.x);

    float ringDist = abs(r - 0.82);
    float core = exp(-ringDist * (1.0 / uThickness));
    float halo = exp(-ringDist * 18.0) * 0.2;

    float comet = pow(max(0.0, sin(ang - uTime * 1.05 - uPhase)), 18.0);
    float flare = comet * exp(-ringDist * 26.0) * (0.8 + uPulse * 0.85);

    vec3 col = uColor * (core * (0.72 + uPulse * 0.42) + halo) + vec3(1.0, 0.97, 0.94) * (core * 0.3 + flare);
    float alpha = clamp((core + halo * 0.55 + flare) * 0.74, 0.0, 0.9);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

const ROAD_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ROAD_FRAG = `
  uniform float uPulse;
  uniform float uScroll;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    float x = vUv.x;
    float y = vUv.y;

    float lanePos = x * 4.0;
    float laneIdx = floor(lanePos);
    float laneFrac = fract(lanePos);

    float altShade = mod(laneIdx, 2.0) * 0.05;
    float divider = smoothstep(0.016, 0.0, laneFrac) + smoothstep(0.984, 1.0, laneFrac);
    float edge = smoothstep(0.016, 0.0, x) + smoothstep(0.984, 1.0, x);
    float beatGrid = smoothstep(0.96, 1.0, cos((y * 6.0 + uScroll * 0.25) * 6.2831853)) * 0.22;
    float horizon = smoothstep(0.42, 1.0, y);
    float nearFade = smoothstep(0.0, 0.06, y);

    vec3 base = mix(uColor * (0.2 + altShade), vec3(1.0, 0.96, 0.92), horizon * 0.48);
    vec3 col = base * (0.32 + uPulse * 0.24) + vec3(1.0, 0.97, 0.95) * (edge * 0.52 + divider * 0.14 + beatGrid);
    float alpha = clamp((0.15 + altShade + edge * 0.35 + divider * 0.12 + beatGrid * 0.32 + horizon * 0.4) * nearFade * (1.0 - smoothstep(0.96, 1.0, y) * 0.8), 0.0, 0.75);
    gl_FragColor = vec4(col, alpha);
  }
`;

const DUMMY = new THREE.Object3D();

class SyncedInstancePool {
  public mesh: THREE.InstancedMesh;
  private capacity: number;
  private count = 0;

  constructor(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, capacity = 72) {
    this.capacity = capacity;
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.resetFrame();
    this.commit();
    parent.add(this.mesh);
  }

  public resetFrame() {
    this.count = 0;
  }

  public push(x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0) {
    if (this.count >= this.capacity) return;
    DUMMY.position.set(x, y, z);
    DUMMY.rotation.set(rx, ry, rz);
    DUMMY.scale.set(sx, sy, sz);
    DUMMY.updateMatrix();
    this.mesh.setMatrixAt(this.count++, DUMMY.matrix);
  }

  public commit() {
    for (let i = this.count; i < this.capacity; i++) {
      DUMMY.position.set(0, -999, 999);
      DUMMY.scale.setScalar(0.001);
      DUMMY.updateMatrix();
      this.mesh.setMatrixAt(i, DUMMY.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export function NoteHighway3D({
  state,
  isActiveStage,
  activeLyric,
  isThinking,
  getVisualStepFloat,
  transportRef,
  liveVoiceRef,
  dropPulseKey,
}: NoteHighway3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const matrixCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<MusicalState>(state);
  const isActiveStageRef = useRef<boolean>(isActiveStage);
  const activeLyricRef = useRef<string>(activeLyric);
  const isThinkingRef = useRef<boolean>(isThinking);
  const getStepRef = useRef<() => number>(getVisualStepFloat);
  const shimmerRef = useRef<number>(0);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

  stateRef.current = state;
  isActiveStageRef.current = isActiveStage;
  activeLyricRef.current = activeLyric;
  isThinkingRef.current = isThinking;
  getStepRef.current = getVisualStepFloat;

  useEffect(() => {
    shimmerRef.current = 1.0;
    const cam = cameraRef.current;
    if (!cam) return;
    const baseFov = cam.aspect < 0.85 ? 58 : 50;
    gsap.to(cam, {
      fov: baseFov + 1.8,
      duration: 0.26,
      ease: 'sine.out',
      onUpdate: () => cam.updateProjectionMatrix(),
      onComplete: () => {
        gsap.to(cam, {
          fov: baseFov,
          duration: 0.85,
          ease: 'power2.out',
          onUpdate: () => cam.updateProjectionMatrix(),
        });
      },
    });
  }, [dropPulseKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      return;
    }

    const onContextLost = (e: Event) => e.preventDefault();
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const initAspect = Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight);
    const isPortrait = () => camera.aspect < 0.85;
    const camera = new THREE.PerspectiveCamera(initAspect < 0.85 ? 58 : 50, initAspect, 0.1, 240);
    camera.position.set(0, 0.55, initAspect < 0.85 ? 13.8 : 11.2);
    cameraRef.current = camera;

    // 1. Atmospheric Horizon Sky
    const bgUniforms = {
      uTime: { value: 0 },
      uEnergy: { value: 0.22 },
      uPulse: { value: 0 },
      uColorA: { value: new THREE.Color(stateRef.current.palette.horizonA) },
      uColorB: { value: new THREE.Color(stateRef.current.palette.horizonB) },
      uColorC: { value: new THREE.Color(stateRef.current.palette.horizonC) },
    };
    const bgMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: AURORA_VERT,
        fragmentShader: AURORA_FRAG,
        uniforms: bgUniforms,
        depthWrite: false,
        depthTest: false,
      })
    );
    bgMesh.frustumCulled = false;
    bgMesh.renderOrder = -20;
    scene.add(bgMesh);

    scene.add(new THREE.AmbientLight(0xffe8dc, 0.85));
    const keyLight = new THREE.DirectionalLight(0xfff4ea, 1.55);
    keyLight.position.set(4, 10, 12);
    scene.add(keyLight);

    const tunnelLight = new THREE.PointLight(new THREE.Color(stateRef.current.palette.horizonA), 5.0, 52, 1.4);
    tunnelLight.position.set(0, 1.2, -10);
    scene.add(tunnelLight);

    const rimLight = new THREE.PointLight(new THREE.Color(stateRef.current.palette.roadColor), 3.2, 34, 1.5);
    rimLight.position.set(0, -1.5, HIT_Z + 1.5);
    scene.add(rimLight);

    const highwayGroup = new THREE.Group();
    scene.add(highwayGroup);

    // 2. 4-Lane Translucent Floor Highway inside bottom of the circular tunnel
    const roadUniforms = {
      uPulse: { value: 0 },
      uScroll: { value: 0 },
      uColor: { value: new THREE.Color(stateRef.current.palette.roadColor) },
    };
    const roadLength = HIT_Z - SPAWN_Z;
    const roadMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(HIGHWAY_WIDTH, roadLength, 1, 1),
      new THREE.ShaderMaterial({
        vertexShader: ROAD_VERT,
        fragmentShader: ROAD_FRAG,
        uniforms: roadUniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.set(0, FLOOR_Y - 0.04, (HIT_Z + SPAWN_Z) / 2);
    highwayGroup.add(roadMesh);

    // Subtle longitudinal guide rails along the circular tunnel walls (left snare, right hat, top melody)
    const railGuideMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
    });
    const railAngles = [Math.PI, 0, Math.PI * 0.5, Math.PI * 0.35, Math.PI * 0.65];
    const railGuideGeo = new THREE.BoxGeometry(0.025, 0.025, roadLength);
    for (const ang of railAngles) {
      const m = new THREE.Mesh(railGuideGeo, railGuideMat);
      m.position.set(
        Math.cos(ang) * TUNNEL_RADIUS,
        TUNNEL_CENTER_Y + Math.sin(ang) * TUNNEL_RADIUS,
        (HIT_Z + SPAWN_Z) / 2
      );
      highwayGroup.add(m);
    }

    // 3. UNIFIED CIRCULAR PLAYHEAD RING AT HIT_Z (EVERY line visibly strikes & lights up its arc!)
    const baseRingMat = new THREE.MeshBasicMaterial({
      color: 0xf7f5f2,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const playheadRing = new THREE.Mesh(new THREE.TorusGeometry(TUNNEL_RADIUS, 0.028, 10, 72), baseRingMat);
    playheadRing.position.set(0, TUNNEL_CENTER_Y, HIT_Z);
    highwayGroup.add(playheadRing);

    // 3 Dedicated Reactive Playhead Hit Arcs (Left = Snare/Perc, Right = Hi-Hat, Top = Lead/Arp/Voice)
    const createHitArc = (startAngle: number, arcLength: number, hexColor: number) => {
      const geo = new THREE.TorusGeometry(TUNNEL_RADIUS, 0.068, 12, 28, arcLength);
      geo.rotateZ(startAngle);
      const mat = new THREE.MeshBasicMaterial({
        color: hexColor,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, TUNNEL_CENTER_Y, HIT_Z + 0.02);
      highwayGroup.add(mesh);
      return { mesh, mat, glow: 0 };
    };

    const hitArcs = {
      snare: createHitArc(Math.PI - 0.38, 0.76, 0xffd166), // Left wall arc
      hat: createHitArc(-0.38, 0.76, 0xfff3e6),            // Right wall arc
      melody: createHitArc(Math.PI * 0.28, Math.PI * 0.44, 0xff8a65), // Top ceiling arch
    };

    // 4. 4 Interactive Floor Piano Keys at HIT_Z (ONLY activated by audible floor Chords & Bass tiles!)
    const keyGeo = new RoundedBoxGeometry(LANE_WIDTH - 0.08, 0.09, 0.82, 2, 0.03);
    const pianoKeys: Array<{
      mesh: THREE.Mesh;
      mat: THREE.MeshStandardMaterial;
      glow: number;
      targetColor: THREE.Color;
    }> = [];
    const idleKeyColor = new THREE.Color(0x2a2634);
    const idleEmissive = new THREE.Color(0x16141c);

    for (let i = 0; i < LANE_COUNT; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: idleKeyColor.clone(),
        emissive: idleEmissive.clone(),
        emissiveIntensity: 0.3,
        roughness: 0.22,
        metalness: 0.1,
        transparent: true,
        opacity: 0.74,
      });
      const mesh = new THREE.Mesh(keyGeo, mat);
      mesh.position.set(laneToX(i), FLOOR_Y, HIT_Z);
      highwayGroup.add(mesh);
      pianoKeys.push({
        mesh,
        mat,
        glow: 0,
        targetColor: new THREE.Color(0xf4a261),
      });
    }

    // 5. Big Cinematic 3D Tunnel Lyric Plane (center of tunnel, ONLY shown when singing audio is live)
    const lyricCanvas = document.createElement('canvas');
    lyricCanvas.width = 1024;
    lyricCanvas.height = 384;
    const lyricCtx = lyricCanvas.getContext('2d');
    const lyricTexture = new THREE.CanvasTexture(lyricCanvas);
    lyricTexture.minFilter = THREE.LinearFilter;
    const lyricMat = new THREE.MeshBasicMaterial({
      map: lyricTexture,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const lyricMesh = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 2.9), lyricMat);
    lyricMesh.position.set(0, 0.65, -24);
    lyricMesh.renderOrder = 10;
    highwayGroup.add(lyricMesh);
    let lastDrawnLyric = '';
    let lyricAge = 0;

    const drawTunnelLyric = (text: string) => {
      if (!lyricCtx || text === lastDrawnLyric) return;
      lastDrawnLyric = text;
      lyricAge = 0;
      lyricCtx.clearRect(0, 0, lyricCanvas.width, lyricCanvas.height);
      if (!text) {
        lyricTexture.needsUpdate = true;
        return;
      }
      lyricCtx.font = '700 66px "Plus Jakarta Sans", system-ui, sans-serif';
      lyricCtx.textAlign = 'center';
      lyricCtx.textBaseline = 'middle';

      const words = text.split(/\s+/);
      const lines: string[] = [];
      let current = '';
      for (const w of words) {
        const test = current ? `${current} ${w}` : w;
        if (lyricCtx.measureText(test).width > 900 && current) {
          lines.push(current);
          current = w;
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);
      const shown = lines.slice(0, 2);

      lyricCtx.shadowColor = 'rgba(0, 0, 0, 0.8)';
      lyricCtx.shadowBlur = 24;
      lyricCtx.fillStyle = '#F7F5F2';
      const lineGap = 84;
      const startY = lyricCanvas.height / 2 - ((shown.length - 1) * lineGap) / 2;
      shown.forEach((ln, idx) => {
        lyricCtx.fillText(ln, lyricCanvas.width / 2, startY + idx * lineGap, 940);
      });
      lyricTexture.needsUpdate = true;
    };

    // 6. 4 Clean Hairline Measure Rings locked to Bar 1..4 downbeats
    const ringGeo = new THREE.PlaneGeometry(TUNNEL_RADIUS * 2.48, TUNNEL_RADIUS * 2.48);
    const rings: Array<{ mesh: THREE.Mesh; mat: THREE.ShaderMaterial; barIndex: number }> = [];
    for (let i = 0; i < 4; i++) {
      const isDownbeat = i === 0;
      const mat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uPhase: { value: i * 1.57 },
          uPulse: { value: 0 },
          uColor: { value: new THREE.Color(isDownbeat ? '#FF5C35' : '#F7F5F2') },
          uThickness: { value: isDownbeat ? 0.0072 : 0.004 },
        },
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.position.set(0, TUNNEL_CENTER_Y, -i * 24 - 8);
      highwayGroup.add(mesh);
      rings.push({ mesh, mat, barIndex: i });
    }

    // 7. UNIFIED TUNNEL RIBBON POOLS (ALL elements share the same sleek luminous ribbon language!)
    const tileGeo = new RoundedBoxGeometry(LANE_WIDTH - 0.14, 0.08, 1.0, 2, 0.03);
    const wallRibbonGeo = new RoundedBoxGeometry(0.11, 0.36, 1.0, 2, 0.04);
    const archRibbonGeo = new RoundedBoxGeometry(0.42, 0.12, 1.0, 2, 0.04);
    const kickBarGeo = new RoundedBoxGeometry(HIGHWAY_WIDTH - 0.14, 0.045, 0.24, 2, 0.02);

    const pools = {
      chords: new SyncedInstancePool(
        highwayGroup,
        tileGeo,
        new THREE.MeshStandardMaterial({
          color: 0xf4a261,
          emissive: 0xe76f51,
          emissiveIntensity: 0.54,
          roughness: 0.2,
          transparent: true,
          opacity: 0.88,
        }),
        96
      ),
      bass: new SyncedInstancePool(
        highwayGroup,
        tileGeo,
        new THREE.MeshStandardMaterial({
          color: 0x67e8f9,
          emissive: 0x22d3ee,
          emissiveIntensity: 0.66,
          roughness: 0.18,
          transparent: true,
          opacity: 0.9,
        }),
        64
      ),
      kick: new SyncedInstancePool(
        highwayGroup,
        kickBarGeo,
        new THREE.MeshStandardMaterial({
          color: 0xff5c35,
          emissive: 0xff5c35,
          emissiveIntensity: 0.88,
          roughness: 0.2,
          transparent: true,
          opacity: 0.72,
        }),
        24
      ),
      snare: new SyncedInstancePool(
        highwayGroup,
        wallRibbonGeo,
        new THREE.MeshStandardMaterial({
          color: 0xffd166,
          emissive: 0xff9f43,
          emissiveIntensity: 0.95,
          roughness: 0.16,
          transparent: true,
          opacity: 0.9,
        }),
        48
      ),
      hat: new SyncedInstancePool(
        highwayGroup,
        wallRibbonGeo,
        new THREE.MeshStandardMaterial({
          color: 0xfff3e6,
          emissive: 0xffb4a2,
          emissiveIntensity: 0.82,
          roughness: 0.16,
          transparent: true,
          opacity: 0.82,
        }),
        64
      ),
      lead: new SyncedInstancePool(
        highwayGroup,
        archRibbonGeo,
        new THREE.MeshStandardMaterial({
          color: 0xf7f5f2,
          emissive: 0xff8a65,
          emissiveIntensity: 0.92,
          roughness: 0.15,
          transparent: true,
          opacity: 0.94,
        }),
        64
      ),
      voiceLive: new SyncedInstancePool(
        highwayGroup,
        archRibbonGeo,
        new THREE.MeshStandardMaterial({
          color: 0xff5c35,
          emissive: 0xff8a65,
          emissiveIntensity: 1.0,
          roughness: 0.15,
          transparent: true,
          opacity: 0.95,
        }),
        48
      ),
    };

    const liveRibbons: Array<{ theta: number; z: number; len: number; amp: number }> = [];
    let liveSpawnTimer = 0;

    // =========================================================================
    // VIEW 2: ORBIT — 16-Step Harmonic Constellation (Projection Clock Stage)
    // =========================================================================
    const orbitalGroup = new THREE.Group();
    orbitalGroup.visible = false;
    orbitalGroup.position.set(0, 0.25, 0);
    orbitalGroup.rotation.x = -0.14;
    scene.add(orbitalGroup);

    const ORBIT_BAR_R = 3.95;
    const ORBIT_STEP_R = 3.15;
    const ORBIT_CHROMA_R = 1.88;

    // Outer 4-Bar Measure Arcs (shows Bar 1..4 progress across the room)
    const barArcs: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
    for (let b = 0; b < 4; b++) {
      const startAng = Math.PI / 2 - (b + 1) * (Math.PI / 2) + 0.05;
      const geo = new THREE.TorusGeometry(ORBIT_BAR_R, 0.045, 10, 32, Math.PI / 2 - 0.1);
      geo.rotateZ(startAng);
      const mat = new THREE.MeshBasicMaterial({
        color: b === 0 ? 0xff5c35 : 0xf7f5f2,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      orbitalGroup.add(mesh);
      barArcs.push({ mesh, mat });
    }

    // Subtle concentric guide rings
    const orbitGuideOuter = new THREE.Mesh(
      new THREE.TorusGeometry(ORBIT_STEP_R, 0.016, 8, 72),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false })
    );
    orbitalGroup.add(orbitGuideOuter);

    const orbitGuideInner = new THREE.Mesh(
      new THREE.TorusGeometry(ORBIT_CHROMA_R, 0.018, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0xf7f5f2, transparent: true, opacity: 0.2, depthWrite: false })
    );
    orbitalGroup.add(orbitGuideInner);

    // 16 Radial Sequencer Step Pillars (encodes live bar drums + sweeping 0ms playhead!)
    const stepPillarGeo = new RoundedBoxGeometry(0.14, 0.44, 0.22, 2, 0.03);
    const orbitStepPillars: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; angle: number; glow: number }> = [];
    for (let s = 0; s < 16; s++) {
      const angle = Math.PI / 2 - (s / 16) * Math.PI * 2;
      const mat = new THREE.MeshStandardMaterial({
        color: 0x3a3648,
        emissive: 0x16141c,
        emissiveIntensity: 0.35,
        roughness: 0.2,
        metalness: 0.12,
        transparent: true,
        opacity: 0.85,
      });
      const mesh = new THREE.Mesh(stepPillarGeo, mat);
      mesh.position.set(Math.cos(angle) * ORBIT_STEP_R, Math.sin(angle) * ORBIT_STEP_R, 0);
      mesh.rotation.z = angle - Math.PI / 2;
      orbitalGroup.add(mesh);
      orbitStepPillars.push({ mesh, mat, angle, glow: 0 });
    }

    // Sweeping Playhead Radar Hand
    const sweepArmPivot = new THREE.Group();
    const sweepBeamMat = new THREE.MeshBasicMaterial({
      color: 0xff5c35,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const sweepBeam = new THREE.Mesh(new THREE.BoxGeometry(0.055, ORBIT_BAR_R - 0.55, 0.06), sweepBeamMat);
    sweepBeam.position.set(0, (ORBIT_BAR_R + 0.55) * 0.5, 0.16);
    sweepArmPivot.add(sweepBeam);
    orbitalGroup.add(sweepArmPivot);

    // 12 Chromatic Harmonic Wheel Nodes (C..B) + Dynamic Constellation Lines connecting active chord tones!
    const chromaNodeGeo = new THREE.SphereGeometry(0.13, 18, 18);
    const chromaNodes: Array<{ mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; pos: THREE.Vector3; energy: number }> = [];
    for (let pc = 0; pc < 12; pc++) {
      const ang = Math.PI / 2 - (pc / 12) * Math.PI * 2;
      const pos = new THREE.Vector3(Math.cos(ang) * ORBIT_CHROMA_R, Math.sin(ang) * ORBIT_CHROMA_R, 0.08);
      const mat = new THREE.MeshStandardMaterial({
        color: 0x454056,
        emissive: 0x181520,
        emissiveIntensity: 0.4,
        roughness: 0.18,
        metalness: 0.15,
        transparent: true,
        opacity: 0.88,
      });
      const mesh = new THREE.Mesh(chromaNodeGeo, mat);
      mesh.position.copy(pos);
      orbitalGroup.add(mesh);
      chromaNodes.push({ mesh, mat, pos, energy: 0 });
    }

    // Harmonic constellation polygon connecting active pitch classes
    const maxPolyVerts = 24;
    const constellationPositions = new Float32Array(maxPolyVerts * 3);
    const constellationGeo = new THREE.BufferGeometry();
    constellationGeo.setAttribute('position', new THREE.BufferAttribute(constellationPositions, 3));
    constellationGeo.setDrawRange(0, 0);
    const constellationMat = new THREE.LineBasicMaterial({
      color: 0xffb38a,
      transparent: true,
      opacity: 0.85,
    });
    const constellationLine = new THREE.Line(constellationGeo, constellationMat);
    orbitalGroup.add(constellationLine);

    // Center Projection Emblem Canvas (Active Chord Symbol + Bar Counter — readable across a room!)
    const emblemCanvas = document.createElement('canvas');
    emblemCanvas.width = 512;
    emblemCanvas.height = 512;
    const emblemCtx = emblemCanvas.getContext('2d');
    const emblemTex = new THREE.CanvasTexture(emblemCanvas);
    emblemTex.minFilter = THREE.LinearFilter;
    const emblemMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.55, 2.55),
      new THREE.MeshBasicMaterial({ map: emblemTex, transparent: true, opacity: 0.96, depthWrite: false })
    );
    emblemMesh.position.set(0, 0, 0.25);
    orbitalGroup.add(emblemMesh);
    let lastEmblemKey = '';
    const drawOrbitEmblem = (chord: string, barIdx: number, keyStr: string, bpm: number) => {
      const cacheKey = `${chord}|${barIdx}|${keyStr}|${bpm}`;
      if (!emblemCtx || cacheKey === lastEmblemKey) return;
      lastEmblemKey = cacheKey;
      emblemCtx.clearRect(0, 0, 512, 512);
      emblemCtx.textAlign = 'center';
      emblemCtx.textBaseline = 'middle';
      emblemCtx.shadowColor = 'rgba(0,0,0,0.75)';
      emblemCtx.shadowBlur = 18;
      emblemCtx.fillStyle = '#F7F5F2';
      emblemCtx.font = '700 112px "Plus Jakarta Sans", system-ui, sans-serif';
      emblemCtx.fillText(chord || keyStr, 256, 224, 420);
      emblemCtx.fillStyle = 'rgba(255, 198, 174, 0.88)';
      emblemCtx.font = '600 34px "JetBrains Mono", monospace';
      emblemCtx.fillText(`BAR 0${barIdx + 1}/04 · ${bpm}`, 256, 316, 420);
      emblemTex.needsUpdate = true;
    };

    // =========================================================================
    // VIEW 3: PRISM — Acoustic Spectrum Cathedral (16 Pitch Monoliths + Light Rig)
    // =========================================================================
    const prismGroup = new THREE.Group();
    prismGroup.visible = false;
    prismGroup.position.set(0, -1.65, 0);
    scene.add(prismGroup);

    const PRISM_COLS = 16;
    const prismBarGeo = new RoundedBoxGeometry(0.38, 1.0, 0.42, 2, 0.05);
    const prismCapGeo = new RoundedBoxGeometry(0.4, 0.11, 0.44, 2, 0.03);
    const prismCols: Array<{
      bar: THREE.Mesh;
      cap: THREE.Mesh;
      barMat: THREE.MeshStandardMaterial;
      capMat: THREE.MeshBasicMaterial;
      level: number;
      peak: number;
      baseColor: THREE.Color;
    }> = [];

    for (let i = 0; i < PRISM_COLS; i++) {
      const frac = i / (PRISM_COLS - 1);
      const x = (frac - 0.5) * 7.8;
      const curveZ = -Math.cos((frac - 0.5) * Math.PI * 0.82) * 1.4;
      const baseColor =
        i < 4
          ? new THREE.Color(0x67e8f9) // Sub & Bass cyan
          : i < 11
            ? new THREE.Color(0xf4a261) // Mid Chords amber
            : new THREE.Color(0xff8a65); // High Melody / Hats warm coral-pearl

      const barMat = new THREE.MeshStandardMaterial({
        color: baseColor.clone().multiplyScalar(0.55),
        emissive: baseColor.clone(),
        emissiveIntensity: 0.42,
        roughness: 0.18,
        metalness: 0.14,
        transparent: true,
        opacity: 0.88,
      });
      const bar = new THREE.Mesh(prismBarGeo, barMat);
      bar.position.set(x, 0.15, curveZ);
      prismGroup.add(bar);

      const capMat = new THREE.MeshBasicMaterial({
        color: 0xf7f5f2,
        transparent: true,
        opacity: 0.85,
      });
      const cap = new THREE.Mesh(prismCapGeo, capMat);
      cap.position.set(x, 0.45, curveZ);
      prismGroup.add(cap);

      prismCols.push({ bar, cap, barMat, capMat, level: 0.08, peak: 0.22, baseColor });
    }

    // 4-Bar Horizon Progress Rail under Prism Monoliths
    const prismBarTracks: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
    for (let b = 0; b < 4; b++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xf7f5f2,
        transparent: true,
        opacity: 0.2,
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.06, 0.08), mat);
      mesh.position.set(-2.9 + b * 1.93, -0.58, 0.4);
      prismGroup.add(mesh);
      prismBarTracks.push({ mesh, mat });
    }
    const prismPlayhead = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.22, 0.16),
      new THREE.MeshBasicMaterial({ color: 0xff5c35 })
    );
    prismPlayhead.position.set(-3.8, -0.58, 0.48);
    prismGroup.add(prismPlayhead);

    // 3 Overhead Concert Volumetric Light Blades (soft feathered gradient — zero hard rectangle edges!)
    const beamCanvas = document.createElement('canvas');
    beamCanvas.width = 128;
    beamCanvas.height = 256;
    const bCtx = beamCanvas.getContext('2d');
    if (bCtx) {
      const gradX = bCtx.createLinearGradient(0, 0, 128, 0);
      gradX.addColorStop(0, 'rgba(255,255,255,0)');
      gradX.addColorStop(0.5, 'rgba(255,255,255,1)');
      gradX.addColorStop(1, 'rgba(255,255,255,0)');
      bCtx.fillStyle = gradX;
      bCtx.fillRect(0, 0, 128, 256);
      bCtx.globalCompositeOperation = 'destination-in';
      const gradY = bCtx.createLinearGradient(0, 0, 0, 256);
      gradY.addColorStop(0, 'rgba(255,255,255,0)');
      gradY.addColorStop(0.25, 'rgba(255,255,255,0.85)');
      gradY.addColorStop(0.85, 'rgba(255,255,255,0.45)');
      gradY.addColorStop(1, 'rgba(255,255,255,0)');
      bCtx.fillStyle = gradY;
      bCtx.fillRect(0, 0, 128, 256);
    }
    const beamTex = new THREE.CanvasTexture(beamCanvas);
    const concertBeams: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; baseRot: number }> = [];
    const beamConfigs = [
      { x: -2.8, rot: -0.22, col: 0x67e8f9 },
      { x: 0, rot: 0, col: 0xff5c35 },
      { x: 2.8, rot: 0.22, col: 0xffd166 },
    ];
    for (const cfg of beamConfigs) {
      const mat = new THREE.MeshBasicMaterial({
        color: cfg.col,
        map: beamTex,
        transparent: true,
        opacity: 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 10.5), mat);
      mesh.position.set(cfg.x, 3.6, -2.4);
      mesh.rotation.z = cfg.rot;
      prismGroup.add(mesh);
      concertBeams.push({ mesh, mat, baseRot: cfg.rot });
    }

    // Prism floating chord title plate above towers (1:1 square aspect matching 512x512 emblemTex!)
    const prismTitleMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 2.8),
      new THREE.MeshBasicMaterial({ map: emblemTex, transparent: true, opacity: 0.94, depthWrite: false })
    );
    prismTitleMesh.position.set(0, 4.95, -1.2);
    prismGroup.add(prismTitleMesh);

    const targetA = new THREE.Color();
    const targetB = new THREE.Color();
    const targetC = new THREE.Color();
    const targetRoad = new THREE.Color();
    const desiredCamPos = new THREE.Vector3(0, 0.55, initAspect < 0.85 ? 13.8 : 11.2);
    const desiredLookAt = new THREE.Vector3(0, TUNNEL_CENTER_Y - 0.1, -24);
    const currentLookAt = desiredLookAt.clone();
    const clock = new THREE.Clock();
    let rafId = 0;
    let idleRingScroll = 0;
    const matrixRipples: Array<{ col: number; row: number; age: number; color: string }> = [];
    let matrixLastCol = -1;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, clock.getDelta());
      const t = clock.getElapsedTime();
      const st = stateRef.current;
      const snap = transportRef.current;
      const isPlaying = snap.isPlaying;
      const showStageNotes = isActiveStageRef.current;
      const activeView = showStageNotes ? st.view : 'highway';
      const voice = liveVoiceRef.current;
      const stepFloat = getStepRef.current();
      const eBoost = st.energy === 'drop' ? 1.2 : st.energy === 'break' ? 0.65 : 1.0;

      highwayGroup.visible = activeView === 'highway';
      orbitalGroup.visible = activeView === 'orbital';
      prismGroup.visible = activeView === 'ridge';

      shimmerRef.current = Math.max(0, shimmerRef.current - dt * 1.25);
      const thinkBreath = isThinkingRef.current ? 0.24 + Math.sin(t * 5.2) * 0.14 : 0;

      Object.values(pools).forEach((p) => p.resetFrame());

      const activeKeyColor: Array<number | null> = [null, null, null, null];
      const activeKeyStrength: number[] = [0, 0, 0, 0];
      const activeChroma = new Float32Array(12);
      const prismImpulse = new Float32Array(PRISM_COLS);
      let kickEnergy = 0;
      let snareHit = 0;
      let hatHit = 0;
      let melodyHit = 0;

      if (showStageNotes) {
        // 1. BOTTOM FLOOR LANES: CHORDS (warm amber) & BASS (electric cyan)
        const renderChordTiles = () => {
          if (!isTrackAudible(st, 'chords')) return;
          const tr = st.tracks.chords;
          const byStep = new Map<number, typeof tr.notes>();
          for (let i = 0; i < tr.notes.length; i++) {
            const n = tr.notes[i];
            if (n.velocity * tr.volume < 0.34) continue;
            const list = byStep.get(n.step);
            if (list) list.push(n);
            else byStep.set(n.step, [n]);
          }

          byStep.forEach((group) => {
            group.sort((a, b) => a.midi - b.midi);
            const picked = group.length <= 2 ? group : [group[0], group[group.length - 1]];
            const usedLanes = new Set<number>();

            for (let i = 0; i < picked.length; i++) {
              const n = picked[i];
              let lane = midiToFloorLane(n.midi, 'chords');
              if (usedLanes.has(lane)) {
                lane = Math.min(3, lane + 1);
                if (usedLanes.has(lane)) lane = Math.max(0, lane - 1);
              }
              usedLanes.add(lane);

              const dur = Math.max(0.65, Math.min(n.duration * 0.82, 3.8));
              const delta = cyclicStepDelta(n.step, dur, stepFloat);
              if (delta > LOOKAHEAD_STEPS || delta <= -dur) continue;

              const frontZ = HIT_Z - delta * STEP_SPACING;
              const backZ = frontZ - dur * STEP_SPACING;

              if (delta <= 0.08 && delta > -dur) {
                const elapsed = Math.max(0, -delta);
                const env = Math.exp(-elapsed * 0.65) * Math.min(1, (n.velocity * tr.volume) / 0.55);
                if (env > 0.12) {
                  activeChroma[((n.midi % 12) + 12) % 12] = Math.max(activeChroma[((n.midi % 12) + 12) % 12], env);
                  const band = Math.max(0, Math.min(PRISM_COLS - 1, Math.floor(((n.midi - 34) / 50) * PRISM_COLS)));
                  prismImpulse[band] = Math.max(prismImpulse[band], env * 0.92);
                }
                if (env > 0.16 && env > activeKeyStrength[lane]) {
                  activeKeyStrength[lane] = env;
                  activeKeyColor[lane] = 0xf4a261;
                }
              }

              const cFront = Math.min(frontZ, HIT_Z + 0.12);
              const cBack = Math.max(SPAWN_Z, backZ);
              const visibleLen = cFront - cBack;
              if (visibleLen < 0.08) continue;

              const centerZ = (cFront + cBack) * 0.5;
              const easeIn = Math.max(0.15, Math.min(1, (centerZ - SPAWN_Z) / 22));
              pools.chords.push(laneToX(lane), FLOOR_Y + 0.05, centerZ, 0.9 * easeIn, 0.9 + n.velocity * 0.2, visibleLen);
            }
          });
        };

        const renderBassTiles = () => {
          if (!isTrackAudible(st, 'bass')) return;
          const tr = st.tracks.bass;
          for (let i = 0; i < tr.notes.length; i++) {
            const n = tr.notes[i];
            if (n.velocity * tr.volume < 0.34) continue;
            const dur = Math.max(0.6, Math.min(n.duration * 0.88, 4.5));
            const delta = cyclicStepDelta(n.step, dur, stepFloat);
            if (delta > LOOKAHEAD_STEPS || delta <= -dur) continue;

            const frontZ = HIT_Z - delta * STEP_SPACING;
            const backZ = frontZ - dur * STEP_SPACING;
            const lane = midiToFloorLane(n.midi, 'bass');

            if (delta <= 0.08 && delta > -dur) {
              const elapsed = Math.max(0, -delta);
              const env = Math.exp(-elapsed * 0.48) * Math.min(1, (n.velocity * tr.volume) / 0.55);
              if (env > 0.12) {
                activeChroma[((n.midi % 12) + 12) % 12] = Math.max(activeChroma[((n.midi % 12) + 12) % 12], env);
                const band = Math.max(0, Math.min(3, Math.floor(((n.midi - 32) / 22) * 4)));
                prismImpulse[band] = Math.max(prismImpulse[band], env);
              }
              if (env > 0.18 && env >= activeKeyStrength[lane]) {
                activeKeyStrength[lane] = env;
                activeKeyColor[lane] = 0x67e8f9;
              }
            }

            const cFront = Math.min(frontZ, HIT_Z + 0.12);
            const cBack = Math.max(SPAWN_Z, backZ);
            const visibleLen = cFront - cBack;
            if (visibleLen < 0.08) continue;

            const centerZ = (cFront + cBack) * 0.5;
            const easeIn = Math.max(0.15, Math.min(1, (centerZ - SPAWN_Z) / 22));
            pools.bass.push(laneToX(lane), FLOOR_Y + 0.03, centerZ, 0.9 * easeIn, 0.9 + n.velocity * 0.22, visibleLen);
          }
        };

        renderChordTiles();
        renderBassTiles();

        // 2. TUNNEL WALL DRUM RIBBONS (Left Wall = Snare/Perc, Right Wall = Hi-Hat)
        //    Every ribbon hugs the circular tunnel radius and strikes its Playhead Arc at delta === 0!
        if (isTrackAudible(st, 'drums')) {
          const drumVol = st.tracks.drums.volume;
          for (let s = 0; s < 64; s++) {
            const hit = st.drums[s];
            if (!hit) continue;

            if (hit.kick && hit.kick * drumVol >= 0.28) {
              const delta = cyclicStepDelta(s, 0.7, stepFloat);
              if (delta <= LOOKAHEAD_STEPS && delta >= -0.7) {
                const z = HIT_Z - delta * STEP_SPACING;
                const easeIn = Math.max(0.14, Math.min(1, (z - SPAWN_Z) / 22));
                if (delta <= 0.12 && delta > -0.65) {
                  kickEnergy = Math.max(kickEnergy, (1 - Math.abs(delta) / 0.65) * hit.kick);
                }
                if (delta >= -0.05) {
                  pools.kick.push(0, FLOOR_Y - 0.01, z, easeIn, 0.8 + kickEnergy * 0.5, 1.0);
                }
              }
            }

            const snareAmp = Math.max(hit.snare || 0, hit.perc || 0) * drumVol;
            if (snareAmp >= 0.28) {
              const isSnare = Boolean(hit.snare);
              const dur = isSnare ? 1.05 : 0.7;
              const delta = cyclicStepDelta(s, dur, stepFloat);
              if (delta <= LOOKAHEAD_STEPS && delta > -dur) {
                const frontZ = HIT_Z - delta * STEP_SPACING;
                const backZ = frontZ - dur * STEP_SPACING;
                const cFront = Math.min(frontZ, HIT_Z + 0.08);
                const cBack = Math.max(SPAWN_Z, backZ);
                const visibleLen = cFront - cBack;
                if (visibleLen >= 0.08) {
                  if (delta <= 0.1 && delta > -dur) {
                    snareHit = Math.max(snareHit, Math.exp(-Math.max(0, -delta) * 1.4) * snareAmp);
                  }
                  const centerZ = (cFront + cBack) * 0.5;
                  const easeIn = Math.max(0.15, Math.min(1, (centerZ - SPAWN_Z) / 22));
                  const theta = isSnare ? Math.PI - 0.06 : Math.PI + 0.14;
                  const x = Math.cos(theta) * TUNNEL_RADIUS;
                  const y = TUNNEL_CENTER_Y + Math.sin(theta) * TUNNEL_RADIUS;
                  // Rotate ribbon tangent to the circular tunnel wall!
                  pools.snare.push(x, y, centerZ, easeIn, (isSnare ? 1.15 : 0.82) * easeIn, visibleLen, 0, 0, theta);
                }
              }
            }

            if (hit.hat && hit.hat * drumVol >= 0.28) {
              const dur = 0.65;
              const delta = cyclicStepDelta(s, dur, stepFloat);
              if (delta <= LOOKAHEAD_STEPS && delta > -dur) {
                const frontZ = HIT_Z - delta * STEP_SPACING;
                const backZ = frontZ - dur * STEP_SPACING;
                const cFront = Math.min(frontZ, HIT_Z + 0.08);
                const cBack = Math.max(SPAWN_Z, backZ);
                const visibleLen = cFront - cBack;
                if (visibleLen >= 0.08) {
                  if (delta <= 0.1 && delta > -dur) {
                    hatHit = Math.max(hatHit, Math.exp(-Math.max(0, -delta) * 1.8) * hit.hat * drumVol);
                  }
                  const centerZ = (cFront + cBack) * 0.5;
                  const easeIn = Math.max(0.15, Math.min(1, (centerZ - SPAWN_Z) / 22));
                  const theta = ((s % 2) === 0 ? 0.08 : -0.1);
                  const x = Math.cos(theta) * TUNNEL_RADIUS;
                  const y = TUNNEL_CENTER_Y + Math.sin(theta) * TUNNEL_RADIUS;
                  pools.hat.push(x, y, centerZ, 0.85 * easeIn, (0.72 + hit.hat * 0.4) * easeIn, visibleLen, 0, 0, theta);
                }
              }
            }
          }
        }

        // 3. TOP CEILING ARCH: LEAD & ARP MELODY RIBBONS (hugging circular ceiling, length = exact duration!)
        const renderArchTrack = (trackId: 'lead' | 'arp') => {
          if (!isTrackAudible(st, trackId)) return;
          const tr = st.tracks[trackId];
          for (let i = 0; i < tr.notes.length; i++) {
            const n = tr.notes[i];
            if (n.velocity * tr.volume < 0.28) continue;
            const dur = Math.max(0.6, Math.min(n.duration * 0.9, 5.5));
            const delta = cyclicStepDelta(n.step, dur, stepFloat);
            if (delta > LOOKAHEAD_STEPS || delta <= -dur) continue;

            const frontZ = HIT_Z - delta * STEP_SPACING;
            const backZ = frontZ - dur * STEP_SPACING;
            const cFront = Math.min(frontZ, HIT_Z + 0.08);
            const cBack = Math.max(SPAWN_Z, backZ);
            const visibleLen = cFront - cBack;
            if (visibleLen < 0.08) continue;

            if (delta <= 0.1 && delta > -dur) {
              const env = Math.exp(-Math.max(0, -delta) * 0.6);
              melodyHit = Math.max(melodyHit, env);
              activeChroma[((n.midi % 12) + 12) % 12] = Math.max(activeChroma[((n.midi % 12) + 12) % 12], env);
              const band = Math.max(8, Math.min(PRISM_COLS - 1, Math.floor(((n.midi - 48) / 40) * PRISM_COLS)));
              prismImpulse[band] = Math.max(prismImpulse[band], env);
            }

            const centerZ = (cFront + cBack) * 0.5;
            const easeIn = Math.max(0.15, Math.min(1, (centerZ - SPAWN_Z) / 22));
            // Map pitch smoothly along the circular top ceiling arch (PI*0.72 left -> PI*0.28 right)
            const pNorm = Math.max(0, Math.min(1, (n.midi - 58) / 24));
            const theta = Math.PI * (0.72 - pNorm * 0.44);
            const x = Math.cos(theta) * TUNNEL_RADIUS;
            const y = TUNNEL_CENTER_Y + Math.sin(theta) * TUNNEL_RADIUS;
            // Tangent rotation along ceiling arch: theta - PI/2
            pools.lead.push(
              x,
              y,
              centerZ,
              (trackId === 'arp' ? 0.78 : 1.05) * easeIn,
              (0.95 + n.velocity * 0.25) * easeIn,
              visibleLen,
              0,
              0,
              theta - Math.PI / 2
            );
          }
        };

        renderArchTrack('lead');
        renderArchTrack('arp');

        // Feed rhythmic drums cleanly into Prism edges (sub kick left, snare center-mid, hats far right)
        if (kickEnergy > 0.08) {
          prismImpulse[0] = Math.max(prismImpulse[0], kickEnergy * 0.95);
          prismImpulse[1] = Math.max(prismImpulse[1], kickEnergy * 0.72);
        }
        if (snareHit > 0.08) {
          prismImpulse[7] = Math.max(prismImpulse[7], snareHit * 0.85);
          prismImpulse[8] = Math.max(prismImpulse[8], snareHit * 0.85);
        }
        if (hatHit > 0.08) {
          prismImpulse[14] = Math.max(prismImpulse[14], hatHit * 0.78);
          prismImpulse[15] = Math.max(prismImpulse[15], hatHit * 0.9);
        }
      }

      // 4. LIVE MIC HUM RIBBONS (hugging top circular arch in real time while holding Mic)
      if (voice.active && voice.level > 0.08 && !document.hidden) {
        const vMidi = voice.midi ?? 62;
        activeChroma[((vMidi % 12) + 12) % 12] = Math.max(activeChroma[((vMidi % 12) + 12) % 12], voice.level);
        const vBand = Math.max(0, Math.min(PRISM_COLS - 1, Math.floor(((vMidi - 36) / 48) * PRISM_COLS)));
        prismImpulse[vBand] = Math.max(prismImpulse[vBand], voice.level);
        liveSpawnTimer += dt;
        if (liveSpawnTimer >= 0.085) {
          liveSpawnTimer = 0;
          const pNorm = Math.max(0, Math.min(1, (vMidi - 54) / 24));
          const theta = Math.PI * (0.72 - pNorm * 0.44);
          liveRibbons.push({
            theta,
            z: SPAWN_Z,
            len: 1.4 + voice.level * 2.2,
            amp: 0.95 + voice.level * 0.45,
          });
          if (liveRibbons.length > 40) liveRibbons.shift();
        }
      }
      for (let i = liveRibbons.length - 1; i >= 0; i--) {
        const r = liveRibbons[i];
        r.z += 30 * dt;
        if (r.z > HIT_Z + 0.5) {
          melodyHit = Math.max(melodyHit, 0.9);
          liveRibbons.splice(i, 1);
          continue;
        }
        const easeIn = Math.max(0.15, Math.min(1, (r.z - SPAWN_Z) / 22));
        const x = Math.cos(r.theta) * TUNNEL_RADIUS;
        const y = TUNNEL_CENTER_Y + Math.sin(r.theta) * TUNNEL_RADIUS;
        pools.voiceLive.push(x, y, r.z, easeIn, r.amp * easeIn, r.len, 0, 0, r.theta - Math.PI / 2);
      }

      Object.values(pools).forEach((p) => p.commit());

      // 5. ANIMATE 4 FLOOR PIANO KEYS + 3 CIRCULAR PLAYHEAD HIT ARCS (0.00ms synchronized strike glow!)
      for (let i = 0; i < LANE_COUNT; i++) {
        const k = pianoKeys[i];
        const hitCol = activeKeyColor[i];
        const strength = activeKeyStrength[i];
        if (hitCol !== null && strength > 0.16) {
          k.glow = Math.max(strength, k.glow - dt * 5.0);
          k.targetColor.setHex(hitCol);
        } else {
          k.glow = Math.max(0, k.glow - dt * 11.5);
        }
        k.mesh.position.y = FLOOR_Y - k.glow * 0.085;
        k.mat.color.copy(idleKeyColor).lerp(k.targetColor, k.glow * 0.9);
        k.mat.emissive.copy(idleEmissive).lerp(k.targetColor, k.glow);
        k.mat.emissiveIntensity = 0.28 + k.glow * 1.3;
        k.mat.opacity = 0.68 + k.glow * 0.3;
      }

      const updateArc = (arc: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; glow: number }, hitVal: number) => {
        if (hitVal > 0.12) arc.glow = Math.max(arc.glow, Math.min(1, hitVal * 1.25));
        else arc.glow = Math.max(0, arc.glow - dt * 7.5);
        arc.mat.opacity = 0.12 + arc.glow * 0.85;
        const s = 1 + arc.glow * 0.032;
        arc.mesh.scale.set(s, s, 1);
      };
      updateArc(hitArcs.snare, snareHit);
      updateArc(hitArcs.hat, hatHit);
      updateArc(hitArcs.melody, melodyHit);

      // Subtle full-ring Kick heartbeat on the Playhead Ring
      baseRingMat.opacity = 0.2 + kickEnergy * 0.42 + thinkBreath * 0.3;
      const ringScale = 1 + kickEnergy * 0.025;
      playheadRing.scale.set(ringScale, ringScale, 1);

      // 5B. ANIMATE VIEW 2 (ORBIT: 16-STEP HARMONIC CONSTELLATION) & VIEW 3 (PRISM: PITCH MONOLITHS)
      const activeBarIdx = Math.floor((((stepFloat % 64) + 64) % 64) / 16);
      const stepInBar = ((stepFloat % 16) + 16) % 16;
      const activeChordSym = st.chords[activeBarIdx] || st.key;

      if (activeView === 'orbital' || activeView === 'ridge') {
        drawOrbitEmblem(activeChordSym, activeBarIdx, st.key, st.bpm);
      }

      if (activeView === 'orbital') {
        // Outer 4-Bar measure arcs
        for (let b = 0; b < 4; b++) {
          const isCur = b === activeBarIdx;
          barArcs[b].mat.opacity = isCur ? 0.88 + kickEnergy * 0.12 : b < activeBarIdx ? 0.34 : 0.14;
          barArcs[b].mat.color.setHex(isCur ? 0xff5c35 : 0xf7f5f2);
        }

        // Continuous 0ms Playhead Radar Hand
        sweepArmPivot.rotation.z = -(stepInBar / 16) * Math.PI * 2;
        sweepBeamMat.opacity = 0.72 + kickEnergy * 0.28;

        // 16 Radial Drum Sequencer Step Pillars
        const barOffset = activeBarIdx * 16;
        const drumsOn = isTrackAudible(st, 'drums');
        for (let s = 0; s < 16; s++) {
          const p = orbitStepPillars[s];
          const hit = drumsOn ? st.drums[barOffset + s] : undefined;
          const dist = Math.min(Math.abs(stepInBar - s), 16 - Math.abs(stepInBar - s));
          const isPlayhead = dist < 0.65;
          if (isPlayhead && hit) p.glow = 1.0;
          else if (isPlayhead) p.glow = Math.max(p.glow, 0.45);
          else p.glow = Math.max(0, p.glow - dt * 4.5);

          const hasKick = Boolean(hit?.kick);
          const hasSnare = Boolean(hit?.snare || hit?.perc);
          const hasHat = Boolean(hit?.hat);
          const colHex = hasKick ? 0xff5c35 : hasSnare ? 0xffd166 : hasHat ? 0x67e8f9 : 0x3f3b4d;
          p.mat.color.setHex(colHex);
          p.mat.emissive.setHex(hasKick || hasSnare || hasHat ? colHex : 0x181520);
          p.mat.emissiveIntensity = (hasKick || hasSnare || hasHat ? 0.45 : 0.12) + p.glow * 1.1;

          const baseH = hasKick ? 1.45 : hasSnare ? 1.2 : hasHat ? 0.82 : 0.45;
          p.mesh.scale.set(1 + p.glow * 0.35, baseH + p.glow * 0.65, 1 + p.glow * 2.2);
          p.mesh.position.z = p.glow * 0.35;
        }

        // 12 Chromatic Harmonic Wheel Nodes + Live Chord Constellation Polygon
        const litPositions: THREE.Vector3[] = [];
        for (let pc = 0; pc < 12; pc++) {
          const node = chromaNodes[pc];
          const targetE = activeChroma[pc];
          if (targetE > node.energy) node.energy = targetE;
          else node.energy = Math.max(0, node.energy - dt * 3.8);

          const sc = 0.72 + node.energy * 1.15;
          node.mesh.scale.setScalar(sc);
          node.mesh.position.z = 0.08 + node.energy * 0.55;
          const litColor = node.energy > 0.22 ? 0xffb38a : 0x454056;
          node.mat.color.setHex(litColor);
          node.mat.emissive.setHex(node.energy > 0.22 ? 0xff5c35 : 0x181520);
          node.mat.emissiveIntensity = 0.25 + node.energy * 1.35;
          if (node.energy > 0.24) {
            litPositions.push(node.mesh.position);
          }
        }

        if (litPositions.length >= 2) {
          let idx = 0;
          const total = Math.min(litPositions.length, maxPolyVerts - 1);
          for (let i = 0; i < total; i++) {
            const v = litPositions[i];
            constellationPositions[idx++] = v.x;
            constellationPositions[idx++] = v.y;
            constellationPositions[idx++] = v.z;
          }
          // Close the polygon loop!
          constellationPositions[idx++] = litPositions[0].x;
          constellationPositions[idx++] = litPositions[0].y;
          constellationPositions[idx++] = litPositions[0].z;
          constellationGeo.setDrawRange(0, total + 1);
          constellationGeo.attributes.position.needsUpdate = true;
          constellationMat.opacity = 0.78 + kickEnergy * 0.22;
        } else {
          constellationGeo.setDrawRange(0, 0);
        }

        orbitalGroup.rotation.y = Math.sin(t * 0.28) * 0.14;
        orbitalGroup.rotation.x = -0.14 + Math.cos(t * 0.22) * 0.05;
        emblemMesh.scale.setScalar(1 + kickEnergy * 0.06);
      }

      if (activeView === 'ridge') {
        // 16 Curved Pitch Spectrum Monoliths + Floating Peak Caps
        for (let i = 0; i < PRISM_COLS; i++) {
          const col = prismCols[i];
          const imp = prismImpulse[i];
          if (imp > col.level) col.level += (imp - col.level) * Math.min(1, dt * 24);
          else col.level = Math.max(0.06, col.level - dt * 2.6);

          if (col.level > col.peak) col.peak = col.level;
          else col.peak = Math.max(col.level + 0.04, col.peak - dt * 0.75);

          const height = 0.24 + col.level * 3.85;
          col.bar.scale.set(1, height, 1);
          col.bar.position.y = height * 0.5;
          col.barMat.emissiveIntensity = 0.32 + col.level * 1.45;
          col.barMat.opacity = 0.52 + col.level * 0.45;

          const peakY = 0.34 + col.peak * 3.85;
          col.cap.position.y = peakY;
          col.capMat.opacity = 0.35 + col.peak * 0.65;
        }

        // 4-Bar Horizon Progress Rail & Playhead Cursor
        const progressNorm = (((stepFloat % 64) + 64) % 64) / 64;
        prismPlayhead.position.x = -3.8 + progressNorm * 7.6;
        for (let b = 0; b < 4; b++) {
          prismBarTracks[b].mat.opacity = b === activeBarIdx ? 0.78 : 0.2;
          prismBarTracks[b].mat.color.setHex(b === activeBarIdx ? 0xff5c35 : 0xf7f5f2);
        }

        // Overhead Concert Light Blades
        const beamEnergies = [kickEnergy, melodyHit * 0.9 + kickEnergy * 0.35, snareHit + hatHit * 0.5];
        concertBeams.forEach((bm, idx) => {
          const e = beamEnergies[idx] || 0;
          bm.mat.opacity = 0.04 + e * 0.24 + thinkBreath * 0.14;
          bm.mesh.rotation.z = bm.baseRot + Math.sin(t * 0.45 + idx * 1.4) * 0.08;
        });
      }

      // 6. ATMOSPHERE, DYNAMIC LIGHTING, CAMERA & ROAD SCROLL
      targetA.set(st.palette.horizonA);
      targetB.set(st.palette.horizonB);
      targetC.set(st.palette.horizonC);
      targetRoad.set(st.palette.roadColor);

      const kinetic = Math.min(1, kickEnergy * 0.75 + snareHit * 0.45 + melodyHit * 0.35 + shimmerRef.current * 0.6);
      tunnelLight.color.lerp(targetA, 0.04);
      tunnelLight.intensity = (3.8 + kinetic * 5.2) * eBoost;
      rimLight.color.lerp(targetRoad, 0.04);
      rimLight.intensity = (2.2 + kinetic * 4.0) * eBoost;
      baseRingMat.color.lerp(targetRoad, 0.04);
      railGuideMat.opacity = 0.08 + kinetic * 0.14;

      bgUniforms.uTime.value = t;
      bgUniforms.uPulse.value = Math.min(
        1,
        Math.max(kickEnergy * 0.85, snareHit * 0.45, shimmerRef.current * 0.65, voice.active ? voice.level * 0.75 : 0) + thinkBreath
      );
      bgUniforms.uEnergy.value += (((isPlaying ? 0.46 : 0.16) * eBoost) - bgUniforms.uEnergy.value) * 0.05;
      bgUniforms.uColorA.value.lerp(targetA, 0.04);
      bgUniforms.uColorB.value.lerp(targetB, 0.04);
      bgUniforms.uColorC.value.lerp(targetC, 0.04);

      if (activeView === 'orbital') {
        const orbitZ = isPortrait() ? 15.8 : 10.6;
        desiredCamPos.set(Math.sin(t * 0.2) * 0.2, 0.35 + Math.cos(t * 0.18) * 0.1, orbitZ - kickEnergy * 0.25);
        desiredLookAt.set(0, 0.2, 0);
      } else if (activeView === 'ridge') {
        const prismZ = isPortrait() ? 18.8 : 11.4;
        desiredCamPos.set(Math.sin(t * 0.22) * 0.3, 1.25 + kickEnergy * 0.12, prismZ - kickEnergy * 0.28);
        desiredLookAt.set(0, 0.4, -0.8);
      } else {
        const baseZ = isPortrait() ? 13.8 : 11.2;
        desiredCamPos.set(Math.sin(t * 0.2) * 0.14, 0.55 + Math.cos(t * 0.16) * 0.07 + kickEnergy * 0.06, baseZ - kickEnergy * 0.36);
        desiredLookAt.set(0, TUNNEL_CENTER_Y - 0.1, -24);
      }
      camera.position.lerp(desiredCamPos, Math.min(1, dt * 6.5));
      currentLookAt.lerp(desiredLookAt, Math.min(1, dt * 6.5));
      camera.lookAt(currentLookAt);

      if (!showStageNotes) {
        idleRingScroll += dt * 1.5;
      }
      roadUniforms.uScroll.value = showStageNotes ? stepFloat : idleRingScroll;
      roadUniforms.uPulse.value = kickEnergy * 0.62 + shimmerRef.current * 0.5 + thinkBreath;
      roadUniforms.uColor.value.lerp(targetRoad, 0.04);

      // 7. BIG CINEMATIC 3D TUNNEL LYRICS (center of tunnel, ONLY when live singing audio plays)
      const currentLyric = showStageNotes && isPlaying ? (activeLyricRef.current || '').trim() : '';
      drawTunnelLyric(currentLyric);
      if (currentLyric) {
        lyricAge += dt;
        const glide = Math.min(1, lyricAge / 3.8);
        const eased = 1 - Math.pow(1 - glide, 2.2);
        lyricMesh.position.z = -30 + eased * 18;
        lyricMesh.position.y = 0.55 + Math.sin(t * 1.1) * 0.06;
        const targetOp = Math.min(0.96, lyricAge * 3.5);
        lyricMat.opacity += (targetOp - lyricMat.opacity) * 0.15;
      } else {
        lyricMat.opacity += (0 - lyricMat.opacity) * 0.14;
      }

      // 8. 4 MEASURE RINGS LOCKED TO BAR 1..4 DOWNBEATS
      const ringClock = showStageNotes ? stepFloat : idleRingScroll * 3.2;
      const ringStepSpacing = 96 / 64;
      rings.forEach((r) => {
        const barDelta = (((r.barIndex * 16 - ringClock) % 64) + 64) % 64;
        r.mesh.position.z = HIT_Z - barDelta * ringStepSpacing;
        const nearDownbeat = barDelta < 1.5 || barDelta > 62.5 ? 1.0 : 0.0;
        r.mat.uniforms.uTime.value = t;
        r.mat.uniforms.uPulse.value =
          (nearDownbeat * (r.barIndex === 0 ? 1.1 : 0.65)) +
          kickEnergy * 0.35 +
          shimmerRef.current * 0.75 +
          thinkBreath;
      });

      renderer.render(scene, camera);

      // 9. VIEW 4 (2D): LAUNCHPAD / TENORI-ON 16x8 LED STEP MATRIX
      const mCanvas = matrixCanvasRef.current;
      if (mCanvas) {
        if (activeView !== 'matrix') {
          if (mCanvas.style.opacity !== '0') {
            mCanvas.style.opacity = '0';
          }
        } else {
          if (mCanvas.style.opacity !== '1') {
            mCanvas.style.opacity = '1';
          }
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const cw = container.clientWidth;
          const ch = container.clientHeight;
          const targetW = Math.max(1, Math.round(cw * dpr));
          const targetH = Math.max(1, Math.round(ch * dpr));
          if (mCanvas.width !== targetW || mCanvas.height !== targetH) {
            mCanvas.width = targetW;
            mCanvas.height = targetH;
          }
          const ctx = mCanvas.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.clearRect(0, 0, cw, ch);

            const COLS = 16;
            const ROWS = 8;
            const curBar = Math.floor((((stepFloat % 64) + 64) % 64) / 16);
            const curStepInBar = ((stepFloat % 16) + 16) % 16;
            const curCol = Math.floor(curStepInBar) % COLS;
            const barOffset = curBar * 16;

            // Build 8x16 pattern grid for active bar (0ms synced to MusicalState)
            // Rows: 0=Lead Hi, 1=Lead Lo/Arp, 2-4=Chords (3 pitch tiers), 5=Bass, 6=Snare/Hat, 7=Kick
            const grid = new Uint8Array(ROWS * COLS);
            const gridColors: string[] = [
              '#FF5C35', // Row 0: Lead High
              '#FFB38A', // Row 1: Lead / Arp
              '#F4A261', // Row 2: Chords High
              '#F4A261', // Row 3: Chords Mid
              '#E76F51', // Row 4: Chords Low
              '#67E8F9', // Row 5: Bass
              '#FFD166', // Row 6: Snare / Hat
              '#FF5C35', // Row 7: Kick
            ];

            if (isTrackAudible(st, 'drums')) {
              for (let c = 0; c < COLS; c++) {
                const hit = st.drums[barOffset + c];
                if (!hit) continue;
                if (hit.kick && hit.kick >= 0.25) grid[7 * COLS + c] = 2;
                if ((hit.snare && hit.snare >= 0.25) || (hit.perc && hit.perc >= 0.25)) grid[6 * COLS + c] = 2;
                else if (hit.hat && hit.hat >= 0.25) grid[6 * COLS + c] = 1;
              }
            }
            if (isTrackAudible(st, 'bass')) {
              for (const n of st.tracks.bass.notes) {
                if (n.step >= barOffset && n.step < barOffset + 16) {
                  const col = n.step - barOffset;
                  grid[5 * COLS + col] = 2;
                  const tailSteps = Math.min(3, Math.floor((n.duration || 1) - 0.5));
                  for (let tStep = 1; tStep <= tailSteps && col + tStep < COLS; tStep++) {
                    if (grid[5 * COLS + col + tStep] === 0) grid[5 * COLS + col + tStep] = 1;
                  }
                }
              }
            }
            if (isTrackAudible(st, 'chords')) {
              for (const n of st.tracks.chords.notes) {
                if (n.step >= barOffset && n.step < barOffset + 16) {
                  const col = n.step - barOffset;
                  const tier = n.midi >= 64 ? 2 : n.midi >= 56 ? 3 : 4;
                  grid[tier * COLS + col] = 2;
                  const tailSteps = Math.min(3, Math.floor((n.duration || 1) - 0.5));
                  for (let tStep = 1; tStep <= tailSteps && col + tStep < COLS; tStep++) {
                    if (grid[tier * COLS + col + tStep] === 0) grid[tier * COLS + col + tStep] = 1;
                  }
                }
              }
            }
            (['lead', 'arp'] as const).forEach((tid) => {
              if (!isTrackAudible(st, tid)) return;
              for (const n of st.tracks[tid].notes) {
                if (n.step >= barOffset && n.step < barOffset + 16) {
                  const col = n.step - barOffset;
                  const row = n.midi >= 68 ? 0 : 1;
                  grid[row * COLS + col] = 2;
                  const tailSteps = Math.min(2, Math.floor((n.duration || 1) - 0.5));
                  for (let tStep = 1; tStep <= tailSteps && col + tStep < COLS; tStep++) {
                    if (grid[row * COLS + col + tStep] === 0) grid[row * COLS + col + tStep] = 1;
                  }
                }
              }
            });

            // Trigger Tenori-on radial shockwave ripples when playhead enters a new step
            if (isPlaying && curCol !== matrixLastCol) {
              matrixLastCol = curCol;
              for (let r = 0; r < ROWS; r++) {
                if (grid[r * COLS + curCol] >= 2) {
                  matrixRipples.push({ col: curCol, row: r, age: 0, color: gridColors[r] });
                }
              }
              if (matrixRipples.length > 24) matrixRipples.splice(0, matrixRipples.length - 24);
            }
            for (let i = matrixRipples.length - 1; i >= 0; i--) {
              matrixRipples[i].age += dt * 7.5;
              if (matrixRipples[i].age > 4.2) matrixRipples.splice(i, 1);
            }

            // Responsive hardware deck geometry (clean margins on 390px mobile AND 16:9 TVs)
            const portrait = cw < ch;
            const deckW = portrait ? Math.min(cw - 24, 420) : Math.min(cw * 0.78, 1020);
            const padAreaPadX = portrait ? 12 : 24;
            const headerH = portrait ? 44 : 56;
            const footerH = portrait ? 28 : 34;
            const gap = portrait ? 4 : 8;
            const padSize = Math.floor((deckW - padAreaPadX * 2 - gap * (COLS - 1)) / COLS);
            const gridW = padSize * COLS + gap * (COLS - 1);
            const gridH = padSize * ROWS + gap * (ROWS - 1);
            const deckH = headerH + gridH + footerH + (portrait ? 18 : 28);
            const deckX = Math.round((cw - deckW) * 0.5);
            const deckY = Math.round((ch - deckH) * (portrait ? 0.45 : 0.5));

            // Carbon translucent hardware chassis
            const drawRoundRect = (x: number, y: number, w: number, h: number, r: number) => {
              ctx.beginPath();
              ctx.roundRect(x, y, w, h, r);
            };
            drawRoundRect(deckX, deckY, deckW, deckH, portrait ? 20 : 28);
            ctx.fillStyle = 'rgba(14, 12, 18, 0.76)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
            ctx.lineWidth = 1;
            ctx.stroke();

            // Header bar: Active Chord + 4 Bar LEDs + BPM
            const chordName = st.chords[curBar] || st.key;
            ctx.fillStyle = '#F7F5F2';
            ctx.font = `700 ${portrait ? 18 : 26}px "Plus Jakarta Sans", system-ui, sans-serif`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(chordName, deckX + padAreaPadX, deckY + headerH * 0.54);

            // 4 Bar LED pills centered in deck header
            const barDotW = portrait ? 18 : 32;
            const barDotGap = portrait ? 6 : 10;
            const barTotalW = barDotW * 4 + barDotGap * 3;
            const barStartX = deckX + (deckW - barTotalW) * 0.5;
            for (let b = 0; b < 4; b++) {
              drawRoundRect(barStartX + b * (barDotW + barDotGap), deckY + headerH * 0.54 - 3, barDotW, 6, 3);
              ctx.fillStyle = b === curBar ? '#FF5C35' : 'rgba(255, 255, 255, 0.16)';
              ctx.fill();
            }

            ctx.fillStyle = 'rgba(247, 245, 242, 0.65)';
            ctx.font = `500 ${portrait ? 11 : 14}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'right';
            ctx.fillText(`${st.bpm} BPM`, deckX + deckW - padAreaPadX, deckY + headerH * 0.54);

            // 16x8 LED Pad Matrix
            const gridStartX = deckX + (deckW - gridW) * 0.5;
            const gridStartY = deckY + headerH + (portrait ? 4 : 8);

            // Continuous sweeping vertical playhead beam behind active column
            const beamX = gridStartX + (curStepInBar / COLS) * (gridW + gap);
            ctx.fillStyle = 'rgba(255, 92, 53, 0.14)';
            drawRoundRect(Math.min(gridStartX + gridW - padSize, beamX) - 2, gridStartY - 4, padSize + 4, gridH + 8, 6);
            ctx.fill();

            for (let r = 0; r < ROWS; r++) {
              for (let c = 0; c < COLS; c++) {
                const px = gridStartX + c * (padSize + gap);
                const py = gridStartY + r * (padSize + gap);
                const cell = grid[r * COLS + c];
                const isBeatCol = c % 4 === 0;
                const isPlayCol = isPlaying && c === curCol;

                // Accumulate Tenori-on ripple glow on this pad
                let rippleGlow = 0;
                let rippleColor = gridColors[r];
                for (let k = 0; k < matrixRipples.length; k++) {
                  const rp = matrixRipples[k];
                  const dist = Math.hypot(c - rp.col, r - rp.row);
                  const wave = Math.exp(-Math.pow(dist - rp.age, 2) * 1.8) * Math.max(0, 1 - rp.age / 4.2);
                  if (wave > rippleGlow) {
                    rippleGlow = wave;
                    rippleColor = rp.color;
                  }
                }

                // Voice live hum lights up top melody rows on active playhead column
                const voiceHit = voice.active && voice.level > 0.1 && isPlayCol && r <= 1;

                drawRoundRect(px, py, padSize, padSize, Math.max(3, Math.floor(padSize * 0.24)));

                if (voiceHit || (cell >= 2 && isPlayCol)) {
                  ctx.shadowColor = gridColors[r];
                  ctx.shadowBlur = portrait ? 12 : 20;
                  ctx.fillStyle = '#FFF7F2';
                  ctx.fill();
                  ctx.shadowBlur = 0;
                } else if (cell === 1 && isPlayCol) {
                  ctx.shadowColor = gridColors[r];
                  ctx.shadowBlur = portrait ? 8 : 14;
                  ctx.fillStyle = gridColors[r];
                  ctx.fill();
                  ctx.shadowBlur = 0;
                } else if (cell >= 2) {
                  ctx.fillStyle = gridColors[r];
                  ctx.globalAlpha = 0.82;
                  ctx.fill();
                  ctx.globalAlpha = 1;
                } else if (cell === 1) {
                  ctx.fillStyle = gridColors[r];
                  ctx.globalAlpha = 0.34;
                  ctx.fill();
                  ctx.globalAlpha = 1;
                } else if (rippleGlow > 0.08) {
                  ctx.fillStyle = rippleColor;
                  ctx.globalAlpha = Math.min(0.62, rippleGlow * 0.65);
                  ctx.fill();
                  ctx.globalAlpha = 1;
                } else {
                  ctx.fillStyle = isPlayCol
                    ? 'rgba(255, 255, 255, 0.15)'
                    : isBeatCol
                      ? 'rgba(255, 255, 255, 0.09)'
                      : 'rgba(255, 255, 255, 0.045)';
                  ctx.fill();
                }
              }
            }

            // Bottom legend strip inside chassis
            const legendY = deckY + deckH - footerH * 0.45;
            const legendItems = [
              { label: 'LEAD', color: '#FF5C35' },
              { label: 'KEYS', color: '#F4A261' },
              { label: 'BASS', color: '#67E8F9' },
              { label: 'DRUM', color: '#FFD166' },
            ];
            const itemStep = gridW / legendItems.length;
            ctx.font = `600 ${portrait ? 9 : 11}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            legendItems.forEach((item, idx) => {
              const lx = gridStartX + idx * itemStep;
              ctx.fillStyle = item.color;
              ctx.beginPath();
              ctx.arc(lx + 4, legendY, 3.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = 'rgba(247, 245, 242, 0.65)';
              ctx.fillText(item.label, lx + 12, legendY);
            });

            ctx.restore();
          }
        }
      }
    };

    animate();

    const onResize = () => {
      if (!container) return;
      camera.aspect = Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight);
      camera.fov = camera.aspect < 0.85 ? 58 : 50;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      lyricTexture.dispose();
      emblemTex.dispose();
      beamTex.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <>
      <div
        ref={containerRef}
        className="pointer-events-none fixed inset-0 z-0 h-full w-full overflow-hidden"
        aria-hidden="true"
      />
      <canvas
        ref={matrixCanvasRef}
        className="pointer-events-none fixed inset-0 z-[1] h-full w-full transition-opacity duration-200"
        style={{ opacity: 0 }}
        aria-hidden="true"
      />
    </>
  );
}
