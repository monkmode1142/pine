"""Build nocturne-desk EEVEE Next Blender shot files from captured edit/ frames.

Usage:
    blender --background --python .agents/skills/pr-reel/templates/build_shots.py -- \
        --film-dir reel/<slug> \
        --model .scratch/reel-assets/macbook_pro_16_silver.glb \
        --shots reel/<slug>/shots.json
"""

import argparse
import json
import math
import os
import sys
import bpy
from mathutils import Vector

TARGET_WIDTH_M = 0.3557

DEFAULT_CAMERAS = [
    {
        "lens": 58.0,
        "fstop": 2.8,
        "aim_start": [0.04, -0.22],
        "aim_end": [0.06, -0.24],
        "dist_start": 0.45,
        "dist_end": 0.43,
        "yaw_start": -11.0,
        "yaw_end": -7.5,
        "pitch_start": 3.0,
        "pitch_end": 2.4,
    },
    {
        "lens": 66.0,
        "fstop": 3.4,
        "aim_start": [0.06, -0.28],
        "aim_end": [0.08, -0.26],
        "dist_start": 0.42,
        "dist_end": 0.44,
        "yaw_start": 7.5,
        "yaw_end": 10.5,
        "pitch_start": 2.2,
        "pitch_end": 2.8,
    },
]


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--film-dir", required=True)
    p.add_argument("--model", required=True)
    p.add_argument("--shots", default="")
    p.add_argument("--width", type=int, default=1280)
    p.add_argument("--height", type=int, default=720)
    p.add_argument("--fps", type=int, default=30)
    p.add_argument("--samples", type=int, default=32)
    return p.parse_args(argv)


def load_shots(args):
    if args.shots and os.path.exists(args.shots):
        with open(args.shots, "r", encoding="utf-8") as f:
            return json.load(f)
    cuts_path = os.path.join(args.film_dir, "cuts.json")
    with open(cuts_path, "r", encoding="utf-8") as f:
        cuts = json.load(f)
    specs = []
    for i, shot in enumerate(cuts["shots"]):
        cam = DEFAULT_CAMERAS[i % len(DEFAULT_CAMERAS)]
        specs.append({**cam, "name": shot["name"], "frames": int(shot["frames"])})
    return specs


def create_nocturne_set():
    bpy.ops.mesh.primitive_plane_add(size=4.4, location=(0.0, 0.0, 0.0))
    desk = bpy.context.active_object
    desk.name = "SlateDesk"

    desk_mat = bpy.data.materials.new("SatinSlateDesk")
    nt = desk_mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.018, 0.021, 0.027, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.06
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.58
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.22
        bsdf.inputs["Coat Roughness"].default_value = 0.16

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    noise_fine = nt.nodes.new("ShaderNodeTexNoise")
    noise_fine.inputs["Scale"].default_value = 55.0
    noise_fine.inputs["Detail"].default_value = 8.0
    noise_fine.inputs["Roughness"].default_value = 0.65

    ramp = nt.nodes.new("ShaderNodeMapRange")
    ramp.inputs["From Min"].default_value = 0.25
    ramp.inputs["From Max"].default_value = 0.75
    ramp.inputs["To Min"].default_value = 0.16
    ramp.inputs["To Max"].default_value = 0.30

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.07
    bump.inputs["Distance"].default_value = 0.0004

    nt.links.new(tex_coord.outputs["Object"], noise_fine.inputs["Vector"])
    nt.links.new(noise_fine.outputs["Fac"], ramp.inputs["Value"])
    nt.links.new(ramp.outputs["Result"], bsdf.inputs["Roughness"])
    nt.links.new(noise_fine.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    desk.data.materials.append(desk_mat)

    bpy.ops.mesh.primitive_plane_add(size=4.4, location=(0.0, 0.56, 1.0), rotation=(math.radians(90.0), 0.0, 0.0))
    wall = bpy.context.active_object
    wall.name = "BackdropWall"
    wall_mat = bpy.data.materials.new("MidnightPlaster")
    wbsdf = wall_mat.node_tree.nodes.get("Principled BSDF")
    wbsdf.inputs["Base Color"].default_value = (0.012, 0.016, 0.026, 1.0)
    wbsdf.inputs["Roughness"].default_value = 0.85
    if "Specular IOR Level" in wbsdf.inputs:
        wbsdf.inputs["Specular IOR Level"].default_value = 0.15
    wall.data.materials.append(wall_mat)

    slat_mat = bpy.data.materials.new("DarkWalnutSlat")
    sbsdf = slat_mat.node_tree.nodes.get("Principled BSDF")
    sbsdf.inputs["Base Color"].default_value = (0.055, 0.032, 0.020, 1.0)
    sbsdf.inputs["Roughness"].default_value = 0.42
    if "Specular IOR Level" in sbsdf.inputs:
        sbsdf.inputs["Specular IOR Level"].default_value = 0.42
    if "Coat Weight" in sbsdf.inputs:
        sbsdf.inputs["Coat Weight"].default_value = 0.12
        sbsdf.inputs["Coat Roughness"].default_value = 0.30

    for i in range(-18, 19):
        x = i * 0.046
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(x, 0.532, 0.65))
        slat = bpy.context.active_object
        slat.name = f"WallSlat_{i + 18:02d}"
        slat.scale = (0.015, 0.016, 0.72)
        slat.data.materials.append(slat_mat)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.24, 0.548, 0.27))
    cove = bpy.context.active_object
    cove.name = "WarmCoveLightBar"
    cove.scale = (0.012, 0.004, 0.42)
    cove_mat = bpy.data.materials.new("WarmCoveEmissive")
    cnt = cove_mat.node_tree
    cnt.nodes.clear()
    cout = cnt.nodes.new("ShaderNodeOutputMaterial")
    cemit = cnt.nodes.new("ShaderNodeEmission")
    cemit.inputs["Color"].default_value = (1.0, 0.56, 0.22, 1.0)
    cemit.inputs["Strength"].default_value = 7.5
    cnt.links.new(cemit.outputs["Emission"], cout.inputs["Surface"])
    cove.data.materials.append(cove_mat)


