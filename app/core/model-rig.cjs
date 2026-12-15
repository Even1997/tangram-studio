const {NodeIO,getBounds}=require('@gltf-transform/core');
const {KHRMaterialsTransmission,KHRMaterialsIOR,KHRMaterialsEmissiveStrength,KHRMaterialsSheen,KHRMaterialsAnisotropy}=require('@gltf-transform/extensions');
const {vec3,mat3,mat4}=require('gl-matrix');
const {characterOf}=require('./model-character.cjs');

// Bind a posed assembly in world space. Sculta shares meshes between mirrored instances.
async function rigModel(bytes,recipe){
  const type=characterOf(recipe)||(recipe.assets?.length?'import':'');
  if(!type)throw Error('带骨骼导出需要完整的人物模板');
  const io=new NodeIO().registerExtensions([KHRMaterialsTransmission,KHRMaterialsIOR,KHRMaterialsEmissiveStrength,KHRMaterialsSheen,KHRMaterialsAnisotropy]);
  const doc=await io.readBinary(bytes),root=doc.getRoot();
  const scene=root.listScenes()[0],buffer=root.listBuffers()[0];
  const nodes=root.listNodes().filter(n=>n.getMesh()),names=new Set(nodes.map(n=>n.getName().toLowerCase()));
  if(type==='figure'?!names.has('body'):type!=='import'&&!['face','handl','handr','legl','legr'].every(n=>names.has(n)))throw Error('缺少面部或四肢，无法绑定骨骼');
  const accessor=(type,data)=>doc.createAccessor().setType(type).setArray(data).setBuffer(buffer);
  const skin=doc.createSkin('Tangram'),joints=[],bind=[];
  function bone(name,parent,x,y,z=0){
    const point=[x/1000,y/1000,z/1000],joint=doc.createNode('Rig_'+name.replace('.','_'));
    joint.setTranslation(parent?vec3.sub([],point,parent.point):point);
    (parent?.joint||scene).addChild(joint);
    skin.addJoint(joint);
    bind.push(...mat4.fromTranslation([],vec3.negate([],point)));
    return {joint,point,index:joints.push(joint)-1};
  }
  const human=['figure','import'].includes(type)&&figureSkin(doc,scene,recipe,skin,accessor,type==='import');
  const elf=type==='florist',limbs={};
  let hips,spine,head,neck;
  if(human)joints.push(...human.joints);
  else{
    hips=bone('Hips',null,0,elf?36:34);
    skin.setSkeleton(hips.joint);
    spine=bone('Spine',hips,0,elf?52:47);neck=bone('Neck',spine,0,elf?86:69);
    head=bone('Head',neck,0,elf?128:100);
    const params=Object.fromEntries(recipe.params.map(p=>[p.key,p.value]));
    for(const s of [-1,1]){
      const side=s===1?'R':'L',a=(s===1?params.arm:25)*Math.PI/180;
      const arm=bone('UpperArm.'+side,spine,s*(elf?21:14),elf?65:61);
      const elbow=elf?bone('Forearm.'+side,arm,s*21,46,4):bone('Forearm.'+side,arm,s*(14+13*Math.sin(a)),61-13*Math.cos(a));
      const handNode=nodes.find(n=>n.getName().toLowerCase()==='hand'+side.toLowerCase());
      const pos=handNode.getMesh().listPrimitives()[0].getAttribute('POSITION');
      const center=vec3.lerp([],pos.getMin([]),pos.getMax([]),.5);
      vec3.transformMat4(center,center,handNode.getWorldMatrix());
      const hand=bone('Hand.'+side,elbow,...center.map(v=>v*1000));
      const leg=bone('Thigh.'+side,hips,s*(elf?12:10),elf?32:33);
      const shin=bone('Shin.'+side,leg,s*(elf?14:10),elf?15:19,elf?20:0);
      const foot=bone('Foot.'+side,shin,s*(elf?25:10),8,elf?-14:0);
      limbs[side]={arm,elbow,hand,leg,shin,foot};
    }
    skin.setInverseBindMatrices(accessor('MAT4',new Float32Array(bind)));
  }
  const original=root.listMeshes();
  for(const node of nodes){
    const id=node.getName(),group=node.getParentNode()?.getName();
    const side=limbs[id.slice(-1)],matrix=node.getWorldMatrix(),normalMatrix=mat3.normalFromMat4([],matrix);
    let joint=spine;
    if(human)joint={index:({collar:3,skirt:0,sash:0,bootL:11,bootR:18})[id]??4};
    else if(['头部','面部','发型','发饰'].includes(group)||/^face$/i.test(id))joint=head;
    else if(/^neck$/i.test(id))joint=neck;
    else if(/^(dress|trim|skirt|hem|apron)/i.test(id))joint=hips;
    else if(side&&group==='手臂')joint=/^hand/i.test(id)?side.hand:/^arm/i.test(id)||!elf&&/^sleeve/i.test(id)?side.arm:side.elbow;
    else if(side&&group==='双腿')joint=/^(shoe|foot|knot)/i.test(id)?side.foot:/^knee/i.test(id)?side.shin:side.leg;
    const mesh=doc.createMesh(id);
    for(const old of node.getMesh().listPrimitives()){
      const prim=old.clone(),position=old.getAttribute('POSITION'),normal=old.getAttribute('NORMAL');
      const count=position.getCount(),coords=new Float32Array(count*3),normals=new Float32Array(count*3);
      const indices=new Uint16Array(count*4),weights=new Float32Array(count*4),v=[];
      const morph=type==='figure'&&id==='body'?human.targets.map(()=>new Float32Array(count*3)):[];
      for(let i=0;i<count;i++){
        vec3.transformMat4(v,position.getElement(i,v),matrix);
        coords.set(v,3*i);indices[i*4]=joint.index;weights[i*4]=1;
        if(morph.length||type==='import'){
          const j=human.nearest(v),influences=human.weights[j],sum=influences.reduce((s,[,w])=>s+w,0);
          for(const [slot,[bone,w]] of influences.entries()){
            indices[i*4+slot]=bone;
            weights[i*4+slot]=w/sum;
          }
          for(const [k,{other}] of human.targets.entries())morph[k].set(vec3.sub([],other[j],human.coords[j]),i*3);
        }else if(side&&joint===side.leg&&!elf){
          const t=Math.max(0,Math.min(1,(.023-v[1])/.008));
          if(t===1)indices[i*4]=side.shin.index;
          else if(t>0){indices[i*4+1]=side.shin.index;weights[i*4]=1-t;weights[i*4+1]=t;}
        }
        if(normal){
          vec3.transformMat3(v,normal.getElement(i,v),normalMatrix);
          normals.set(vec3.normalize(v,v),i*3);
        }
      }
      prim.setAttribute('POSITION',accessor('VEC3',coords));
      if(normal)prim.setAttribute('NORMAL',accessor('VEC3',normals));
      prim.setAttribute('JOINTS_0',accessor('VEC4',indices)).setAttribute('WEIGHTS_0',accessor('VEC4',weights));
      if(morph.length){
        for(const [i,delta] of morph.entries())prim.addTarget(doc.createPrimitiveTarget(human.targets[i].name).setAttribute('POSITION',accessor('VEC3',delta)));
        mesh.setWeights(morph.map(()=>0));
      }else if(/^face$/i.test(id)){
        const delta=new Float32Array(coords.length);
        for(let i=0;i<count;i++)delta[3*i]=coords[3*i]*.08;
        prim.addTarget(doc.createPrimitiveTarget('FaceWidth').setAttribute('POSITION',accessor('VEC3',delta)));
        mesh.setWeights([0]);
      }
      mesh.addPrimitive(prim);
    }
    node.setMatrix(mat4.create()).setMesh(mesh).setSkin(skin);
    scene.addChild(node);
  }
  for(const mesh of original){
    for(const p of mesh.listPrimitives())p.dispose();
    mesh.dispose();
  }
  for(const node of root.listNodes())if(!node.getMesh()&&!joints.includes(node)&&!node.listChildren().length)node.dispose();
  for(const a of root.listAccessors())if(a.listParents().length===1)a.dispose();
  return Buffer.from(await io.writeBinary(doc));
}
// Transfer the reference weights in world space; welded material seams get identical weights.
function figureSkin(doc,scene,recipe,skin,accessor,imported){
  const {figure,schema}=require('./model-figure.cjs');
  const params=new Map(imported?[]:recipe.params.map(p=>[p.key,p.value]));
  const values=schema.map(p=>params.get(p.key)??p.value);
  const {coords,bones,weights}=figure(values);
  if(imported){
    const {min,max}=getBounds(scene),span=vec3.sub([],max,min);
    const ratio=span[0]/span[1];
    if(!span.every(x=>x>0)||ratio<.43||ratio>.84||span[2]>.41*span[1])throw Error('自动绑定需要正面朝前、双臂斜伸的直立 A 姿人形');
    const lo=coords[0].slice(),hi=lo.slice();
    for(const p of coords){vec3.min(lo,lo,p);vec3.max(hi,hi,p);}
    const fit=v=>v.forEach((x,k)=>{v[k]=min[k]+(x-lo[k])*span[k]/(hi[k]-lo[k]);});
    coords.forEach(fit);
    bones.forEach(b=>fit(b.point));
  }
  const bind=[],joints=[];
  for(const {name,parent,point} of bones){
    const joint=doc.createNode('Rig_'+name.replace('.','_'));
    joint.setTranslation(parent<0?point:vec3.sub([],point,bones[parent].point));
    (joints[parent]||scene).addChild(joint);
    joints.push(joint);
    skin.addJoint(joint);
    bind.push(...mat4.fromTranslation([],vec3.negate([],point)));
  }
  skin.setSkeleton(joints[0]).setInverseBindMatrices(accessor('MAT4',new Float32Array(bind)));
  const nearest=require('./model-nearest.cjs')(coords);
  const targets=imported?[]:['blinkL','blinkR','mouth','smile'].map(key=>{
    const slot=schema.findIndex(p=>p.key===key);
    const max=schema[slot].max;
    const {coords:other}=figure(values.map((x,i)=>i===slot?(x===max?0:max):x));
    return {name:values[slot]===max?'reset_'+key:key,other};
  });
  return {joints,nearest,targets,coords,weights};
}
module.exports={rigModel};
