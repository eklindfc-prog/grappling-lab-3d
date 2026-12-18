"""Short local compression pulses in existing corrective channels, starting from j9."""
import bpy,sys,json
import numpy as np
from pathlib import Path
from mathutils import Vector
from mathutils.bvhtree import BVHTree
out=Path(sys.argv[-1])
assert out.name=='exp_j10' and not (out/'j10.blend').exists()
anchors=json.loads((out/'anchor-map.json').read_text(encoding='utf-8-sig'))
norm=lambda x:np.linalg.norm(x,axis=-1)
report={}
for line,frame,deep,amount in [(4607,9,758,2.7),(4626,22,8,4.0),(4679,13,171,1.95)]:
    ms=[bpy.data.objects[f"SK_L{line}_P{p}_Mesh"] for p in (1,2)]
    sc=ms[0].users_scene[0]
    with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
        sc.frame_set(frame)
        dg=bpy.context.evaluated_depsgraph_get()
        me=ms[0].evaluated_get(dg).data
        me.calc_loop_triangles()
        ts=[t.vertices[:] for t in me.loop_triangles]
        tree=BVHTree.FromPolygons([v.co for v in me.vertices],ts,all_triangles=True)
        x=ms[1].evaluated_get(dg).data.vertices[deep].co.copy()
        q,_,t,_=tree.find_nearest(x)
        direction=np.array((x-q).normalized())
    for p,m in enumerate(ms,1):
        if p==2 and line!=4626: continue
        locked={i for s in anchors['scenes'].values() for j in s['players'][f'player_{p}'].values() for i in j['skin_correspondence']['vertex_indices']}
        focus=set(ts[t] if p==1 else [deep])
        ring={i for e in m.data.edges if focus.intersection(e.vertices) for i in e.vertices}
        ids=sorted(ring-locked-{131,132,133,655,147,148,149,162,123,124,139,140})
        arm=m.find_armature()
        kb=m.data.shape_keys.key_blocks
        delta=np.array([[k.data[i].co[:] for i in ids] for k in kb])*1000
        delta-=delta[:1].copy()
        weights=[]
        with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
            for f in range(1,sc.frame_end+1):
                sc.frame_set(f)
                dg=bpy.context.evaluated_depsgraph_get()
                weights.append([k.value for k in m.data.shape_keys.evaluated_get(dg).key_blocks])
                if f!=frame:continue
                ea=arm.evaluated_get(dg)
                transforms={pb.name:np.array(ea.matrix_world@pb.matrix@pb.bone.matrix_local.inverted()@ea.matrix_world.inverted()@m.matrix_world)[:3,:3] for pb in ea.pose.bones}
                mats=np.array([sum(g.weight*transforms[m.vertex_groups[g.group].name] for g in m.data.vertices[i].groups) for i in ids])
        weights=np.array(weights)
        w=weights[:,2:9]
        assert not w[-1 if line==4607 else 0].any()
        pulse=np.linalg.lstsq(w,np.exp(-((np.arange(len(w))+1-frame)/2.3)**2),rcond=None)[0]
        pulse/=w[frame-1]@pulse
        targets=np.array([direction*(1 if p==1 else -1)*amount*(1 if i in focus else .4) for i in ids])
        local=np.einsum('ijk,ik->ij',np.linalg.pinv(mats,rcond=.25),targets)
        change=pulse[:,None,None]*local
        initial=np.einsum('fk,kij->fij',weights,delta)
        for _ in range(40):
            for k,row in enumerate(w):
                if row@row<1e-9:continue
                val=initial[k]+np.einsum('k,kij->ij',row,change)
                change-=row[:,None,None]/(row@row)*val*np.maximum(0,1-21.8/np.maximum(norm(val),.001))[:,None]
            val=delta[2:9]+change
            change-=val*np.maximum(0,1-21.8/np.maximum(norm(val),.001))[:,:,None]
        move=np.einsum('fk,kij->fij',w,change)
        change[:,norm(initial+move).max(0)>21.801]=0
        change*=np.minimum(1,amount/np.maximum(norm(move).max(0),.001))[None,:,None]
        report[m.name]={i:change[:,j].tolist() for j,i in enumerate(ids)}
        for j,i in enumerate(ids):
            for k,v in enumerate(change[:,j]):
                kb[k+2].data[i].co+=Vector(v*.001)
(out/'pulses.json').write_text(json.dumps(report,indent=2))
bpy.ops.wm.save_as_mainfile(filepath=str(out/'j10.blend'))