def add_area_light(name, location, target, energy, color, size_x, size_y=None, spread_deg=85.0):
    ld = bpy.data.lights.new(name=name, type="AREA")
    ld.energy = energy
    ld.color = color
    if size_y is not None:
        ld.shape = "RECTANGLE"
        ld.size = size_x
        ld.size_y = size_y
    else:
        ld.shape = "SQUARE"
        ld.size = size_x
    ld.spread = math.radians(spread_deg)
    ld.use_shadow = True
    if hasattr(ld, "use_shadow_jitter"):
        ld.use_shadow_jitter = True
        ld.shadow_maximum_resolution = 0.0005
        ld.shadow_jitter_overblur = 8.0

    obj = bpy.data.objects.new(name=name, object_data=ld)
    bpy.context.collection.objects.link(obj)
    obj.location = Vector(location)
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return obj


def setup_compositor(scene):
    if not hasattr(scene, "compositing_node_group"):
        return
    ng = bpy.data.node_groups.new("NocturneComp", "CompositorNodeTree")
    scene.compositing_node_group = ng
    ng.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")

    rl = ng.nodes.new("CompositorNodeRLayers")

    glare = ng.nodes.new("CompositorNodeGlare")
    glare.inputs["Type"].default_value = "Bloom"
    glare.inputs["Quality"].default_value = "High"
    glare.inputs["Threshold"].default_value = 0.85
    glare.inputs["Strength"].default_value = 0.14
    glare.inputs["Size"].default_value = 0.65

    lens = ng.nodes.new("CompositorNodeLensdist")
    lens.inputs["Distortion"].default_value = -0.003
    lens.inputs["Dispersion"].default_value = 0.0012
    lens.inputs["Fit"].default_value = True

    mask = ng.nodes.new("CompositorNodeEllipseMask")
    mask.inputs["Size"].default_value = (0.86, 0.82)
    mask.inputs["Value"].default_value = 1.0

    blur = ng.nodes.new("CompositorNodeBlur")
    blur.inputs["Size"].default_value = (360.0, 260.0)

    lift = ng.nodes.new("ShaderNodeMix")
    lift.data_type = "RGBA"
    lift.inputs[6].default_value = (0.66, 0.68, 0.74, 1.0)
    lift.inputs[7].default_value = (1.0, 1.0, 1.0, 1.0)

    vig_mul = ng.nodes.new("ShaderNodeMix")
    vig_mul.data_type = "RGBA"
    vig_mul.blend_type = "MULTIPLY"
    vig_mul.inputs["Factor"].default_value = 1.0

    out = ng.nodes.new("NodeGroupOutput")

    ng.links.new(rl.outputs["Image"], glare.inputs["Image"])
    ng.links.new(glare.outputs["Image"], lens.inputs["Image"])
    ng.links.new(mask.outputs["Mask"], blur.inputs["Image"])
    ng.links.new(blur.outputs["Image"], lift.inputs["Factor"])
    ng.links.new(lens.outputs["Image"], vig_mul.inputs[6])
    ng.links.new(lift.outputs[2], vig_mul.inputs[7])
    ng.links.new(vig_mul.outputs[2], out.inputs["Image"])


