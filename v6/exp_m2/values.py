import bpy,json
from pathlib import Path
out=Path('v6/exp_m2')
values={}
for tag in ('m1','j10'):
    if tag=='j10':bpy.ops.wm.open_mainfile(filepath=str(Path('v6/exp_j10/j10.blend').resolve()))
    for p in (1,2):
        m=bpy.data.objects[f'SK_L4626_P{p}_Mesh']
        sc=m.users_scene[0]
        with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
            sc.frame_set(19)
            ev=m.evaluated_get(bpy.context.evaluated_depsgraph_get())
            values[tag+str(p)]={k.name:k.value for k in ev.data.shape_keys.key_blocks[1:]}
for p in ('1','2'):
    print(p,values['m1'+p]==values['j10'+p],list(values['m1'+p].values()))
(out/'evaluated-values.json').write_text(json.dumps(values,indent=2))
