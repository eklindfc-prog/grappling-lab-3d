"""Search coherent P2 neck-ring skin blends, checking all incident edges."""
import bpy,sys,json
import numpy as np
from pathlib import Path
from mathutils.bvhtree import BVHTree
out=Path(sys.argv[-1])
assert out.name=='exp_j6' and not (out/'j6.blend').exists()
locked={i for s in json.loads((out/'anchor-map.json').read_text(encoding='utf-8-sig'))['scenes'].values() for j in s['players']['player_2'].values() for i in j['skin_correspondence']['vertex_indices']}
ids=list(range(172,188))+list(range(204,220))
assert not locked.intersection(ids)
ms=[bpy.data.objects[f"SK_L{l}_P2_Mesh"] for l in (4607,4626,4679)]
m=ms[0]
base=np.array([v.co[:] for v in m.data.vertices])
edges=np.array([e.vertices[:] for e in m.data.edges if set(ids).intersection(e.vertices)])
a,b=edges.T
norm=lambda x:np.linalg.norm(x,axis=-1)
rest=norm(base[a]-base[b])
m.data.calc_loop_triangles()
tris=[t.vertices[:] for t in m.data.loop_triangles if any(140<=i<244 for i in t.vertices)]
def count(co):
    tree=BVHTree.FromPolygons(co.tolist(),tris,all_triangles=True)
    return sum(1 for i,j in tree.overlap(tree) if i<j and set(tris[i]).isdisjoint(tris[j]))
names=[[m.vertex_groups[g.group].name[12:] for g in m.data.vertices[i].groups] for i in ids]
w=np.array([[g.weight for g in m.data.vertices[i].groups] for i in ids])
x=[]; bones=[]
for m in ms:
    sc=m.users_scene[0]
    arm=m.find_armature()
    kb=m.data.shape_keys.key_blocks
    delta=np.array([[k.data[i].co[:] for i in ids] for k in kb])-base[ids]
    with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
        for f in range(1,sc.frame_end+1):
            sc.frame_set(f)
            dg=bpy.context.evaluated_depsgraph_get()
            x.append(np.array([v.co[:] for v in m.evaluated_get(dg).data.vertices]))
            ea=arm.evaluated_get(dg)
            mats={pb.name[12:]:np.array(ea.matrix_world@pb.matrix@pb.bone.matrix_local.inverted()@ea.matrix_world.inverted()@m.matrix_world)[:3] for pb in ea.pose.bones}
            local=base[ids]+np.einsum('k,kij->ij',[k.value for k in m.data.shape_keys.evaluated_get(dg).key_blocks],delta)
            bones.append([[mats[n]@np.r_[v,1] for n in group] for v,group in zip(local,names)])
x=np.array(x)
bones=np.array(bones)
assert norm(np.einsum('fijk,ij->fik',bones,w)-x[:,ids]).max()<1e-5
baseline=np.array([count(c) for c in x])
rng=np.random.default_rng(625)
best=0
chosen=None
# Coefficients vary continuously around each complete ring.
angle=np.arange(16)*np.pi/8
basis=np.array([np.ones(16),np.cos(angle),np.sin(angle),np.cos(2*angle),np.sin(2*angle)]).T
for step in range(700):
    params=rng.normal(size=(2,5))*.16
    if chosen is not None and step%3:
        params=params*.24+chosen
    blend=(params@basis.T).reshape(-1,1)
    target=np.array([[float(n=='neck') for n in group] for group in names])
    trial=np.maximum(.00001,w+blend*(target-w))
    trial/=trial.sum(1,keepdims=True)
    co=x.copy()
    co[:,ids]=np.einsum('fijk,ij->fik',bones,trial)
    motion=norm(co[:,ids]-x[:,ids])*1000
    ratio=norm(co[:,a]-co[:,b])/rest
    if motion.max()>19 or ratio.min()<.19 or ratio.max()>3.22: continue
    idx=[1,2,3,4,5,8,14,18,24,31,37,48,57,65]
    diff=np.array([count(co[f])-baseline[f] for f in idx])
    score=diff.mean()+.8*diff[:4].max()+.02*motion.mean()
    if score<best:
        chosen=params;best=score;weights=trial;bestco=co
assert chosen is not None
report=dict(before=baseline.tolist(),after=[count(c) for c in bestco],weights={i:dict(zip(ns,ws)) for i,ns,ws in zip(ids,names,weights)})
print("regional estimate",best,report["before"][:6],report["after"][:6],flush=True)
(out/'rings.json').write_text(json.dumps(report,indent=2))
for m in ms:
    for i,group in report['weights'].items():
        for name,value in group.items():
            m.vertex_groups[m.name[:12]+name].add([i],value,'REPLACE')
bpy.ops.wm.save_as_mainfile(filepath=str(out/'j6.blend'))

