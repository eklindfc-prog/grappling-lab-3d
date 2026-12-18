"""Fit existing skin influences to posed surface constraints. Run in Blender on i4."""
import bpy, sys, json, hashlib, itertools
import numpy as np
from pathlib import Path
from mathutils.bvhtree import BVHTree
from mathutils import Vector

root = Path(__file__).resolve().parents[2]
out = Path(sys.argv[sys.argv.index("--")+1])
assert out.parent.resolve() == root/"v6" and out.name.startswith("exp_j")
dest = out/(out.name[4:]+".blend")
assert not dest.exists()
assert hashlib.sha256(Path(bpy.data.filepath).read_bytes()).hexdigest() == json.loads(
    (root/"baselines/i4-reference/BASELINE.json").read_text())["reference_sha256"]
locked = {1:set(), 2:set()}
for sc in json.loads((out/"anchor-map.json").read_text(encoding="utf-8-sig"))["scenes"].values():
    for pk, joints in sc["players"].items():
        for j in joints.values():
            locked[int(pk[-1])].update(j["skin_correspondence"]["vertex_indices"])

lines = (4607,4626,4679)
rng = np.random.default_rng(42)
def mesh(l,p):
    return bpy.data.objects[f"SK_L{l}_P{p}_Mesh"]

def norm(x):
    return np.linalg.norm(x,axis=-1)

def sample(p):
    xyz, transforms, contacts = [], [], []
    m = mesh(lines[0],p)
    names = [[m.vertex_groups[g.group].name[12:] for g in v.groups] for v in m.data.vertices]
    weights = [np.array([g.weight for g in v.groups]) for v in m.data.vertices]
    for l in lines:
        m = mesh(l,p)
        sc = m.users_scene[0]
        arm = m.find_armature()
        keys = m.data.shape_keys.key_blocks
        base = np.array([v.co[:] for v in keys[0].data])
        delta = np.array([[v.co[:] for v in k.data] for k in list(keys)[1:]])-base
        for f in range(1,sc.frame_end+1):
            with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
                sc.frame_set(f)
                dg = bpy.context.evaluated_depsgraph_get()
                ea = arm.evaluated_get(dg)
                mats = {b.name[12:]:np.array(ea.matrix_world @ b.matrix @ b.bone.matrix_local.inverted() @ ea.matrix_world.inverted() @ m.matrix_world)[:3] for b in ea.pose.bones}
                local = base+np.einsum("i,ijk->jk",[k.value for k in list(m.data.shape_keys.evaluated_get(dg).key_blocks)[1:]],delta)
                xyz.append(np.array([v.co[:] for v in m.evaluated_get(dg).data.vertices]))
                transforms.append((mats,np.c_[local,np.ones(len(base))]))
                other = mesh(l,3-p).evaluated_get(dg).data
                other.calc_loop_triangles()
                tree = BVHTree.FromPolygons([v.co for v in other.vertices],[t.vertices[:] for t in other.loop_triangles],all_triangles=True)
                contact = np.zeros((len(base),4))
                for i,x in enumerate(xyz[-1]):
                    q,n,_,d = tree.find_nearest(Vector(x))
                    if d < .065:
                        # Signed tangent-plane approximation, verified separately by ray parity.
                        contact[i] = [*n, (Vector(x)-q).dot(n)*1000]
                contacts.append(contact)
    return base*1000,np.array(xyz)*1000,transforms,np.array(contacts),names,weights

