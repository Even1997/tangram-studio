import * as THREE from 'three';

// Fit the projected corners of each mesh, not the diagonal of the whole assembly.
export function frameModel(camera,model,direction){
  const bounds=new THREE.Box3().setFromObject(model);
  const target=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
  const forward=direction?.clone().normalize()||new THREE.Vector3(.28,size.y>size.x ? .18 : .85,1).normalize();
  const right=new THREE.Vector3().crossVectors(camera.up,forward).normalize();
  const up=new THREE.Vector3().crossVectors(forward,right);
  const slope=Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
  const v=new THREE.Vector3();
  let distance=0;
  model.traverse(mesh=>{
    if(!mesh.isMesh)return;
    if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
    const {min,max}=mesh.geometry.boundingBox;
    for(let i=0;i<8;i++){
      v.set(i&1?min.x:max.x,i&2?min.y:max.y,i&4?min.z:max.z).applyMatrix4(mesh.matrixWorld).sub(target);
      const extent=Math.max(Math.abs(v.dot(right))/(camera.aspect*.84),Math.abs(v.dot(up))/.76);
      distance=Math.max(distance,v.dot(forward)+extent/slope);
    }
  });
  camera.position.copy(target).addScaledVector(forward,distance);
  camera.lookAt(target);
  return target;
}

export function modelLighting(world,renderer){
  const key=new THREE.DirectionalLight(0xfff1e1),rim=new THREE.DirectionalLight(0xdceaff);
  const fill=new THREE.DirectionalLight(0xffd9ce,0);
  fill.position.set(1,-.3,2);world.add(fill);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.ShadowMaterial({opacity:.2,depthWrite:false}));
  floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;
  rim.position.set(2,2,-3);
  world.add(key,key.target,rim,floor);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  const shadow=key.shadow;
  key.castShadow=true;
  shadow.mapSize.set(1024,1024);
  shadow.radius=4;shadow.bias=-.00025;
  // Orbiting only changes the camera. Reuse the shadow until geometry or visibility changes.
  shadow.autoUpdate=false;
  return {
    update(model){
      const bounds=new THREE.Box3().setFromObject(model),span=bounds.getSize(new THREE.Vector3()).length();
      bounds.getCenter(key.target.position);
      key.position.set(-.72,1,.85).multiplyScalar(span).add(key.target.position);
      floor.scale.setScalar(span*4);
      floor.position.copy(key.target.position);floor.position.y=bounds.min.y-span*.001;
      const r=span*.72;
      Object.assign(shadow.camera,{left:-r,right:r,top:r,bottom:-r,near:span*.01,far:span*3});
      shadow.camera.updateProjectionMatrix();
      shadow.normalBias=span*.001;
      model.traverse(m=>{if(m.isMesh)m.castShadow=m.receiveShadow=true;});
      shadow.needsUpdate=true;
    },
    set(mode){
      const portrait=mode==='portrait';
      fill.intensity=portrait?.85:0;
      const [ambient,main,edge]=portrait?[.38,1.75,2.5]:mode==='rim'?[.31,1.65,3.4]:mode==='even'?[.87,.35,.15]:[.48,2.15,1.4];
      world.environmentIntensity=ambient;
      key.intensity=main;rim.intensity=edge;
      renderer.toneMappingExposure=.88;
    },
    refresh(isolated,wire){
      floor.visible=!isolated&&!wire;
      shadow.needsUpdate=true;
    },
    dispose(){shadow.dispose();floor.geometry.dispose();floor.material.dispose();}
  };
}