def build_shot(spec, args):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items else "BLENDER_EEVEE"
    scene.render.resolution_x = args.width
    scene.render.resolution_y = args.height
    scene.render.resolution_percentage = 100
    scene.render.fps = args.fps
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.frame_start = 1
    scene.frame_end = spec["frames"]

    e = scene.eevee
    e.taa_render_samples = args.samples
    if hasattr(e, "use_raytracing"):
        e.use_raytracing = True
        e.ray_tracing_method = "SCREEN"
        rt = e.ray_tracing_options
        rt.resolution_scale = "1"
        rt.screen_trace_quality = 0.75
        rt.trace_max_roughness = 0.70
        rt.use_denoise = True
        rt.denoise_spatial = True
        rt.denoise_temporal = True
        rt.denoise_bilateral = True
    if hasattr(e, "use_fast_gi"):
        e.use_fast_gi = True
        e.fast_gi_method = "GLOBAL_ILLUMINATION"
        e.fast_gi_resolution = "1"
        e.fast_gi_quality = 0.55
        e.fast_gi_ray_count = 4
        e.fast_gi_step_count = 12
    if hasattr(e, "use_shadows"):
        e.use_shadows = True
        e.shadow_pool_size = "1024"
        e.shadow_ray_count = 3
        e.shadow_step_count = 12
        e.shadow_resolution_scale = 1.0
    if hasattr(e, "use_bokeh_jittered"):
        e.use_bokeh_jittered = True
        e.bokeh_max_size = 64.0
        e.bokeh_overblur = 6.0
    if hasattr(e, "use_overscan"):
        e.use_overscan = True
        e.overscan_size = 8.0

    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.15

    world = bpy.data.worlds.new("NocturneWorld")
    scene.world = world
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.012, 0.018, 0.032, 1.0)
        bg.inputs["Strength"].default_value = 0.35

    create_nocturne_set()
    setup_compositor(scene)

    add_area_light("OverheadKeyStrip", (-0.14, -0.34, 0.86), (0.0, 0.0, 0.12), 20.0, (0.90, 0.95, 1.0), 1.05, 0.24, spread_deg=65.0)
    add_area_light("WarmAmberRim", (0.68, 0.22, 0.40), (0.04, 0.16, 0.14), 68.0, (1.0, 0.60, 0.28), 0.42, 0.78, spread_deg=58.0)
    add_area_light("CoolSkylightFill", (-0.78, -0.24, 0.52), (0.0, 0.05, 0.12), 14.0, (0.46, 0.70, 1.0), 0.85, 0.60, spread_deg=78.0)
    add_area_light("WarmWallGrazing", (0.32, 0.18, 0.32), (0.14, 0.54, 0.22), 34.0, (1.0, 0.55, 0.24), 0.28, 0.44, spread_deg=52.0)

    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(args.model))
    imported = [o for o in bpy.data.objects if o not in before]
    roots = [o for o in imported if o.parent is None]
    rig = bpy.data.objects.new("DeviceRig", None)
    bpy.context.collection.objects.link(rig)
    for r in roots:
        r.parent = rig

    bpy.context.view_layer.update()
    meshes = [o for o in imported if o.type == "MESH"]

    def world_bounds(objs):
        pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
        mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
        mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        return mn, mx

    mn, mx = world_bounds(meshes)
    scale = TARGET_WIDTH_M / max(mx.x - mn.x, 1e-6)
    rig.scale = (scale, scale, scale)
    bpy.context.view_layer.update()
    mn, mx = world_bounds(meshes)
    rig.location = Vector((-0.5 * (mn.x + mx.x), -0.5 * (mn.y + mx.y), -mn.z))
    bpy.context.view_layer.update()

    scr = next((o for o in meshes if "screen" in o.name.lower()), None)
    if scr is None:
        raise RuntimeError(f"No screen mesh found in {args.model}. Meshes: {[m.name for m in meshes]}")

    spts = [scr.matrix_world @ Vector(c) for c in scr.bound_box]
    smin = Vector((min(p.x for p in spts), min(p.y for p in spts), min(p.z for p in spts)))
    smax = Vector((max(p.x for p in spts), max(p.y for p in spts), max(p.z for p in spts)))
    sc = (smin + smax) * 0.5
    sn = (scr.matrix_world.to_3x3() @ scr.data.polygons[0].normal).normalized()
    if sn.y > 0:
        sn = -sn
    sr = Vector((1.0, 0.0, 0.0))
    su = sn.cross(sr).normalized()
    if su.z < 0:
        su = -su
    sw = smax.x - smin.x
    sh = math.sqrt((smax.y - smin.y) ** 2 + (smax.z - smin.z) ** 2)

    add_area_light("ScreenSpill", sc + sn * 0.025, sc + sn * 0.18 - Vector((0.0, 0.0, 0.15)), 0.85, (0.48, 0.72, 1.0), sw * 0.88, sh * 0.75, spread_deg=110.0)

    first_frame = os.path.abspath(os.path.join(args.film_dir, "shots", spec["name"], "edit", "0001.png"))
    img = bpy.data.images.load(first_frame)
    img.source = "SEQUENCE"
    img.colorspace_settings.name = "sRGB"

    mat = bpy.data.materials.new(f"Screen_{spec['name']}")
    nt = mat.node_tree
    nt.nodes.clear()
    out_node = nt.nodes.new("ShaderNodeOutputMaterial")

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.0, 0.0, 0.0, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.045
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.09
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.14
        bsdf.inputs["Coat Roughness"].default_value = 0.035
    bsdf.inputs["Emission Strength"].default_value = 1.24

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = "EXTEND"
    tex.image_user.frame_duration = spec["frames"]
    tex.image_user.frame_start = 1
    tex.image_user.frame_offset = 0
    tex.image_user.use_auto_refresh = True

    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Location"].default_value = (0.0, 1.0, 0.0)
    mapping.inputs["Scale"].default_value = (1.0, -1.0, 1.0)
    uv = nt.nodes.new("ShaderNodeTexCoord")

    nt.links.new(uv.outputs["UV"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

    scr.data.materials.clear()
    scr.data.materials.append(mat)

    cam_data = bpy.data.cameras.new("Camera")
    cam_data.lens = spec["lens"]
    cam_data.clip_start = 0.01
    cam_data.clip_end = 50.0
    cam_data.dof.use_dof = True
    cam_data.dof.aperture_fstop = spec["fstop"]
    cam_data.dof.aperture_blades = 7
    cam_data.dof.aperture_ratio = 1.15
    cam = bpy.data.objects.new("Camera", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    aim = bpy.data.objects.new("CameraAim", None)
    bpy.context.collection.objects.link(aim)
    cam_data.dof.focus_object = aim
    track = cam.constraints.new(type="TRACK_TO")
    track.target = aim
    track.track_axis = "TRACK_NEGATIVE_Z"
    track.up_axis = "UP_Y"

    def screen_pt(u, v):
        return sc + sr * (u * sw) + su * (v * sh)

    def cam_loc(target, dist, yaw_deg, pitch_deg):
        y = math.radians(yaw_deg)
        p = math.radians(pitch_deg)
        direction = (
            sn * (math.cos(y) * math.cos(p))
            + sr * (math.sin(y) * math.cos(p))
            + su * math.sin(p)
        ).normalized()
        return target + direction * dist

    t0 = screen_pt(*spec["aim_start"])
    t1 = screen_pt(*spec["aim_end"])
    c0 = cam_loc(t0, spec["dist_start"], spec["yaw_start"], spec["pitch_start"])
    c1 = cam_loc(t1, spec["dist_end"], spec["yaw_end"], spec["pitch_end"])

    aim.location = t0
    aim.keyframe_insert("location", frame=1)
    aim.location = t1
    aim.keyframe_insert("location", frame=spec["frames"])

    cam.location = c0
    cam.keyframe_insert("location", frame=1)
    cam.location = c1
    cam.keyframe_insert("location", frame=spec["frames"])

    for obj in (aim, cam):
        if obj.animation_data and obj.animation_data.action:
            fcurves = getattr(obj.animation_data.action, "fcurves", None)
            if fcurves is not None:
                for fc in fcurves:
                    for kp in fc.keyframe_points:
                        kp.interpolation = "LINEAR"

    shot_dir = os.path.abspath(os.path.join(args.film_dir, "shots", spec["name"]))
    os.makedirs(shot_dir, exist_ok=True)
    blend_path = os.path.join(shot_dir, "shot.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    print(f"built {spec['name']} -> {blend_path}")


if __name__ == "__main__":
    cli = parse_args()
    for shot_spec in load_shots(cli):
        build_shot(shot_spec, cli)
