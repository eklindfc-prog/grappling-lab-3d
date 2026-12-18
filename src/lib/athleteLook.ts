import * as THREE from 'three';

export type AthleteId = 'P1' | 'P2';
export type AthleteMaterialSlot = 'skin' | 'rashguard' | 'shorts';

export interface ClassifiedMaterialSlot {
  athlete: AthleteId;
  slot: AthleteMaterialSlot;
  slotIndex: 0 | 1 | 2;
}

export interface AthleteLookBundle {
  materials: Record<AthleteId, Record<AthleteMaterialSlot, THREE.Material>>;
  heatmapMaterial: THREE.MeshStandardMaterial;
  microTexture: THREE.DataTexture;
  textureBytes: number;
  dispose: () => void;
}

export interface GlbObjVertexMapResult {
  map: Int32Array;
  matched: number;
  total: number;
  maxErrMm: number;
  uniqueObjIndices: number;
}

/**
 * Known material names in v6/exp_h/glb/*.glb (and exp_g2/g/f variants):
 *   Slot 0: SK_L{clip}_P{1|2}_Mat_skin.001
 *   Slot 1: SK_L{clip}_P{1|2}_Mat_rashguard.001
 *   Slot 2: SK_L{clip}_P{1|2}_Mat_shorts.001
 */
export function classifyAthleteMaterialSlot(
  materialName: string,
  meshName: string,
  fallbackSlotIndex: number,
  parentName = '',
): ClassifiedMaterialSlot | null {
  const combined = `${materialName} ${meshName} ${parentName}`;
  let athlete: AthleteId | null = null;
  if (/(?:^|[_.\-\s])P1(?:$|[_.\-\s])/i.test(combined) || /blue/i.test(combined)) {
    athlete = 'P1';
  } else if (/(?:^|[_.\-\s])P2(?:$|[_.\-\s])/i.test(combined) || /red/i.test(combined)) {
    athlete = 'P2';
  }
  if (!athlete) return null;

  const matLower = materialName.toLowerCase();
  if (matLower.includes('skin')) {
    return { athlete, slot: 'skin', slotIndex: 0 };
  }
  if (matLower.includes('rashguard') || matLower.includes('shirt') || matLower.includes('top')) {
    return { athlete, slot: 'rashguard', slotIndex: 1 };
  }
  if (matLower.includes('shorts') || matLower.includes('pants') || matLower.includes('trunk')) {
    return { athlete, slot: 'shorts', slotIndex: 2 };
  }

  // Fallback by material slot index (0 skin, 1 rashguard, 2 shorts)
  const clamped = ((fallbackSlotIndex % 3) + 3) % 3;
  if (clamped === 0) return { athlete, slot: 'skin', slotIndex: 0 };
  if (clamped === 1) return { athlete, slot: 'rashguard', slotIndex: 1 };
  return { athlete, slot: 'shorts', slotIndex: 2 };
}

/**
 * Generates a compact 64x64 RGBA procedural fabric/skin micro-detail texture (16,384 bytes RAM,
 * 0 external bytes — well below the 60 KB texture budget).
 *   R: fine 2-way lycra knit weave
 *   G: matte ripstop / twill cross-grain for grappling shorts
 *   B: subtle organic roughness jitter
 */
export function createMicroDetailTexture(size = 64): {
  texture: THREE.DataTexture;
  bytes: number;
} {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;

      // Fine athletic lycra weave
      const knit =
        0.5 +
        0.26 * Math.sin(u * 12) * Math.cos(v * 12) +
        0.14 * Math.sin((u + v) * 6) +
        0.1 * Math.cos((u - v) * 8);

      // Matte shorts ripstop cross-hatch
      const gridX = x % 8 === 0 ? 1.0 : 0.0;
      const gridY = y % 8 === 0 ? 1.0 : 0.0;
      const ripstop = 0.45 + 0.3 * Math.max(gridX, gridY) + 0.12 * Math.sin(u * 16 + v * 16);

      // Deterministic hash-free low-freq organic variation
      const organic =
        0.5 +
        0.22 * Math.sin(u * 3 + 0.7) * Math.cos(v * 4 - 0.4) +
        0.16 * Math.sin(u * 7 - v * 5 + 1.3);

      data[idx] = Math.round(Math.max(0, Math.min(1, knit)) * 255);
      data[idx + 1] = Math.round(Math.max(0, Math.min(1, ripstop)) * 255);
      data[idx + 2] = Math.round(Math.max(0, Math.min(1, organic)) * 255);
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;

  return { texture, bytes: data.byteLength };
}

