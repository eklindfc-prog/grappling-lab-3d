# Grappling Lab 3D – Stage 4 continuation (2026-12-18)

Experimental work on the V6 42-bone grapplers (GrappleMap clips 4607, 4626, 4679) and the Male1591/MPFB reference.
Nothing here is approved for production; originals live outside this repo and are untouched.

- `PROGRESS-20261218.md` – measured results, rejected candidates, remaining defects.
- `scripts/` – Blender 5.3 / Node scripts (contact morphs, seam weights, kit materials, gate 07b, renders, checks).
- `v6/` – candidate reports and GLBs (exp_f … exp_h). Best verified: `v6/exp_h` h5 (gate 16/18, 480 Hz PASS).
- `male1591/` – ContactProxy fix reports (Gemini as written vs Pareto acceptance).
- `playground-pack/` – offline text pack + `PROMPT.md` for an external model; apply results with
  `scripts/apply_playground_offsets.py`.
- `.blend` scene files are not committed (kept locally).

Source motion: GrappleMap by Eelis (https://github.com/Eelis/GrappleMap), commit 032c8f9, `GrappleMap.txt` blob dd9cecb.
