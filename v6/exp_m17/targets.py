import bpy,json,sys,runpy,numpy as np
from pathlib import Path
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc
from mathutils import Vector
folder=Path(sys.argv[-1])
report=[]
for l,f,i in [(4607,3.8125,430),(4607,8.4375,758),(4626,22.5625,8)]:
    points=[]
    for p in (1,2):
        stem=folder/f'sample-{l}-{p}'
        info=json.loads(stem.with_suffix('.json').read_text())
        x=np.fromfile(stem.with_suffix('.bin'),np.float32).reshape(info['frames'],-1,3)
        points.append(list(map(Vector,x[round((f-1)*16)].tolist())))
        if p==1:t=info['tris']
    y=points[1][i]
    tree=BVHTree.FromPolygons(points[0],t,all_triangles=True)
    hits=tree.find_nearest_range(y,.046)
    for pt,_,j,d in sorted(hits,key=lambda hit:hit[3])[:5]:
        ids=t[j]
        coeff=list(poly_3d_calc([points[0][k] for k in ids],pt))
        print(l,f,round(d*1000,3),ids,np.round(coeff,2),np.round((y-pt).normalized(),2))
        report.append(dict(l=l,f=f,vertex=i,dist=d,face=ids,coeff=coeff,direction=list((y-pt).normalized())))
    for p,ids in [(1,set(k for _,_,j,d in hits for k in t[j])),(2,[i])]:
        m=bpy.data.objects[f'SK_L{l}_P{p}_Mesh']
        sc=m.users_scene[0]
        with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
            sc.frame_set(round(f))
            dg=bpy.context.evaluated_depsgraph_get()
            keys=m.data.shape_keys.evaluated_get(dg).key_blocks
            print(p,[(k,round(sum(((key.data[k].co-keys[0].data[k].co)*key.value for key in keys[1:]),Vector()).length*1000,2)) for k in ids])
Path('v6/exp_m17/subframe-targets.json').write_text(json.dumps(report,indent=2))
