# m1 diagnosis — MEASURED in Blender 5.3.1, 4626 f19

diagnose.py reads m1 then j10 under explicit scene overrides. m1-P1.json and m1-P2.json enumerate every new vertex beyond 5 mm, distance to evaluated triangles, actual group weights, barycentric reference on nearest j10 rest triangle, every local key delta (actual then reference) and both key-value tables.

All 1681 vertices on each athlete have zero group names matching the local armature. Even vertex 0 uses SK_L4607_P1_pelvis instead of SK_L4626_P1_pelvis. The canonical rebase wrote 4607 names into all scenes. Maximum old-vertex errors are 1605.04 and 1588.99 mm. New outliers number 628 and 625, reaching 1293.84 and 1215.16 mm. Nonzero key deltas exist on 390 and 345 outliers. The original datablock values in those dumps are stale in inactive scenes. values.py reads the evaluated key datablocks instead. All 15 evaluated key weights per athlete match exactly (evaluated-values.json). Negative values must be restored after slider limits when rebuilding. The disabled branch comparison did not detect the wrong bone prefix.

The fallback anchor list missed exporter landmarks (LeftHand error 1.56979 mm in export-fail.txt). Use the actual dual anchor map on both athletes and preserve the complete old basis.
