"""Projected dihedral descent on j10. No topology, action or anchor edits."""
import bpy,sys,json,hashlib
import numpy as np
from pathlib import Path
from mathutils import Vector

out=Path(sys.argv[-1])
tag=out.name[4:]
dest=out/(tag+'.blend')
assert out.name.startswith('exp_j') and int(tag[1:])>=11 and not dest.exists()
assert hashlib.sha256(Path(bpy.data.filepath).read_bytes()).hexdigest()==json.loads((out.parent/'exp_j10/j10-gate.json').read_text())['input_sha256']
am=json.loads((out/'anchor-map.json').read_text(encoding='utf-8-sig'))
norm=lambda x:np.sqrt((x*x).sum(-1))
def add(G,idx,v):
    for k in range(3):
        G[:,k]+=np.bincount(idx,weights=v[:,k],minlength=len(G))

def run(p):
    locked={i for s in am['scenes'].values() for j in s['players'][f'player_{p}'].values() for i in j['skin_correspondence']['vertex_indices']}
    ms=[bpy.data.objects[f"SK_L{l}_P{p}_Mesh"] for l in (4607,4626,4679)]
    m=ms[0]
    base=np.array([v.co[:] for v in m.data.vertices])*1000
    N=len(base)
    edges=np.array([e.vertices[:] for e in m.data.edges])
    a,b=edges.T
    rest=norm(base[a]-base[b])
    # Bone-space derivatives for the shoulder's existing influences.
    joints=[i for i in [129,130,133,134,135,145,146,147,148,149,150,151,152,154,155,156,157,158,161,162,163,164,165,166,169,655,660] if i not in locked and len(m.data.vertices[i].groups)==4]
    groups=[[m.vertex_groups[g.group].name[12:] for g in m.data.vertices[i].groups] for i in joints]
    initial=np.array([[g.weight for g in m.data.vertices[i].groups] for i in joints])
    adj=[[sum(e.vertices)-i for e in m.data.edges if i in e.vertices[:]] for i in joints]
    bone=[]
    x=[];W=[];orig=[];M=[];Q=[];T=[]
    for l,m in enumerate(ms):
        sc=m.users_scene[0];arm=m.find_armature()
        kb=m.data.shape_keys.key_blocks
        delta=np.array([[v.co[:] for v in k.data] for k in kb])*1000-base
        if l==0: orig.append(delta[1])
        else: assert norm(delta[1]-orig[0]).max()<.001
        orig.extend(delta[2:9])
        with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
            for f in range(1,sc.frame_end+1):
                sc.frame_set(f)
                dg=bpy.context.evaluated_depsgraph_get()
                me=m.evaluated_get(dg).data
                me.calc_loop_triangles()
                T.append(np.array([t.vertices[:] for t in me.loop_triangles]))
                x.append(np.array([v.co[:] for v in me.vertices])*1000)
                ea=arm.evaluated_get(dg)
                mats={pb.name:np.array(ea.matrix_world@pb.matrix@pb.bone.matrix_local.inverted()@ea.matrix_world.inverted()@m.matrix_world)[:3,:3] for pb in ea.pose.bones}
                M.append([sum(g.weight*mats[m.vertex_groups[g.group].name] for g in v.groups) for v in m.data.vertices])
                w=np.array([k.value for k in m.data.shape_keys.evaluated_get(dg).key_blocks])
                Q.append(np.einsum('k,kij->ij',w,delta))
                transforms={pb.name[12:]:np.array(ea.matrix_world@pb.matrix@pb.bone.matrix_local.inverted()@ea.matrix_world.inverted()@m.matrix_world)[:3] for pb in ea.pose.bones}
                bone.append([[transforms[name] for name in ns] for ns in groups])
                row=np.zeros(22);row[0]=w[1];row[1+l*7:8+l*7]=w[2:9]
                W.append(row)
    x=np.array(x);W=np.array(W);M=np.array(M);Q=np.array(Q);orig=np.array(orig)
    F=len(x)
    assert np.array_equal(W[18],W[19]) and np.array_equal(W[18],W[56])
    # Make the triangle pairs independent of bone naming and material boundaries.
    def adjacency(T):
        pairs=[]
        for f,t in enumerate(T):
            e=np.sort(t[:,[[0,1],[1,2],[2,0]]].reshape(-1,2),axis=1)
            order=np.argsort(e[:,0]*N+e[:,1])
            pairs.append(t[order.reshape(-1,2)//3]+f*N)
        return np.concatenate(pairs)
    pairs=adjacency(T)
    def normals(X,indices):
        u,v,w=X[indices.T]
        n=np.cross(v-u,w-u)
        size=norm(n).clip(1e-8)
        return n/size[:,None],size
    X=x.reshape(-1,3)
    dot=(normals(X,pairs[:,0])[0]*normals(X,pairs[:,1])[0]).sum(1)
    hot=np.bincount((pairs[dot<-.82]%N).ravel(),minlength=N)
    ids=np.array(sorted((set(np.where(hot>=2)[0])|set(joints))-locked))
    ids=np.array([i for i in ids if i not in (105,121,122,112,113,8,271,272,288)])
    ids=np.array([i for i in ids if not 170<=i<244 and (p==1 or i>=100)])
    jointidx=np.searchsorted(ids,joints)
    assert np.array_equal(ids[jointidx],joints)
    bone=np.array(bone)
    bone[:,:,:,:,3]*=1000
    dw=np.zeros_like(initial)
    mask=np.zeros(N,bool);mask[ids]=True
    shoulder=np.zeros(N,bool);shoulder[112:172]=True;shoulder[652:666]=True
    # Retain existing sparse channels, with a limited allowance for new support.
    enabled=norm(orig[:,ids])>.001
    enabled[0]=True
    enabled[1:15,shoulder[ids]]=True
    print('support',p,len(ids),int((enabled&(norm(orig[:,ids])<=.001)).sum()),flush=True)
    enabled=enabled[:,:,None]
    d=np.zeros_like(orig[:,ids])
    old=orig[:,ids];q=Q[:,ids];mat=M[:,ids]
    a,b=edges[mask[a]|mask[b]].T
    rest=norm(base[a]-base[b])
    # Clip only the optimized variables against each original ball.
    def project(D,passes):
        for _ in range(passes):
            val=old+D
            D-=val*np.maximum(0,1-21.80/norm(val).clip(.001))[:,:,None]*enabled
            for f,row in enumerate(W):
                k=np.where(row!=0)[0]
                r=row[k,None,None]*enabled[k]
                val=q[f]+(r*D[k]).sum(0)
                excess=np.maximum(0,1-21.80/norm(val).clip(.001))
                if excess.max()>0:
                    D[k]-=r/(r*r).sum(0).clip(1e-8)*val*excess[:,None]
        return D
    def pose(D):
        y=x.copy()
        local=np.einsum('fk,kij->fij',W,D)
        y[:,ids]+=np.einsum('fijk,fik->fij',mat,local)
        l=local[:,jointidx]+base[joints]+q[:,jointidx]
        positions=np.einsum('fvbij,fvj->fvbi',bone[:,:,:,:,:3],l)+bone[:,:,:,:,3]
        y[:,joints]+=np.einsum('vb,fvbi->fvi',dw,positions)
        return y
    def prepare(pairs):
        local=pairs[mask[pairs%N].any((1,2))]
        arm=shoulder[local%N].all((1,2))
        key=np.isin(local[:,0,0]//N,[2,21,37])&arm&(p==1)
        return local,arm,key
    local,arm,key=prepare(pairs)
    first=0;second=0;mom=0;var=0
    for it in range(125):
        y=pose(d);Y=y.reshape(-1,3)
        if it in (42,87):
            # Refresh evaluated quad diagonals after the surface moves.
            data=m.data.copy()
            for f,co in enumerate(y):
                data.vertices.foreach_set('co',(co*.001).astype(np.float32).ravel())
                data.update();data.calc_loop_triangles()
                T[f]=np.array([t.vertices[:] for t in data.loop_triangles])
            bpy.data.meshes.remove(data)
            local,arm,key=prepare(adjacency(T))
        n1,s1=normals(Y,local[:,0]);n2,s2=normals(Y,local[:,1])
        cos=(n1*n2).sum(1).clip(-1,1)
        angle=np.arccos(cos)
        excess=np.maximum(0,angle-np.where(key,0.58,np.where(arm,1.63,1.95)))
        h=np.where(excess>0)[0]
        coeff=-excess[h]*(1+key[h]*5)/np.sqrt(1-cos[h]**2).clip(.005)
        G=np.zeros_like(Y)
        for side,n,o,size in [(0,n1,n2,s1),(1,n2,n1,s2)]:
            i,j,k=local[h,side].T
            dn=(o[h]-n[h]*cos[h,None])*(coeff/size[h])[:,None]
            gj=np.cross(Y[k]-Y[i],dn)
            gk=np.cross(dn,Y[j]-Y[i])
            add(G,i,-gj-gk);add(G,j,gj);add(G,k,gk)
        diff=y[:,a]-y[:,b]
        length=norm(diff).clip(.001)
        ratio=length/rest
        err=length-np.clip(length,.235*rest,3.04*rest)
        U,V=np.where(abs(err)>1e-6)
        grad=diff[U,V]*(err[U,V]/length[U,V])[:,None]*.6
        add(G,U*N+a[V],grad);add(G,U*N+b[V],-grad)
        # Closest sampled inter-frame edge, including the neck crease.
        r=diff[1:]-diff[:-1]
        alpha=np.clip(-(diff[:-1]*r).sum(2)/np.maximum((r*r).sum(2),1e-8),0,1)
        close=diff[:-1]+alpha[:,:,None]*r
        size=norm(close)
        U,V=np.where(size<rest*.25)
        grad=close[U,V]*(1-rest[V]*.25/size[U,V].clip(.01))[:,None]*1.3
        for offset,wt in [(0,1-alpha[U,V]),(1,alpha[U,V])]:
            add(G,(U+offset)*N+a[V],grad*wt[:,None])
            add(G,(U+offset)*N+b[V],-grad*wt[:,None])
        # Minimize shoulder ridges with a restrained neighbor-centroid penalty.
        if p==1:
            for j,nb in zip(joints,adj):
                residual=y[:,j]-y[:,nb].mean(1)
                gain=.0015 if j in (146,147,148,158,161,162,163,164,165) else .0003
                G.reshape(y.shape)[:,j]+=gain*residual
        # Displacement penalty limits collateral motion in already clean poses.
        if p==1:
            # Support the concave seam with an interpolation of its locked borders.
            # Keep the collar edge close to its original position.
            for j in (149,150,151,152,163,164,165,166):
                G.reshape(y.shape)[:,j]+=.012*(y[:,j]-x[:,j])
            # Fit two contiguous shoulder arcs between locked borders.
            for j,left,right,mix in [(133,132,657,.51),(147,160,657,.55),(161,160,658,.26),
                                   (158,175,159,.62),(146,175,131,.40),(130,175,131,.69)]:
                ref=x[:,left]*(1-mix)+x[:,right]*mix
                strength=np.full(F,.003)
                strength[[2,21,37]]=.055
                if j==133:
                    # Continue the arc from the preceding torso ring.
                    ref[2]+= .25*(x[2,132]-x[2,116])+.21*(x[2,657]-x[2,656])
                    strength[2]=.68
                if j==146 or j==130:
                    ref+=.26*(x[:,159]-x[:,158])
                    strength[[21,37]]=.18
                if j==147:
                    ref[37]=x[37,160]*.55+x[37,657]*.45
                    ref[2]=x[2,160]*.38+x[2,657]*.62+.23*(x[2,132]-x[2,116])
                    strength[2]=.13
                G.reshape(y.shape)[:,j]+=strength[:,None]*(y[:,j]-ref)
        g=G.reshape(y.shape)[:,ids]+.0007*(y[:,ids]-x[:,ids])
        grad=np.einsum('fk,fij->kij',W,np.einsum('fijk,fij->fik',mat,g))*enabled
        if p==1:
            l=y[:,joints]
            localpos=base[joints]+q[:,jointidx]+np.einsum('fk,kij->fij',W,d[:,jointidx])
            diff=np.einsum('fvbij,fvj->fvbi',bone[:,:,:,:,:3],localpos)+bone[:,:,:,:,3]-l[:,:,None]
            gw=np.einsum('fvbi,fvi->vb',diff,g[:,jointidx])
            gw-=gw.mean(1,keepdims=True)
            mom=.85*mom+.15*gw;var=.95*var+.05*gw**2
            trial=initial+dw-.007*(1-it/132)*mom/(np.sqrt(var)+1e-6)
            # Project to the simplex while bounding each transfer.
            limit=np.array([.26 if i in (130,133,146,147,158,161) else .08 for i in joints])[:,None]
            lo=np.maximum(.00001,initial-limit);hi=initial+limit
            for _ in range(10):
                trial=np.clip(trial,lo,hi)
                trial+=(1-trial.sum(1,keepdims=True))/4
            trial=np.maximum(.00001,trial)
            dw=trial/trial.sum(1,keepdims=True)-initial
        first=.85*first+.15*grad;second=.95*second+.05*grad**2
        step=.58*(1-it/132)
        d=project(d-step*first/(np.sqrt(second)+1e-6),1)
        if it%30==0: print('step',p,it,int(sum(angle>np.deg2rad(150))),round(ratio.min(),3),round(ratio.max(),3),flush=True)
    d=project(d,30)
    # Back off locally if a projected update still has inadequate edge margin.
    for _ in range(24):
        y=pose(d)
        ratios=norm(y[:,a]-y[:,b])/rest
        bad=((ratios<.201)|(ratios>3.18)).any(0)
        unsafe=np.isin(ids,np.r_[a[bad],b[bad]])
        unsafe|=norm(q+np.einsum('fk,kij->fij',W,d)).max(0)>21.801
        if not unsafe.any():break
        d[:,unsafe]*=.68
        dw[unsafe[jointidx]]*=.68
    if p==2:
        # Keep the peak neck poses inside the round's self-intersection margin.
        import runpy
        check=runpy.run_path(str(out.parents[1]/'scripts/07b_quality_gate_reference_bone_order.py'))['screen_bvhs']
        ms[0].data.calc_loop_triangles()
        tri=[t.vertices[:] for t in ms[0].data.loop_triangles]
        best=None
        for t in (1,.87,.7,.5,.3,.1,0):
            D=d.copy()
            D[:,(ids>=100)&(ids<220)]*=t
            yy=pose(D)
            counts=[]
            for f in [2,3,52,53,54]:
                points=[Vector(c*.001) for c in yy[f]]
                counts.append(check(points,tri,points[:3],[(0,1,2)])[0])
            print("Projected self",t,counts,flush=True)
            if best is None or max(counts)<best[0]:best=(max(counts),D)
            if max(counts)<=503:break
        d=best[1]
    for l,m in enumerate(ms):
        if p==1:
            for i,ns,ws in zip(joints,groups,initial+dw):
                for name,val in zip(ns,ws):
                    m.vertex_groups[m.name[:12]+name].add([i],val,'REPLACE')
        for k,r in enumerate([0]+list(range(1+l*7,8+l*7)),1):
            key=m.data.shape_keys.key_blocks[k]
            for j in np.where(norm(d[r])>1e-6)[0]:
                key.data[int(ids[j])].co+=Vector(d[r,j]*.001)
    if p==1:
        (out/'weights.json').write_text(json.dumps({i:dict(zip(ns,ws)) for i,ns,ws in zip(joints,groups,initial+dw)},indent=2))
    return {int(i):d[:,j].round(6).tolist() for j,i in enumerate(ids) if norm(d[:,j]).max()>1e-6}
result={p:run(p) for p in (1,2)}
(out/'delta-mm.json').write_text(json.dumps(result))
bpy.ops.wm.save_as_mainfile(filepath=str(dest))
