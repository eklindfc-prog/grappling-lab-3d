# Dense rebase experiments — rejected, j10 retained

Base 6d0fbb0, Blender 5.3.1 on Windows. Local experiments only. See ../exp_m2/DIAGNOSIS.md and each original report.json. The script evolved between attempts. Earlier reports record the then-current code, not reruns with the final fixes.

## MEASURED before contact refit

- m2 full strips, local bone names, old basis locked. New distance 13.539 mm, nonzero branch difference. The original key comparison also read inactive datablocks.
- m3 straight cuts, preserved old deltas, exact branch. New distance 13.505 mm. Tiny evaluated anchor drift from reordered influences. Morph ceiling failed.
- m4 selected strips, source influence order, shared per-vertex safety scale except locked anchors. 1341 vertices each, 5356 triangles combined. All six sampled positions passed. Old max 0.00557 mm, new max 3.554 mm, anchors 0 mm, exact branch. The unmodified anchor channels exceed the script ceiling at 16 P1 and 17 P2 indices. See diagnostic-rebase.json for the exact indices. P2 vertex 131 reaches 21.800059455 mm. No blend saved.
- m5 fewer strips and stronger geodesic smoothing. Old max 0.111773 mm, protected vertices unchanged. Same morph conflict. Stopped before fitting.

## MEASURED diagnostic m4 refit in memory

diagnostics.py uses v6_contact_morphs.py --measure and its geometry helpers. Residual fitting samples every frame, distributes corrections over neighboring Contact keys, reserves the shared pose, and spills pressure to the opposite face when constrained. It cannot save a refitted blend. Before → after, inside/frame 76.1 → 72.2, depth max/mean mm 44.18/6.83 → 44.05/6.35, cross peak 516 → 506. Folds above 120°/150° 7490/2883 → 7503/2890. Zero degenerate triangles. P1/P2 above 150° at 4626 f19 stayed 19/30 like j10. The neck and shoulder remain folded.

post-fit.json uses the gate screen_bvhs helper with rest triangulation, self peaks 514/621. The *-self.json diagnostics use evaluated triangles and raw BVH overlaps. Post-fit old/new maxima 15.2585/5.9764 mm fail, anchors still 0 mm. This is not a full gate. No export, optimization, viewer, 480 Hz, new reference or publication.

## Visual review

verified-4607.png, verified-4626.png and verified-4679.png show j10 left and refitted m4 right. Rows show both, P1 shoulder, P2, P1 head, hand and foot. The verified_views.py scene-selection and frame callback were retained. No clear improvement. The hand is partially obscured at 4626 even with the extra detail angle. Contact is visible. No volume claims.

For reproduction use a fresh output workspace with the original relative paths. In Blender open v6/exp_j10/j10.blend and run diagnostics.py from the repository root, then with -- --views and -- --detail. Run sheets.ps1 to assemble the images. Existing fold reports are exclusive-create.