/**
 * Injects bind-pose coordinate shading (no TEXCOORD_0 required) into a rashguard
 * MeshPhysicalMaterial for contrasting team chest/sleeve stripes and subtle fabric
 * roughness variation. Single draw call, zero extra render passes.
 */
function configureRashguardShader(
  mat: THREE.MeshPhysicalMaterial,
  microTexture: THREE.DataTexture,
  stripeColor: THREE.Color,
  accentColor: THREE.Color,
  panelDarkColor: THREE.Color,
  cacheKey: string,
): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMicroTex = { value: microTexture };
    shader.uniforms.uStripeColor = { value: stripeColor };
    shader.uniforms.uAccentColor = { value: accentColor };
    shader.uniforms.uPanelDark = { value: panelDarkColor };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vBindPos;
varying vec3 vBindNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vBindPos = position;
vBindNorm = normalize(normal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uMicroTex;
uniform vec3 uStripeColor;
uniform vec3 uAccentColor;
uniform vec3 uPanelDark;
varying vec3 vBindPos;
varying vec3 vBindNorm;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Bind-pose coordinates (glTF Y-up metres): chest ~ y=1.34..1.48, torso |x| < 0.18, sleeves |x| > 0.22
float ax = abs(vBindPos.x);
float torsoMask = 1.0 - smoothstep(0.16, 0.22, ax);
// Contrasting competition chest band + crisp accent piping
float chestBand = (smoothstep(1.375, 1.385, vBindPos.y) - smoothstep(1.425, 1.435, vBindPos.y)) * torsoMask;
float chestPiping = (
  (smoothstep(1.363, 1.369, vBindPos.y) - smoothstep(1.372, 1.378, vBindPos.y)) +
  (smoothstep(1.432, 1.438, vBindPos.y) - smoothstep(1.441, 1.447, vBindPos.y))
) * torsoMask;

// Contrasting athletic sleeve stripes (upper arm)
float sleeveMask = smoothstep(0.21, 0.25, ax) * smoothstep(1.22, 1.28, vBindPos.y);
float sleeveBand = (smoothstep(0.315, 0.325, ax) - smoothstep(0.348, 0.358, ax)) * sleeveMask;

// Subtle darker athletic side-rib compression panel
float sidePanel = smoothstep(0.115, 0.145, ax) * (1.0 - smoothstep(0.18, 0.22, ax))
  * (1.0 - smoothstep(1.35, 1.41, vBindPos.y))
  * (1.0 - smoothstep(0.055, 0.095, abs(vBindPos.z)));

// Collar accent ring near neck base
float collarAccent = smoothstep(1.535, 1.555, vBindPos.y) * (1.0 - smoothstep(0.09, 0.13, ax));

diffuseColor.rgb = mix(diffuseColor.rgb, uPanelDark, sidePanel * 0.42);
diffuseColor.rgb = mix(diffuseColor.rgb, uStripeColor, clamp(chestBand + sleeveBand, 0.0, 1.0) * 0.92);
diffuseColor.rgb = mix(diffuseColor.rgb, uAccentColor, clamp(chestPiping + collarAccent * 0.65, 0.0, 1.0) * 0.88);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
// Triplanar bind-pose micro-knit roughness variation (no UV attribute needed)
vec3 triW = abs(vBindNorm);
triW = triW / max(triW.x + triW.y + triW.z, 0.0001);
float knitXY = texture2D(uMicroTex, vBindPos.xy * 18.0).r;
float knitZY = texture2D(uMicroTex, vBindPos.zy * 18.0).r;
float knitXZ = texture2D(uMicroTex, vBindPos.xz * 18.0).r;
float knitVal = knitXY * triW.z + knitZY * triW.x + knitXZ * triW.y;
roughnessFactor = clamp(roughnessFactor + (knitVal - 0.5) * 0.16, 0.44, 0.84);`,
      );
  };
}

/**
 * Injects subtle bind-pose ripstop roughness variation and dark waistband trim into shorts.
 */
function configureShortsShader(
  mat: THREE.MeshStandardMaterial,
  microTexture: THREE.DataTexture,
  waistPipingColor: THREE.Color,
  cacheKey: string,
): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMicroTex = { value: microTexture };
    shader.uniforms.uWaistPiping = { value: waistPipingColor };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vBindPos;
varying vec3 vBindNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vBindPos = position;
vBindNorm = normalize(normal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uMicroTex;
uniform vec3 uWaistPiping;
varying vec3 vBindPos;
varying vec3 vBindNorm;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// Subtle team-color waistband accent near y ~ 1.03..1.055 m
float waistTrim = smoothstep(1.028, 1.036, vBindPos.y) - smoothstep(1.050, 1.058, vBindPos.y);
diffuseColor.rgb = mix(diffuseColor.rgb, uWaistPiping, clamp(waistTrim, 0.0, 1.0) * 0.72);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
vec3 triW = abs(vBindNorm);
triW = triW / max(triW.x + triW.y + triW.z, 0.0001);
float ripXY = texture2D(uMicroTex, vBindPos.xy * 14.0).g;
float ripZY = texture2D(uMicroTex, vBindPos.zy * 14.0).g;
float ripVal = ripXY * triW.z + ripZY * triW.x + 0.5 * triW.y;
roughnessFactor = clamp(roughnessFactor + (ripVal - 0.5) * 0.12, 0.76, 0.96);`,
      );
  };
}