def fit(p):
    base,x,frames,contact,names,weights = sample(p)
    orig = x.copy()
    m = mesh(lines[0],p)
    edges = [e.vertices[:] for e in m.data.edges]
    adj = [set() for _ in base]
    for a,b in edges:
        adj[a].add(b)
        adj[b].add(a)
    # Compare corner normals on both diagonals of each quad and across shared edges.
    corners = {}
    pairs = []
    for face in m.data.polygons:
        v = list(face.vertices)
        t = [(v[i-1],a,v[(i+1)%len(v)]) for i,a in enumerate(v)]
        pairs.extend(itertools.combinations(t,2))
        for i,a in enumerate(v):
            b = v[i-1]
            if (a,b) in corners:
                pairs.extend(zip(corners[a,b],(t[i],t[i-1])))
            corners[b,a] = (t[i-1],t[i])
    by_vertex = [[] for _ in base]
    for pair in pairs:
        for i in set(sum(pair,())):
            by_vertex[i].append(pair)
    targets = {132,133,655,123,124,139,140,153,154,169,161,160,658,147,131,656,138,141,146,150,151,152}
    zone = targets.union(*(adj[i] for i in targets))
    result = {}
    def optimize(i,step,fold,focus=None):
        if i in locked[p] or len(names[i])<2:
            return
        w = weights[i]
        start = np.array(result.get(i,w))
        bone = np.array([[mat[n]@local[i] for n in names[i]] for mat,local in frames])*1000
        assert norm(np.einsum("fij,i->fj",bone,w)-orig[:,i]).max()<.01, (i,names[i],norm(np.einsum("fij,i->fj",bone,w)-orig[:,i]).round(3))
        trial = np.maximum(.001,start+rng.normal(size=(28,len(w)))*step)
        trial = np.vstack((start,w,trial/trial.sum(1,keepdims=True)))
        pos = np.einsum("fij,ki->kfj",bone,trial)
        shift = pos-orig[:,i]
        nb = sorted(adj[i])
        ratio = norm(pos[:,:,None]-x[:,nb])/norm(base[nb]-base[i])
        ok = (ratio.min((1,2))>.215)&(ratio.max((1,2))<3.12)&(norm(shift).max(1)<(32 if fold else 15))
        ok[0] = True
        if ok.sum()==1:
            return
        pos,trial,shift = pos[ok],trial[ok],shift[ok]
        pairs_i = np.array(by_vertex[i])
        def normals(t):
            a,b,c = [np.where((ids==i)[None,None,:,None],pos[:,:,None],x[:,ids]) for ids in t.T]
            n = np.cross(b-a,c-a)
            return n/np.maximum(norm(n)[...,None],1e-10)
        dot = (normals(pairs_i[:,0])*normals(pairs_i[:,1])).sum(-1)
        severity = np.maximum(0,.35-dot)**3
        cost = severity.sum((1,2))+220*severity.max((1,2))
        dist = contact[:,i,3]+(shift*contact[:,i,:3]).sum(-1)
        pressure = np.maximum(0,1-dist)*(contact[:,i,3]!=0)
        strain = norm(shift-(x[:,nb]-orig[:,nb]).mean(1))
        if fold:
            score = cost+.004*(strain**2).sum(1)
        else:
            score = (pressure**2+25*np.minimum(pressure,2)+.35*strain**2).sum(1)+12*cost
            score[severity.max((1,2))>severity[0].max()+.02] = np.inf
        if focus:
            t = np.array(focus)
            cosine = (normals(t[:1])*normals(t[1:])).sum(-1)
            bad = np.maximum(0,-.25-cosine)
            score += 650*(bad**2).sum((1,2))+3000*bad.max((1,2))**2
        k = score.argmin()
        if k:
            x[:,i] = pos[k]
            result[i] = trial[k].tolist()
    if p==1:
        for step in (.09,.07,.05,.04,.03,.02,.012,.007):
            for i in rng.permutation(sorted(zone)):
                optimize(int(i),step,True)
        print("fold fit",sorted(result),"locked",targets&locked[p],flush=True)
    for step in (.035,.018,.009,.004):
        for i in np.where((contact[:,:,3]<0).sum(0)>=2)[0]:
            if p==2 or i not in zone:
                optimize(int(i),step,False)
    if p==1:
        state = rng.bit_generator.state
        for focus in [((131,132,655),(132,133,655)),((123,124,139),(124,140,139))]:
            for step in (.12,.08,.06,.04,.025,.015,.008):
                for i in sorted(set(sum(focus,()))):
                    optimize(i,step,True,focus)
        rng.bit_generator.state = state
    print("P",p,len(result),flush=True)
    for l in lines:
        m = mesh(l,p)
        for i,ws in result.items():
            assert i not in locked[p] and abs(sum(ws)-1)<1e-5 and len(ws)<=4
            for n,w in zip(names[i],ws):
                m.vertex_groups[f"SK_L{l}_P{p}_"+n].add([i],w,"REPLACE")
    return {i:dict(zip(names[i],ws)) for i,ws in result.items()}

data = {p:fit(p) for p in (1,2)}
(out/"weights.json").write_text(json.dumps(data,indent=2))
bpy.ops.wm.save_as_mainfile(filepath=str(dest))




