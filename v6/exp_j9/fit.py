"""Fit local compression into existing non-branch corrective channels on j8."""
import bpy,sys,json
import numpy as np
from pathlib import Path
from mathutils import Vector
from mathutils.bvhtree import BVHTree
out=Path(sys.argv[-1])
assert out.name=='exp_j9' and not (out/'j9.blend').exists()
anchors=json.loads((out/'anchor-map.json').read_text(encoding='utf-8-sig'))
norm=lambda x:np.linalg.norm(x,axis=-1)
dirs=[Vector(u).normalized() for u in [(1,.0013,.0007),(.0011,1,.0017),(.0009,.0015,1)]]
def inside(tree,x):
    votes=0
    for u in dirs:
        r=x.copy();hits=0
        for _ in range(64):
            hit=tree.ray_cast(r,u)[0]
            if hit is None:break
            r=hit+u*1e-6;hits+=1
        votes+=hits%2
    return votes>=2

def fit(m,coords,goals,p):
    locked={i for s in anchors['scenes'].values() for j in s['players'][f'player_{p}'].values() for i in j['skin_correspondence']['vertex_indices']}
    locked.update([131,132,133,655,656,147,148,149,162,123,124,139,140])
    sc=m.users_scene[0];arm=m.find_armature()
    kb=m.data.shape_keys.key_blocks
    base=np.array([v.co[:] for v in m.data.vertices])*1000
    edges=np.array([e.vertices[:] for e in m.data.edges])
    a,b=edges.T
    rest=norm(base[a]-base[b])
    adj=[set() for _ in base]
    for i,j in edges:
        adj[i].add(j);adj[j].add(i)
    def allowed(v):
        name=m.vertex_groups[max(v.groups,key=lambda g:g.weight).group].name[12:]
        return v.index not in locked and name.startswith(('spine','pelvis','thigh','forearm','upper_arm','hip_bi')) and not 144<=v.index<244
    ids=[v.index for v in m.data.vertices if allowed(v)]
    mats=[];weights=[]
    with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
        for f in range(1,sc.frame_end+1):
            sc.frame_set(f)
            dg=bpy.context.evaluated_depsgraph_get()
            ea=arm.evaluated_get(dg)
            transforms={pb.name:np.array(ea.matrix_world@pb.matrix@pb.bone.matrix_local.inverted()@ea.matrix_world.inverted()@m.matrix_world)[:3,:3] for pb in ea.pose.bones}
            mats.append([sum(g.weight*transforms[m.vertex_groups[g.group].name] for g in m.data.vertices[i].groups) for i in ids])
            weights.append([k.value for k in m.data.shape_keys.evaluated_get(dg).key_blocks])
    mats=np.array(mats);weights=np.array(weights)
    delta=np.array([[k.data[i].co[:] for i in ids] for k in kb])*1000-base[ids]
    w=weights[:,2:9]
    assert not w[-1 if '4607' in m.name else 0].any()
    # Coherent local displacement, including support on the opposing triangle.
    target=np.zeros_like(coords)
    for f,requests in enumerate(goals):
        for i,items in requests.items():
            total=sum(v for _,v in items)
            target[f,i]=sum(u*v for u,v in items)/total
    near=np.array([target[:,sorted(adj[i])].mean(1) for i in ids]).transpose(1,0,2)
    aim=.82*target[:,ids]+.18*near
    local=np.einsum('fijk,fik->fij',np.linalg.pinv(mats,rcond=.25),aim)
    change=np.einsum('kf,fij->kij',np.linalg.solve(w.T@w+.12*np.eye(7),w.T),local)
    # Alternating projections onto every per-key and posed morph ball.
    initial=np.einsum('fk,kij->fij',weights,delta)
    for _ in range(15):
        for k,row in enumerate(w):
            if row@row<1e-9:continue
            val=initial[k]+np.einsum('k,kij->ij',row,change)
            change-=row[:,None,None]/(row@row)*val*np.maximum(0,1-21.8/np.maximum(norm(val),.001))[:,None]
        val=delta[2:9]+change
        change-=val*np.maximum(0,1-21.8/np.maximum(norm(val),.001))[:,:,None]
    move=np.einsum('fk,kij->fij',w,change)
    invalid=norm(initial+move).max(0)>21.801
    change[:,invalid]=0
    shift=np.zeros_like(coords)
    shift[:,ids]=np.einsum('fijk,fik->fij',mats,move)
    shift[:,np.array(ids)[invalid]]=0
    scale=np.minimum(1,14/np.maximum(norm(shift).max(0),.001))
    scale[norm(shift).max(0)<.45]=0
    for _ in range(15):
        y=coords+shift*scale[:,None]
        ratio=norm(y[:,a]-y[:,b])/rest
        bad=((ratio<.204)|(ratio>3.18)).any(0)
        if not bad.any():break
        scale[np.unique(edges[bad])]*=.5
    result={}
    for j,i in enumerate(ids):
        if scale[i]<.01:continue
        d=change[:,j]*scale[i]
        for k,v in enumerate(d):
            kb[k+2].data[i].co+=Vector(v*.001)
        result[i]=d.round(6).tolist()
    return result

report={}
for line in (4607,4626,4679):
    ms=[bpy.data.objects[f"SK_L{line}_P{p}_Mesh"] for p in (1,2)]
    sc=ms[0].users_scene[0]
    coords=[[],[]];goals=[[],[]]
    with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
        for f in range(1,sc.frame_end+1):
            sc.frame_set(f)
            dg=bpy.context.evaluated_depsgraph_get()
            co=[];tris=[]
            for p,m in enumerate(ms):
                me=m.evaluated_get(dg).data;me.calc_loop_triangles()
                co.append([v.co.copy() for v in me.vertices])
                tris.append([t.vertices[:] for t in me.loop_triangles])
                coords[p].append(np.array(co[p])*1000)
                goals[p].append({})
            for p in (0,1):
                tree=BVHTree.FromPolygons(co[1-p],tris[1-p],all_triangles=True)
                for i,x in enumerate(co[p]):
                    q,n,t,d=tree.find_nearest(x)
                    if d>.06 or d<.001 or not inside(tree,x):continue
                    direction=np.array((q-x).normalized())
                    depth=d*1000
                    amount=min(depth*.64,15)
                    importance=depth**2
                    goals[p][-1].setdefault(i,[]).append((direction*amount,importance))
                    for j in tris[1-p][t]:
                        goals[1-p][-1].setdefault(j,[]).append((-direction*amount,importance))
    for p,m in enumerate(ms):
        report[m.name]=fit(m,np.array(coords[p]),goals[p],p+1)
        print(m.name,len(report[m.name]),flush=True)
(out/'compression.json').write_text(json.dumps(report))
bpy.ops.wm.save_as_mainfile(filepath=str(out/'j9.blend'))

