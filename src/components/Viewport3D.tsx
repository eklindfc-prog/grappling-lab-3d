import { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Flame,
  Grid3x3,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AthleteOverlayPayload,
  CandidateId,
  ClipId,
  LabDataResponse,
  Male1591VariantId,
} from '../lib/types';
import {
  clampFrame,
  findNextKeyframe,
  formatBytesMiB,
  frameToTimeSeconds,
  getFrameContact,
  timeSecondsToFrame,
} from '../lib/labMetrics';
import {
  buildOffsetPreviewPositions,
  buildPenetrationColorArray,
  classifyAthleteMaterialSlot,
  createAthleteLookBundle,
  mapGlbVerticesToObj,
  type AthleteId,
  type AthleteLookBundle,
  type AthleteMaterialSlot,
} from '../lib/athleteLook';

export type CameraPreset = 'threeQuarter' | 'front' | 'side' | 'top' | 'closeup';
export type DatasetMode = 'v6' | 'male1591';
export type LookMode = 'athlete' | 'original';

interface MeshAthleteMeta {
  athlete: AthleteId;
  slot: AthleteMaterialSlot;
  originalMaterial: THREE.Material;
  athleteMaterial: THREE.Material;
  basePositions: Float32Array;
  baseNormals: Float32Array | null;
  objMap: Int32Array | null;
  previewPositions: Float32Array | null;
  heatmapColors: Float32Array | null;
}

interface VertexMappingReport {
  glbVertsPerAthlete: number;
  objVertsPerAthlete: number;
  matchedVerts: number;
  totalGlbVerts: number;
  maxErrMm: number;
  primitiveCountPerAthlete: number;
}

interface Viewport3DProps {
  labData: LabDataResponse;
  datasetMode: DatasetMode;
  onDatasetModeChange: (mode: DatasetMode) => void;
  candidateId: CandidateId;
  onCandidateChange: (id: CandidateId) => void;
  clipId: ClipId;
  onClipChange: (id: ClipId) => void;
  maleVariantId: Male1591VariantId;
  onMaleVariantChange: (id: Male1591VariantId) => void;
  frame: number;
  onFrameChange: (frame: number) => void;
  resetSignal: number;
}

const _tmpBox = new THREE.Box3();
const _tmpCenter = new THREE.Vector3();
const _tmpSize = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createMatTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#181e27';
    ctx.fillRect(0, 0, size, size);

    // Subtle tatami grain texture
    ctx.fillStyle = 'rgba(255,255,255,0.015)';
    for (let y = 0; y < size; y += 8) {
      ctx.fillRect(0, y, size, 1);
    }

    // 1-meter mat tile grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 2;
    const step = size / 8;
    for (let i = 0; i <= 8; i++) {
      const p = i * step;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    // Competition zone ring
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.28)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size * 0.34, 0, Math.PI * 2);
    ctx.stroke();

    // Inner center crosshair
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.2)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(size / 2 - 26, size / 2);
    ctx.lineTo(size / 2 + 26, size / 2);
    ctx.moveTo(size / 2, size / 2 - 26);
    ctx.lineTo(size / 2, size / 2 + 26);
    ctx.stroke();

    // Smooth radial vignette fading mat perimeter cleanly into the #0e1116 studio backdrop
    const edgeFade = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.24,
      size / 2,
      size / 2,
      size * 0.495,
    );
    edgeFade.addColorStop(0, 'rgba(14, 17, 22, 0)');
    edgeFade.addColorStop(0.7, 'rgba(14, 17, 22, 0.35)');
    edgeFade.addColorStop(1, 'rgba(14, 17, 22, 1)');
    ctx.fillStyle = edgeFade;
    ctx.fillRect(0, 0, size, size);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = Math.min(8, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.06,
      size / 2,
      size / 2,
      size * 0.48,
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function disposeObjectTree(
  root: THREE.Object3D,
  sharedMaterials?: Set<THREE.Material>,
): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const meta = mesh.userData.athleteMeta as MeshAthleteMeta | undefined;
    if (meta?.originalMaterial && !sharedMaterials?.has(meta.originalMaterial)) {
      meta.originalMaterial.dispose();
    }
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!sharedMaterials?.has(mat) && mat !== meta?.originalMaterial) {
          mat.dispose();
        }
      }
    }
  });
}

