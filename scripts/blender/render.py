"""
Bisque photo renderer (Blender 5, Cycles). Renders our own procedural pots: product
photos, posters and the class photo. Called by scripts/render.ts:

    blender -b --factory-startup --python scripts/blender/render.py -- jobs.json

jobs.json is a list of jobs; each job imports GLBs (from scripts/build-models.ts), places
them, adds optional studio props (wheel head, shelf), frames a camera and writes a PNG
with a transparent background plus the pots' shadow. render.ts flattens it onto the
theme's plate colour, so every photo pads to the same colour.
"""

import json
import math
import sys

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector


def hex_rgb(value):
    value = value.lstrip("#")
    srgb = [int(value[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb) + (1.0,)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for device in prefs.devices:
            device.use = True
        scene.cycles.device = "GPU"
    except Exception:  # CPU fallback keeps the script portable
        scene.cycles.device = "CPU"
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.use_adaptive_sampling = True
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"

    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    return scene


def world(scene, colour, strength):
    w = bpy.data.worlds.new("Studio")
    w.use_nodes = True
    background = w.node_tree.nodes["Background"]
    background.inputs["Color"].default_value = hex_rgb(colour)
    background.inputs["Strength"].default_value = strength
    scene.world = w


def area_light(name, location, target, size, power, colour="#fff9f2"):
    data = bpy.data.lights.new(name, "AREA")
    data.shape = "RECTANGLE"
    data.size = size[0]
    data.size_y = size[1]
    data.energy = power
    data.color = hex_rgb(colour)[:3]
    light = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(light)
    light.location = location
    direction = Vector(target) - Vector(location)
    light.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return light


def studio_lights(centre, scale):
    s = max(scale, 0.12)
    k = s * 4
    c = Vector(centre)
    area_light("Key", tuple(c + Vector((-1.6 * k, -1.9 * k, 1.9 * k))), centre, (1.8 * k, 1.4 * k), 420 * k ** 2)
    area_light("Fill", tuple(c + Vector((2.4 * k, -1.4 * k, 0.9 * k))), centre, (2.2 * k, 2.2 * k), 90 * k ** 2, "#f3f1ee")
    area_light("Rim", tuple(c + Vector((1.2 * k, 2.2 * k, 1.5 * k))), centre, (1.2 * k, 0.5 * k), 260 * k ** 2, "#ffe9d2")


def floor(z=0.0):
    bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, z))
    plane = bpy.context.active_object
    plane.name = "Floor"
    plane.is_shadow_catcher = True
    return plane


def principled(name, colour, roughness, coat=0.0, coat_roughness=0.1):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    bsdf = material.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = hex_rgb(colour)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    return material


def wheel_head(radius=0.16, height=0.03):
    """A potter's wheel head: a cast-aluminium disc on a short splash pan."""
    bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=radius, depth=height, location=(0, 0, -height / 2))
    head = bpy.context.active_object
    head.name = "WheelHead"
    bevel = head.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.004
    bevel.segments = 4
    bpy.ops.object.shade_smooth()
    # Cast aluminium dulled by years of slip: rendered as a rough dielectric, which reads
    # better against the studio plate than a mirror-like metal would.
    head.data.materials.append(principled("Wheel head", "#8f8d88", 0.55))
    # Wet slip around the foot of the clay, where the hands have been.
    bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=radius * 0.55, depth=0.0006, location=(0, 0, 0.0003))
    slip = bpy.context.active_object
    slip.name = "Slip"
    slip.data.materials.append(principled("Slip", "#76614f", 0.25, 0.6, 0.05))
    return [head, slip]


