# Whole-mesh fold audit and rejected shoulder experiments

Keep j10 as the review candidate. None of these fits passed visual review. The previous j10 review script set the requested frame on a secondary scene, but Blender used the active scene frame during rendering. A render callback confirmed that the earlier 4626 f19 image showed f3. The new paired and isolated images select the scene explicitly, assert the render frame and use the exact same j10 camera and lighting on both sides. P2 uses the wide camera. The legacy P1 view shows the pose from the original sheet for comparison.

## MEASURED in Blender 5.3.1

Each report scans 435,114 adjacent pairs across both athletes at all 69 poses. Each undirected edge contributes once per pose, including evaluated quad diagonals. The mesh checks found zero degenerate triangles. The angles use the unsigned angle between geometric face normals. Strict comparisons precede rounding. Each report lists frame counts, worst 20 including both faces and dominant bone per vertex, and histograms. Counts include repeated occurrences across time. The fold scan is separate from the 480 Hz runtime edge audit.

| Report | >120° | >150° | Gate | 480 Hz | Self P1/P2 | Cross contact/gate | Inside/frame | Max/mean mm | Morph mm | GLB bytes |
|---|---:|---:|---|---|---|---|---:|---|---:|---:|
| [j10](folds-all.json) |7068|2779|18/18|PASS|491/503|447/451|60.6|44.18/7.07|21.8009|1969756|
| [j11](candidate/folds-all.json) |2308|427|17/18|FAIL|478/526|443/453|61.0|44.18/7.02|21.8002|2016000|
| [j12](../exp_j12/folds-all.json) |3867|824|18/18|FAIL|485/507|441/443|59.1|44.18/6.74|21.8002|1987240|
| [j13](../exp_j13/folds-all.json) |4498|1091|18/18|PASS|491/500|435/439|59.2|44.18/6.76|21.8002|1987424|
| [j14](../exp_j14/folds-all.json) |4471|1076|18/18|PASS|477/500|439/443|59.2|44.18/6.75|21.8002|1987412|
| [j15](../exp_j15/folds-all.json) |4593|1161|18/18|PASS|479/500|447/451|59.8|44.18/6.94|21.8002|1987428|

COMPUTED severe-fold ceiling 1,389. All candidates independently started from the local j10 blend and retained the i4 gate reference. The gate uses rest triangles for cross counts. The contact script uses evaluated triangles. The j10 checks are previously verified evidence. Each new fit ran through run_v6_checks.ps1 and v6_contact_morphs.py --measure. Gate, runtime and contact JSON are retained in each folder. No volume certification.

## Rejection record

- j11 projected whole-mesh dihedral gradients into existing shape channels. P2 self-intersections and the GLB limit failed. The runtime audit also found a collapsed neck edge.
- j12 restricted corrective support and fit bounded shoulder influences. The runtime audit found midframe violations on the crease at vertices 162–163 and the P2 peak exceeded the requested margin.
- j13 added between-frame edge constraints and self-pair screening. A new pointed ridge appeared in the P1 close-up.
- j14 softened the shoulder outline by interpolating between locked border vertices. A dark sleeve slit and more exposed skin-colored wedge remain. See [4626 f19](../exp_j14/verified-4626.png) and [4607 f3](../exp_j14/verified-4607.png).
- j15 restrained collar displacement and emphasized the seam. The collar still pinches and the dark crease moved. Neither view is convincingly smooth.

Use verified-4626.png and verified-4607.png in each candidate folder. Left is j10, right is the experiment. Rows show both athletes, isolated P1 and isolated P2. The extra correct-j*-legacy-P1.png images show 4626 f3 through the f19 camera.

## Reproduction

Run folds.py in Blender on the chosen blend with a fresh JSON destination after --. It refuses to overwrite a report. For the fits use the local j10 blend and the respective fit.py with a fresh absolute exp_jN output directory containing a copy of anchor-map.json. Use the existing exp_j1/check.ps1 wrapper from the repo root on fresh exports. Run verified_views.py with the absolute output directory after -- and compare.ps1 with the candidate tag from the root. Render j11 first to cache the j10 views. Do not run checks over the saved reports.
