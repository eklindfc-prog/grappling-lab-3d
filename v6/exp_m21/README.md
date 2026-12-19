# Shoulder regression, m18 through m21

All rejected. Keep j10. Base 7b6b10b, Blender 5.3.1 and Three.js r187. Replayed m17 from the local review file whose pose contacts and fold rows matched the committed m17 records. P2 wears red.

## Visual regression

The [orthographic projection](../exp_m18/view.json) comes from the live Blender viewport matching the supplied screenshot. The Workbench regression checks the first two projection rows within 0.00001 on frame 19 of 4626. MEASURED maximum matrix difference 0.00000143, resolution 2100 × 1221 including the area behind viewport controls. Lighting, background and UI can differ. The red collar still crosses the neck and the shoulder narrows into a sharp wedge in every attempt.

[Original m17](../exp_m18/m17-4626-f19.png) · [m18](../exp_m18/m18-4626-f19.png) · [m19](../exp_m19/m19-4626-f19.png) · [m20](../exp_m20/m20-4626-f19.png) · [m21](m21-4626-f19.png)

## MEASURED

| Trial | i4 raw / optimized | Bytes optimized | Depth max/mean mm | Cross | Self P1/P2 | Folds >120° / >150° | P2 >150° at 4626 f19 |
|---|---|---|---|---|---|---|---|
| m18 | 14/16 of 18 | 1668724 | 39.60/6.42 | 439 | 484/521 | 4491/1105 | 16 |
| m19 | 13/15 of 18 | 1682508 | 39.60/6.44 | 439 | 484/490 | 4116/699 | 17 |
| m20 | 13/15 of 18 | 1709340 | 39.60/6.48 | 438 | 484/540 | 5262/1533 | 26 |
| m21 | 12/14 of 18 | 1720716 | 39.60/6.47 | 438 | 484/533 | 4739/1256 | 19 |

Cross uses evaluated triangles over 69 poses. Gate triangulation gave 440, 440, 439, 439. All four preserved anchors and branch positions. Each exceeded 40 mm twice in 1059 exported samples, peaking at 40.479 mm on P2 vertex 8 at 4626 f22.75. Standard 480 Hz blocked on different edge lists. The supplemental union-of-edges audit failed on all four. Optimized Three.js passed. No trial passed the strict morph limit.

* [Diagnosis](../exp_m18/diagnosis.json) measured local bone rotations and isolated skinning. Of 218 triangles around the collar, seven fell below one quarter rest area with skinning alone, five with morphs and zero with only the dominant bone. The latter is a diagnostic control. Rotation magnitudes alone do not establish cause.
* m18 redistributed weight toward spine and shoulder support outside anchors. Old sample displacement reached 69.81 mm.
* m19 applied local smoothing through inverse skinning with a pose envelope. Old sample displacement reached 16.95 mm and combined morph reached 39.63 mm. The visual defect persists despite 699 severe folds globally.
* m20 rebuilt P2 from original face connectivity, adding a cervical ring and two deltoid rings with 36 new vertices. Restoring unrelated P2 faces also lost earlier fold improvements. Old sample positions passed. New surface error reached 11.36 mm.
* m21 retained disjoint reroutes and fitted the new vertices to the posed surface. Maximum new error improved to 7.02 mm, above 5 mm. Combined morph reached 28.76 mm. The original anchor and sample constraints leave little room to reshape the collapsed collar at this pose.

## Replay

Run v6_shoulders.py in Blender on j10 with tag, fresh tag directory containing anchor-map.json and reconstructed m17 after --. Run v6_shoulder_checks.ps1 with scratch root and tag under the resource manager. Use v6_shoulder_view.py with scratch root and m17 file. Run v6_m_views.py with --shoulders ROOT, v6_m_mobile.cjs ROOT --shoulders, v6_m_sheets.ps1 ROOT -Shoulders and v6_shoulder_evidence.py ROOT. The mobile viewer clamps the last frame for comparison. [Evidence](evidence.json) includes frame and binary hashes.
