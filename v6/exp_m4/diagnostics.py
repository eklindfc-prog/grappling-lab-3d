"""In-memory m4 diagnostics. Never save a rejected blend or overwrite j10."""
import sys,runpy,json,bpy
from pathlib import Path
from mathutils import Vector
out=Path('v6/exp_m4')
detail='--detail' in sys.argv
render='--views' in sys.argv or detail
if render:
    import tempfile
    tmp=tempfile.TemporaryDirectory()
    out=Path(tmp.name)
am='v6/exp_j10/anchor-map.json'
def run(script,*args):
    sys.argv=[script,'--',*map(str,args)]
    return runpy.run_path(script,run_name='__main__')
samples={4607:3,4626:19,4679:13}
def snapshot(line,f):
    m=[bpy.data.objects[f'SK_L{line}_P{p}_Mesh'] for p in (1,2)]
    sc=m[0].users_scene[0]
    with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
        sc.frame_set(f)
        dg=bpy.context.evaluated_depsgraph_get()
        result=[]
        for obj in m:
            ev=obj.evaluated_get(dg)
            ev.data.calc_loop_triangles()
            result.append(([ev.matrix_world@v.co for v in ev.data.vertices],[tuple(t.vertices) for t in ev.data.loop_triangles]))
        return result
if detail: original={l:snapshot(l,f) for l,f in samples.items()}
try:
    run('scripts/v6_dense_rebase.py','--variant','m4','--out',out/'m4.blend','--anchor-json',am,'--report',out/'diagnostic-rebase.json')
except SystemExit as error:
    if error.code!=2: raise
    checks=json.loads((out/'diagnostic-rebase.json').read_text())['checks']
    if not checks['pose_transfer'] or not checks['branch_pose_max_diff_zero']: raise

def measure(tag):
    api=run('scripts/v6_contact_morphs.py','--measure','--anchor-map',am,'--report',out/(tag+'.json'))
    stats={}
    for line,_ in api['CLIPS']:
        rows=api['frame_checks'](line)
        stats[line]={p:max(len(v[1]) for (f,a),v in rows.items() if a==p) for p in (1,2)}
    (out/(tag+'-self.json')).write_text(json.dumps(stats))
    return api
if render:
    api=run('scripts/v6_contact_morphs.py','--measure','--anchor-map',am)
else:
    api=measure('transfer')
    run('v6/exp_j11/folds.py',out/'transfer-folds.json')
    path=out/'transfer-folds.json'
    data=json.loads(path.read_text())
    data['input_sha256']=data.pop('sha256')
    data['source']='m4 in-memory before residual fit from j10.blend'
    path.write_text(json.dumps(data,indent=2))
# Fit residuals against the existing Contact channels, with normalized hat weights.
# Leave branch keys intact. Bound corrections by available local morph headroom.
from collections import defaultdict
for line,n in api['CLIPS']:
    sc=api['scene_of'](line)
    mesh={p:sc.objects[f'SK_L{line}_P{p}_Mesh'] for p in (1,2)}
    delta=defaultdict(Vector)
    denom=defaultdict(float)
    headroom={}
    types={}
    for p,m in mesh.items():
        keys=m.data.shape_keys.key_blocks
        for v in m.data.vertices:
            types[p,v.index]=m.vertex_groups[max(v.groups,key=lambda g:g.weight).group].name.lower()
            headroom[p,v.index]=min(.021795-(k.data[v.index].co-keys[0].data[v.index].co).length for k in keys)
        rel,W=api['orig_delta_frames'](m,sc.frame_end)
        for f,weights in enumerate(W,1):
            for i in range(len(m.data.vertices)):
                d=sum((r[i]*w for r,w in zip(rel,weights)),Vector())
                for k in range(n):
                    h=api['hat'](f,k)
                    if h:d+=(keys[f'SK_L{line}_P{p}_Contact_{k}'].data[i].co-keys[0].data[i].co)*h
                headroom[p,i]=min(headroom[p,i],.021795-d.length)
        for i in api['protect'][p]:headroom[p,i]=0
    for f in range(1,sc.frame_end+1):
        dg=api['frame_eval'](sc,f)
        g={p:api['posed'](m,dg) for p,m in mesh.items()}
        trees={p:api['BVHTree'].FromPolygons(x[0],x[1],all_triangles=True) for p,x in g.items()}
        request=defaultdict(float)
        for p,q in ((1,2),(2,1)):
            for i,depth in api['penetration'](g[p][0],trees[q]).items():
                name=types[p,i]
                share=.68 if any(b in name for b in ('spine','chest','thigh','pelvis')) else .32 if any(b in name for b in ('forearm','lower_arm','elbow','head')) else .5
                available=max(0,headroom[p,i])
                request[p,i]=max(request[p,i],min(available,depth*share))
                spill=max(0,depth*share-available)
                if spill:
                    face=g[q][1][trees[q].find_nearest(g[p][0][i])[2]]
                    for j in face:request[q,j]=max(request[q,j],min(headroom[q,j],spill))
        for p,m in mesh.items():
            ids=[i for (a,i),v in request.items() if a==p and v>0]
            A=api['lbs_3x3'](m,m.find_armature(),dg,ids)
            for k in range(n):
                h=api['hat'](f,k)
                if not h or k==(3 if line==4607 else 0):continue
                denom[k]+=h/2
                for i in ids:
                    d=A[i].inverted()@(-g[p][2][i]*request[p,i])
                    delta[p,k,i]+=h*d
    for (p,k,i),d in delta.items():
        d/=denom[k]
        if d.length>headroom[p,i]:d=d.normalized()*headroom[p,i]
        mesh[p].data.shape_keys.key_blocks[f'SK_L{line}_P{p}_Contact_{k}'].data[i].co+=d
    for m in mesh.values():m.data.update()
if render:
    if detail:
        screen=runpy.run_path('scripts/07b_quality_gate_reference_bone_order.py')['screen_bvhs']
        report={}
        for l,f in samples.items():
            ms=[bpy.data.objects[f'SK_L{l}_P{p}_Mesh'] for p in (1,2)]
            tris=[]
            for m in ms:
                m.data.calc_loop_triangles()
                tris.append([tuple(t.vertices) for t in m.data.loop_triangles])
            rows=[]
            for frame in range(1,ms[0].users_scene[0].frame_end+1):
                a,b=snapshot(l,frame)
                rows.append(screen(a[0],tris[0],b[0],tris[1]))
            report[l]=dict(maxima=list(map(max,zip(*rows))),pairs=rows)
            for p,(new,_) in enumerate(snapshot(l,f),1):
                old,faces=original[l][p-1]
                tree=api['BVHTree'].FromPolygons(old,faces,all_triangles=True)
                report[l][p]=dict(old_mm=1000*max((x-y).length for x,y in zip(old,new)),
                    new_mm=1000*max(tree.find_nearest(y)[3] for y in new[len(old):]),
                    anchor_mm=1000*max((old[i]-new[i]).length for i in api['protect'][p]))
            print(l,report[l]['maxima'],report[l][1],report[l][2])
        Path('v6/exp_m4/post-fit.json').write_text(json.dumps(report,indent=2))
    run('v6/exp_m4/views.py','detail' if detail else 'full',Path('v6/exp_m4').resolve())
else:
    measure('refit')
    run('v6/exp_j11/folds.py',out/'folds.json')
    path=out/'folds.json'
    data=json.loads(path.read_text())
    data['input_sha256']=data.pop('sha256')
    data['source']='m4 in-memory after residual fit from j10.blend'
    path.write_text(json.dumps(data,indent=2))
