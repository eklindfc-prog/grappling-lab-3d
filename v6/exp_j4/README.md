# Stage 4 • j4 review candidate

Keep i4 as the approved geometry reference. Blender files remain local. See comparison.png for both athletes and a labeled isolated diagnostic.

## MEASURED with Blender 5.3.1 and the unchanged V6 checks

| candidate | upper arm 4607 f3 | armpit 4626 f2 | arm hits | inside/frame | max mm | cross sum | gate | 480 Hz |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| i4 |179.90°|179.91°|5710|72.8|54.08|21146|18/18|PASS|
| j1 |173.41°|138.19°|5505|67.7|49.09|20386|18/18|PASS|
| j2 |177.25°|126.63°|5563|67.0|51.36|19838|18/18|PASS|
| j3 |174.11°|116.77°|5602|67.5|51.36|19902|18/18|PASS|
| j4 |146.89°|112.54°|5603|66.9|51.36|19841|18/18|PASS|

j1 fit existing skin influences around the shoulder, then used signed distance to the opposing surface to guide bounded weight changes. j2 widened the shoulder region. j3 emphasized the named edges but a fold recurred at 4626 f22. j4 builds on j2 and adjusts existing corrective vectors at unprotected P1 vertices 655, 133, 123 and 124 across clips. No new keys or animation edits. Final contact uses the independent three-ray measurement. Arm hit counts depend on dominant bone classification. folds.json tracks the same triangle pairs directly.

The sleeve sliver is smaller. Deep clipping and other shoulder folds remain, especially 4626 f19 near 147/148/162. The left fold still exceeds the diagnostic angle threshold. Self-pair maxima rose from 483/512 to 488/514. No volume certification. P2 neck and simplified extremities remain. j1 had the lowest peak depth.

## Local workflow

From the repository root, run exp_j2/fit.py in Blender on i4 then exp_j4/fit.py on j2. Each takes its absolute output folder after -- and expects the i4 anchor-map.json there. Use fresh output locations. compare.py requires all local candidates. For the actual measured outputs see checks.txt and the gate and audit JSON. The checker removes old exports, so verify copies in fresh folders only. The wrapper in exp_j1 refuses existing exports.
