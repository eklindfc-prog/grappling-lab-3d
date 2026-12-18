# Contact surfaces and fold reduction — m10 through m13 rejected

Keep j10. Base 2ad06f7, Windows, Blender 5.3.1 and Three.js r187. No release, changed threshold, reference promotion or volume certification. These experiments operated on the surface only. They did not move either rig or change motion curves.

## MEASURED on 69 source poses

| Trial | Gate raw → optimized | Supplementary 480 Hz raw → optimized | GLB bytes raw → optimized | Triangles | Inside/frame | Depth max/mean mm | Cross max | Self P1/P2 | Folds >120°/>150° |
|---|---|---|---|---|---|---|---|---|---|
| j10 prior | 18/18 raw | standard PASS | 1969756 → 1513300 | 4204 | 60.6 | 44.18/7.07 | 447 | 491/503 | 7068/2779 |
| m10 | 15 → 15 | fail → fail | 2041988 → 1583372 | 4294 | 65.1 | 39.92/7.12 | 471 | 538/503 | 7318/2982 |
| m11 | 18 → 18 | pass → pass | 2007568 → 1548912 | 4204 | 60.6 | 44.18/7.06 | 456 | 504/492 | 6511/2265 |
| m12 | 18 → 18 | pass → pass | 2004860 → 1552924 | 4204 | 60.8 | 44.18/7.05 | 441 | 491/494 | 5799/2064 |
| m13 | 14 → 16 | fail → pass | 2114492 → 1627808 | 4214 | 56.8 | 39.92/6.41 | 455 | 511/526 | 5449/1622 |

The unchanged gate used i4 on both sets. Cross counts use evaluated triangles in the contact tool. Self counts use gate triangulation. Depth is the vertex-inside metric on the source poses, not a continuous-time maximum. The 480 Hz audit tests runtime deformation, not penetration. All four optimized Three.js checks and all twelve optimizer equivalence checks passed with SA counts preserved. Raw m13 exceeded the exporter and Three.js size budget. The optimized m13 gate still failed geometry equivalence and intersections. All four inherited the separate 21.8 mm morph overage on locked source data documented in [m6](../exp_m6/feasibility.json). The 22 mm gate is distinct.

**Standard 480 Hz was blocked on every trial.** The stock generator requires an identical edge list. The runtime-native-480hz-volume-audit.json and optimized-480.json files here are supplemental. The separate surface reference checks exact declared topology changes, common rest positions across clips, and includes the union of original and candidate edges in the unchanged Node audit. For new vertices the historical rest position comes from the same weighted parent displacement applied to the sculpted rest position. No edge is exempted. The supplemental runs each sampled 1059 frames. m10 has real edge violations. Raw m13 failed size, with zero reported original and conditioned edge violations. This procedure does not establish a standard 480 Hz pass.

## Findings

- [m10](../exp_m10/peaks.json) located five P1 faces at depths above 40 mm. The largest j10 contacts were the P2 wrist against the torso at 4607 f9 (44.183 mm) and P2 neck against the head at 4679 f13 (44.181 mm). Two nested rings around each contact and a center point reduced both peaks. The inverse skinning fit became unstable for the outer shoulder ring at vertex 1060. The sample error reached 665.16 mm, with a visible spike and invalid edge ratios.
- [m11](../exp_m11/trial.json) rerouted 14 shoulder and collar patches using the original vertices. Each search scored triangulations of two adjacent quads over all poses, including boundary normals, and screened winding and edge ratios. At 4626 f19 severe folds on P1/P2 went from 19/30 to 17/25. The armpit is still pinched. Cross and P1 self counts exceed the requested caps.
- [m12](../exp_m12/trial.json) rerouted 27 patches outside that zone, including neck, pelvis and extremities. The self and cross targets passed. The depth and fold targets failed.
- [m13](trial.json) combined 50 patches, allowing neighboring but nonoverlapping face pairs. It fit coupled all-frame contact residuals in the existing shape channels with regional compliance and spillover. Five new contact centers replaced the unstable nested rings. Residual fitting at the three check poses preserved the branch and peak constraints. Old sample drift was at most 0.000246 mm, new distances at most 4.639 mm, locked anchor drift across all poses 0 mm and Blender branch drift 0 mm. The optimized runtime reports a nonzero branch residual around 0.00012 mm. No claim of bit-exact GLB playback.
- COMPUTED severe folds fell by 41.6% in m13. The ceiling remains 833. At 4626 f19 P1/P2 still have 14/20. The remaining hotspots include neck/neck (460), pelvis/pelvis (160) and right thumb (138). No clearly smooth shoulder. Preserve the contact-center method as a research result only. Investigate per-patch intersection costs before carrying over the fold edits.

## Comparisons

Columns show j10 then m10, m11, m12 and m13. Rows show both, P1 shoulder, P2, then head, hand and foot. Some close-ups are partially occluded. Blender checks the scene and frame in a callback. Mobile sheets use the instrumented Viewport3D renderer in Playwright at 390×844, with matched cameras and optimized candidates. The harness clamps the final frame to avoid the viewer's native repeat wrap. This tests rendered poses rather than playback controls or a physical phone.

| Pose | Blender | Mobile |
|---|---|---|
| 4607 f3 | [sheet](correct-4607.png) | [sheet](mobile-4607.png) |
| 4626 f19 | [sheet](correct-4626.png) | [sheet](mobile-4626.png) |
| 4679 f13 | [sheet](correct-4679.png) | [sheet](mobile-4679.png) |

## Reproduce in a fresh workspace

Use the original j10 blend and neighboring review tools. Use the resource manager for heavy work. Each experiment requires an empty output area because the existing fold reports are exclusive-create.

1. Run exp_m10/peaks.py on j10 from the repository root. Run scripts/v6_surface_trials.py on j10 with tag and absolute scratch/tag folder after --. Copy j10's anchor map into that folder. Each blend is temporary.
2. Run scripts/run_v6_checks.ps1 against i4 and copy each raw gate JSON into its experiment folder. Preserve the standard reference failure. Run scripts/v6_surface_reference.py in Blender with the scratch/tag folder and scratch blend after --. Run scripts/v6_m_opt.ps1 with the scratch parent and -Surface.
3. On each scratch blend run scripts/v6_surface_binary.py. It feeds the post-optimizer files into the v3 binary verifier, retaining both hashes. Run the unchanged 07b gate against the same blend and i4 with optimized-binary.json and optimized-three.json. Save optimized-gate.json.
4. Use v6_m_views.py with -- --surface and the scratch parent, then v6_m_mobile.cjs with the scratch parent and --surface, then v6_m_sheets.ps1 with the scratch parent and -Surface. Run v6_surface_evidence.py with the scratch parent before cleanup. [Evidence](evidence.json) includes the mobile asset hashes and exact times. Scratch paths recorded in reports are ephemeral.
