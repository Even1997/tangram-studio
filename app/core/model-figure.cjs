const {Document,NodeIO}=require('@gltf-transform/core');
const {vec3,mat4,quat}=require('gl-matrix');
const {presets}=require('./modeling.cjs');
const {readFileSync}=require('node:fs');
const {gunzipSync}=require('node:zlib');

// CC0 surface and blend offsets, decimetres, Y up. See runtime/figure.md.
const base=JSON.parse(gunzipSync(readFileSync(require('node:path').join(__dirname,'../runtime/figure.json.gz'))));
const schema=presets.find(p=>p.source.startsWith('body = figure(')).params;
const tips=[8,15,11,18];
const mm=([x,y,z])=>[x*1000,-z*1000,y*1000];
// Swing the original bend plane towards the target. Clamp reach, never stretch a bone.
function solveLimb(matrices,rest,end,goal){
  const sub=(a,b)=>vec3.sub([],a,b),unit=v=>vec3.normalize([],v);
  const [a,b,c]=rest.slice(end-2,end+1);
  const first=sub(b,a),second=sub(c,b),delta=sub(goal,a);
  const l=vec3.length(first),r=vec3.length(second);
  const d=Math.min(l+r,Math.max(Math.abs(l-r)+1e-5,vec3.length(delta)));
  const dir=unit(vec3.length(delta)>1e-6?delta:sub(c,a)),axis=unit(sub(c,a));
  const swing=quat.rotationTo([],axis,dir);
  const pole=unit(vec3.scaleAndAdd([],first,axis,-vec3.dot(first,axis)));
  vec3.transformQuat(pole,pole,swing);
  const h=(l*l+d*d-r*r)/(2*d),along=vec3.scale([],dir,h);
  const elbow=vec3.scaleAndAdd(along,along,pole,Math.sqrt(Math.max(0,l*l-h*h)));
  const lower=vec3.scaleAndAdd([],vec3.negate([],elbow),dir,d);
  function rotate(from,to,pivot,offset){
    const turn=quat.rotationTo([],unit(vec3.transformQuat([],from,swing)),unit(to));
    const m=mat4.fromRotationTranslation([],quat.multiply(turn,turn,swing),offset);
    return mat4.translate(m,m,vec3.negate([],pivot));
  }
  matrices[end-2]=rotate(first,elbow,a,a);
  matrices[end]=matrices[end-1]=rotate(second,lower,b,vec3.add([],a,elbow));
}
function figure(values){
  if(values.length!==schema.length||schema.some(({min,max},i)=>!Number.isFinite(values[i])||values[i]<min||values[i]>max))
    throw Error('人物参数数量或范围无效，请检查体型与表情');
  const p=Object.fromEntries(schema.map(({key},i)=>[key,values[i]]));
  const points=base.points.map(v=>v.slice()),count=base.weights.length;
  const blends={...p,round:Math.max(0,p.contour),square:Math.max(0,-p.contour),full:Math.max(0,p.build),slim:Math.max(0,-p.build)};
  for(const key of ['eyeGap','noseWidth','noseDepth','lipWidth','jaw','jawWidth']){
    blends[key+(p[key]>0?1:0)]=Math.abs(p[key]);
  }
  for(const [key,list] of Object.entries(base.deltas))if(blends[key]){
    for(const [i,x,y,z] of list)vec3.scaleAndAdd(points[i],points[i],[x,y,z],blends[key]/100);
  }
  const rest=points.splice(count),height=points.map(v=>v[1]),floor=Math.min(...height);
  // Compress the lid gap smoothly instead of translating the whole eyelid into the socket.
  for(const v of points){
    const [x,y,z]=v;
    if(y<6||z<.94)continue;
    const [cx,cy]=rest.at(x>0?-2:-1);
    const blink=(x>0?p.blinkL:p.blinkR)/100;
    const strength=blink*Math.exp(-(((x-cx)/.152)**4+((y-cy+.02)/.102)**4));
    v[1]-=(y-cy+.02)*.92*strength;
  }
  const scale=p.stature/1000/(Math.max(...height)-floor);
  const angles={Head:[p.turn,'Y'],'Arm.L':[p.raiseL,'Z'],'Arm.R':[-p.raiseR,'Z'],'Elbow.L':[p.bendL,'Z'],'Elbow.R':[-p.bendR,'Z']};
  angles['Knee.L']=[p.kneeL,'X'];
  angles['Knee.R']=[p.kneeR,'X'];
  const matrices=[];
  for(const [i,[name,parent]] of base.bones.entries()){
    const m=parent<0?mat4.create():mat4.clone(matrices[parent]);
    if(angles[name]){
      const [degrees,axis]=angles[name];
      mat4.translate(m,m,rest[i]);
      mat4['rotate'+axis](m,m,degrees*Math.PI/180);
      mat4.translate(m,m,vec3.negate([],rest[i]));
    }
    matrices.push(m);
  }
  tips.forEach((end,i)=>{
    const [x,y,z]=['X','Y','Z'].map(axis=>p['ik'+i+axis]/1000/scale);
    if(x||y||z)solveLimb(matrices,rest,end,[x,z+floor,-y]);
  });
  const meters=([x,y,z])=>[x*scale,(y-floor)*scale,z*scale];
  const posed=(v,i)=>meters(vec3.transformMat4([],v,matrices[i]));
  const bones=base.bones.map(([name,parent],i)=>({name,parent,point:posed(rest[i],i)}));
  const weights=base.weights.slice();
  const coords=points.map((v,i)=>{
    const k=v[0]>0?10:17;
    const elbow=k-3;
    const dist=vec3.distance(rest[elbow],v);
    if(dist<1.1){
      const axis=vec3.normalize([],vec3.sub([],rest[elbow+1],rest[elbow-1]));
      const t=Math.min(1,Math.max(0,.5+vec3.dot(vec3.sub([],v,rest[elbow]),axis)/1.5));
      const w=t*t*(3-2*t);
      weights[i]=[[elbow-1,1-w],[elbow,w]];
    }
    const t=(rest[k][1]-v[1])/1.84+.5;
    if(t>0&&t<1){
      const w=t*t*(3-2*t);
      weights[i]=[[k-1,1-w],[k,w]];
    }
    const out=[0,0,0];
    let sum=0;
    for(const [bone,w] of weights[i]){
      vec3.scaleAndAdd(out,out,vec3.transformMat4([],v,matrices[bone]),w);
      sum+=w;
    }
    return meters(vec3.scale(out,out,1/sum));
  });
  const handles={limbs:tips.map(i=>mm(bones[i].point)),locks:[]};
  return {p,coords,bones,rest,posed,weights,points,meters,handles,scale,floor};
}
async function generate(values){
  const {coords,p,rest,posed,points,meters,handles,scale,floor,weights}=figure(values);
  const hair=1-p.tint/120;
  const palette=[
    ['skin',.82+p.warmth*.002,.474-p.warmth*.001,.347-p.warmth*.002],['lip',.58,.17,.153],['jacket',.026,.23,.22],['trim',.19,.085,.042],['trousers',.03,.055,.086],
    ['hair',.085*hair,.034*hair,.024*hair],['white',.93,.92,.87],['iris',.038,.13,.12],['pupil',.007,.005,.009],['silk',.17*hair,.065*hair,.035*hair],
    ['leather',.105,.046,.023],['sole',.043,.022,.019]
  ];
  const triangles=palette.map(()=>[]);
  base.faces.forEach(([a,b,c,d],i)=>triangles[base.colors[i]].push(a,b,c,a,c,d));
  const pieces=[{points:coords.slice(),triangles}];
  // Closed rings with shared pole vertices. Each lock follows the head joint.
  function oval(center,radii,material,bend=()=>[0,0,0],steps=12,horizontal=false){
    const start=coords.length,n=steps*2,indices=[];
    for(let i=0;i<=steps;i++){
      const t=i/steps,lat=Math.PI*t,offset=bend(t);
      for(let j=0;j<(i===0||i===steps?1:n);j++){
        const a=2*Math.PI*j/n,unit=[Math.cos(a)*Math.sin(lat),Math.cos(lat),Math.sin(a)*Math.sin(lat)];
        if(horizontal)[unit[0],unit[1]]=[-horizontal*unit[1],horizontal*unit[0]];
        coords.push(posed(center.map((c,k)=>c+unit[k]*radii[k]+offset[k]),4));
      }
    }
    const id=(i,j)=>i===0?start:i===steps?coords.length-1:start+1+n*(i-1)+j%n;
    for(let i=0;i<steps;i++)for(let j=0;j<n;j++){
      const a=id(i,j),b=id(i,j+1),c=id(i+1,j+1),d=id(i+1,j);
      if(i)indices.push(a-start,b-start,c-start);
      if(i<steps-1)indices.push(a-start,c-start,d-start);
    }
    const points=coords.splice(start);
    pieces.push({points,triangles:{[material]:indices}});
    return points.at(-1);
  }
  for(const s of [1,-1]){
    const [x,y,z]=rest.at(s===1?-2:-1);
    const blink=(s===1?p.blinkL:p.blinkR)/100;
    const depth=z-.041*blink;
    oval([x,y,depth],[.143,.139,.144],6);
    oval([x,y,depth+.131],[.059,.061,.015],7);
    oval([x,y,depth+.143],[.029,.033,.005],8);
    oval([x-.015,y+.025,depth+.146],[.009,.01,.004],6);
    oval([x,y+.17,z+.202],[.185,.021,.024],5,t=>[0,.054*Math.sin(t*Math.PI)-.033*t,.056-.125*t*t],18,s);
  }
  oval([0,6.63,.399],[.915,.874,1.032],5,t=>[0,0,-.74*t*t],32);
  const length=.77+p.length*.009;
  for(let i=-6;i<=6;i++){
    const a=i*.347,s=Math.sin(a),c=Math.cos(a);
    const [dx,dy,dz]=['X','Y','Z'].map(axis=>p['lock'+(i+6)+axis]/1000/scale);
    const tip=oval([0,7.46-length,.432],[.235,length,.248],i%4?5:9,t=>{
      const radius=.11+.79*Math.sin(Math.min(1,t*2.2)*Math.PI/2)+p.fringe*.005*t*t;
      const f=t*t*(3-2*t);
      return [s*radius+.039*Math.sin(t*9+i)+dx*f,-.045*Math.abs(s)+dz*f,-c*radius+.048*Math.sin(8*t+i)-dy*f];
    },12);
    handles.locks.push(mm(tip));
  }
  // Closed garment sections. Measure the posed template's body envelope before
  // adding ease so a broader waist also pushes the sash and pleats outwards.
  const n=96;
  function garment(rows,material){
    const vertices=[],ids=[];
    for(const [y,rx,rz,z,fold=0,clearance] of rows){
      for(let j=0;j<n;j++){
        const a=j*2*Math.PI/n,w=1+fold*Math.cos(12*a)+(clearance?.[j]||0);
        vertices.push(meters([rx*Math.cos(a)*w,y,z+rz*Math.sin(a)*w]));
      }
    }
    for(let i=0;i<rows.length;i++)for(let j=0;j<n;j++){
      const a=i*n+j,b=i*n+(j+1)%n,c=((i+1)%rows.length)*n+j,d=c-j+(j+1)%n;
      if(rows[i][0]<rows[(i+1)%rows.length][0])ids.push(a,b,d,a,d,c);
      else ids.push(a,b,c,c,b,d);
    }
    pieces.push({points:vertices,triangles:{[material]:ids}});
  }
  function envelope(y,z,ratio){
    let r=0;
    for(const [x,h,d] of points)if(Math.abs(h-y)<.19&&Math.abs(x)<2.3)r=Math.max(r,Math.hypot(x,(d-z)/ratio));
    return r+.034;
  }
  const neck=Math.max(.62,Math.min(.79,envelope(5.04,.14,1.02)));
  garment([[5.1,neck,neck,.14],[4.93,neck+.03,neck+.03,.14],[4.76,neck+.24,neck+.15,.14],[4.78,.51,.49,.14],[5.1,neck-.04,neck-.04,.14]],2);
  const waist=envelope(1.39,.56,.72),hip=Math.max(waist+.15,envelope(-.42,.17,.71));
  // Project the posed pelvis and thighs onto both neighbouring pleat rings.
  // Spread contact around the ring so an advancing knee lifts only that side.
  const body=coords.flatMap(([x,y,z],i)=>weights[i].some(([j,w])=>w>.3&&[6,7,8,13,14,15].includes(j))?[]:[[x/scale,y/scale+floor,z/scale]]);
  const skirt=[];
  for(let i=0;i<=12;i++){
    const t=i/12,y=1.52-3.79*t,z=.56-.37*Math.min(1,t*2);
    const rx=waist+(hip-waist)*Math.min(1,t*3)+(.53+p.flare/1000/scale)*t*t,rz=rx*.72;
    const fold=p.pleat*.001*t,clearance=Array(n).fill(0);
    for(const [x,h,d] of body){
      if(Math.abs(h-y)>.34)continue;
      const a=Math.atan2((d-z)/rz,x/rx),r=Math.hypot(x/rx,(d-z)/rz)+.11/rz;
      if(r<1-fold)continue;
      const at=Math.round(a*n/(2*Math.PI));
      for(let k=-10;k<=10;k++){
        const j=(at+k+n)%n;
        clearance[j]=Math.max(clearance[j],r-1+fold-.012*Math.max(0,Math.abs(k)-2)**2);
      }
    }
    skirt.push([y,rx,rz,z,fold,clearance]);
  }
  garment([...skirt,...skirt.slice().reverse().map(([y,x,r,z,f,c])=>[y,x-.055,r-.055,z,f,c])],2);
  garment([[1.64,waist+.055,waist*.72+.055,.56],[1.33,waist+.12,waist*.72+.12,.51],
    [1.33,waist+.04,waist*.72+.04,.51],[1.64,waist-.025,waist*.72-.025,.56]],3);
  for(const s of [1,-1]){
    const rows=[[-.112,.47,1.05,.92],[-.09,.525,1.14,.92],[.024,.535,1.14,.92],[.033,.513,1.12,.92],
      [.28,.51,1.1,.92],[.415,.48,1.04,.86],[.51,.41,.72,.57],[.79,.348,.47,.327],
      [1.14,.334,.43,.29],[1.19,.36,.46,.29],[1.3,.36,.46,.29],[1.3,.258,.33,.29],[.2,.1,.17,.29]];
    const vertices=[],triangles={10:[],11:[],3:[]};
    rows.forEach(([h,rx,rz,cz],i)=>{
      for(let k=0;k<32;k++){
        const a=k*Math.PI/16,offset=Math.cos(a),z=cz+rz*Math.sin(a);
        vertices.push(posed([s*(1.59+.085*z)+rx*offset,floor+h,z],s>0?11:18));
        const u=32*i+k,v=32*i+(k+1)%32,w=(u+32)%(32*rows.length),t=(v+32)%(32*rows.length);
        triangles[i<3?11:i===9?3:10].push(u,w,t,u,t,v);
      }
    });
    pieces.push({points:vertices,triangles});
  }
  const files=await Promise.all(pieces.map(async({points,triangles})=>{
    const doc=new Document(),buffer=doc.createBuffer(),mesh=doc.createMesh();
    const accessor=(type,array)=>doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    const pos=accessor('VEC3',Float32Array.from(points.flat()));
    for(const [i,ids] of Object.entries(triangles)){
      if(!ids.length)continue;
      const [name,r,g,b]=palette[i];
      const mat=doc.createMaterial(name).setBaseColorFactor([r,g,b,1]).setMetallicFactor(0).setRoughnessFactor([6,7,8].includes(+i)?.21:+i===5||+i===9?.56-p.gloss*.004:.63);
      mesh.addPrimitive(doc.createPrimitive().setAttribute('POSITION',pos).setIndices(accessor('SCALAR',Uint32Array.from(ids))).setMaterial(mat));
    }
    doc.createScene().addChild(doc.createNode('body').setMesh(mesh));
    return new NodeIO().writeBinary(doc);
  }));
  return {files,handles};
}
// Sculta bakes base PBR only. Restore the direction of the fibres on the final mesh.
async function dress(bytes){
  const {KHRMaterialsAnisotropy,KHRMaterialsSheen,KHRMaterialsIOR,KHRMaterialsTransmission,KHRMaterialsEmissiveStrength}=require('@gltf-transform/extensions');
  const io=new NodeIO().registerExtensions([KHRMaterialsAnisotropy,KHRMaterialsSheen,KHRMaterialsIOR,KHRMaterialsTransmission,KHRMaterialsEmissiveStrength]);
  const doc=await io.readBinary(bytes),root=doc.getRoot();
  const anisotropy=doc.createExtension(KHRMaterialsAnisotropy),sheen=doc.createExtension(KHRMaterialsSheen);
  for(const m of root.listMaterials()){
    const name=m.getName();
    if(['hair','silk'].includes(name))m.setExtension('KHR_materials_anisotropy',anisotropy.createAnisotropy().setAnisotropyStrength(.72));
    if(['skin','jacket','trousers'].includes(name)){
      const glow=name==='skin'?[.115,.044,.03]:[.09,.15,.16];
      m.setExtension('KHR_materials_sheen',sheen.createSheen().setSheenColorFactor(glow).setSheenRoughnessFactor(.62));
    }
  }
  for(const mesh of root.listMeshes())for(const p of mesh.listPrimitives()){
    if(!p.getMaterial()?.getExtension('KHR_materials_anisotropy'))continue;
    const normal=p.getAttribute('NORMAL');
    if(!normal)continue;
    const data=new Float32Array(normal.getCount()*4);
    for(let i=0;i<normal.getCount();i++){
      const n=normal.getElement(i,[]),down=Math.abs(n[1])>.995?[0,0,-1]:[0,-1,0];
      const t=vec3.scaleAndAdd([],down,n,-vec3.dot(n,down));
      data.set([...vec3.normalize(t,t),1],4*i);
    }
    p.setAttribute('TANGENT',doc.createAccessor().setType('VEC4').setArray(data).setBuffer(root.listBuffers()[0]));
  }
  return Buffer.from(await io.writeBinary(doc));
}
module.exports={generate,figure,schema,dress};
