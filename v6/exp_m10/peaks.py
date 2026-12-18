import bpy,sys,runpy,json
from pathlib import Path
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc
sys.argv=['contact','--','--measure','--anchor-map','v6/exp_j10/anchor-map.json']
a=runpy.run_path('scripts/v6_contact_morphs.py')
rows=[]
for l,rs in a['before_detail'].items():
    sc=a['scene_of'](int(l))
    for r in rs:
        if r['P2_in_P1']['max_mm']<39:continue
        f=r['frame']
        dg=a['frame_eval'](sc,f)
        m,n=[sc.objects[f'SK_L{l}_P{p}_Mesh'] for p in (1,2)]
        x,t,_=a['posed'](m,dg)
        y=a['posed'](n,dg)[0]
        tree=BVHTree.FromPolygons(x,t,all_triangles=True)
        for i,d in a['penetration'](y,tree).items():
            if d<.039:continue
            u,_,j,_=tree.find_nearest(y[i])
            tri=t[j]
            face=next(poly for poly in m.data.polygons if set(tri)<=set(poly.vertices))
            def group(o,i):return {o.vertex_groups[g.group].name[12:]:g.weight for g in o.data.vertices[i].groups}
            row=dict(line=int(l),frame=f,vertex=i,group=group(n,i),mm=1000*d,face=face.index,quad=face.vertices[:],tri=tri,
                coeff=list(poly_3d_calc([x[k] for k in tri],u)),direction=list((y[i]-u).normalized()),groups=[group(m,k) for k in tri])
            rows.append(row)
            print(l,f,i,round(d*1000,3),face.index,tri,[round(v,3) for v in row['coeff']],list(row['groups'][0]),list(group(n,i)))
Path('v6/exp_m10/peaks.json').write_text(json.dumps(rows,indent=2))
