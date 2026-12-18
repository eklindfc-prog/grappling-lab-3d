import { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Grid3x3,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type {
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

export type CameraPreset = 'threeQuarter' | 'front' | 'side' | 'top' | 'closeup';
export type DatasetMode = 'v6' | 'male1591';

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

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        mat.dispose();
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

  // Refs synced for the stable Three.js engine without tearing down the WebGL context
  const stateRef = useRef({
    isPlaying,
    playbackSpeed,
    wireframe,
    showSkeleton,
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
    scene.fog = new THREE.FogExp2(0x0e1116, 0.085);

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

    // Calibrated three-point studio lighting (sculptural contrast, no blown-out skin highlights)
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1a202c, 0.52);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.35);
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

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.65);
    rimLight.position.set(-3.4, 2.6, -3.2);
    scene.add(rimLight);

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
      const d = Math.max(1.75, engine.modelRadius * 2.85);

      // Slightly lower look target so the hero subject frames cleanly above the bottom control dock
      const targetLook = c.clone();
      targetLook.y = Math.max(0.15, c.y - engine.modelRadius * 0.14);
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
      requestRender();
    }

    function applySkeletonVisible(visible: boolean) {
      skeletonGroup.visible = visible;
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

    const resizeObserver = new ResizeObserver(() => {
      if (!mountRef.current || disposed) return;
      const w = Math.max(mountRef.current.clientWidth, 320);
      const h = Math.max(mountRef.current.clientHeight, 320);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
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
      disposeObjectTree(modelGroup);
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

        // Clear previous model & skeletons
        if (engine.mixer) {
          engine.mixer.stopAllAction();
          engine.mixer = null;
        }
        disposeObjectTree(engine.modelGroup);
        engine.modelGroup.clear();
        engine.skeletonGroup.clear();

        const root = gltf.scene;
        let triangles = 0;
        let meshes = 0;
        const boneSet = new Set<string>();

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

  // Sync wireframe & skeleton toggles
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

  return (
    <div
      className="relative flex-1 w-full overflow-hidden bg-[#0e1116]"
      data-testid="viewport-container"
      data-loaded-model={loadState === 'ready' ? activeAssetUrl : 'loading'}
      data-frame={frame}
      data-playing={isPlaying ? 'true' : 'false'}
    >
      {/* Dedicated empty mount node for Three.js WebGL canvas */}
      <div
        ref={mountRef}
        data-testid="viewport-canvas"
        className="w-full h-full cursor-grab active:cursor-grabbing"
        aria-label="Interactive 3D grappling viewport"
      />

      {/* Minimal Top-Left Unboxed Spec Readout (no pills, no side clutter) */}
      <div className="pointer-events-none absolute top-4 left-5 z-10 max-w-[min(640px,90vw)] space-y-1">
        <div className="text-sm font-semibold tracking-tight text-[#f3f5f8]">
          {activeAssetLabel}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#9ba5b4] font-mono tabular-nums">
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
                {activeClip.keyframes.includes(frame) ? ' (Keyframe)' : ''}
              </span>
            </>
          )}
        </div>
        {frameContact && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs font-mono tabular-nums text-[#cbd5e1]">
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
            <span>{frameContact.tri_pairs} cross tri pairs</span>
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
              className="rounded-lg bg-[#3b82f6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563eb] transition-colors"
            >
              Load V6 exp_h5
            </button>
          </div>
        </div>
      )}

      {/* Collapsible Bottom Control Dock (Zero Viewport Center Occlusion, no backdrop-filter) */}
      <div
        className={`fixed bottom-4 left-1/2 z-20 w-[min(960px,95vw)] -translate-x-1/2 transition-transform duration-200 ease-out ${
          dockCollapsed ? 'translate-y-[calc(100%-24px)]' : 'translate-y-0'
        }`}
      >
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setDockCollapsed((prev) => !prev)}
            aria-expanded={!dockCollapsed}
            className="inline-flex items-center gap-1.5 rounded-t-lg border border-b-0 border-white/12 bg-[#141922] px-3.5 py-1 text-xs font-medium text-[#cbd5e1] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {dockCollapsed ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Show Controls</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hide Controls</span>
              </>
            )}
          </button>
        </div>

        <div className="rounded-xl border border-white/12 bg-[#141922] px-4 py-3 shadow-2xl space-y-2.5">
          {/* Row 1: Dataset, Candidate/Clip Selection, Camera Presets & Display Toggles */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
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
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                    className="rounded-lg border border-white/12 bg-[#0d1117] px-2.5 py-1.5 text-xs font-medium text-[#f3f5f8] focus:border-[#3b82f6] focus:outline-none"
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
                    className="rounded-lg border border-white/12 bg-[#0d1117] px-2.5 py-1.5 text-xs font-medium text-[#f3f5f8] focus:border-[#3b82f6] focus:outline-none"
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
                    className="rounded-lg border border-white/12 bg-[#0d1117] px-2.5 py-1.5 text-xs font-medium text-[#f3f5f8] focus:border-[#3b82f6] focus:outline-none"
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

            {/* Right group: Camera Presets + Wireframe/Skeleton */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                className="inline-flex items-center rounded-lg bg-[#0d1117] p-0.5 border border-white/8"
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
                    className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activePreset === preset
                        ? 'bg-[#263040] text-white'
                        : 'text-[#9ba5b4] hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setWireframe((prev) => !prev)}
                aria-pressed={wireframe}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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

          {/* Row 2: Timeline Scrubber (V6 Animated Clips) */}
          {datasetMode === 'v6' && (
            <div className="flex items-center gap-3 pt-1 border-t border-white/8">
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleStepKeyframe(-1)}
                  aria-label="Previous keyframe"
                  title="Previous keyframe"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#0d1117] text-[#cbd5e1] hover:text-white hover:border-white/25 transition-colors"
                >
                  <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsPlaying((prev) => !prev)}
                  aria-label={isPlaying ? 'Pause animation' : 'Play animation'}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563eb] px-3 text-xs font-medium text-white hover:bg-[#1d4ed8] transition-colors whitespace-nowrap shrink-0"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Play</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleStepKeyframe(1)}
                  aria-label="Next keyframe"
                  title="Next keyframe"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#0d1117] text-[#cbd5e1] hover:text-white hover:border-white/25 transition-colors"
                >
                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <div className="flex-1 flex flex-col gap-1 min-w-0">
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
                  className="lab-slider w-full"
                />
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#8a94a6]">
                  <span>F1</span>
                  <div className="flex items-center gap-2 overflow-hidden">
                    {activeClip.keyframes.map((kf) => (
                      <button
                        key={kf}
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          onFrameChange(kf);
                        }}
                        className={`transition-colors whitespace-nowrap ${
                          frame === kf
                            ? 'text-[#60a5fa] font-semibold'
                            : 'text-[#8a94a6] hover:text-white'
                        }`}
                      >
                        KF {kf}
                      </button>
                    ))}
                  </div>
                  <span>F{activeClip.totalFrames}</span>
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
                    className={`rounded-md px-2 py-1 text-xs font-mono tabular-nums transition-colors whitespace-nowrap ${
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