/**
 * Creates the shared Three.js r187 Athlete Look material set (1 material per athlete & slot:
 * 6 materials total, 1 draw call per primitive, zero extra render passes, 16 KB procedural texture).
 */
export function createAthleteLookBundle(): AthleteLookBundle {
  const { texture: microTexture, bytes: textureBytes } = createMicroDetailTexture(64);

  // Slot 0: Skin — MeshPhysicalMaterial, roughness ~0.52, light sheen, warm subsurface approx
  // via emissive & sheen ONLY (no transmission / thickness passes on mobile WebGL2)
  const p1Skin = new THREE.MeshPhysicalMaterial({
    name: 'AthleteLook_P1_Skin',
    color: new THREE.Color(0xb88162),
    roughness: 0.52,
    metalness: 0.0,
    sheen: 0.28,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color(0xcf8060),
    emissive: new THREE.Color(0x260b05),
    emissiveIntensity: 0.12,
    envMapIntensity: 0.28,
  });

  const p2Skin = new THREE.MeshPhysicalMaterial({
    name: 'AthleteLook_P2_Skin',
    color: new THREE.Color(0xa66f53),
    roughness: 0.50,
    metalness: 0.0,
    sheen: 0.30,
    sheenRoughness: 0.70,
    sheenColor: new THREE.Color(0xc47354),
    emissive: new THREE.Color(0x2a0c06),
    emissiveIntensity: 0.13,
    envMapIntensity: 0.28,
  });

  // Slot 1: Rashguard — MeshPhysicalMaterial with fabric sheen + bind-pose roughness variation
  // + contrasting competition stripe (P1 royal blue, P2 crimson red)
  const p1Rashguard = new THREE.MeshPhysicalMaterial({
    name: 'AthleteLook_P1_Rashguard',
    color: new THREE.Color(0x1644a3),
    roughness: 0.64,
    metalness: 0.0,
    sheen: 0.44,
    sheenRoughness: 0.60,
    sheenColor: new THREE.Color(0x60a5fa),
    envMapIntensity: 0.28,
  });
  configureRashguardShader(
    p1Rashguard,
    microTexture,
    new THREE.Color(0xdbeafe),
    new THREE.Color(0x38bdf8),
    new THREE.Color(0x0c214d),
    'athlete-rashguard-p1-r187',
  );

  const p2Rashguard = new THREE.MeshPhysicalMaterial({
    name: 'AthleteLook_P2_Rashguard',
    color: new THREE.Color(0xa61c28),
    roughness: 0.64,
    metalness: 0.0,
    sheen: 0.44,
    sheenRoughness: 0.60,
    sheenColor: new THREE.Color(0xf87171),
    envMapIntensity: 0.28,
  });
  configureRashguardShader(
    p2Rashguard,
    microTexture,
    new THREE.Color(0xfde8dc),
    new THREE.Color(0xf59e0b),
    new THREE.Color(0x520d14),
    'athlete-rashguard-p2-r187',
  );

  // Slot 2: Shorts — dark matte MeshStandardMaterial with subtle ripstop grain & waistband piping
  const p1Shorts = new THREE.MeshStandardMaterial({
    name: 'AthleteLook_P1_Shorts',
    color: new THREE.Color(0x161b24),
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.22,
  });
  configureShortsShader(
    p1Shorts,
    microTexture,
    new THREE.Color(0x3b82f6),
    'athlete-shorts-p1-r187',
  );

  const p2Shorts = new THREE.MeshStandardMaterial({
    name: 'AthleteLook_P2_Shorts',
    color: new THREE.Color(0x1c171b),
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.22,
  });
  configureShortsShader(
    p2Shorts,
    microTexture,
    new THREE.Color(0xef4444),
    'athlete-shorts-p2-r187',
  );

  // Penetration heatmap material (vertexColors: true, neutral matte so depth colors stay readable)
  const heatmapMaterial = new THREE.MeshStandardMaterial({
    name: 'AthleteLook_PenetrationHeatmap',
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.0,
    envMapIntensity: 0.24,
  });

  const allMaterials: THREE.Material[] = [
    p1Skin,
    p2Skin,
    p1Rashguard,
    p2Rashguard,
    p1Shorts,
    p2Shorts,
    heatmapMaterial,
  ];

  return {
    materials: {
      P1: { skin: p1Skin, rashguard: p1Rashguard, shorts: p1Shorts },
      P2: { skin: p2Skin, rashguard: p2Rashguard, shorts: p2Shorts },
    },
    heatmapMaterial,
    microTexture,
    textureBytes,
    dispose: () => {
      for (const m of allMaterials) {
        m.dispose();
      }
      microTexture.dispose();
    },
  };
}

