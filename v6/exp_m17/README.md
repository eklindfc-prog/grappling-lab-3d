# m14–m17 rejected · keep j10

Base 38faa17. Windows, Blender 5.3.1, Three.js r187. The source rig, animation and i4 reference remain unchanged. The most useful experimental result is m17. It still fails acceptance.

## MEASURED · source poses and optimized exports

| Trial | i4 gate | GLB bytes | Tris | Inside/frame | Max/mean mm | Cross | Self P1/P2 | Folds >120°/>150° | 480 Hz depth max mm (samples ≥40) |
|---|---|---|---|---|---|---|---|---|---|
| j10 prior | 18/18 raw | 1513300 | 4204 | 60.6 | 44.18/7.07 | 447 | 491/503 | 7068/2779 | — |
| m12 prior | 18/18 | 1552924 | 4204 | 60.8 | 44.18/7.05 | 441 | 491/494 | 5799/2064 | — |
| m13 prior | 16/18 | 1627808 | 4214 | 56.8 | 39.92/6.41 | 455 | 511/526 | 5449/1622 | — |
| m14 | 17/18 | 1622824 | 4214 | 56.5 | 39.67/6.43 | 447 | 490/503 | 7100/2798 | 43.33 (31) |
| m15 | 17/18 | 1627656 | 4214 | 56.7 | 39.67/6.42 | 446 | 492/503 | 5190/1524 | 43.33 (31) |
| m16 | 17/18 | 1627712 | 4214 | 56.3 | 39.67/6.44 | 441 | 491/500 | 5107/1461 | 43.33 (31) |
| m17 | 17/18 | 1668724 | 4214 | 56.4 | 39.60/6.46 | 439 | 484/512 | 4153/688 | 40.48 (2) |

Prior results from [m13](../exp_m13/README.md). Cross uses evaluated triangles over 69 poses as before. Gate triangulation gives cross 451, 450, 441 and 440 respectively. Self uses the gate. Skin landmark RMS/max stayed 13.926/40.957 mm. Anchor, sampled position, branch and influence checks passed in all four trial.json files. All four failed the strict 21.8 mm morph check. Combined peaks were 21.8009 mm for m14–m16 and 21.8002 for m17. See the [locked source constraint](../exp_m6/feasibility.json). The separate 22 mm gate cannot clear that failure.

## What changed

* m14 reconstructed m13 from j10, matching every contact and fold row. Isolating the five centers from the 50 topology changes restored pair counts. With the fit frozen, omitting any one center exceeded 40 mm before adding the 0.25 mm wrist adjustment. See [individual measurements](../exp_m14/leave-one-out.json). Severe folds regressed.
* m15 selected 46 of 50 changes with collision and fold interactions across all poses. m16 added seven more through residual searches. Both stayed above the severe fold ceiling and missed the same wrist contact between source frames at 4607 f8.4375.
* m17 added localized corrections around three measured peaks and bounded pose corrections on the m16 mesh. COMPUTED severe fold reduction vs j10 was 75.24% across the whole mesh. MEASURED at 4626 f19 there are still 12/20 severe folds on P1/P2. The P1 armpit crease remains visible. P2 self pairs exceed 505. P2 vertex 8 penetrates at 4626 f22.6875 and f22.75, moving onto the neighboring triangle [111,112,127] at the peak. A correction confined to center 1056 is insufficient.

## Gate provenance and review

The four stock-optimized-gate.json reports all fail original_geometry_and_vertices_exact against i4. Independently, the [diagnostic reference](../exp_m14/reference.json) was built from j10 and the committed m13 rest plan before testing candidates. Against that reference only, raw gates scored 16/18 (export and Three.js size failures), optimized gates 18/18. All twelve optimized files passed equivalence and SA count checks. No reference was promoted.

Standard 480 Hz is blocked on changed edge lists in all four. Supplemental union-of-edges deformation checks failed on raw size and passed after optimization. The separate [depth test](contact-480.json) measures vertex penetration at 1059 Three.js samples per trial using GLB triangles and ray parity. It cannot certify continuous contact between samples. [Evidence](evidence.json) records the distinct verdicts and file hashes.

Blender and isolated Viewport3D at 390×844, six views each per pose and version. Columns run j10, m14, m15, m16, m17. The last pose uses a clamped endpoint because native repeat wraps to zero. Occlusion limits the P2 view. No clear visual win.

| Pose | Blender | Mobile |
|---|---|---|
| 4607 f3 | [views](correct-4607.png) | [views](mobile-4607.png) |
| 4626 f19 | [views](correct-4626.png) | [views](mobile-4626.png) |
| 4679 f13 | [views](correct-4679.png) | [views](mobile-4679.png) |

## Replay order

Use a fresh scratch root with the existing local j10 and sibling stage4 tools. Run exp_m14/reconstruct.py and scripts/v6_patch_reference.py in Blender on j10 with the scratch root after --. For each tag in order, copy the j10 anchor map into its scratch subdirectory. Run v6_surface_trials.py on j10 with tag and subdirectory. Run run_v6_checks.ps1 with the diagnostic reference, then v6_surface_reference.py with subdirectory and candidate. Run v6_m_opt.ps1 with root -Surface -Only TAG, v6_surface_binary.py on the candidate and 07b against both references with optimized reports. Run v6_dense_contact.mjs then v6_dense_contact.py on the subdirectory. Inspect m16 samples via exp_m17/targets.py before m17. Finish with v6_m_views.py --patches ROOT, v6_m_mobile.cjs ROOT --patches, v6_m_sheets.ps1 ROOT -Patches and v6_surface_evidence.py ROOT --patches. Keep scratch binaries outside git.
