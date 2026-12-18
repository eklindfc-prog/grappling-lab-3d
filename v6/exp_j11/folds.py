"""Blender evaluated-mesh audit. Each undirected edge contributes once per pose."""
import bpy,sys,json,collections,itertools,hashlib
import numpy as np
from pathlib import Path
src=Path(bpy.data.filepath)
report=dict(source=src.name,sha256=hashlib.sha256(src.read_bytes()).hexdigest(),
            method="MEASURED evaluated loop triangles, unsigned normal angle, strict cutoffs before rounding",
            frames=[],pairs=0,over120=0,over150=0,degenerate=0)
worst=[]
zones=collections.Counter()
hot=collections.Counter()
for line in (4607,4626,4679):
    ms=[bpy.data.objects[f"SK_L{line}_P{p}_Mesh"] for p in (1,2)]
    sc=ms[0].users_scene[0]
    with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
        for f in range(1,sc.frame_end+1):
            sc.frame_set(f)
            dg=bpy.context.evaluated_depsgraph_get()
            for p,m in enumerate(ms,1):
                me=m.evaluated_get(dg).data
                me.calc_loop_triangles()
                tris=np.array([t.vertices[:] for t in me.loop_triangles])
                co=np.array([v.co[:] for v in me.vertices])
                a,b,c=co[tris.T]
                n=np.cross(b-a,c-a)
                lengths=np.linalg.norm(n,axis=1)
                report["degenerate"]+=int((lengths==0).sum())
                n/=np.maximum(lengths,1e-30)[:,None]
                edges=np.sort(tris[:,[[0,1],[1,2],[2,0]]].reshape(-1,2),axis=1)
                order=np.argsort(edges[:,0]*len(co)+edges[:,1])
                assert np.array_equal(edges[order[::2]],edges[order[1::2]])
                assert len(np.unique(edges[order[::2]],axis=0))==len(order)//2
                i,j=order.reshape(-1,2).T//3
                angles=np.degrees(np.arccos(np.clip((n[i]*n[j]).sum(1),-1,1)))
                row=dict(clip=line,frame=f,player=p,pairs=len(i),over120=int(sum(angles>120)),over150=int(sum(angles>150)),maxDeg=round(float(angles.max()),5))
                report["frames"].append(row)
                for k in ("pairs","over120","over150"): report[k]+=row[k]
                def bone(v):
                    return m.vertex_groups[max(m.data.vertices[v].groups,key=lambda g:g.weight).group].name[12:]
                for h in np.where(angles>150)[0]:
                    edge=edges[order[2*h]].tolist()
                    zones["/".join(sorted(map(bone,edge)))]+=1
                    hot[f"P{p} {edge}"]+=1
                for h in np.argsort(angles)[-20:]:
                    faces=tris[[i[h],j[h]]].tolist()
                    vs=sorted(set(sum(faces,[])))
                    worst.append(dict(degrees=float(angles[h]),clip=line,frame=f,player=p,
                        edge=edges[order[2*h]].tolist(),faces=faces,dominantBones={v:bone(v) for v in vs}))
report["worst20"]=sorted(worst,key=lambda r:-r["degrees"])[:20]
report["over150ByEdgeBones"]=dict(zones.most_common())
report["over150ByEdge"]=dict(hot.most_common())
dest=Path(sys.argv[-1])
with dest.open('x') as file:json.dump(report,file,indent=2)
print(src.name,report['pairs'],report['over120'],report['over150'],report['degenerate'],zones.most_common(12))
