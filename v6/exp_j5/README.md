# j5 • shoulder checkpoint on j4

MEASURED with the unchanged checker and contact script. Gate 18/18, 480 Hz PASS, self 489/514, GLB 1,905,836 B. Fixed j4 face pairs at 4607 f3, 4626 f19 and 4626 f2 now measure 116.45°, 83.57° and 112.54°. Blender's evaluated diagonal changed at the first edge, giving 24.59° on its new faces. Use fixed.py for comparable angles. Isolated views are diagnostic only.
MEASURED contact regressed slightly to 67.1 inside per frame, 51.36/8.14 mm max/mean and 19,893 total pairs. Accepted for shoulder progress within the self margins. Existing weights inherited from j4, bounded corrective changes only. Other folds persist.

Run fit.py in Blender on j4 with the absolute fresh exp_j5 directory after -- and a copy of the anchor map. Run the existing exp_j1/check.ps1 wrapper with j5 from repo root in a fresh workspace without prior exports. views.py and fixed.py take candidate tags then absolute output directory after --.
