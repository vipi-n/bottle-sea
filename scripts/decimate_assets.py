import bpy
import os

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "assets"))
MODELS_DIR = os.path.join(ROOT, "models")
GLB_DIR = os.path.join(ROOT, "glb")
os.makedirs(GLB_DIR, exist_ok=True)

TARGETS = [
    ("coastal_cliff_01", 22000),
    ("coastal_cliff_02", 24000),
    ("coastal_cliff_04", 20000),
    ("coast_rocks_01",   18000),
    ("coast_rocks_02",   16000),
    ("coast_rocks_05",   14000),
    ("namaqualand_boulder_02", 14000),
    ("book_encyclopedia_set_01", 12000),
]

for name, target_tris in TARGETS:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    gltf_path = os.path.join(MODELS_DIR, name, f"{name}.gltf")
    if not os.path.exists(gltf_path):
        print("Skip missing:", gltf_path)
        continue

    bpy.ops.import_scene.gltf(filepath=gltf_path)
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']
    total_tris = sum(len(m.data.polygons) for m in meshes)
    ratio = min(1.0, float(target_tris) / max(1, total_tris))
    print(f"[{name}] raw polys={total_tris} -> ratio={ratio:.4f}")

    for obj in meshes:
        if ratio < 0.98 and len(obj.data.polygons) > 500:
            bpy.context.view_layer.objects.active = obj
            mod = obj.modifiers.new(name="Decimate", type='DECIMATE')
            mod.decimate_type = 'COLLAPSE'
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            bpy.ops.object.modifier_apply(modifier=mod.name)

    out_glb = os.path.join(GLB_DIR, f"{name}.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format='GLB',
        export_image_format='JPEG',
        export_jpeg_quality=86,
        export_apply=True,
        export_yup=True
    )
    size_mb = os.path.getsize(out_glb) / (1024 * 1024)
    final_tris = sum(len(m.data.polygons) for m in meshes)
    print(f"  Exported {out_glb} ({final_tris} polys, {size_mb:.2f} MB)")

print("ALL GLBS EXPORTED CLEANLY.")
