"""Independent, limited MPFB pilot checks, not a V6 or inter-body validator."""
import bpy,sys,json,math,collections
from pathlib import Path
from mathutils import Matrix
from mathutils.bvhtree import BVHTree
folder=Path(bpy.data.filepath).parent
rig=bpy.data.objects['Pilot_MPFBRig']
poses=json.loads((folder.parent/'poses.json').read_text())
objects=[bpy.data.objects['Male1591_Reference'+suffix] for suffix in ('','_ContactProxy')]
def measure(o):
    ev=o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    m=ev.to_mesh()
    try:
        m.calc_loop_triangles()
        p=[ev.matrix_world@v.co for v in m.vertices]
        assert all(math.isfinite(x) for v in p for x in v)
        t=[tuple(f.vertices) for f in m.loop_triangles]
        edges=collections.Counter((a,b) for face in t for a,b in zip(face,face[1:]+face[:1]))
        unmatched=sum(n for (a,b),n in edges.items() if n!=1 or edges[b,a]!=1)
        tree=BVHTree.FromPolygons(p,t,all_triangles=True)
        hits=[(i,j) for i,j in tree.overlap(tree) if i<j and not set(t[i])&set(t[j])]
        vol=math.fsum(p[a].dot(p[b].cross(p[c])) for a,b,c in t)/6
        return dict(unmatched=unmatched,intersections=len(hits),volume_m3=None if hits or unmatched else vol),[(p[e.vertices[0]]-p[e.vertices[1]]).length for e in m.edges]
    finally:ev.to_mesh_clear()
results=[];rest={}
for key,spec in poses.items():
    for b in rig.pose.bones:b.matrix_basis=Matrix.Identity(4)
    for name,axis,angle in spec:
        b=rig.pose.bones[name];b.rotation_mode='XYZ';b.rotation_euler['XYZ'.index(axis)]=math.radians(angle)
    bpy.context.view_layer.update()
    row={'pose':key}
    for o,label in zip(objects,['visual','proxy']):
        data,lengths=measure(o)
        if key=='neutral':rest[label]=(lengths,data['volume_m3'])
        ref,v=rest[label]
        ratios=[b/a for a,b in zip(ref,lengths) if a>1e-8]
        data.update(edge_failures=sum(x<.18 or x>3.25 for x in ratios),volume_ratio=data['volume_m3']/v if data['volume_m3'] and v else None)
        row[label]=data
    results.append(row)
(folder/'pose-check.json').write_text(json.dumps(results,indent=2,allow_nan=False))
print('TEST',results[0],len(results),[(r['pose'],r['proxy']['intersections'],r['proxy']['edge_failures']) for r in results if r['proxy']['intersections'] or r['proxy']['edge_failures']])