def shelf(width=1.2, depth=0.22, thickness=0.028):
    """An oiled oak shelf the pots stand on (for the 'on your shelf' poster)."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -thickness / 2))
    board = bpy.context.active_object
    board.scale = (width, depth, thickness)
    bevel = board.modifiers.new("Bevel", "BEVEL")
    bevel.width = 0.003
    bevel.segments = 3
    board.data.materials.append(principled("Oak", "#b89470", 0.5))
    return [board]


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    imported = [obj for obj in bpy.data.objects if obj not in before]
    roots = [obj for obj in imported if obj.parent is None]
    for obj in imported:
        if obj.type == "MESH":
            bpy.context.view_layer.objects.active = obj
            obj.select_set(True)
            for polygon in obj.data.polygons:
                polygon.use_smooth = True
    return roots, imported


def override_material(objects, spec):
    material = principled("Override", spec["color"], spec.get("roughness", 0.6), spec.get("coat", 0.0), spec.get("coatRoughness", 0.1))
    if spec.get("emission"):
        bsdf = material.node_tree.nodes["Principled BSDF"]
        bsdf.inputs["Emission Color"].default_value = hex_rgb(spec["emission"])
        bsdf.inputs["Emission Strength"].default_value = spec.get("emissionStrength", 1.0)
    for obj in objects:
        if obj.type == "MESH":
            obj.data.materials.clear()
            obj.data.materials.append(material)


def frame_camera(scene, subjects, spec):
    """Aims a camera, then moves and shifts it until the subjects' silhouette fills
    `fill` of the frame (the larger of width and height) and sits at `centre`."""
    data = bpy.data.cameras.new("Camera")
    data.lens = spec.get("lens", 85)
    data.sensor_fit = "AUTO"
    data.clip_start = 0.005
    data.clip_end = 100
    camera = bpy.data.objects.new("Camera", data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    points = []
    for obj in subjects:
        step = max(1, len(obj.data.vertices) // 1500)
        vertices = obj.data.vertices
        points += [obj.matrix_world @ vertices[i].co for i in range(0, len(vertices), step)]
    low = Vector(map(min, *points)) if len(points) > 1 else points[0]
    high = Vector(map(max, *points)) if len(points) > 1 else points[0]
    target = (low + high) / 2
    elevation = math.radians(spec.get("elevation", 12))
    azimuth = math.radians(spec.get("azimuth", 0))
    direction = Vector((math.sin(azimuth) * math.cos(elevation), -math.cos(azimuth) * math.cos(elevation), math.sin(elevation)))
    distance = (high - low).length * 3
    fill = spec.get("fill", 0.74)
    centre_x, centre_y = spec.get("centreX", 0.5), spec.get("centreY", 0.53)
    width, height = scene.render.resolution_x, scene.render.resolution_y
    larger = max(width, height)
    for _ in range(6):
        camera.location = target + direction * distance
        camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
        bpy.context.view_layer.update()
        projected = [world_to_camera_view(scene, camera, point) for point in points]
        xs = [p.x for p in projected]
        ys = [p.y for p in projected]
        span = max(max(xs) - min(xs), max(ys) - min(ys))
        distance *= span / fill
        data.shift_x += ((min(xs) + max(xs)) / 2 - centre_x) * width / larger
        data.shift_y += ((min(ys) + max(ys)) / 2 - centre_y) * height / larger
    if spec.get("dof"):
        data.dof.use_dof = True
        data.dof.focus_distance = distance
        data.dof.aperture_fstop = spec["dof"]
    return target, max(high - low)


def run(job):
    scene = reset()
    scene.render.resolution_x = job["width"]
    scene.render.resolution_y = job["height"]
    scene.render.resolution_percentage = 100
    scene.cycles.samples = job.get("samples", 128)
    scene.view_settings.exposure = job.get("exposure", -1.4)
    world(scene, job.get("world", "#d9d2c6"), job.get("worldStrength", 0.3))
    props = []
    if "wheel" in job.get("props", []):
        props += wheel_head()
    if "shelf" in job.get("props", []):
        props += shelf(job.get("shelfWidth", 1.2))
    # The shadow catcher sits under the props (the wheel head, the shelf board), not through them.
    bpy.context.view_layer.update()
    floor(min([min((obj.matrix_world @ Vector(corner)).z for corner in obj.bound_box) for obj in props], default=0.0))

    subjects = []
    for spec in job["objects"]:
        roots, imported = import_glb(spec["glb"])
        holder = bpy.data.objects.new("Holder", None)
        scene.collection.objects.link(holder)
        for root in roots:
            root.parent = holder
        holder.location = Vector(spec.get("location", (0, 0, 0)))
        holder.rotation_euler = (0, 0, math.radians(spec.get("rotation", 0)))
        holder.scale = (spec.get("scale", 1),) * 3
        bpy.context.view_layer.update()
        if spec.get("material"):
            override_material(imported, spec["material"])
        subjects += [obj for obj in imported if obj.type == "MESH"]

    bpy.context.view_layer.update()
    framed = subjects + ([prop for prop in props if prop.type == "MESH"] if job.get("frameProps") else [])
    centre, scale = frame_camera(scene, framed, job.get("camera", {}))
    studio_lights(centre, scale)
    scene.render.filepath = job["out"]
    bpy.ops.render.render(write_still=True)
    print("RENDERED", job["out"], flush=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    with open(argv[0]) as handle:
        jobs = json.load(handle)
    for job in jobs:
        run(job)


main()
