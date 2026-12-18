# Rejected shoulder and contact trials m6–m9

All four start from the local j10 blend on 88c4d1e. Keep j10. No new reference, release or change to the app. Blender 5.3.1, Three.js r187, Windows. No volume certification.

## MEASURED

| Trial | Raw gate | Standard 480 Hz | Bytes raw → optimized | Inside/frame | Depth max/mean mm | Cross max | Self P1/P2 | Folds >120°/>150° |
|---|---|---|---|---|---|---|---|---|
| j10 (prior) | 18/18 | PASS | 1969756 → 1513300 | 60.6 | 44.18/7.07 | 447 | 491/503 | 7068/2779 |
| m6 | 18/18 | blocked | 2005124 → 1548732 | 60.6 | 44.18/7.07 | 448 | 485/503 | 7177/2894 |
| m7 | 18/18 | PASS | 1969920 → 1520660 | 60.5 | 44.18/7.04 | 449 | 495/503 | 7063/2730 |
| m8 | 18/18 | PASS | 2072224 → 1580556 | 56.3 | 44.18/6.42 | 443 | 484/503 | 7094/2798 |
| m9 | 18/18 | PASS | 2072760 → 1580964 | 56.8 | 44.18/6.55 | 459 | 488/503 | 7075/2748 |

Raw gate uses the existing i4 reference. Cross counts come from evaluated triangles in the contact tool. Self counts use gate triangulation. Each trial retained 4204 triangles, 200 locked skin vertices per athlete, 0 mm evaluated anchor drift over 69 poses and 0 mm Blender branch drift. No new vertices. The optimized Three.js reports measured skin RMS/max/pair 13.93/40.96/16.26 mm and zero rest match error. All 12 optimizer tests passed including SA counts. Both raw and optimized exports passed Three.js. Standard 480 Hz passed for m7–m9 on both sets (1059 samples each). The raw gate was not rerun on optimized GLBs. The audit reports a nonzero GLB branch residual of about 0.00012 mm, so no bit-exact GLB claim.

**m6 exception.** The standard runtime reference requires the original edge list verbatim. It stopped before the audit. The two m6 480 Hz JSON files are supplemental measurements only. supplement.py verifies the original edge set plus exactly the declared splits, treats all as full edges and calls the unchanged Node audit via the optimization workflow. Both passed this diagnostic. The standard check remains blocked.

## What failed

- **m6** fixed 9 P1 and 13 P2 shoulder quad diagonals based on posed angle and edge scores, preserving all old positions. Fewer severe folds within individual quads did not translate into fewer severe folds across neighboring faces.
- **m7** used the existing j15 projected gradient directions as seeds on j10. The fit projects corrections away from the sample and branch poses, limits influence changes and backs off unsafe vertices. It reduced severe folds by only 49 and increased peak cross pairs.
- **m8** fit the two athletes together over all frames using parity, nearest triangles, regional compliance, spillover and a constrained least-squares fit to the existing Contact channels. Best mean depth but severe folds increased. Branch and sample constraints leave the peak in place.
- **m9** combined the m7 and m8 edits with reduced wrist and neck spill. Excluded m6 diagonals after their regression. The peak cross count increased to 459. None visibly resolved the shoulder. P1 still has 19 severe folds at 4626 f19 in all four trials.

## Feasibility

MEASURED in [j10](../exp_m6/feasibility.json). The dense script's separate 21.8 mm check fails on locked j10 data even though the 22 mm gate passes. The largest pinned combined value is 21.800059455 mm at 4626 f25, P2 vertex 131. COMPUTED under a single float32 rounding model, four cases have a rounding-cell minimum above 21.800001 mm. Redistributing identical combined displacements among keys cannot fix this. This model does not prove that every possible Blender skinning representation is infeasible.

MEASURED at 4679 f13 in [m9 before the contact update](trial.json). P2 vertex 171 is 44.1814 mm inside P1. The nearest point among triangles from either diagonal of every P1 quad is 44.1164 mm away. COMPUTED for the same quad connectivity, subtract the measured drift back to j10 and 0.1 mm of allowed motion on each side. This leaves at least 43.888 mm of distance to the surface. The bound follows from convex interpolation on each triangle. It assumes the point remains interior, and does not apply to a new contact surface. Changing shoulder diagonals alone cannot fix this contact. Investigate the area around P1 vertices 272, 288 and 287 before another fit.

COMPUTED severe-fold ceiling 833 for a 70% reduction. All trials miss this and the strict peak depth target. No trial is eligible for promotion.

## Visual evidence

Columns left to right are j10, m6, m7, m8, m9. Rows show both athletes, P1 shoulder, P2, P1 head, hand and foot. Blender uses the j11 explicit scene and frame callback. The 4626 hand remains partly occluded. The Playwright harness bundles the actual Viewport3D component in isolation and loads the optimized files under diagnostic URLs. It uses 390×844 canvases, common orthographic cameras, elevated detail angles above the mat and clamped playback for verified poses. This tests the renderer, not the app controls or a phone. At 4679 f13 the native repeating action wrapped to time zero. The harness explicitly sampled the endpoint and verified animation times before capture. The app was not modified. See [frame and hash records](evidence.json).

| Pose | Blender | Mobile viewer |
|---|---|---|
| 4607 f3 | [sheet](correct-4607.png) | [sheet](mobile-4607.png) |
| 4626 f19 | [sheet](correct-4626.png) | [sheet](mobile-4626.png) |
| 4679 f13 | [sheet](correct-4679.png) | [sheet](mobile-4679.png) |

## Reproduction

Use an isolated checkout with fresh report paths, local j10 and the existing neighboring review tooling. From the repo root, run v6_m_feasibility.py then v6_m_trials.py on j10 in Blender background mode. Pass each tag and its own fresh absolute scratch folder after --. Copy the j10 anchor map to that folder. Each scratch blend is for diagnostics only. Use run_v6_checks.ps1 with the scratch folder, tag, scratch blend and i4 reference. Copy the gate report into the matching experiment folder. For m6 only run supplement.py in background Blender with the scratch folder and scratch blend after --. Run scripts/v6_m_opt.ps1 with the scratch parent. Run v6_m_views.py in Blender with the scratch parent after --, then v6_m_mobile.cjs with Node, v6_m_sheets.ps1 with PowerShell and v6_m_evidence.py with Python, each with the scratch parent. Preserve the resource manager for heavy commands. Reports refer to temporary local paths. Generated blends, logs and binary GLBs are excluded.
