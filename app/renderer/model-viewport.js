import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {dispose,studioLighting} from './scene-models.js';

export function modelViewport(host,pick){
  const world=new THREE.Scene(),camera=new THREE.PerspectiveCamera(35,1,0.001,1000);
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  host.appendChild(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);
  const environment=studioLighting(world,renderer);
  const light=new THREE.DirectionalLight(0xfff4e6,1.7);
  light.position.set(4,8,3);world.add(light);
  const grid=new THREE.GridHelper(4,40,0x818b94,0x949da5);
  grid.material.transparent=true;grid.material.opacity=.14;
  world.add(grid);
  let current,span=1;
  const center=new THREE.Vector3();
  const draw=()=>renderer.render(world,camera);
  const ray=new THREE.Raycaster(),highlight=new THREE.Box3Helper(new THREE.Box3(),0x469dff);
  highlight.visible=false;world.add(highlight);
  let start;
  renderer.domElement.onpointerdown=e=>{start=[e.clientX,e.clientY];};
  renderer.domElement.onclick=e=>{
    if(!current||!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>4)return;
    const r=renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera);
    let hit=ray.intersectObject(current,true)[0]?.object;
    while(hit&&hit.parent!==current)hit=hit.parent;
    pick(hit?.name||'');
  };
  const resize=()=>{
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();draw();
  };
  const observer=new ResizeObserver(resize);observer.observe(host);resize();
  controls.addEventListener('change',draw);
  function fit(){
    controls.target.copy(center);
    camera.position.set(1,.72,1.45).normalize().multiplyScalar(span*2.05/Math.min(camera.aspect,1)).add(controls.target);
    controls.update();draw();
  }
  return {
    fit,
    focus(id){
      const part=current?.getObjectByName(id);
      if(!part)return false;
      const bounds=new THREE.Box3().setFromObject(part);
      if(bounds.isEmpty())return false;
      const distance=bounds.getSize(new THREE.Vector3()).length()*2.05/Math.min(camera.aspect,1);
      const direction=camera.position.clone().sub(controls.target).normalize();
      bounds.getCenter(controls.target);
      camera.position.copy(controls.target).addScaledVector(direction,distance);
      controls.update();draw();return true;
    },
    wireframe(enabled){
      current?.traverse(item=>{if(item.isMesh)item.material.wireframe=enabled;});
      draw();
    },
    select(id){
      const part=id&&current?.getObjectByName(id);
      highlight.visible=!!part;
      if(part)highlight.box.setFromObject(part);
      draw();
      let surface;
      if(part)part.traverse(item=>{
        if(!surface&&item.material?.color)surface={color:'#'+item.material.color.getHexString(),metallic:item.material.metalness,roughness:item.material.roughness};
      });
      return surface;
    },
    show(model){
      const bounds=new THREE.Box3().setFromObject(model);
      const size=bounds.getSize(new THREE.Vector3());
      const previousCenter=center.clone();
      bounds.getCenter(center);
      const prev=span;
      span=size.length();
      grid.scale.setScalar(span);grid.position.set(center.x,bounds.min.y-span*.001,center.z);
      camera.near=span/1000;camera.far=span*200;camera.updateProjectionMatrix();
      controls.minDistance=span*.1;controls.maxDistance=span*40;
      const reset=!current||span/prev>1.4||prev/span>1.4||previousCenter.distanceTo(center)>span*.12;
      if(current){world.remove(current);dispose(current);}
      current=model;world.add(model);
      if(reset)fit();else draw();
      return [size.x,size.z,size.y].map(v=>Number((v*1000).toFixed(2))).join(' × ')+' mm';
    },
    async thumbnail(){
      const canvas=document.createElement('canvas');
      canvas.width=480;canvas.height=Math.round(480/camera.aspect);
      const selected=highlight.visible;highlight.visible=false;grid.visible=false;draw();
      canvas.getContext('2d').drawImage(renderer.domElement,0,0,canvas.width,canvas.height);
      highlight.visible=selected;grid.visible=true;draw();
      const blob=await new Promise(resolve=>canvas.toBlob(resolve));
      return new Uint8Array(await blob.arrayBuffer());
    },
    dispose(){
      observer.disconnect();controls.dispose();if(current)dispose(current);
      highlight.dispose();grid.dispose();environment.dispose();renderer.dispose();renderer.domElement.remove();
    }
  };
}
