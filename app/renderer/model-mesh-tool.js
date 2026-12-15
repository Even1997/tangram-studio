import * as THREE from 'three';
import {surfaceMesh,meshBounds,faceNeighbors,planarFace,editFace} from '../core/model-face.cjs';

const vector=([x,y,z])=>new THREE.Vector3(x,z,-y).multiplyScalar(.001);
const coords=v=>[v.x,-v.z,v.y].map(n=>Number(n.toFixed(6)));
const rounded=n=>Number(n.toFixed(2));

// Picking and preview use the original mesh until the user commits one edit.
export function meshTool(canvas,world,camera,draw,root,part,op,events){
  const original=part.geometry,position=original.attributes.position;
  const matrix=root.matrixWorld.clone().invert().multiply(part.matrixWorld),inverse=matrix.clone().invert();
  const temp=new THREE.Vector3();
  const mesh=surfaceMesh(position.count,i=>coords(temp.fromBufferAttribute(position,i).applyMatrix4(matrix).multiplyScalar(1000)),original.index.array);
  const bounds=meshBounds(mesh.pts),adjacent=op!=='vertex'&&faceNeighbors(mesh);
  const layer=new THREE.Group(),ray=new THREE.Raycaster();
  layer.position.copy(root.position);world.add(layer);
  const color=0x42c5ff;
  const shade=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({
    color,transparent:true,opacity:.48,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2
  }));
  const dots=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({color,size:9,sizeAttenuation:false,depthTest:false}));
  const edge=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color,depthTest:false}));
  layer.add(shade,dots,edge);
  for(const item of layer.children){item.renderOrder=10;item.visible=false;}
  const wire=op==='edge'?new THREE.LineSegments(new THREE.EdgesGeometry(original,.1),new THREE.LineBasicMaterial({color,transparent:true,opacity:.48,depthWrite:false})):
    op==='vertex'&&new THREE.Mesh(original,new THREE.MeshBasicMaterial({wireframe:true,color,transparent:true,opacity:.24,depthWrite:false}));
  if(wire){wire.applyMatrix4(matrix);layer.add(wire);}
  let chosen,drag,preview,hover,frame;
  function clear(){
    part.geometry=original;
    if(wire)wire.visible=true;
    preview?.dispose();preview=null;
    dots.visible=edge.visible=shade.visible=false;
    draw();
  }
  function mark(item,points){
    item.geometry.dispose();
    item.geometry=new THREE.BufferGeometry().setFromPoints(points.map(vector));
    item.visible=true;
  }
  function paint(pts,faces){
    const geometry=new THREE.BufferGeometry();
    const data=new Float32Array(faces.length*9);
    let i=0;
    for(const f of faces)for(const j of f){
      const [x,y,z]=pts[j];
      data[i++]=x*.001;data[i++]=z*.001;data[i++]=-y*.001;
    }
    geometry.setAttribute('position',new THREE.BufferAttribute(data,3));
    return geometry;
  }
  function show(params){
    clear();
    if(!chosen)return {};
    const {target,region}=chosen;
    const step={...target,...params,bounds};
    let result,error;
    if(op==='face'?step.depth||step.inset:step.bevel!==undefined||step.delta.some(Boolean)){
      try{
        result=editFace(mesh,step,region);
        preview=paint(result.pts,result.faces).applyMatrix4(inverse);
        if(original.groups.length){
          const labels=new Map();
          for(const g of original.groups)for(let i=g.start/3;i<(g.start+g.count)/3;i++)labels.set(mesh.faces[i],g.materialIndex);
          const kept=new Set(result.faces),added=labels.get(mesh.faces.find(f=>!kept.has(f)))??0;
          result.faces.forEach((f,i)=>{
            const label=labels.get(f)??added,last=preview.groups.at(-1);
            if(last?.materialIndex===label)last.count+=3;else preview.addGroup(i*3,3,label);
          });
        }
        preview.computeVertexNormals();
        if(wire)wire.visible=false;
        part.geometry=preview;
      }catch(e){error=e.message;}
    }
    highlight(chosen,result,false);
    return {step:result&&step,error,thickness:result?.thickness};
  }
  function highlight({target,region},result,hovering){
    const cap=result?.cap||(region&&[...region.selected]);
    shade.material.opacity=hovering ? .28 : .48;
    shade.material.color.setHex(hovering?0x42c5ff:0x138df5);
    for(const item of [edge,dots])item.material.color.setHex(hovering?0x91dfff:color);
    if(cap){
      shade.geometry.dispose();
      shade.geometry=paint(result?.pts||mesh.pts,cap);
      shade.visible=true;
      if(region)mark(edge,region.loops.flatMap(loop=>loop.flatMap((id,j)=>[mesh.pts[id],mesh.pts[loop[(j+1)%loop.length]]])));
    }else{
      const points=result?result.ids.map(i=>result.pts[i]):[target.xyz,target.end,...(target.extra||[]).flat()].filter(Boolean);
      mark(dots,points);
      if(op==='edge')mark(edge,points);
    }
    draw();
  }
  const pointer=e=>{
    const r=canvas.getBoundingClientRect();
    const xy=new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2);
    ray.setFromCamera(xy,camera);
  };
  function select(hit){
    const xyz=coords(hit.point.clone().sub(root.position).multiplyScalar(1000));
    const face=mesh.faces[hit.faceIndex],p=vector(xyz);
    if(op==='vertex'){
      const nearest=face.map(i=>mesh.pts[i]).sort((a,b)=>vector(a).distanceToSquared(p)-vector(b).distanceToSquared(p))[0];
      return {target:{op,xyz:nearest},info:nearest.map(rounded).join(', ')+' mm'};
    }
    let region=hover?.plane;
    if(!region?.selected.has(face)){
      const normal=coords(hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix)));
      region=planarFace(mesh,xyz,normal,face,adjacent);
    }
    if(op==='face'){
      const holes=region.loops.length-1;
      return {target:{op,xyz,normal:region.n.map(v=>Number(v.toFixed(6)))},region,info:rounded(region.area)+' mm²'+(holes?' · '+holes+' 孔':'')};
    }
    let best;
    for(const loop of region.loops)for(let i=0;i<loop.length;i++){
      const a=mesh.pts[loop[i]],b=mesh.pts[loop[(i+1)%loop.length]],line=new THREE.Line3(vector(a),vector(b));
      const d=line.closestPointToPoint(p,true,temp).distanceToSquared(p);
      if(!best||d<best.d)best={a,b,line,d};
    }
    const {a,b,line}=best;
    return {target:{op,xyz:a,end:b},plane:region,info:rounded(line.distance()*1000)+' mm'};
  }
  function hitAt(e){
    pointer(e);
    part.geometry=original;
    const hit=ray.intersectObject(root,true).find(h=>h.object.visible);
    part.geometry=preview||original;
    return hit?.object===part?hit:null;
  }
  function leave(){
    cancelAnimationFrame(frame);
    if(hover){hover=null;clear();events.hover('');}
  }
  function peek(e){
    if(chosen||drag)return;
    const hit=hitAt(e);
    if(!hit)return leave();
    if(hover?.region?.selected.has(mesh.faces[hit.faceIndex]))return;
    let next;
    try{next=select(hit);}catch{return leave();}
    if(hover&&op!=='face'&&hover.target.xyz===next.target.xyz&&hover.target.end===next.target.end)return;
    hover=next;
    clear();highlight(hover,null,true);events.hover(hover.info);
  }
  function down(e){
    leave();
    if(e.button!==0||drag||e.altKey)return;
    const hit=hitAt(e);
    if(!hit)return;
    e.stopImmediatePropagation();
    clear();
    try{
      const next=select(hit),add=e.ctrlKey||e.metaKey;
      if(op!=='face'&&(add||op==='edge'&&e.shiftKey)){
        const items=t=>[[t.xyz,t.end].filter(Boolean),...(t.extra||[])];
        const group=chosen&&add?items(chosen.target):[];
        let picks=items(next.target);
        if(op==='edge'&&e.shiftKey){
          const loop=next.plane.loops.find(l=>l.some(i=>mesh.pts[i]===next.target.xyz));
          picks=loop.map((id,i)=>[mesh.pts[id],mesh.pts[loop[(i+1)%loop.length]]]);
        }
        for(const pick of picks){
          const i=group.findIndex(g=>pick.every(v=>g.includes(v)));
          if(i<0)group.push(pick);else group.splice(i,1);
        }
        if(!group.length)return cancel();
        if(group.length>128)throw Error('每次最多选择 128 项');
        const [[xyz,end],...extra]=group;
        next.target={op,xyz,end,extra};
        next.info=group.length+(op==='edge'?' 条边':' 个点');
      }
      chosen=next;
    }catch(error){chosen=null;events.pick('',error.message);return;}
    events.pick(chosen.info);
    canvas.setPointerCapture(e.pointerId);
    const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(temp),hit.point);
    drag={id:e.pointerId,plane,point:hit.point,x:e.clientX,y:e.clientY};
  }
  function move(e){
    if(!drag&&!chosen&&!e.buttons){
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>peek(e));return;
    }
    if(drag?.id!==e.pointerId)return;
    pointer(e);
    const p=ray.ray.intersectPlane(drag.plane,temp);
    if(!p)return;
    const offset=p.sub(drag.point).multiplyScalar(1000);
    const snap=e.shiftKey?Math.round:rounded;
    if(op==='face'){
      const normal=vector(chosen.target.normal).normalize();
      const axis=normal.projectOnPlane(drag.plane.normal);
      const depth=axis.lengthSq()>.04?offset.dot(axis)/axis.lengthSq():offset.dot(new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion));
      events.change({depth:snap(depth)});
    }else events.change({delta:coords(offset).map(snap)});
  }
  function end(e){
    if(drag?.id!==e.pointerId)return;
    if(e.type==='pointerup'&&(e.clientX!==drag.x||e.clientY!==drag.y))move(e);
    drag=null;
    if(e.type!=='pointerup')cancel();
  }
  function cancel(){
    const id=drag?.id;
    chosen=drag=null;clear();events.pick('');
    if(id!=null&&canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
  }
  function key(e){
    if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey||!canvas.getClientRects().length)return;
    if(e.key!=='Escape'){
      if(drag||e.repeat||e.target.closest('textarea,select,[contenteditable=true]'))return;
      if(e.key==='Enter'&&chosen&&!e.target.closest('button'))events.commit();
      else if(['1','2','3'].includes(e.key)&&!e.target.closest('input'))events.mode(['vertex','edge','face'][Number(e.key)-1]);
      else return;
      e.preventDefault();e.stopImmediatePropagation();return;
    }
    e.stopImmediatePropagation();
    if(chosen)cancel();else events.close();
  }
  const listeners={pointerdown:down,pointermove:move,pointerleave:leave,pointerup:end,pointercancel:end,lostpointercapture:end};
  for(const [type,fn] of Object.entries(listeners))canvas.addEventListener(type,fn,true);
  window.addEventListener('keydown',key,true);
  canvas.style.cursor='crosshair';draw();
  return {show,cancel,dispose(){
    cancelAnimationFrame(frame);clear();
    for(const [type,fn] of Object.entries(listeners))canvas.removeEventListener(type,fn,true);
    window.removeEventListener('keydown',key,true);
    canvas.style.cursor='';
    world.remove(layer);
    for(const item of layer.children){
      if(item.geometry!==original)item.geometry.dispose();
      item.material.dispose();
    }
  }};
}