/**
 * Converts a Blender world-space rest offset in millimetres (Z-up) to glTF local metres (Y-up).
 */
export function blenderOffsetMmToGltfM(
  offsetMm: readonly [number, number, number],
): [number, number, number] {
  return [offsetMm[0] / 1000, offsetMm[2] / 1000, -offsetMm[1] / 1000];
}

/**
 * Maps each GLB primitive vertex (1,129 total across 3 material primitives per athlete) to its
 * exact playground-pack OBJ vertex index (0..1052) by rest-pose coordinate matching.
 */
export function mapGlbVerticesToObj(
  glbPositions: ArrayLike<number>,
  objGltfCoords: ReadonlyArray<readonly [number, number, number]>,
  maxDistM = 0.006,
): GlbObjVertexMapResult {
  const total = Math.floor(glbPositions.length / 3);
  const map = new Int32Array(total).fill(-1);
  if (total === 0 || objGltfCoords.length === 0) {
    return { map, matched: 0, total, maxErrMm: 0, uniqueObjIndices: 0 };
  }

  const maxDistSq = maxDistM * maxDistM;
  let matched = 0;
  let maxErrSq = 0;
  const seen = new Set<number>();

  for (let i = 0; i < total; i++) {
    const gx = glbPositions[i * 3];
    const gy = glbPositions[i * 3 + 1];
    const gz = glbPositions[i * 3 + 2];

    let bestIdx = -1;
    let bestD2 = maxDistSq;
    for (let j = 0; j < objGltfCoords.length; j++) {
      const oc = objGltfCoords[j];
      const dx = gx - oc[0];
      const dy = gy - oc[1];
      const dz = gz - oc[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= bestD2) {
        bestD2 = d2;
        bestIdx = j;
      }
    }

    if (bestIdx !== -1) {
      map[i] = bestIdx;
      matched += 1;
      seen.add(bestIdx);
      if (bestD2 > maxErrSq) maxErrSq = bestD2;
    }
  }

  return {
    map,
    matched,
    total,
    maxErrMm: Math.sqrt(maxErrSq) * 1000,
    uniqueObjIndices: seen.size,
  };
}

