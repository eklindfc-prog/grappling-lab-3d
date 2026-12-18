import bpy,sys
from pathlib import Path
from mathutils import Vector
out=Path(sys.argv[-1])
import json,math
for tag in sys.argv[sys.argv.index("--")+1:-1]:
    folds={}
    bpy.ops.wm.open_mainfile(filepath=str(out.parent/f"exp_{tag}"/f"{tag}.blend"),use_scripts=False)
    for l,f in ((4607,3),(4626,19),(4626,2)):
        objs=[bpy.data.objects[f"SK_L{l}_P{p}_Mesh"] for p in (1,2)]
        sc=objs[0].users_scene[0]
        with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
            sc.frame_set(f)
            dg=bpy.context.evaluated_depsgraph_get()
            points=[[v.co.copy() for v in m.evaluated_get(dg).data.vertices] for m in objs]
            me=objs[0].evaluated_get(dg).data
            me.calc_loop_triangles()
            a,b=((132,655) if l==4607 else (148,162) if f==19 else (124,139))
            faces=[t for t in me.loop_triangles if {a,b}<=set(t.vertices)]
            assert len(faces)==2
            folds[f"{l} f{f}"]={"faces":[t.vertices[:] for t in faces],"angle":round(math.degrees(faces[0].normal.angle(faces[1].normal)),2)}
        if f==2: continue
        for o in sc.objects:
            if o.type in ("MESH","LIGHT") and o not in objs: o.hide_render=True
        sc.render.engine="CYCLES"
        sc.cycles.samples=4
        sc.cycles.use_denoising=True
        sc.render.resolution_x=800
        sc.render.resolution_y=640
        sc.render.resolution_percentage=100
        sc.render.image_settings.file_format="PNG"
        sc.world=bpy.data.worlds.new("Grey")
        sc.world.color=(.42,.42,.42)
        cam=bpy.data.objects.new("Camera",bpy.data.cameras.new("Camera"))
        sc.collection.objects.link(cam)
        sc.camera=cam
        cam.data.type="ORTHO"
        c=sum(points[0]+points[1],Vector())/sum(map(len,points))
        target=(points[0][a]+points[0][b])/2
        for n,d in enumerate([(1,-2,3),(-2,1,1)]):
            light=bpy.data.lights.new("Soft","AREA")
            light.energy=280 if not n else 140
            light.size=2
            o=bpy.data.objects.new("Soft",light)
            sc.collection.objects.link(o)
            o.location=c+Vector(d)
            o.rotation_euler=(-Vector(d)).to_track_quat("-Z","Y").to_euler()
        for name,center,d,size in [("wide",c,Vector((1.6,-2.2,1.5)),2.35),("isolated",target,target-sum(points[0],Vector())/len(points[0]),.48)]:
            objs[1].hide_render=name=="isolated"
            cam.data.ortho_scale=size
            cam.location=center+d.normalized()*3
            cam.rotation_euler=(-d).to_track_quat("-Z","Y").to_euler()
            sc.render.filepath=str(out/f"{tag}-{l}-{name}.png")
            bpy.ops.render.render(write_still=True,scene=sc.name)
    print(tag,folds)
    (out/f"{tag}-folds.json").write_text(json.dumps(folds,indent=2))

