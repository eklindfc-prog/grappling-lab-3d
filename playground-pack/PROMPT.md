Grappling Lab – Stage 4E (offline): anatomical rest-shape offsets for two V6 grapplers

You have NO access to my computer, Blender or any local path. Work ONLY with the attached files, using your
Python code execution (numpy is fine). I will apply your result locally and run the real validation
(GLB export, Three.js r187, quality gate, 480 Hz audit) and report back. Never claim validation results;
label every number MEASURED (from the files/this prompt), COMPUTED (you calculated it in code here) or EXPECTED.

## Attached files (Blender world space, Z up, metres; vertex index = OBJ order, 0-based in JSON)
- P1_rest.obj, P2_rest.obj – bind/rest meshes, 1,053 vertices, 1,051 quad/tri faces each, closed manifold. P1 = blue rashguard, P2 = red.
- P1_rig.json, P2_rig.json – 42 bones: parent, rest head and tail.
- P1_vertices.json, P2_vertices.json – per vertex: top-4 bone weights `w`, `anchor` (skin-landmark vertex), `material`
  (skin/rashguard/shorts), `corr_max_mm` (largest existing corrective morph on any frame), `headroom_mm` (21.8 − corr_max),
  `pen_max_mm` (deepest penetration into the other athlete over all keyframes), `pen_at` (clip/frame of that depth).
- posed_4607_f7_P1/P2.obj, posed_4626_f19_P1/P2.obj, posed_4679_f13_P1/P2.obj – both athletes posed at the three worst
  keyframes (same vertex order), so you can see where bodies overlap.
- render_h5_spiderweb.png, render_h5_closeup.png – current look (top row older, bottom row current).

## Measured state (MEASURED)
- About 270 vertices per athlete penetrate the other athlete at some keyframe; 26 (P1) / 50 (P2) deeper than 22 mm; max 64–76 mm.
- 156 (P1) / 154 (P2) vertices have < 0.5 mm morph headroom, so surface morphs cannot fix them.
- Root cause: limbs/torso too thick and generic around fixed GrappleMap skeleton poses; mannequin head, mitten hands, block feet.
- Hard limits that will be validated locally: edge length ratio posed/rest 0.18–3.25 on all 69 frames; corrective morph ≤ 22 mm;
  ≤ 4 weights per vertex; GLB ≤ 2,097,152 bytes; skin landmarks rms ≤ 20 mm, max ≤ 50 mm.

## Task
Produce rest-space vertex offsets that make both athletes anatomically convincing athletic adult males AND reduce
penetration, without touching the rig, weights, topology or animation:
1. Slim and reshape where `pen_max_mm` > 0: inward along the rest normal by at least (pen_max_mm − headroom_mm) where
   anatomically plausible (forearm, inner thigh, chest/lat, shoulder), tapering smoothly to 0 over 2–3 edge rings.
2. Anatomy: athletic proportions, deltoid/pectoral/latissimus shape, forearm taper, knee and elbow volume, readable neck,
   head with jaw/skull shape instead of an egg, hands/feet with more defined shape within the existing vertices.
   P1 slightly leaner, P2 slightly heavier; keep left/right symmetric (mirror across X = body midline from the rig).
3. Hard rules for your offsets (verify in code before output):
   - `anchor: true` vertices: offset exactly 0.
   - Every offset ≤ 40 mm; neighbouring vertices differ smoothly (report max offset difference across any edge).
   - New rest edge length / old rest edge length within 0.75–1.35 for every edge (protects the deformation).
   - Mesh stays closed; no face may flip (check face normals before/after); no new rest self-intersection (check with
     a triangle–triangle test in code).
   - Same offsets apply to all clips; do not use posed meshes to move vertices differently per frame.
4. Using the posed OBJs, estimate the effect: for each penetrating vertex, rotate its offset into the posed frame using a
   best-fit rotation of its 1-ring (rest → posed, Kabsch) and report the COMPUTED penetration before/after per keyframe
   (inside test against the other posed mesh). Label it as an estimate.

## Output (exactly this order)
1. Plan (max 10 lines).
2. The Python you ran.
3. COMPUTED checks table: anchors 0, max offset, max edge-ratio change, flipped faces, rest self-intersections,
   estimated penetration before/after per keyframe and athlete.
4. One JSON code block named offsets.json, millimetres with 1 decimal, only non-zero vertices:
   {"P1": {"<index>": [dx, dy, dz], ...}, "P2": {...}}
5. What I must verify locally (NOT TESTED list).