/**
 * Builds rest-pose preview positions by adding mapped offsets.json displacements (converted to glTF
 * metres) to the original GLB base position buffer.
 */
export function buildOffsetPreviewPositions(
  basePositions: Float32Array,
  objMap: Int32Array,
  offsetsMm: Record<string, [number, number, number]>,
): Float32Array {
  const out = new Float32Array(basePositions);
  const count = objMap.length;
  for (let i = 0; i < count; i++) {
    const objIdx = objMap[i];
    if (objIdx < 0) continue;
    const off = offsetsMm[String(objIdx)];
    if (!off) continue;
    const [dx, dy, dz] = blenderOffsetMmToGltfM(off);
    out[i * 3] += dx;
    out[i * 3 + 1] += dy;
    out[i * 3 + 2] += dz;
  }
  return out;
}

function srgbChannelToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Maps penetration depth (pen_max_mm) to linear RGB vertex color:
 *   0 mm      -> neutral light slate (#cbd5e1)
 *   0..11 mm  -> warm amber (#f5b841)
 *   11..22 mm -> orange-red -> saturated red (#ef232a)
 *   >= 22 mm  -> saturated red (#ef232a)
 */
export function penMmToHeatmapRgb(penMm: number): [number, number, number] {
  if (!Number.isFinite(penMm) || penMm <= 0.05) {
    return [
      srgbChannelToLinear(0.50),
      srgbChannelToLinear(0.55),
      srgbChannelToLinear(0.62),
    ];
  }

  const t = Math.max(0, Math.min(1, penMm / 22));
  let sr: number;
  let sg: number;
  let sb: number;

  if (t < 0.5) {
    const u = t / 0.5;
    // Soft pale yellow (#f7e47d) -> vivid amber-orange (#f97316)
    sr = 0.96 + (0.98 - 0.96) * u;
    sg = 0.88 + (0.48 - 0.88) * u;
    sb = 0.45 + (0.12 - 0.45) * u;
  } else {
    const u = (t - 0.5) / 0.5;
    // Vivid amber-orange (#f97316) -> saturated red (#ef232a)
    sr = 0.98 + (0.94 - 0.98) * u;
    sg = 0.48 + (0.14 - 0.48) * u;
    sb = 0.12 + (0.16 - 0.12) * u;
  }

  return [
    srgbChannelToLinear(sr),
    srgbChannelToLinear(sg),
    srgbChannelToLinear(sb),
  ];
}

/**
 * Builds an RGB Float32Array vertex-color buffer for a GLB primitive using its GLB->OBJ vertex map
 * and the athlete's pen_max_mm array from P1/P2_vertices.json.
 */
export function buildPenetrationColorArray(
  objMap: Int32Array,
  penMaxMm: ReadonlyArray<number>,
): Float32Array {
  const colors = new Float32Array(objMap.length * 3);
  for (let i = 0; i < objMap.length; i++) {
    const objIdx = objMap[i];
    const pen = objIdx >= 0 && objIdx < penMaxMm.length ? penMaxMm[objIdx] : 0;
    const [r, g, b] = penMmToHeatmapRgb(pen);
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  return colors;
}
