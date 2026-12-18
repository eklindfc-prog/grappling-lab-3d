"""Search coherent P2 neck-ring skin blends, checking all incident edges."""
import bpy,sys,json
import numpy as np
from pathlib import Path
from mathutils.bvhtree import BVHTree
out=Path(sys.argv[-1])
assert out.name=='exp_j8' and not (out/'j8.blend').exists()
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
from mathutils import Vector
sc=m.users_scene[0]
arm=m.find_armature()
kb=m.data.shape_keys.key_blocks
delta=np.array([[k.data[i].co[:] for i in ids] for k in kb])*1000-base[ids]*1000
x=[]; matrices=[]; w=[]
with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
    for f in range(1,sc.frame_end+1):
        sc.frame_set(f)
        dg=bpy.context.evaluated_depsgraph_get()
        x.append(np.array([v.co[:] for v in m.evaluated_get(dg).data.vertices]))
        ea=arm.evaluated_get(dg)
        mats={pb.name:np.array(ea.matrix_world@pb.matrix@pb.bone.matrix_local.inverted()@ea.matrix_world.inverted()@m.matrix_world)[:3,:3] for pb in ea.pose.bones}
        matrices.append([sum(g.weight*mats[m.vertex_groups[g.group].name] for g in m.data.vertices[i].groups) for i in ids])
        w.append([k.value for k in m.data.shape_keys.evaluated_get(dg).key_blocks])
x=np.array(x);w=np.array(w);matrices=np.array(matrices)
assert not w[-1,2:9].any()
baseline=np.array([count(c) for c in x])
rng=np.random.default_rng(893)
best=0
chosen=None
# Fit a short pulse on existing corrective curves. Branch coefficients vanish.
pulse=np.linalg.lstsq(w[:,2:9],np.exp(-((np.arange(len(w))-2.44)/3.15)**2),rcond=None)[0]
radial=base[ids].copy();radial[:,2]=0
radial/=norm(radial)[:,None]
angle=np.arange(16)*np.pi/8
basis=np.array([np.ones(16),np.cos(angle),np.sin(angle),np.cos(2*angle),np.sin(2*angle)]).T
for step in range(4500):
    params=rng.normal(size=(2,5,3))*3.45
    if chosen is not None and step%4:
        params=params*.32+chosen
    rz=(basis@params).reshape(-1,3)
    shift=radial*rz[:,:1]
    shift[:,2]=rz[:,1]
    shift[:,:2]+=radial[:,[1,0]]*np.array([1,-1])*rz[:,2:]
    shift*=np.minimum(1,14/np.maximum(norm(shift),.001))[:,None]
    trial=delta.copy()
    trial[2:9]+=pulse[:,None,None]*shift
    # Shrink non-branch channels together to respect the combined cap.
    fixed=w[:,1:2,None]*delta[1]+np.einsum('fk,kij->fij',w[:,9:],delta[9:])
    animated=np.einsum('fk,kij->fij',w[:,2:9],trial[2:9])
    dot=(fixed*animated).sum(-1)
    sq=(animated**2).sum(-1)
    cap=np.maximum(0,21.8002**2-norm(fixed)**2)
    limit=np.where(sq<1e-10,1,(np.sqrt(dot**2+sq*cap)-dot)/np.maximum(sq,1e-10))
    scale=np.minimum(1,np.minimum(limit.min(0),21.8/np.maximum(norm(trial[2:9]).max(0),.001)))
    trial[2:9]*=scale[None,:,None]
    move=np.einsum('fijk,fik->fij',matrices,np.einsum('fk,kij->fij',w,trial-delta))
    co=x.copy();co[:,ids]+=move*.001
    ratio=norm(co[:,a]-co[:,b])/rest
    if ratio.min()<.193 or ratio.max()>3.19 or norm(move).max()>19: continue
    idx=[2,3,1,4]
    diff=np.array([count(co[f])-baseline[f] for f in idx])
    score=max(diff[0],diff[1]-6)+.25*diff.mean()+.12*norm(move).mean()
    if score<best:
        chosen=params;best=score;change=trial-delta;bestco=co
assert chosen is not None
report=dict(before=baseline.tolist(),after=[count(c) for c in bestco],delta_mm=change[2:9].tolist())
print("regional estimate",best,report["before"][:6],report["after"][:6],flush=True)
(out/'rings.json').write_text(json.dumps(report,indent=2))
for k in range(2,9):
    for j,i in enumerate(ids):
        kb[k].data[i].co+=Vector(change[k,j]*.001)
bpy.ops.wm.save_as_mainfile(filepath=str(out/'j8.blend'))