export function Viewport3D({
  labData,
  datasetMode,
  onDatasetModeChange,
  candidateId,
  onCandidateChange,
  clipId,
  onClipChange,
  maleVariantId,
  onMaleVariantChange,
  frame,
  onFrameChange,
  resetSignal,
}: Viewport3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<0.25 | 0.5 | 1>(0.5);
  const [wireframe, setWireframe] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [lookMode, setLookMode] = useState<LookMode>('athlete');
  const [previewOffsets, setPreviewOffsets] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [overlayData, setOverlayData] = useState<AthleteOverlayPayload | null>(null);
  const [mappingReport, setMappingReport] = useState<VertexMappingReport | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [activePreset, setActivePreset] = useState<CameraPreset>('threeQuarter');
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [modelStats, setModelStats] = useState<{
    triangles: number;
    meshes: number;
    bones: number;
    animations: number;
  }>({ triangles: 0, meshes: 0, bones: 0, animations: 0 });

  // Active asset URL & metadata
  const activeCandidate = labData.candidates[candidateId];
  const activeClip = activeCandidate.clips[clipId];
  const activeMaleEntry =
    labData.male1591.find((item) => item.id === maleVariantId) ?? labData.male1591[0];

  const activeAssetUrl = datasetMode === 'v6' ? activeClip.url : activeMaleEntry.url;
  const activeAssetLabel =
    datasetMode === 'v6'
      ? `${activeCandidate.label} · ${activeClip.label}`
      : activeMaleEntry.label;
  const activeAssetBytes = datasetMode === 'v6' ? activeClip.bytes : activeMaleEntry.bytes;

  // Fetch rest OBJ coords, pen_max_mm, and v6/exp_i/offsets.json once
  useEffect(() => {
    let cancelled = false;
    fetch('/api/athlete-overlay')
      .then((res) => (res.ok ? (res.json() as Promise<AthleteOverlayPayload>) : null))
      .then((payload) => {
        if (!cancelled && payload) {
          setOverlayData(payload);
        }
      })
      .catch(() => {
        // Non-fatal; preview & heatmap toggles stay disabled when unavailable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Refs synced for the stable Three.js engine without tearing down the WebGL context
  const stateRef = useRef({
    isPlaying,
    playbackSpeed,
    wireframe,
    showSkeleton,
    lookMode,
    previewOffsets,
    showHeatmap,
    overlayData,
    frame,
    totalFrames: activeClip.totalFrames,
    datasetMode,
    onFrameChange,
  });
  stateRef.current = {
    isPlaying,
    playbackSpeed,
    wireframe,
    showSkeleton,
    lookMode,
    previewOffsets,
    showHeatmap,
    overlayData,
    frame,
    totalFrames: activeClip.totalFrames,
    datasetMode,
    onFrameChange,
  };

  const engineRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    isSoftwareGl: boolean;
    modelGroup: THREE.Group;
    skeletonGroup: THREE.Group;
    shadowDisc: THREE.Mesh;
    lookBundle: AthleteLookBundle;
    sharedMaterials: Set<THREE.Material>;
    mixer: THREE.AnimationMixer | null;
    clipDuration: number;
    modelCenter: THREE.Vector3;
    modelRadius: number;
    camTargetPos: THREE.Vector3 | null;
    camTargetLook: THREE.Vector3 | null;
    requestRender: (onRendered?: () => void) => void;
    applyFrameToMixer: (targetFrame: number) => void;
    applyPreset: (preset: CameraPreset, instant?: boolean, onRendered?: () => void) => void;
    applyWireframe: (enabled: boolean) => void;
    applySkeletonVisible: (visible: boolean) => void;
    bindOverlayToCurrentModel: (payload: AthleteOverlayPayload) => void;
    syncVisualModes: () => void;
  } | null>(null);

  // Mount WebGLRenderer & Scene ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0e1116);
    // No scene.fog: never hide grappling contact with fog or atmospheric haze

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.05, 80);
    camera.position.set(2.3, 1.55, 2.5);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.94;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Calibrated three-point + soft hemisphere studio lighting tuned for 390x844 & desktop
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1a202c, 0.46);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.24);
    keyLight.position.set(3.2, 5.2, 3.6);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 16;
      keyLight.shadow.camera.left = -2.8;
      keyLight.shadow.camera.right = 2.8;
      keyLight.shadow.camera.top = 2.8;
      keyLight.shadow.camera.bottom = -2.8;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc7d2fe, 0.30);
    fillLight.position.set(-2.9, 2.2, 2.8);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.64);
    rimLight.position.set(-3.4, 2.8, -3.2);
    scene.add(rimLight);

    const lookBundle = createAthleteLookBundle();
    const sharedMaterials = new Set<THREE.Material>([
      lookBundle.materials.P1.skin,
      lookBundle.materials.P1.rashguard,
      lookBundle.materials.P1.shorts,
      lookBundle.materials.P2.skin,
      lookBundle.materials.P2.rashguard,
      lookBundle.materials.P2.shorts,
      lookBundle.heatmapMaterial,
    ]);

    // Seamless Circular Grappling Studio Mat (edge-faded into backdrop)
    const matTexture = createMatTexture(renderer.capabilities.getMaxAnisotropy());
    const matGeo = new THREE.CircleGeometry(7.2, 64);
    const matMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: matTexture,
      roughness: 0.9,
      metalness: 0.04,
      envMapIntensity: 0.25,
    });
    const matMesh = new THREE.Mesh(matGeo, matMaterial);
    matMesh.rotation.x = -Math.PI / 2;
    matMesh.position.y = 0;
    matMesh.receiveShadow = !isSoftwareGl;
    scene.add(matMesh);

    // Soft radial contact shadow disc directly beneath athletes
    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.CircleGeometry(1.35, 40);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.015;
    scene.add(shadowDisc);

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    const skeletonGroup = new THREE.Group();
    skeletonGroup.visible = false;
    scene.add(skeletonGroup);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = 0.65;
    controls.maxDistance = 10;
    controls.target.set(0, 0.5, 0);
    controls.update();

    let disposed = false;
    let rafId = 0;
    let timerId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTickMs = performance.now();
    let lastHudFrameEmit = 0;
    let pendingRenderedCallbacks: Array<() => void> = [];

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
          if (status === gl.UNSIGNALED) {
            timerId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            timerId = window.setTimeout(cb, 80);
          }
        };
        timerId = window.setTimeout(poll, 5);
      } else {
        timerId = window.setTimeout(cb, 80);
      }
    }

    function stepAndRender(nowMs: number) {
      const engine = engineRef.current;
      if (!engine || disposed) return;

      const dt = Math.min(0.1, Math.max(0.001, (nowMs - lastTickMs) / 1000));
      lastTickMs = nowMs;

      let needsNext = false;

      // Smooth camera transition
      if (engine.camTargetPos && engine.camTargetLook) {
        const lambda = isSoftwareGl ? 18 : 9;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, engine.camTargetPos.x, lambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, engine.camTargetPos.y, lambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, engine.camTargetPos.z, lambda, dt);

        controls.target.x = THREE.MathUtils.damp(controls.target.x, engine.camTargetLook.x, lambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, engine.camTargetLook.y, lambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, engine.camTargetLook.z, lambda, dt);

        const posDist = camera.position.distanceTo(engine.camTargetPos);
        const lookDist = controls.target.distanceTo(engine.camTargetLook);
        if (posDist < 0.01 && lookDist < 0.01) {
          camera.position.copy(engine.camTargetPos);
          controls.target.copy(engine.camTargetLook);
          engine.camTargetPos = null;
          engine.camTargetLook = null;
        } else {
          needsNext = true;
        }
      }

      // Animation playback
      if (stateRef.current.isPlaying && engine.mixer && engine.clipDuration > 0) {
        engine.mixer.update(dt * stateRef.current.playbackSpeed);
        const wrappedTime =
          ((engine.mixer.time % engine.clipDuration) + engine.clipDuration) % engine.clipDuration;
        if (nowMs - lastHudFrameEmit > 90) {
          lastHudFrameEmit = nowMs;
          const mappedFrame = timeSecondsToFrame(
            wrappedTime,
            stateRef.current.totalFrames,
            engine.clipDuration,
          );
          if (mappedFrame !== stateRef.current.frame) {
            stateRef.current.onFrameChange(mappedFrame);
          }
        }
        needsNext = true;
      }

      const callbacksForThisFrame = pendingRenderedCallbacks;
      pendingRenderedCallbacks = [];

      controls.update();
      renderer.render(scene, camera);

      const finish = () => {
        if (disposed) return;
        for (const cb of callbacksForThisFrame) cb();
        renderBusy = false;
        if (renderDirty || needsNext || stateRef.current.isPlaying) {
          requestRender();
        }
      };

      if (isSoftwareGl) {
        afterDraw(finish);
      } else {
        finish();
      }
    }

    function requestRender(onRendered?: () => void) {
      if (disposed) return;
      if (onRendered) {
        pendingRenderedCallbacks.push(onRendered);
      }
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      renderDirty = false;
      rafId = window.requestAnimationFrame((nowMs) => {
        stepAndRender(nowMs);
      });
    }

    function applyFrameToMixer(targetFrame: number) {
      const engine = engineRef.current;
      if (!engine || !engine.mixer || engine.clipDuration <= 0) return;
      const clamped = clampFrame(targetFrame, stateRef.current.totalFrames);
      const t = frameToTimeSeconds(clamped, stateRef.current.totalFrames, engine.clipDuration);
      engine.mixer.setTime(t);
      requestRender();
    }

    function applyPreset(preset: CameraPreset, instant = false, onRendered?: () => void) {
      const engine = engineRef.current;
      if (!engine) return;
      const c = engine.modelCenter;
      const isPortrait = camera.aspect < 0.95;
      const aspectScale = isPortrait ? Math.min(2.1, 1.04 / Math.max(camera.aspect, 0.45)) : 1.0;
      const d = Math.max(1.75, engine.modelRadius * 2.85) * aspectScale;

      // Slightly lower look target so the hero subject frames cleanly above the bottom control dock
      const targetLook = c.clone();
      targetLook.y = Math.max(0.08, c.y - engine.modelRadius * (isPortrait ? 0.34 : 0.14));
      const targetPos = targetLook.clone();

      if (preset === 'threeQuarter') {
        targetPos.add(new THREE.Vector3(d * 0.72, d * 0.44, d * 0.8));
      } else if (preset === 'front') {
        targetPos.add(new THREE.Vector3(0, d * 0.24, d * 1.1));
      } else if (preset === 'side') {
        targetPos.add(new THREE.Vector3(d * 1.1, d * 0.24, 0));
      } else if (preset === 'top') {
        targetPos.add(new THREE.Vector3(0.05, d * 1.25, 0.35));
      } else if (preset === 'closeup') {
        targetLook.copy(c);
        targetPos.copy(c).add(new THREE.Vector3(d * 0.42, d * 0.24, d * 0.48));
      }

      if (instant) {
        engine.camTargetPos = null;
        engine.camTargetLook = null;
        camera.position.copy(targetPos);
        controls.target.copy(targetLook);
        controls.update();
      } else {
        engine.camTargetPos = targetPos;
        engine.camTargetLook = targetLook;
      }
      requestRender(onRendered);
    }

    function applyWireframe(enabled: boolean) {
      modelGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const mat of mats) {
            if ('wireframe' in mat) {
              (mat as THREE.MeshStandardMaterial).wireframe = enabled;
            }
          }
        }
      });
      for (const mat of sharedMaterials) {
        if ('wireframe' in mat) {
          (mat as THREE.MeshStandardMaterial).wireframe = enabled;
        }
      }
      requestRender();
    }

    function applySkeletonVisible(visible: boolean) {
      skeletonGroup.visible = visible;
      requestRender();
    }

    function bindOverlayToCurrentModel(payload: AthleteOverlayPayload) {
      let totalMatched = 0;
      let totalGlb = 0;
      let maxErrMm = 0;
      let p1Verts = 0;
      let p1Prims = 0;

      modelGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        const meta = mesh.userData.athleteMeta as MeshAthleteMeta | undefined;
        if (!mesh.isMesh || !meta) return;

        const entry = payload[meta.athlete];
        const mapRes = mapGlbVerticesToObj(meta.basePositions, entry.restGltfCoords);
        meta.objMap = mapRes.map;
        meta.previewPositions = buildOffsetPreviewPositions(
          meta.basePositions,
          mapRes.map,
          entry.offsetsMm,
        );
        meta.heatmapColors = buildPenetrationColorArray(mapRes.map, entry.penMaxMm);

        // Attach vertex color attribute once (only read when heatmapMaterial is active)
        mesh.geometry.setAttribute('color', new THREE.BufferAttribute(meta.heatmapColors, 3));

        totalMatched += mapRes.matched;
        totalGlb += mapRes.total;
        if (mapRes.maxErrMm > maxErrMm) maxErrMm = mapRes.maxErrMm;
        if (meta.athlete === 'P1') {
          p1Verts += mapRes.total;
          p1Prims += 1;
        }
      });

      if (totalGlb > 0) {
        setMappingReport({
          glbVertsPerAthlete: p1Verts || Math.round(totalGlb / 2),
          objVertsPerAthlete: payload.P1.restGltfCoords.length,
          matchedVerts: totalMatched,
          totalGlbVerts: totalGlb,
          maxErrMm,
          primitiveCountPerAthlete: p1Prims || 3,
        });
      } else {
        setMappingReport(null);
      }
    }

    function syncVisualModes() {
      const { lookMode: curLook, previewOffsets: curPreview, showHeatmap: curHeatmap, wireframe: curWire, datasetMode: curMode } =
        stateRef.current;

      modelGroup.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        const meta = mesh.userData.athleteMeta as MeshAthleteMeta | undefined;
        if (!mesh.isMesh || !meta) return;

        // 1. Material mode: Heatmap > Athlete look > Original GLB material
        if (curMode === 'v6' && curHeatmap && meta.heatmapColors) {
          mesh.material = lookBundle.heatmapMaterial;
        } else if (curMode === 'v6' && curLook === 'athlete') {
          mesh.material = meta.athleteMaterial;
        } else {
          mesh.material = meta.originalMaterial;
        }
        if ('wireframe' in mesh.material) {
          (mesh.material as THREE.MeshStandardMaterial).wireframe = curWire;
        }

        // 2. Rest-pose offset preview (updates position buffer in place, preserving skinning & morphs)
        const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
        if (posAttr && posAttr.array instanceof Float32Array) {
          const desired =
            curMode === 'v6' && curPreview && meta.previewPositions
              ? meta.previewPositions
              : meta.basePositions;
          if (posAttr.array.length === desired.length) {
            posAttr.array.set(desired);
            posAttr.needsUpdate = true;
            if (curMode === 'v6' && curPreview && meta.previewPositions) {
              mesh.geometry.computeVertexNormals();
            } else if (meta.baseNormals) {
              const normAttr = mesh.geometry.attributes.normal as THREE.BufferAttribute | undefined;
              if (normAttr && normAttr.array instanceof Float32Array) {
                normAttr.array.set(meta.baseNormals);
                normAttr.needsUpdate = true;
              }
            }
          }
        }
      });

      requestRender();
    }

    controls.addEventListener('start', () => {
      if (engineRef.current) {
        engineRef.current.camTargetPos = null;
        engineRef.current.camTargetLook = null;
      }
    });
    controls.addEventListener('change', () => requestRender());

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    let lastPortrait = width / height < 0.95;
    const resizeObserver = new ResizeObserver(() => {
      if (!mountRef.current || disposed) return;
      const w = Math.max(mountRef.current.clientWidth, 320);
      const h = Math.max(mountRef.current.clientHeight, 320);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      const nowPortrait = camera.aspect < 0.95;
      if (nowPortrait !== lastPortrait && engineRef.current) {
        lastPortrait = nowPortrait;
        engineRef.current.applyPreset('threeQuarter', true);
      } else {
        requestRender();
      }
    });
    resizeObserver.observe(container);

    engineRef.current = {
      scene,
      camera,
      renderer,
      controls,
      isSoftwareGl,
      modelGroup,
      skeletonGroup,
      shadowDisc,
      lookBundle,
      sharedMaterials,
      mixer: null,
      clipDuration: 0,
      modelCenter: new THREE.Vector3(0, 0.5, 0),
      modelRadius: 0.95,
      camTargetPos: null,
      camTargetLook: null,
      requestRender,
      applyFrameToMixer,
      applyPreset,
      applyWireframe,
      applySkeletonVisible,
      bindOverlayToCurrentModel,
      syncVisualModes,
    };

    requestRender();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      disposeObjectTree(modelGroup, sharedMaterials);
      lookBundle.dispose();
      matGeo.dispose();
      matMaterial.dispose();
      matTexture.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      engineRef.current = null;
    };
  }, []);

  // Load GLB asset when active URL changes
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    let cancelled = false;
    setLoadState('loading');
    setLoadError(null);
    setIsPlaying(false);

    const loader = new GLTFLoader();
    loader.load(
      activeAssetUrl,
      (gltf) => {
        if (cancelled || !engineRef.current) return;

        // Clear previous model & skeletons (preserving shared athleteLook materials)
        if (engine.mixer) {
          engine.mixer.stopAllAction();
          engine.mixer = null;
        }
        disposeObjectTree(engine.modelGroup, engine.sharedMaterials);
        engine.modelGroup.clear();
        engine.skeletonGroup.clear();
        setMappingReport(null);

        const root = gltf.scene;
        let triangles = 0;
        let meshes = 0;
        const boneSet = new Set<string>();
        const slotCounters: Record<AthleteId, number> = { P1: 0, P2: 0 };

        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) {
            meshes += 1;
            mesh.castShadow = !engine.isSoftwareGl;
            mesh.receiveShadow = !engine.isSoftwareGl;
            mesh.frustumCulled = false;

            const geo = mesh.geometry;
            if (geo.index) {
              triangles += Math.round(geo.index.count / 3);
            } else if (geo.attributes.position) {
              triangles += Math.round(geo.attributes.position.count / 3);
            }

            if (mesh.material) {
              const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
              for (const mat of mats) {
                if ('wireframe' in mat) {
                  (mat as THREE.MeshStandardMaterial).wireframe = stateRef.current.wireframe;
                }
                if ('envMapIntensity' in mat) {
                  (mat as THREE.MeshStandardMaterial).envMapIntensity = 0.32;
                }
              }
            }

            // Classify V6 athlete primitives by material slot (0 skin, 1 rashguard, 2 shorts)
            if (stateRef.current.datasetMode === 'v6' && mesh.material && !Array.isArray(mesh.material)) {
              const matName = mesh.material.name ?? '';
              const parentName = mesh.parent?.name ?? '';
              const provisionalAthlete: AthleteId = /P2/i.test(`${matName} ${mesh.name} ${parentName}`)
                ? 'P2'
                : 'P1';
              const classified = classifyAthleteMaterialSlot(
                matName,
                mesh.name,
                slotCounters[provisionalAthlete],
                parentName,
              );
              if (classified) {
                slotCounters[classified.athlete] += 1;
                const posAttr = geo.attributes.position as THREE.BufferAttribute | undefined;
                const normAttr = geo.attributes.normal as THREE.BufferAttribute | undefined;
                if (posAttr && posAttr.array instanceof Float32Array) {
                  const meta: MeshAthleteMeta = {
                    athlete: classified.athlete,
                    slot: classified.slot,
                    originalMaterial: mesh.material,
                    athleteMaterial: engine.lookBundle.materials[classified.athlete][classified.slot],
                    basePositions: new Float32Array(posAttr.array),
                    baseNormals:
                      normAttr && normAttr.array instanceof Float32Array
                        ? new Float32Array(normAttr.array)
                        : null,
                    objMap: null,
                    previewPositions: null,
                    heatmapColors: null,
                  };
                  mesh.userData.athleteMeta = meta;
                }
              }
            }

            if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
              const sk = (mesh as THREE.SkinnedMesh).skeleton;
              if (sk) {
                for (const b of sk.bones) boneSet.add(b.uuid);
              }
            }
          }
        });

        // Build SkeletonHelper overlays cleanly
        if (boneSet.size > 0) {
          const helper = new THREE.SkeletonHelper(root);
          const helperMat = helper.material as THREE.LineBasicMaterial;
          helperMat.depthTest = false;
          helperMat.transparent = true;
          helperMat.opacity = 0.8;
          engine.skeletonGroup.add(helper);
        }
        engine.skeletonGroup.visible = stateRef.current.showSkeleton;

        engine.modelGroup.add(root);

        // Bind overlay data (OBJ map, offsets.json, pen_max_mm) & apply current visual mode
        if (stateRef.current.datasetMode === 'v6' && stateRef.current.overlayData) {
          engine.bindOverlayToCurrentModel(stateRef.current.overlayData);
        }
        engine.syncVisualModes();

        // Bind all animation clips (armatures + morph targets) so both athletes animate together
        let maxDuration = 0;
        if (gltf.animations && gltf.animations.length > 0) {
          const mixer = new THREE.AnimationMixer(root);
          for (const clip of gltf.animations) {
            if (clip.duration > maxDuration) maxDuration = clip.duration;
            const action = mixer.clipAction(clip);
            action.loop = THREE.LoopRepeat;
            action.play();
          }
          engine.mixer = mixer;
          engine.clipDuration = maxDuration;

          const clamped = clampFrame(stateRef.current.frame, stateRef.current.totalFrames);
          const startTime = frameToTimeSeconds(
            clamped,
            stateRef.current.totalFrames,
            maxDuration,
          );
          mixer.setTime(startTime);
        } else {
          engine.clipDuration = 0;
        }

        // Ground the loaded model flush on the mat (y = 0) and center X/Z
        root.updateMatrixWorld(true);
        _tmpBox.setFromObject(root);
        if (!_tmpBox.isEmpty()) {
          _tmpBox.getCenter(_tmpCenter);
          _tmpBox.getSize(_tmpSize);
          root.position.x -= _tmpCenter.x;
          root.position.z -= _tmpCenter.z;
          root.position.y -= _tmpBox.min.y;
          root.updateMatrixWorld(true);

          _tmpBox.setFromObject(root);
          _tmpBox.getCenter(_tmpCenter);
          _tmpBox.getSize(_tmpSize);

          engine.modelCenter.copy(_tmpCenter);
          engine.modelRadius = Math.max(0.55, _tmpSize.length() * 0.45);
          engine.shadowDisc.position.set(_tmpCenter.x, 0.015, _tmpCenter.z);
          const shadowScale = Math.max(0.7, Math.max(_tmpSize.x, _tmpSize.z) * 0.8);
          engine.shadowDisc.scale.set(shadowScale, shadowScale, 1);
        }

        setModelStats({
          triangles,
          meshes,
          bones: boneSet.size,
          animations: gltf.animations.length,
        });
        setActivePreset('threeQuarter');
        engine.applyPreset('threeQuarter', true, () => {
          if (!cancelled) {
            setLoadState('ready');
          }
        });
      },
      undefined,
      (error) => {
        if (cancelled) return;
        setLoadState('error');
        setLoadError(
          error instanceof Error ? error.message : 'Unable to load 3D model from repository.',
        );
      },
    );

    return () => {
      cancelled = true;
    };
  }, [activeAssetUrl]);

  // Sync frame scrubbing when paused
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || isPlaying || datasetMode !== 'v6') return;
    engine.applyFrameToMixer(frame);
  }, [frame, isPlaying, datasetMode]);

  // Trigger animation loop start/stop
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.requestRender();
  }, [isPlaying, playbackSpeed]);

  // Bind overlay data if it finishes loading after the GLB
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !overlayData || datasetMode !== 'v6') return;
    engine.bindOverlayToCurrentModel(overlayData);
    engine.syncVisualModes();
  }, [overlayData, datasetMode]);

  // Sync Original/Athlete look, Preview offsets, Penetration heatmap & wireframe toggles
  useEffect(() => {
    engineRef.current?.syncVisualModes();
  }, [lookMode, previewOffsets, showHeatmap, wireframe, datasetMode]);

  useEffect(() => {
    engineRef.current?.applyWireframe(wireframe);
  }, [wireframe]);

  useEffect(() => {
    engineRef.current?.applySkeletonVisible(showSkeleton);
  }, [showSkeleton]);

  // Top-bar Reset Camera signal
  useEffect(() => {
    if (resetSignal > 0 && engineRef.current) {
      setActivePreset('threeQuarter');
      engineRef.current.applyPreset('threeQuarter', false);
    }
  }, [resetSignal]);

  // Keyboard shortcuts: H hides/shows controls, Space toggles playback
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((prev) => !prev);
      } else if (e.key === ' ' && datasetMode === 'v6') {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [datasetMode]);

  const handlePresetClick = useCallback((preset: CameraPreset) => {
    setActivePreset(preset);
    engineRef.current?.applyPreset(preset, false);
  }, []);

  const handleStepKeyframe = useCallback(
    (dir: 1 | -1) => {
      setIsPlaying(false);
      const next = findNextKeyframe(frame, activeClip.keyframes, dir);
      onFrameChange(next);
    },
    [frame, activeClip.keyframes, onFrameChange],
  );

  // Live contact metrics for current frame (h5 vs baseline)
  const frameContact =
    datasetMode === 'v6'
      ? getFrameContact(
          candidateId === 'exp_h5' ? labData.contactH5 : labData.contactBaseline,
          clipId,
          frame,
        )
      : null;

  const focusRing =
    'focus-visible:outline-2 focus-visible:outline-[#3b82f6] focus-visible:outline-offset-2';

  return (
    <div
      className="relative flex-1 w-full overflow-hidden bg-[#0e1116]"
      data-testid="viewport-container"
      data-loaded-model={loadState === 'ready' ? activeAssetUrl : 'loading'}
      data-frame={frame}
      data-playing={isPlaying ? 'true' : 'false'}
      data-look-mode={lookMode}
      data-preview-offsets={previewOffsets ? 'true' : 'false'}
      data-heatmap={showHeatmap ? 'true' : 'false'}
    >
      {/* Dedicated empty mount node for Three.js WebGL canvas */}
      <div
        ref={mountRef}
        data-testid="viewport-canvas"
        className="w-full h-full cursor-grab active:cursor-grabbing"
        aria-label="Interactive 3D grappling viewport"
      />

      {/* Minimal Top-Left Unboxed Spec Readout */}
      <div className="pointer-events-none absolute top-3 left-3 sm:top-4 sm:left-5 z-10 max-w-[min(660px,92vw)] space-y-1">
        <div className="text-xs sm:text-sm font-semibold tracking-tight text-[#f3f5f8]">
          {activeAssetLabel}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-[#9ba5b4] font-mono tabular-nums">
          <span>{modelStats.triangles.toLocaleString()} tris</span>
          <span aria-hidden="true">·</span>
          <span>{modelStats.bones} bones</span>
          <span aria-hidden="true">·</span>
          <span>{formatBytesMiB(activeAssetBytes)}</span>
          {datasetMode === 'v6' && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Frame {frame} / {activeClip.totalFrames}
                {activeClip.keyframes.includes(frame) ? ' (KF)' : ''}
              </span>
            </>
          )}
        </div>
        {frameContact && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs font-mono tabular-nums text-[#cbd5e1]">
            <span className="text-[#60a5fa]">
              P1→P2 {frameContact.P1_in_P2.verts}v ({frameContact.P1_in_P2.max_mm.toFixed(1)} mm)
            </span>
            <span aria-hidden="true" className="text-[#64748b]">
              ·
            </span>
            <span className="text-[#fb7185]">
              P2→P1 {frameContact.P2_in_P1.verts}v ({frameContact.P2_in_P1.max_mm.toFixed(1)} mm)
            </span>
            <span aria-hidden="true" className="text-[#64748b]">
              ·
            </span>
            <span>{frameContact.tri_pairs} cross pairs</span>
          </div>
        )}

        {/* Active Inspection Mode Callouts (Unvalidated Preview / Heatmap Scale) */}
        {datasetMode === 'v6' && previewOffsets && (
          <div
            data-testid="unvalidated-preview-banner"
            className="text-[11px] sm:text-xs font-mono text-[#fbbf24]"
          >
            Unvalidated preview · v6/exp_i/offsets.json
            {mappingReport && (
              <>
                {' '}
                · GLB {mappingReport.glbVertsPerAthlete}v/athlete ({mappingReport.primitiveCountPerAthlete}{' '}
                prims) → {mappingReport.objVertsPerAthlete}v OBJ (max Δ{' '}
                {mappingReport.maxErrMm.toFixed(2)} mm)
              </>
            )}
          </div>
        )}

        {datasetMode === 'v6' && showHeatmap && (
          <div
            data-testid="heatmap-legend"
            className="flex items-center gap-2 text-[11px] sm:text-xs font-mono text-[#e2e8f0]"
          >
            <span>pen_max_mm:</span>
            <span className="text-[#cbd5e1]">0</span>
            <span
              aria-hidden="true"
              className="inline-block h-2 w-24 rounded-sm"
              style={{
                background:
                  'linear-gradient(90deg, #808c9e 0%, #f5e073 15%, #f97316 55%, #ef232a 100%)',
              }}
            />
            <span className="text-[#f87171]">≥22 mm</span>
          </div>
        )}
      </div>

      {/* Loading / Error / Context-Lost States */}
      {loadState === 'loading' && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#0e1116]/60">
          <div className="rounded-lg border border-white/10 bg-[#161b22] px-5 py-3 text-sm text-[#e2e8f0]">
            Loading 3D asset...
          </div>
        </div>
      )}

      {(loadState === 'error' || contextLost) && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0e1116]/85 p-6">
          <div className="max-w-md rounded-xl border border-rose-500/30 bg-[#161b22] p-6 text-center space-y-3">
            <h2 className="text-base font-semibold text-[#f3f5f8]">
              {contextLost ? 'WebGL context interrupted' : 'Unable to load 3D model'}
            </h2>
            <p className="text-sm text-[#9ba5b4]">
              {contextLost
                ? 'The browser paused 3D rendering. Reload or switch datasets to restore.'
                : loadError ?? 'Check that the GLB file is present in the repository.'}
            </p>
            <button
              type="button"
              onClick={() => onCandidateChange('exp_h5')}
              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-[#3b82f6] px-4 text-xs font-medium text-white hover:bg-[#2563eb] transition-colors ${focusRing}`}
            >
              Load V6 exp_h5
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Bottom Control Dock (Mobile-first >=44x44px touch targets) */}
      <div
        className={`fixed bottom-2 sm:bottom-4 left-1/2 z-20 w-[min(1000px,96vw)] -translate-x-1/2 transition-transform duration-200 ease-out ${
          dockCollapsed ? 'translate-y-[calc(100%-44px)]' : 'translate-y-0'
        }`}
      >
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setDockCollapsed((prev) => !prev)}
            aria-expanded={!dockCollapsed}
            className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-t-lg border border-b-0 border-white/12 bg-[#141922] px-4 text-xs font-medium text-[#cbd5e1] hover:text-white transition-colors whitespace-nowrap shrink-0 ${focusRing}`}
          >
            {dockCollapsed ? (
              <>
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
                <span>Show Controls</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
                <span>Hide Controls</span>
              </>
            )}
          </button>
        </div>

        <div className="max-h-[42vh] sm:max-h-none overflow-y-auto rounded-xl border border-white/12 bg-[#141922] px-3 py-2.5 sm:px-4 sm:py-3 shadow-2xl space-y-2.5">
          {/* Row 1: Dataset, Candidate/Clip Selection, Camera Presets */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Dataset segmented toggle */}
              <div
                className="inline-flex items-center rounded-lg bg-[#0d1117] p-0.5 border border-white/8"
                role="group"
                aria-label="Dataset mode"
              >
                <button
                  type="button"
                  onClick={() => onDatasetModeChange('v6')}
                  aria-pressed={datasetMode === 'v6'}
                  className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${focusRing} ${
                    datasetMode === 'v6'
                      ? 'bg-[#2563eb] text-white'
                      : 'text-[#9ba5b4] hover:text-white'
                  }`}
                >
                  V6 Clips
                </button>
                <button
                  type="button"
                  onClick={() => onDatasetModeChange('male1591')}
                  aria-pressed={datasetMode === 'male1591'}
                  className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${focusRing} ${
                    datasetMode === 'male1591'
                      ? 'bg-[#2563eb] text-white'
                      : 'text-[#9ba5b4] hover:text-white'
                  }`}
                >
                  Male1591 Proxy
                </button>
              </div>

              {datasetMode === 'v6' ? (
                <>
                  <label className="sr-only" htmlFor="candidate-select">
                    V6 Candidate
                  </label>
                  <select
                    id="candidate-select"
                    value={candidateId}
                    onChange={(e) => onCandidateChange(e.target.value as CandidateId)}
                    className={`min-h-[44px] rounded-lg border border-white/12 bg-[#0d1117] px-3 text-xs font-medium text-[#f3f5f8] focus:border-[#3b82f6] ${focusRing}`}
                  >
                    <option value="exp_h5">exp_h5 (Best Verified)</option>
                    <option value="exp_g2">exp_g2 (Seam &amp; Kit)</option>
                    <option value="exp_g">exp_g (Anchor Lock)</option>
                    <option value="exp_f">exp_f (Rejected Seam)</option>
                  </select>

                  <label className="sr-only" htmlFor="clip-select">
                    GrappleMap Clip
                  </label>
                  <select
                    id="clip-select"
                    value={clipId}
                    onChange={(e) => {
                      const nextClip = e.target.value as ClipId;
                      onClipChange(nextClip);
                      onFrameChange(1);
                    }}
                    className={`min-h-[44px] rounded-lg border border-white/12 bg-[#0d1117] px-3 text-xs font-medium text-[#f3f5f8] focus:border-[#3b82f6] ${focusRing}`}
                  >
                    <option value="4607">4607 · Back to pre-web (19f)</option>
                    <option value="4626">4626 · To spider web (37f)</option>
                    <option value="4679">4679 · Trap far arm (13f)</option>
                  </select>
                </>
              ) : (
                <>
                  <label className="sr-only" htmlFor="male1591-select">
                    Male1591 Variant
                  </label>
                  <select
                    id="male1591-select"
                    value={maleVariantId}
                    onChange={(e) => onMaleVariantChange(e.target.value as Male1591VariantId)}
                    className={`min-h-[44px] rounded-lg border border-white/12 bg-[#0d1117] px-3 text-xs font-medium text-[#f3f5f8] focus:border-[#3b82f6] ${focusRing}`}
                  >
                    {labData.male1591.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>

            {/* Camera Presets */}
            <div
              className="inline-flex items-center rounded-lg bg-[#0d1117] p-0.5 border border-white/8 overflow-x-auto max-w-full"
              role="group"
              aria-label="Camera angle presets"
            >
              {(
                [
                  ['threeQuarter', '3/4'],
                  ['front', 'Front'],
                  ['side', 'Side'],
                  ['top', 'Top'],
                  ['closeup', 'Close'],
                ] as Array<[CameraPreset, string]>
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handlePresetClick(preset)}
                  aria-pressed={activePreset === preset}
                  className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${focusRing} ${
                    activePreset === preset
                      ? 'bg-[#263040] text-white'
                      : 'text-[#9ba5b4] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Row 2: Look, Offset Preview, Penetration Heatmap & Mesh Overlays */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/8">
            <div className="flex flex-wrap items-center gap-2">
              {datasetMode === 'v6' && (
                <>
                  {/* Original / Athlete look toggle */}
                  <div
                    className="inline-flex items-center rounded-lg bg-[#0d1117] p-0.5 border border-white/8"
                    role="group"
                    aria-label="Athlete material look"
                  >
                    <button
                      type="button"
                      onClick={() => setLookMode('original')}
                      aria-pressed={lookMode === 'original'}
                      className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${focusRing} ${
                        lookMode === 'original'
                          ? 'bg-[#263040] text-white'
                          : 'text-[#9ba5b4] hover:text-white'
                      }`}
                    >
                      Original
                    </button>
                    <button
                      type="button"
                      onClick={() => setLookMode('athlete')}
                      aria-pressed={lookMode === 'athlete'}
                      className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${focusRing} ${
                        lookMode === 'athlete'
                          ? 'bg-[#2563eb] text-white'
                          : 'text-[#9ba5b4] hover:text-white'
                      }`}
                    >
                      Athlete look
                    </button>
                  </div>

                  {/* Preview offsets.json (unvalidated preview) */}
                  <button
                    type="button"
                    onClick={() => setPreviewOffsets((prev) => !prev)}
                    aria-pressed={previewOffsets}
                    disabled={!overlayData?.offsetsAvailable}
                    className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${focusRing} ${
                      previewOffsets
                        ? 'border-[#f59e0b] bg-[#f59e0b]/15 text-[#fcd34d]'
                        : 'border-white/10 bg-[#0d1117] text-[#9ba5b4] hover:text-white'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Preview offsets</span>
                    {previewOffsets && (
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#fbbf24]">
                        (unvalidated preview)
                      </span>
                    )}
                  </button>

                  {/* Penetration heatmap toggle */}
                  <button
                    type="button"
                    onClick={() => setShowHeatmap((prev) => !prev)}
                    aria-pressed={showHeatmap}
                    disabled={!overlayData}
                    className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${focusRing} ${
                      showHeatmap
                        ? 'border-[#ef4444] bg-[#ef4444]/15 text-[#fca5a5]'
                        : 'border-white/10 bg-[#0d1117] text-[#9ba5b4] hover:text-white'
                    }`}
                  >
                    <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Penetration heatmap</span>
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setWireframe((prev) => !prev)}
                aria-pressed={wireframe}
                className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${focusRing} ${
                  wireframe
                    ? 'border-[#3b82f6] bg-[#3b82f6]/15 text-[#93c5fd]'
                    : 'border-white/10 bg-[#0d1117] text-[#9ba5b4] hover:text-white'
                }`}
              >
                <Grid3x3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Wireframe</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSkeleton((prev) => !prev)}
                aria-pressed={showSkeleton}
                className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${focusRing} ${
                  showSkeleton
                    ? 'border-[#3b82f6] bg-[#3b82f6]/15 text-[#93c5fd]'
                    : 'border-white/10 bg-[#0d1117] text-[#9ba5b4] hover:text-white'
                }`}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Skeleton</span>
              </button>
            </div>
          </div>

          {/* Row 3: Timeline Scrubber (V6 Animated Clips) */}
          {datasetMode === 'v6' && (
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 pt-2 border-t border-white/8">
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleStepKeyframe(-1)}
                  aria-label="Previous keyframe"
                  title="Previous keyframe"
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-lg border border-white/10 bg-[#0d1117] text-[#cbd5e1] hover:text-white hover:border-white/25 transition-colors ${focusRing}`}
                >
                  <SkipBack className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsPlaying((prev) => !prev)}
                  aria-label={isPlaying ? 'Pause animation' : 'Play animation'}
                  className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg bg-[#2563eb] px-3.5 text-xs font-medium text-white hover:bg-[#1d4ed8] transition-colors whitespace-nowrap shrink-0 ${focusRing}`}
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-4 w-4" aria-hidden="true" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" aria-hidden="true" />
                      <span>Play</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleStepKeyframe(1)}
                  aria-label="Next keyframe"
                  title="Next keyframe"
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-lg border border-white/10 bg-[#0d1117] text-[#cbd5e1] hover:text-white hover:border-white/25 transition-colors ${focusRing}`}
                >
                  <SkipForward className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex-1 flex flex-col min-w-[180px]">
                <label className="sr-only" htmlFor="frame-scrubber">
                  Animation frame scrubber
                </label>
                <input
                  id="frame-scrubber"
                  type="range"
                  min={1}
                  max={activeClip.totalFrames}
                  step={1}
                  value={clampFrame(frame, activeClip.totalFrames)}
                  onChange={(e) => {
                    setIsPlaying(false);
                    onFrameChange(Number(e.target.value));
                  }}
                  className="lab-slider w-full min-h-[44px]"
                />
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#8a94a6]">
                  <span className="shrink-0">F1</span>
                  <div className="flex items-center gap-1 overflow-x-auto">
                    {activeClip.keyframes.map((kf) => (
                      <button
                        key={kf}
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          onFrameChange(kf);
                        }}
                        className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-1.5 transition-colors whitespace-nowrap shrink-0 ${focusRing} ${
                          frame === kf
                            ? 'text-[#60a5fa] font-semibold bg-[#3b82f6]/10'
                            : 'text-[#8a94a6] hover:text-white'
                        }`}
                      >
                        KF {kf}
                      </button>
                    ))}
                  </div>
                  <span className="shrink-0">F{activeClip.totalFrames}</span>
                </div>
              </div>

              <div
                className="hidden sm:inline-flex items-center rounded-lg bg-[#0d1117] p-0.5 border border-white/8 shrink-0"
                role="group"
                aria-label="Playback speed"
              >
                {([0.25, 0.5, 1] as const).map((speed) => (
                  <button
                    key={speed}
                    type="button"
                    onClick={() => setPlaybackSpeed(speed)}
                    aria-pressed={playbackSpeed === speed}
                    className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-2 text-xs font-mono tabular-nums transition-colors whitespace-nowrap ${focusRing} ${
                      playbackSpeed === speed
                        ? 'bg-[#263040] text-white'
                        : 'text-[#9ba5b4] hover:text-white'
                    }`}
                  >
                    {speed}x
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
