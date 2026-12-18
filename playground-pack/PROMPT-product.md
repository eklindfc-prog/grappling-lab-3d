Grappling Lab – make the 3D grapplers look and move like real BJJ athletes (mobile WebGL2)

Act as a senior 3D character artist, technical artist, biomechanics specialist and Three.js/WebGL2 engineer.
You have NO access to my computer. Work only with the attached files and your own Python code execution.
I apply your output locally and run the real checks (Blender export, Three.js r187, quality gate, 480 Hz audit).
Label every number MEASURED (from files/this prompt), COMPUTED (you ran code here) or EXPECTED (estimate).
Never claim a local check passed.

## Product goal
Two convincing grapplers (P1 blue rashguard, P2 red) demonstrating authentic BJJ positions from GrappleMap on a phone:
athletic anatomy, believable grips and body contact, natural fabric and skin, readable at 390×844, smooth on mobile WebGL2.

## Attached files (same as the offline pack)
P1/P2_rest.obj (1,053 verts, closed), P1/P2_rig.json (42 bones), P1/P2_vertices.json (weights, anchor flag, material,
corr_max_mm, headroom_mm, pen_max_mm, pen_at), posed_*.obj (worst keyframes, both athletes), render_h5_*.png (current look).

## Measured state (MEASURED)
- Gate 16/18; edge ratios 0.1875–3.228 (limit 0.18–3.25); 480 Hz audit PASS; morph peak 21.8 mm (limit 22).
- Interpenetration: ~90 vertices per frame inside the other athlete, max 64 mm; ~155 vertices per athlete have no morph headroom.
- GLB 1,915,092 B of 2,097,152 B budget (≈178 KB left). 4,204 triangles per clip for both athletes, 1 material set each.
- Look: mannequin egg head, mitten hands, block feet, thick generic limbs, flat plastic shading, dark sliver triangle at a raised forearm.

## Hard constraints (will be validated locally – never relax them)
Keep the 42 bones, rest matrices, animation, topology, vertex order, anchor vertices (offset 0), ≤4 weights per vertex,
shared branch pose. Rest offsets ≤40 mm, rest edge-length change within 0.75–1.35, no flipped faces, no rest self-intersection.
Do not separate athletes or hide problems with camera, fog, transparency or outlines. Three.js r187 only, no new framework,
no external CDN, works under a strict CSP. Total GLB + textures ≤ 2,097,152 B.

## Deliver, in priority order (best value per byte first)
1. **Look without geometry cost – `athlete-look.js`** (ES module, Three.js r187): materials and lighting for the viewer.
   Skin: MeshPhysicalMaterial with plausible roughness/sheen, subtle subsurface approximation (no extra passes on mobile).
   Rashguard: fabric sheen, slight roughness variation, team colours P1 blue / P2 red with a contrasting stripe;
   shorts dark matte. Three-point light + soft hemisphere, tone mapping and exposure tuned for 390×844.
   Optional procedural detail only if ≤ 60 KB total (e.g. a tiny tiling fabric normal map as data the module generates).
   Explain the per-frame cost on a mid-range Android GPU (EXPECTED).
2. **Anatomy and contact – `offsets.json`**: rest-space vertex offsets for both athletes
   ({"P1": {"index": [dx,dy,dz] mm}, "P2": {...}}): slimmer forearms, inner thighs, chest/lats and shoulders where
   pen_max_mm > 0 (at least pen_max_mm − headroom_mm where anatomically plausible), athletic deltoid/pectoral/lat shape,
   jaw/skull instead of an egg head, thumb separation and curled-finger hint, heel/arch on feet; P1 leaner, P2 heavier;
   left/right symmetric. Verify every hard constraint in your code and report COMPUTED results, including estimated
   penetration before/after per keyframe (rotate offsets into the posed frame with a 1-ring Kabsch fit).
3. **Defect list for the next round**: rank the remaining visible problems (from the renders and data) by impact on a
   BJJ learner, and for each say whether it needs more vertices, new bones, textures, or only weights/morphs, with byte cost.

## Output format (exactly)
1. Plan, max 10 lines, each line tied to a measured defect.
2. The Python you ran, then a COMPUTED checks table.
3. `athlete-look.js` complete in one code block.
4. `offsets.json` in one code block (1 decimal, only non-zero vertices).
5. Ranked defect list (item 3).
6. NOT TESTED list: what I must verify locally.
