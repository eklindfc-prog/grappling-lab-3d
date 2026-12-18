import bpy,json,math,sys
from pathlib import Path
from mathutils.geometry import normal
out=Path(sys.argv[-1])
ref=json.loads((out.parent/'exp_j5/j4-folds.json').read_text())
for tag in sys.argv[sys.argv.index('--')+1:-1]:
    bpy.ops.wm.open_mainfile(filepath=str(out.parent/f'exp_{tag}'/f'{tag}.blend'),use_scripts=False)
    report={}
    for key,r in ref.items():
        l,f=key.split(" f")
        m=bpy.data.objects[f"SK_L{l}_P1_Mesh"]
        sc=m.users_scene[0]
        with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
            sc.frame_set(int(f))
            me=m.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
            a,b=[normal(*(me.vertices[i].co for i in tri)) for tri in r["faces"]]
            report[key]=round(math.degrees(a.angle(b)),2)
    print(tag,report)
    (out/f"{tag}-fixed.json").write_text(json.dumps(report,indent=2))

