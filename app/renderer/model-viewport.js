import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {dispose,studioLighting} from './scene-models.js';
import {frameModel,modelLighting} from './model-lighting.js';
import {modelHandles} from './model-handles.js';
import {meshTool} from './model-mesh-tool.js';
import {measurementGuide} from './model-measure.js';

export function modelViewport(host,pick,compass){
  const world=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,1,0.001,1000);
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  host.appendChild(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);
  const environment=studioLighting(world,renderer);
  const lighting=modelLighting(world,renderer);
  lighting.set('soft');
  const grid=new THREE.GridHelper(4,40,0x818b94,0x949da5);
  grid.material.transparent=true;grid.material.opacity=.085;
  world.add(grid);
  let current,span=1;
  const center=new THREE.Vector3();
  const normalMaterial=new THREE.MeshNormalMaterial();
  // Editor coordinates are Z-up; the display uses the glTF Y-up basis.
  const axes=[new THREE.Vector3(1,0,0),new THREE.Vector3(0,0,-1),new THREE.Vector3(0,1,0)];
  const rotation=new THREE.Quaternion(),projected=new THREE.Vector3();
  function orientCompass(){
    rotation.copy(camera.quaternion).invert();
    axes.forEach((axis,i)=>{
      const {x,y,z}=projected.copy(axis).applyQuaternion(rotation);
      const btn=compass.children[i];
      const sign=z<-.001?-1:1;
      btn.style.setProperty('--length',Math.hypot(x,y)*33+'px');
      btn.style.setProperty('--angle',Math.atan2(-y*sign,x*sign)+'rad');
      btn.classList.toggle('negative',sign<0);
      btn.style.zIndex=Math.round(10+9*z);
      btn.setAttribute('aria-pressed',Math.abs(z)>.9999);
    });
  }
  controls.addEventListener('change',orientCompass);
  orientCompass();
  let frame=0,normals=false;
  function renderView(){
    frame=0;handles.resize();
    if(!normals||!current)return renderer.render(world,camera);
    const saved=[];
    current.traverseVisible(item=>{
      if(!item.isMesh)return;
      saved.push([item,item.material]);
      item.material=normalMaterial;
    });
    try{renderer.render(world,camera);}
    finally{for(const [item,material] of saved)item.material=material;}
  }
  function draw(){
    if(!frame)frame=requestAnimationFrame(renderView);
  }
  const ray=new THREE.Raycaster(),highlight=new THREE.Box3Helper(new THREE.Box3(),0x469dff);
  highlight.visible=false;world.add(highlight);
  let start,meshEdit;
  renderer.domElement.addEventListener('pointerdown',()=>{start=null;},true);
  const handles=modelHandles(renderer.domElement,world,camera,draw);
  function measure(id,result){
    const previous=handles.layer.getObjectByName('measurement');
    if(previous){handles.layer.remove(previous);dispose(previous);}
    const part=objects.get(id);
    const guide=part&&result&&measurementGuide(current,part,result);
    if(guide){guide.name='measurement';handles.layer.add(guide);handles.layer.visible=true;}
    draw();
  }
  renderer.domElement.onpointerdown=e=>{start=[e.clientX,e.clientY];};
  renderer.domElement.onclick=e=>{
    const from=start;start=null;
    if(meshEdit||!current||!from||Math.hypot(e.clientX-from[0],e.clientY-from[1])>4)return;
    const r=renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera);
    const hit=ray.intersectObjects([...objects.values(),...extra].filter(o=>o.visible),true)[0]?.object;
    let part=hit;
    while(part&&!objects.has(part.userData.name||part.name)){
      const match=(part.userData.name||part.name).match(/^copies_(\w+)_(\d+)$/);
      if(match&&objects.has(match[1]))return pick(match[1],Number(match[2]));
      part=part.parent;
    }
    pick(part?.userData.name||part?.name||'');
  };
  const resize=()=>{
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
    if(current&&autoFit)fit();else draw();
  };
  const observer=new ResizeObserver(resize);observer.observe(host);resize();
  controls.addEventListener('change',draw);
  let autoFit=true;
  controls.addEventListener('start',()=>{autoFit=false;});
  function fit(){
    if(!current)return;
    autoFit=true;
    controls.target.copy(frameModel(camera,objects.get(isolated)||current));
    controls.update();draw();
  }
  const objects=new Map(),extra=[];
  let isolated='',wire=false;
  function stopMesh(){
    if(meshEdit)highlight.visible=!!objects.get(activeId);
    meshEdit?.dispose();meshEdit=null;
  }
  let activeId='';
  return {
    overlay:host,
    align(index){
      if(!current)return;
      const dir=axes[index].clone();
      const facing=dir.dot(camera.getWorldDirection(projected));
      if(facing<-.9999||facing>.001&&facing<.9999)dir.negate();
      if(index===2)dir.z=.00001;
      autoFit=false;
      controls.target.copy(frameModel(camera,objects.get(isolated)||current,dir));
      controls.update();draw();
    },
    mesh(id,op,events){
      stopMesh();
      const part=objects.get(id);
      if(!part?.geometry?.index){events.pick('','请选择单个网格');return;}
      highlight.visible=false;
      meshEdit=meshTool(renderer.domElement,world,camera,draw,current,part,op,events);
      return meshEdit;
    },
    stopMesh,
    measure,
    drawUV(id,canvas){
      const ctx=canvas.getContext('2d'),size=canvas.width-4;
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.strokeStyle=getComputedStyle(canvas).color;
      ctx.lineWidth=1.35;
      let count=0;
      objects.get(id)?.traverse(item=>{
        const uv=item.geometry?.attributes.uv;
        if(!uv)return;
        const index=item.geometry.index,n=index?.count??uv.count;
        ctx.beginPath();
        for(let i=0;i<n;i++){
          const j=index?index.getX(i):i;
          const x=2+uv.getX(j)*size,y=2+(1-uv.getY(j))*size;
          if(i%3===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
          if(i%3===2){
            ctx.closePath();
            if(++count%1024===0){ctx.stroke();ctx.beginPath();}
          }
        }
        ctx.stroke();
      });
      return count;
    },
    tool(next){handles.set(next?.portrait?{...next,objects}:next,current,objects.get(next?.part));},
    portrait(id){
      const face=objects.get(id);
      if(!face)return;
      autoFit=false;
      controls.target.copy(frameModel(camera,face,new THREE.Vector3(0,0,1)));
      if(id==='hair0'&&objects.has('body')){
        controls.target.y-=span*.036;
        camera.position.y=controls.target.y;
        camera.position.z+=span*.077;
      }
      controls.update();draw();
    },
    lighting(mode){lighting.set(mode);draw();},
    isolate(id){
      for(const [key,object] of objects)object.visible=!objects.has(id)||id===key;
      for(const mesh of extra)mesh.visible=!objects.has(id);
      const prior=isolated;
      isolated=id;
      if(id!==prior)lighting.refresh(isolated,wire);
      if(id&&prior!==id&&this.focus(id))return;
      if(!id&&prior)return fit();
      draw();
    },
    fit,
    grid(enabled){grid.visible=enabled;draw();},
    focus(id){
      const part=objects.get(id);
      if(!part)return false;
      autoFit=false;
      controls.target.copy(frameModel(camera,part,camera.position.clone().sub(controls.target)));
      controls.update();draw();return true;
    },
    normals(enabled){normals=enabled;draw();},
    wireframe(enabled){
      normalMaterial.wireframe=enabled;
      wire=enabled;lighting.refresh(isolated,wire);
      current?.traverse(item=>{if(item.isMesh)for(const m of [item.material].flat())m.wireframe=enabled;});
      draw();
    },
    select(id,index){
      activeId=id;
      const part=id&&objects.get(id);
      const outline=(index!=null&&current?.getObjectByName('copies_'+id+'_'+index))||part;
      highlight.visible=!!outline&&!meshEdit;
      if(outline)highlight.box.setFromObject(outline);
      draw();
      let surface;
      if(part)part.traverse(item=>{
        const m=Array.isArray(item.material)?item.material[0]:item.material;
        if(!surface&&m?.color)surface={color:'#'+m.color.getHexString(),metallic:m.metalness,roughness:m.roughness};
      });
      return surface;
    },
    show(model,parts){
      const bounds=new THREE.Box3().setFromObject(model);
      const size=bounds.getSize(new THREE.Vector3());
      const previousCenter=center.clone();
      bounds.getCenter(center);
      const prev=span;
      span=size.length();
      grid.scale.setScalar(span);grid.position.set(center.x,bounds.min.y-span*.001,center.z);
      camera.near=span/1000;camera.far=span*200;camera.updateProjectionMatrix();
      controls.minDistance=span*.005;controls.maxDistance=span*40;
      const reset=!current||span/prev>1.4||prev/span>1.4||previousCenter.distanceTo(center)>span*.12;
      if(current){stopMesh();handles.release();handles.set(null);world.remove(current);dispose(current);}
      current=model;world.add(model);
      objects.clear();extra.length=0;
      const names=new Set(parts.map(p=>p.id));
      model.traverse(item=>{
        const name=item.userData.name||item.name;
        if(names.has(name))objects.set(name,item);
      });
      // GLTFLoader creates one child per material. Rejoin them for seam-safe picking.
      for(const [name,node] of objects){
        const children=node.children;
        if(node.isMesh||children.length<2||!children.every(c=>c.isMesh&&c.matrix.equals(new THREE.Matrix4())))continue;
        const geometry=mergeGeometries(children.map(c=>c.geometry),true);
        if(!geometry)continue;
        const combined=new THREE.Mesh(geometry,children.map(c=>c.material));
        node.clear();node.add(combined);
        objects.set(name,combined);
      }
      model.updateMatrixWorld(true);
      lighting.update(model);
      const named=new Set(objects.values());
      model.traverse(item=>{
        if(!item.isMesh)return;
        for(let node=item;node;node=node.parent)if(named.has(node))return;
        extra.push(item);
      });
      if(reset||autoFit)fit();else draw();
      return [size.x,size.z,size.y].map(v=>Number((v*1000).toFixed(2))).join(' × ')+' mm';
    },
    async thumbnail(){
      const canvas=document.createElement('canvas');
      canvas.width=480;canvas.height=Math.round(480/camera.aspect);
      const hidden=[...objects.values(),...extra].filter(m=>!m.visible);
      for(const m of hidden)m.visible=true;
      const selected=highlight.visible,visible=handles.layer.visible,showGrid=grid.visible;
      handles.layer.visible=false;highlight.visible=false;grid.visible=false;
      try{
        const shot=camera.clone();
        frameModel(shot,current,camera.position.clone().sub(controls.target));
        lighting.refresh(false,wire);
        renderer.render(world,shot);
        canvas.getContext('2d').drawImage(renderer.domElement,0,0,canvas.width,canvas.height);
      }finally{
        for(const m of hidden)m.visible=false;
        lighting.refresh(isolated,wire);
        handles.layer.visible=visible;highlight.visible=selected;grid.visible=showGrid;draw();
      }
      const blob=await new Promise(resolve=>canvas.toBlob(resolve));
      if(!blob)throw Error('生成模型缩略图失败，请重试');
      return new Uint8Array(await blob.arrayBuffer());
    },
    dispose(){
      measure();
      stopMesh();
      handles.dispose();
      cancelAnimationFrame(frame);
      observer.disconnect();controls.dispose();if(current)dispose(current);
      highlight.dispose();grid.dispose();normalMaterial.dispose();lighting.dispose();environment.dispose();renderer.dispose();renderer.domElement.remove();
    }
  };
}
