"""Fit P1 shoulder correctives on j4. Keep the existing animation and anchor map."""
import bpy, sys, json
from pathlib import Path
import numpy as np
from mathutils import Vector
out=Path(sys.argv[-1])
assert out.name.startswith("exp_j") and not (out/"j5.blend").exists()
locked={i for s in json.loads((out/"anchor-map.json").read_text(encoding="utf-8-sig"))["scenes"].values()
        for j in s["players"]["player_1"].values() for i in j["skin_correspondence"]["vertex_indices"]}
meshes=[bpy.data.objects[f"SK_L{l}_P1_Mesh"] for l in (4607,4626,4679)]
rng=np.random.default_rng(4)
norm=lambda x:np.linalg.norm(x,axis=-1)
base=np.array([v.co[:] for v in meshes[0].data.vertices])*1000
log={}
arm=[(131,132,655),(132,133,655)]
shoulder=[(147,148,162),(148,149,162)]
for i,focus in [(655,arm),(133,arm),(147,shoulder),(149,shoulder),(162,shoulder),(148,shoulder)]:
    if i in locked: continue
    assert i not in locked
    coords=[]; matrices=[]; coefficients=[]; morph=[]; keys=[]
    for m in meshes:
        sc=m.users_scene[0]
        arm=m.find_armature()
        kb=m.data.shape_keys.key_blocks
        delta=np.array([k.data[i].co[:] for k in kb])*1000-base[i]
        keys.append(delta[1:9])
        with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
            for f in range(1,sc.frame_end+1):
                sc.frame_set(f)
                dg=bpy.context.evaluated_depsgraph_get()
                coords.append(np.array([v.co[:] for v in m.evaluated_get(dg).data.vertices])*1000)
                ea=arm.evaluated_get(dg)
                A=np.zeros((3,3))
                for g in m.data.vertices[i].groups:
                    b=ea.pose.bones[m.vertex_groups[g.group].name]
                    A+=g.weight*np.array((ea.matrix_world @ b.matrix @ b.bone.matrix_local.inverted() @ ea.matrix_world.inverted() @ m.matrix_world).to_3x3())
                matrices.append(A)
                w=np.array([k.value for k in m.data.shape_keys.evaluated_get(dg).key_blocks])
                coefficients.append(w[1:9])
                morph.append(w@delta)
    x=np.array(coords)
    keys=np.array(keys)
    w=np.array(coefficients)
    nb=[sum(e.vertices)-i for e in meshes[0].data.edges if i in e.vertices[:]]
    sides=[list(p.vertices) for p in meshes[0].data.polygons if i in p.vertices[:]]
    pairs=[focus]
    for v in sides:
        if len(v)==4:
            for a,b,c,d in (v,v[1:]+v[:1]):
                pairs.append([(a,b,c),(a,c,d)])
    t=np.array(pairs)
    def score(change):
        d=np.einsum("fk,skj->sfj",w,change)
        shift=np.einsum("fij,sfj->sfi",matrices,d)
        pos=x[:,i]+shift
        ratio=norm(pos[:,:,None]-x[:,nb])/norm(base[nb]-base[i])
        ok=(norm(change[:,None]+keys).max((1,2))<=21.801)&(norm(d+morph).max(1)<=21.801)
        ok&=(ratio.min((1,2))>.205)&(ratio.max((1,2))<3.15)&(norm(shift).max(1)<16)
        def normals(tris):
            a,b,c=[np.where((ids==i)[None,None,:,None],pos[:,:,None],x[:,ids]) for ids in tris.T]
            n=np.cross(b-a,c-a)
            return n/np.maximum(norm(n)[...,None],1e-10)
        dot=(normals(t[:,0])*normals(t[:,1])).sum(-1)
        loss=np.maximum(0,.1-dot)**2
        cost=loss.sum((1,2))+10*loss[:,:,0].sum(1)+80*loss[:,:,0].max(1)+.004*(shift**2).sum((1,2))
        # Prioritize the original failing frame and its temporal neighborhood.
        frame=2 if focus==arm else 19+18
        residual=np.maximum(0,-.25-dot[:,:,0])
        cost+=3000*residual[:,frame]**2+180*(residual[:,frame-2:frame+3]**2).sum(1)
        return np.where(ok,cost,np.inf)
    best=np.zeros((8,3))
    for scale in (9,6,4,3,2,1,.5,.25):
        for k in range(8):
            trials=np.repeat(best[None],88,axis=0)
            trials[1:,k]+=rng.normal(size=(87,3))*scale
            best=trials[score(trials).argmin()]
    log[i]=best.tolist()
    for m in meshes:
        for k,d in enumerate(best):
            m.data.shape_keys.key_blocks[k+1].data[i].co+=Vector(d*.001)
(out/"corrective-mm.json").write_text(json.dumps(log,indent=2))
bpy.ops.wm.save_as_mainfile(filepath=str(out/"j5.blend"))

