import * as THREE from 'three';
import {brushPreview} from './model-brush-preview.js';

// Handle positions live in the uncentred model's millimetres, not camera space.
export function modelHandles(canvas,world,camera,draw){
  const layer=new THREE.Group(),ray=new THREE.Raycaster();
  world.add(layer);
  const dot=new THREE.SphereGeometry(1,12,8);
  const material=new THREE.MeshBasicMaterial({color:0x51bcff,depthTest:false,depthWrite:false});
  function handle(){
    const ball=new THREE.Mesh(dot,material);
    ball.renderOrder=20;layer.add(ball);return ball;
  }
  const handles=[];
  const picked=material.clone();picked.color.setHex(0xffaa40);
  const path=new THREE.Line(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0x51bcff,depthTest:false,depthWrite:false,transparent:true,opacity:.85}));
  path.renderOrder=19;layer.add(path);
  function updatePath(){
    if(!path.visible)return;
    const positions=handles.filter(h=>h.visible).map(h=>h.position);
    if(tool.closed)positions.push(positions[0]);
    path.geometry.dispose();
    path.geometry=new THREE.BufferGeometry().setFromPoints(positions);
  }
  const ring=new THREE.Mesh(new THREE.RingGeometry(.97,1,80),new THREE.MeshBasicMaterial({color:0x45caff,transparent:true,depthTest:false,depthWrite:false}));
  ring.renderOrder=21;layer.add(ring);
  const twin=ring.clone();
  layer.add(twin);
  let tool,root,part,drag,pending;
  function resize(){
    if(!tool?.path)return;
    const scale=12*Math.tan(THREE.MathUtils.degToRad(camera.fov/2))/Math.max(1,canvas.clientHeight);
    for(const ball of handles)if(ball.visible)ball.scale.setScalar(camera.position.distanceTo(ball.position)*scale);
  }
  function reset(){
    drag?.preview?.restore();
    drag?.portrait?.restore();
    if(drag?.ball)drag.ball.position.copy(drag.point);
    if(drag?.ball)updatePath();
    drag=null;
    twin.visible=ring.visible=false;
    draw();
  }
  function set(next,model,mesh){
    reset();
    tool=next;root=model;part=mesh;
    layer.visible=!!tool;
    canvas.style.cursor=tool?.brush?'crosshair':'';
    if(tool){
      const count=tool.corners?.length||0;
      while(handles.length<count)handles.push(handle());
      handles.forEach((ball,i)=>{
        ball.visible=i<count;
        if(!ball.visible)return;
        const [x,y,z]=tool.corners[i];
        ball.position.set(x,z,-y).multiplyScalar(.001).add(root.position);
        ball.material=i===tool.active?picked:material;
        ball.scale.setScalar(camera.position.distanceTo(ball.position)*.009);
      });
      path.visible=!!tool.path;updatePath();resize();
    }
    draw();
  }
  const cast=e=>{
    const r=canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera);
  };
  function showBrush(point){
    ring.position.copy(point);
    ring.quaternion.copy(camera.quaternion);
    ring.scale.setScalar(tool.radius/1000);
    ring.material.color.setHex(tool.strength<0?0xff845e:0x45caff);
    twin.visible=!!tool.mirrorX;
    if(!twin.visible)return;
    const v=point.clone().sub(root.position).multiplyScalar(1000);
    const p=[v.x,-v.z,v.y],local=tool.frame?tool.frame.local(p):p;
    local[0]*=-1;
    const [x,y,z]=tool.frame?tool.frame.world(local):local;
    twin.position.set(x,z,-y).multiplyScalar(.001).add(root.position);
    twin.scale.copy(ring.scale);twin.quaternion.copy(camera.quaternion);
  }
  const pressure=e=>e.pointerType==='pen'&&e.pressure>0?Math.round(e.pressure*999+1)/1000:1;
  function hover(e){
    cast(e);
    const preview=drag?.preview;
    if(preview&&drag.plane){
      const point=ray.ray.intersectPlane(drag.plane,new THREE.Vector3());
      if(point){preview.sample(point);showBrush(point);draw();}
      return;
    }
    if(preview)part.geometry=preview.original;
    const hit=ray.intersectObject(root,true).find(h=>h.object.visible);
    if(preview)part.geometry=preview.copy;
    if(preview&&hit?.object!==part)drag.left=true;
    twin.visible=false;
    ring.visible=!drag?.left&&hit?.object===part;
    if(ring.visible){
      showBrush(hit.point);
      preview?.sample(hit.point,e.type==='pointerup',pressure(e));
    }
    draw();
    return ring.visible?hit:null;
  }
  function down(e){
    if(!tool||e.button!==0||drag)return;
    if(!tool.brush)cast(e);
    const hit=tool.brush?hover(e):ray.intersectObjects(handles.filter(h=>h.visible),true)[0];
    if(!hit)return;
    e.stopImmediatePropagation();
    canvas.setPointerCapture(e.pointerId);
    if(tool.brush){
      const preview=brushPreview(part,root,tool,camera);
      drag={id:e.pointerId,preview};
      if(tool.brush==='grab')drag.plane=new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()),hit.point);
      tool.error('');
      try{preview.sample(hit.point,false,pressure(e));}
      catch(error){reset();tool.error(error.message);}
      return;
    }
    const point=hit.object.position.clone();
    const normal=tool.hand?new THREE.Vector3(0,0,1):camera.getWorldDirection(new THREE.Vector3());
    const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(normal,point);
    drag={id:e.pointerId,ball:hit.object,point,plane,origin:ray.ray.intersectPlane(plane,new THREE.Vector3())};
    if(tool.portrait)drag.portrait=tool.portrait(tool.objects,handles.indexOf(hit.object));
  }
  function move(e){
    if(tool?.brush&&(!drag||drag.id===e.pointerId))return hover(e);
    if(!drag||drag.id!==e.pointerId||!drag.origin)return;
    cast(e);
    const point=ray.ray.intersectPlane(drag.plane,new THREE.Vector3());
    if(!point)return;
    drag.ball.position.copy(point.sub(drag.origin).add(drag.point));draw();
    updatePath();
    if(drag.portrait){
      const {x,y,z}=point.sub(root.position).multiplyScalar(1000);
      drag.portrait.update([x,-z,y]);
    }
  }
  function end(e){
    if(!drag||drag.id!==e.pointerId)return;
    if(e.type==='pointerup')move(e);
    if(drag.preview){
      if(e.type!=='pointerup')return reset();
      const {preview}=drag;
      drag=null;
      twin.visible=ring.visible=false;
      pending=preview;
      draw();
      try{
        const result=preview.result();
        if(result){draw();tool.apply(result).finally(release);}else release();
      }catch(error){release();tool.error(error.message);}
      return;
    }
    const {ball,point}=drag;
    drag.portrait?.restore();
    drag=null;
    const pos=ball.position.clone();
    ball.position.copy(point);
    draw();
    if(e.type!=='pointerup'){updatePath();return;}
    if(point.distanceTo(pos)<.0001){tool.select?.(handles.indexOf(ball));updatePath();return;}
    const {x,y,z}=pos.sub(root.position).multiplyScalar(1000);
    tool.apply([x,-z,y].map(n=>Number(n.toFixed(3))),handles.indexOf(ball));
  }
  function cancel(e){
    if(!drag||e.type==='keydown'&&e.key!=='Escape')return;
    if(e.type==='keydown')e.stopImmediatePropagation();
    const {id}=drag;
    reset();
    if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
  }
  const events={pointerdown:down,pointermove:move,pointerup:end,pointercancel:end,lostpointercapture:end,
    pointerleave:()=>{twin.visible=ring.visible=false;draw();}};
  window.addEventListener('keydown',cancel,true);
  window.addEventListener('blur',cancel);
  for(const [type,fn] of Object.entries(events))canvas.addEventListener(type,fn,true);
  set(null);
  function release(){
    if(!pending)return;
    pending.restore();pending=null;
    draw();
  }
  return {set,layer,release,resize,dispose(){
    release();
    reset();
    window.removeEventListener('keydown',cancel,true);
    window.removeEventListener('blur',cancel);
    ring.geometry.dispose();ring.material.dispose();
    for(const [type,fn] of Object.entries(events))canvas.removeEventListener(type,fn,true);
    dot.dispose();material.dispose();picked.dispose();path.geometry.dispose();path.material.dispose();
  }};
}
