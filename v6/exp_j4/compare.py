"""Measure folds across the two named edges, independent of dominant bone labels."""
import bpy, math, sys, json
from pathlib import Path
from mathutils import Vector
out = Path(sys.argv[-1])
report = {}
for tag in ("i4","j1","j2","j3","j4"):
    bpy.ops.wm.open_mainfile(filepath=str(out.parent/f"exp_{tag}"/f"{tag}.blend"),use_scripts=False)
    report[tag] = {}
    for line,f,a,b in [(4607,3,132,655),(4626,2,124,139)]:
        m = bpy.data.objects[f"SK_L{line}_P1_Mesh"]
        sc = m.users_scene[0]
        with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
            sc.frame_set(f)
            me = m.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
            me.calc_loop_triangles()
            faces = [t for t in me.loop_triangles if {a,b}<=set(t.vertices[:])]
            key = f"{line} f{f} edge {a}-{b}"
            report[tag][key] = dict(triangles=[t.vertices[:] for t in faces],
                degrees=round(math.degrees(faces[0].normal.angle(faces[1].normal)),2) if len(faces)==2 else None)
print(json.dumps(report))
(out/"folds.json").write_text(json.dumps(report,indent=2))
