import * as THREE from 'three';

// Sculta supplies the numeric measurement. Intersect the visible triangles only for its outline.
export function measurementGuide(root,part,measurement){
  const points=[];
  if(measurement.closest){
    for(const [x,y,z] of measurement.closest)points.push(new THREE.Vector3(x,z,-y).multiplyScalar(.001).add(root.position));
  }else if(measurement.loops){
    root.updateMatrixWorld(true);
    const plane=new THREE.Plane(new THREE.Vector3(0,1,0),-root.position.y-measurement.z*.001);
    const vertices=Array.from({length:3},()=>new THREE.Vector3());
    const segment=new THREE.Line3();
    part.traverse(obj=>{
      if(!obj.isMesh)return;
      const {index,attributes:{position}}=obj.geometry;
      const count=index?index.count:position.count;
      for(let i=0;i<count;i+=3){
        for(let j=0;j<3;j++)vertices[j].fromBufferAttribute(position,index?index.getX(i+j):i+j).applyMatrix4(obj.matrixWorld);
        const signs=vertices.map(p=>plane.distanceToPoint(p)>=0);
        if(signs[0]===signs[1]&&signs[1]===signs[2])continue;
        for(let j=0;j<3;j++){
          const next=(j+1)%3;
          if(signs[j]===signs[next])continue;
          const p=plane.intersectLine(segment.set(vertices[j],vertices[next]),new THREE.Vector3());
          if(p)points.push(p);
        }
      }
    });
  }
  if(!points.length)return;
  const group=new THREE.Group(),geometry=new THREE.BufferGeometry().setFromPoints(points);
  const shared={color:0xffa438,depthWrite:false,depthTest:false,transparent:true};
  const lines=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial(shared));
  lines.renderOrder=22;group.add(lines);
  if(measurement.closest){
    const tips=new THREE.Points(geometry,new THREE.PointsMaterial({...shared,size:9,sizeAttenuation:false}));
    tips.renderOrder=23;group.add(tips);
  }
  return group;
}
