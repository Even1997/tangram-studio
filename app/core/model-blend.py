"""Offline export of a normalized local GLB. Only fixed filenames in the job directory."""
import os
import bpy
import bmesh

bpy.ops.wm.read_factory_settings(use_empty=True)
assert "FINISHED" in bpy.ops.import_scene.gltf(filepath=os.path.abspath("mesh.glb"))
target = int(os.environ["TANGRAM_QUAD_FACES"])
if target:
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    assert len(meshes) == 1, "single mesh required"
    obj = meshes[0]
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.0000001)
    assert all(e.is_manifold for e in bm.edges), "closed surface required"
    bm.to_mesh(obj.data)
    bm.free()
    assert "FINISHED" in bpy.ops.object.quadriflow_remesh(
        target_faces=target, use_mesh_symmetry=False, smooth_normals=True, preserve_attributes=True)
    faces = obj.data.polygons
    assert len(faces) > 0 and all(len(f.vertices) == 4 for f in faces), "remesh failed"
    # Thin folds can overlap after QuadriFlow projects its vertices back onto the scan.
    # Relax only intersecting patches; keep the silhouette elsewhere.
    from mathutils.bvhtree import BVHTree
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    for _ in range(12):
        tris = [tuple(loop.vert.index for loop in tri) for tri in bm.calc_loop_triangles()]
        tree = BVHTree.FromPolygons([v.co for v in bm.verts], tris, all_triangles=True)
        hits = {i for i,j in tree.overlap(tree) if i != j and not set(tris[i]).intersection(tris[j])}
        if not hits:
            break
        bm.verts.ensure_lookup_table()
        patch = {v for i in hits for k in tris[i] for f in bm.verts[k].link_faces for v in f.verts}
        bmesh.ops.smooth_vert(bm, verts=list(patch), factor=.42, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bm.to_mesh(obj.data)
    bm.free()
    if os.environ["TANGRAM_QUAD_GLB"] == "1":
        assert "FINISHED" in bpy.ops.export_scene.gltf(filepath=os.path.abspath("result.glb"), export_format="GLB")
if os.environ["TANGRAM_QUAD_GLB"] == "0":
    if os.environ["TANGRAM_FIGURE"] == "1":
        skin = bpy.data.materials.get("skin")
        if skin and skin.use_nodes:
            for node in skin.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED" and "Subsurface Weight" in node.inputs:
                    node.inputs["Subsurface Weight"].default_value = .16
                    node.inputs["Subsurface Scale"].default_value = .0015
    assert "FINISHED" in bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath("mesh.blend"))
