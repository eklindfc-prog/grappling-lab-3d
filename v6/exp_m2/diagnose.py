import bpy,json
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc
from mathutils import Vector
from pathlib import Path
out=Path('v6/exp_m2')
def read(p):
    ob=bpy.data.objects[f'SK_L4626_P{p}_Mesh']
    sc=ob.users_scene[0]
    with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
        sc.frame_set(19)
        ev=ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
        me=ev.data
        me.calc_loop_triangles()
        keys=ob.data.shape_keys.key_blocks
        return ([ev.matrix_world@v.co for v in me.vertices],[t.vertices[:] for t in me.loop_triangles],
        [v.co.copy() for v in keys[0].data],[{ob.vertex_groups[g.group].name:g.weight for g in v.groups} for v in ob.data.vertices],
        {k.name:k.value for k in keys[1:]},{k.name:[v.co-u.co for u,v in zip(keys[0].data,k.data)] for k in keys[1:]},set(ob.find_armature().data.bones.keys()))
bad=[read(p) for p in (1,2)]
bpy.ops.wm.open_mainfile(filepath=str(Path('v6/exp_j10/j10.blend').resolve()))
for p,(v,t,b,w,k,d,bones) in enumerate(bad,1):
    x,f,r,h,a,c,_=read(p)
    tree=BVHTree.FromPolygons(x,f,all_triangles=True)
    rest=BVHTree.FromPolygons(r,f,all_triangles=True)
    rows=[]
    for i in range(len(x),len(v)):
        dist=1000*tree.find_nearest(v[i])[3]
        if dist<=5:continue
        pt,_,j,_=rest.find_nearest(b[i])
        ids=f[j]
        coeff=poly_3d_calc([r[u] for u in ids],pt)
        ref={name:sum(z*h[u].get(name,0) for z,u in zip(coeff,ids)) for name in set().union(*(h[u] for u in ids))}
        delta={name:[list(d[name][i]),list(sum((z*c[name][u] for z,u in zip(coeff,ids)),Vector()))] for name in a}
        rows.append(dict(index=i,mm=dist,groups=w[i],expected=ref,delta_actual_reference_m=delta))
    print(p,len(rows),max(q['mm'] for q in rows),sum(not bones.intersection(g) for g in w),len(w),k==a,len(k),max((u-z).length for u,z in zip(x,v)),list(w[0]),list(h[0]),sum(any(Vector(pair[0]).length for pair in q['delta_actual_reference_m'].values()) for q in rows))
    (out/f'm1-P{p}.json').write_text(json.dumps(dict(values=k,reference_values=a,outliers=rows)))
