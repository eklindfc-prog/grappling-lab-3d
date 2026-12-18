import bpy,sys
from pathlib import Path
from mathutils import Vector
out=Path(sys.argv[-1])
for tag in ("i4","j3"):
    bpy.ops.wm.open_mainfile(filepath=str(out.parent/f"exp_{tag}"/f"{tag}.blend"),use_scripts=False)
    for l,f in ((4607,3),(4626,2)):
        objs=[bpy.data.objects[f"SK_L{l}_P{p}_Mesh"] for p in (1,2)]
        sc=objs[0].users_scene[0]
        with bpy.context.temp_override(scene=sc,view_layer=sc.view_layers[0]):
            sc.frame_set(f)
            dg=bpy.context.evaluated_depsgraph_get()
            points=[[v.co.copy() for v in m.evaluated_get(dg).data.vertices] for m in objs]
        for o in sc.objects:
            if o.type in ("MESH","LIGHT") and o not in objs: o.hide_render=True
        sc.render.engine="CYCLES"
        sc.cycles.samples=4
        sc.cycles.use_denoising=True
        sc.render.resolution_x=600
        sc.render.resolution_y=480
        sc.render.resolution_percentage=100
        sc.render.image_settings.file_format="PNG"
        sc.world=bpy.data.worlds.new("Grey")
        sc.world.color=(.42,.42,.42)
        cam=bpy.data.objects.new("Camera",bpy.data.cameras.new("Camera"))
        sc.collection.objects.link(cam)
        sc.camera=cam
        cam.data.type="ORTHO"
        c=sum(points[0]+points[1],Vector())/sum(map(len,points))
        target=(points[0][132]+points[0][655])/2 if l==4607 else (points[0][124]+points[0][139])/2
        for n,d in enumerate([(1,-2,3),(-2,1,1)]):
            light=bpy.data.lights.new("Soft","AREA")
            light.energy=280 if not n else 140
            light.size=2
            o=bpy.data.objects.new("Soft",light)
            sc.collection.objects.link(o)
            o.location=c+Vector(d)
            o.rotation_euler=(-Vector(d)).to_track_quat("-Z","Y").to_euler()
        for name,center,d,size in [("wide",c,Vector((1.6,-2.2,1.5)),2.35),("detail",target,target-sum(points[0],Vector())/len(points[0]),.48)]:
            cam.data.ortho_scale=size
            cam.location=center+d.normalized()*3
            cam.rotation_euler=(-d).to_track_quat("-Z","Y").to_euler()
            sc.render.filepath=str(out/f"{tag}-{l}-{name}.png")
            bpy.ops.render.render(write_still=True,scene=sc.name)

