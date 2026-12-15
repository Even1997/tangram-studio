const {NodeIO}=require('@gltf-transform/core');
const {vec3}=require('gl-matrix');
const {stages,transformOf}=require('./model-steps.cjs');
const {brushMesh,validateStroke,refinePatch}=require('./model-stroke.cjs');
const {KHRMaterialsTransmission,KHRMaterialsIOR,KHRMaterialsEmissiveStrength}=require('@gltf-transform/extensions');
const io=new NodeIO().registerExtensions([KHRMaterialsTransmission,KHRMaterialsIOR,KHRMaterialsEmissiveStrength]);
const {editFace,surfaceMesh}=require('./model-face.cjs');

// Weld across material boundaries for editing, then restore a primitive per material.
async function readMesh(bytes){
  const doc=await io.readBinary(bytes);
  const meshes=doc.getRoot().listMeshes();
  if(meshes.length!==1)throw Error('请选择单个网格进行编辑');
  const mesh=meshes[0],primitives=mesh.listPrimitives();
  const points=[],indices=[],groups=[];
  for(const [group,p] of primitives.entries()){
    const position=p.getAttribute('POSITION'),start=points.length;
    for(let i=0;i<position.getCount();i++)points.push(position.getElement(i,[]));
    const ids=p.getIndices().getArray();
    for(const id of ids)indices.push(start+id);
    for(let i=0;i<ids.length;i+=3)groups.push(group);
  }
  function write(pts,faces,materials){
    const batches=primitives.map(()=>({ids:new Map(),indices:[]}));
    faces.forEach((f,i)=>{
      const {ids,indices}=batches[materials[i]];
      for(const j of f){
        if(!ids.has(j))ids.set(j,ids.size);
        indices.push(ids.get(j));
      }
    });
    const buffer=doc.getRoot().listBuffers()[0];
    const accessor=(type,array)=>doc.createAccessor().setBuffer(buffer).setType(type).setArray(array);
    for(const [i,p] of primitives.entries()){
      const {ids,indices}=batches[i];
      if(!indices.length){mesh.removePrimitive(p);continue;}
      const pos=Float32Array.from([...ids.keys()].flatMap(j=>[pts[j][0]/1000,pts[j][2]/1000,-pts[j][1]/1000]));
      p.setAttribute('POSITION',accessor('VEC3',pos)).setIndices(accessor('SCALAR',Uint32Array.from(indices)));
      p.setAttribute('NORMAL',null).setAttribute('TEXCOORD_0',null);
    }
    return io.writeBinary(doc);
  }
  return {points,indices,groups,write};
}
async function face(bytes,options){
  const {points,indices,groups,write}=await readMesh(bytes);
  const source=surfaceMesh(points.length,i=>{
    const [x,y,z]=points[i];
    return [x*1000,-z*1000,y*1000];
  },indices);
  const labels=new Map(source.faces.map((f,i)=>[f,groups[i]]));
  const {pts,faces}=editFace(source,options);
  const next=new Set(faces),added=groups[source.faces.findIndex(f=>!next.has(f))]??0;
  return write(pts,faces,faces.map(f=>labels.get(f)??added));
}
async function brush(bytes,strokes){
  let {points,indices,groups,write}=await readMesh(bytes);
  let surface;
  for(const [brush,x,y,z,radius,strength,path,facing,delta,mirrorX,settings] of strokes){
    const {refine,pressure}=settings||{},trail=path??[];
    const options={brush,xyz:[x,y,z],radius,strength,trail,facing:facing??undefined,delta:delta??undefined,mirrorX:mirrorX??undefined,refine,pressure};
    validateStroke(options);
    if(refine){
      if(surface)points=surface.index.map(i=>{
        const [x,y,z]=surface.pts[i];return [x/1000,z/1000,-y/1000];
      });
      ({points,indices,groups}=refinePatch(points,indices,groups,options));
      surface=null;
    }
    surface??=brushMesh(points.length,i=>points[i],indices);
    const stroke=surface.begin(options);
    stroke.add(delta||options.xyz,pressure?.[0]);
    trail.forEach((p,i)=>stroke.add(p,pressure?.[i+1]));
    stroke.finish();
  }
  const {pts,index}=surface;
  const faces=groups.map((_,i)=>[index[indices[i*3]],index[indices[i*3+1]],index[indices[i*3+2]]]);
  return write(pts,faces,groups);
}
// Sculta drops UV streams on load. Only transfer across a verified, unchanged
// triangle index stream; an equal vertex count alone does not identify UV seams.
async function restoreUV(bytes,code,files,part){
  const input=new Map(files);
  const candidates=[...code.matchAll(/^\s*(\w+)\s*=\s*load\("([a-f0-9]{64}\.glb)"\)(.*)$/gm)]
    .filter(([,id,file])=>(!part||part===id)&&input.has(file));
  if(!candidates.length)return bytes;
  const doc=await io.readBinary(bytes),root=doc.getRoot();
  let changed=false;
  for(const [,id,file,tail] of candidates){
    const raw=Buffer.from(input.get(file),'base64');
    if(!raw.includes('TEXCOORD_0')&&!raw.includes('COLOR_0'))continue;
    const original=await io.readBinary(raw);
    const meshes=original.getRoot().listMeshes();
    if(meshes.length!==1)continue;
    const mesh=part?root.listMeshes()[0]:root.listNodes().find(n=>n.getName()===id)?.getMesh();
    if(!mesh||mesh.listParents().filter(n=>n.propertyType==='Node').length>1)continue;
    if(!/(?:uv|unwrap|mesh_edit|remesh|cut|union|intersect|sculpt|bevel|subsurf)\s*\(/.test(tail)&&copyUV(doc,meshes[0],mesh))changed=true;
    const [src]=meshes[0].listPrimitives(),color=src?.getAttribute('COLOR_0');
    if(!color||meshes[0].listPrimitives().length!==1||mesh.listPrimitives().length!==1||/\b(?:mirror|array|radial|mat|color)\s*\(/.test(tail))continue;
    const dst=mesh.listPrimitives()[0],a=src.getAttribute('POSITION'),b=dst.getAttribute('POSITION');
    if(!a||!b||a.getCount()>330000||!['VEC3','VEC4'].includes(color.getType())||color.getCount()!==a.getCount())continue;
    // Sculta splits vertices on sharp edges. Match in the transformed frame
    // (mm, Z up) before sampling colour from the original glTF (m, Y up).
    const matrix=transformOf(stages(tail),true);
    if(!matrix)continue;
    const nearest=require('./model-nearest.cjs')(Array.from({length:a.getCount()},(_,i)=>{
      const [x,y,z]=a.getElement(i,[]);
      const [u,v,w]=vec3.transformMat4([],[x*1000,-z*1000,y*1000],matrix);
      return [u/1000,w/1000,-v/1000];
    }));
    const rgba=new Float32Array(b.getCount()*3);
    for(let i=0;i<b.getCount();i++)rgba.set(color.getElement(nearest(b.getElement(i,[])),[]).slice(0,3),i*3);
    dst.setAttribute('COLOR_0',doc.createAccessor().setType('VEC3').setArray(rgba).setBuffer(root.listBuffers()[0]));
    dst.setMaterial(doc.createMaterial('画面色').setMetallicFactor(0).setRoughnessFactor(.8));
    changed=true;
  }
  return changed?Buffer.from(await io.writeBinary(doc)):bytes;
}
function copyUV(doc,source,mesh){
    const src=source.listPrimitives(),dst=mesh.listPrimitives(),root=doc.getRoot();
    if(src.length!==dst.length)return false;
    let changed=false;
    for(const [i,p] of dst.entries()){
      const uv=src[i].getAttribute('TEXCOORD_0'),idx=src[i].getIndices()?.getArray(),next=p.getIndices()?.getArray();
      if(!uv||p.getAttribute('TEXCOORD_0')||uv.getType()!=='VEC2'||uv.getCount()!==p.getAttribute('POSITION').getCount()||
        !idx||idx.length!==next?.length||idx.some((v,j)=>v!==next[j]))continue;
      const attr=doc.createAccessor().setType('VEC2').setArray(uv.getArray().slice()).setNormalized(uv.getNormalized()).setBuffer(root.listBuffers()[0]);
      p.setAttribute('TEXCOORD_0',attr);changed=true;
    }
    return changed;
}
module.exports={brush,face,restoreUV,copyUV};
