import bpy,numpy as np
for p in (1,2):
 for l,f in [(4607,-1),(4626,1),(4679,1),(4626,19)]:
    o=bpy.data.objects[f'SK_L{l}_P{p}_Mesh'];sc=o.users_scene[0]
    with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
        sc.frame_set(sc.frame_end if f<0 else f)
        ev=o.evaluated_get(bpy.context.evaluated_depsgraph_get())
        x=np.array([v.co[:] for v in ev.data.vertices])
        if f<0:r=x
        print(p,l,f,np.linalg.norm(x-r,axis=1).max(),[(k.name[-6:],round(k.value,4),k.slider_min,k.slider_max) for k in o.data.shape_keys.key_blocks if k.value])
