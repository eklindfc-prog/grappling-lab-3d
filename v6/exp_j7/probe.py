import bpy,runpy,json
from mathutils.bvhtree import BVHTree
from mathutils import Vector
gate=runpy.run_path("scripts/07b_quality_gate_reference_bone_order.py")
for l in (4607,4626,4679):
 ms=[bpy.data.objects[f"SK_L{l}_P{p}_Mesh"] for p in (1,2)]
 sc=ms[0].users_scene[0]
 m=ms[1];m.data.calc_loop_triangles();tris=[t.vertices[:] for t in m.data.loop_triangles]
 counts=[]
 with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
    for f in range(1,sc.frame_end+1):
        sc.frame_set(f)
        dg=bpy.context.evaluated_depsgraph_get()
        me=[o.evaluated_get(dg).data for o in ms]
        co=[[v.co.copy() for v in obj.vertices] for obj in me]
        counts.append(gate['screen_bvhs'](co[1],tris,co[1][:3],[(0,1,2)])[0])
        if (l,f) not in [(4607,9),(4607,8),(4626,22),(4626,13),(4679,13)]: continue
        p=0 if (l,f)==(4626,13) else 1
        other=me[1-p];other.calc_loop_triangles();ts=[t.vertices[:] for t in other.loop_triangles]
        tree=BVHTree.FromPolygons(co[1-p],ts,all_triangles=True)
        def label(p,i):
            o=ms[p];return (i,o.vertex_groups[max(o.data.vertices[i].groups,key=lambda g:g.weight).group].name[12:])
        for i,x in enumerate(co[p]):
            q,n,t,d=tree.find_nearest(x)
            if .041<d<.053:
                votes=0
                for direction in [(1,.0013,.0007),(.0011,1,.0017),(.0009,.0015,1)]:
                    u=Vector(direction).normalized();r=x.copy();hits=0
                    for _ in range(64):
                        hit=tree.ray_cast(r,u)[0]
                        if hit is None:break
                        r=hit+u*1e-6;hits+=1
                    votes+=hits%2
                if votes>=2:print(l,f,p+1,label(p,i),round(d*1000,2),[label(1-p,j) for j in ts[t]])
 print(l,sorted(enumerate(counts,1),key=lambda a:-a[1])[:6])

