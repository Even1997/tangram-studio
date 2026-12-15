import * as THREE from 'three';
import {brushMesh,refinePatch} from '../core/model-stroke.cjs';

const xyz=v=>[v.x,-v.z,v.y].map(n=>Number(n.toFixed(3)));

// Work on a clone: glTF may instance both sides of the character from one geometry.
export function brushPreview(mesh,root,tool,camera){
  const original=mesh.geometry,copy=original.clone();
  const matrix=root.matrixWorld.clone().invert().multiply(mesh.matrixWorld),inverse=matrix.clone().invert();
  let position=copy.attributes.position,surface;
  const v=new THREE.Vector3();
  const frame=tool.frame;
  const read=i=>{
    v.fromBufferAttribute(position,i).applyMatrix4(matrix);
    if(!frame)return v.toArray();
    const [x,y,z]=frame.local([v.x*1000,-v.z*1000,v.y*1000]);
    return [x/1000,z/1000,-y/1000];
  };
  const facing=xyz(camera.getWorldDirection(v).negate());
  const options={brush:tool.brush,radius:tool.radius,strength:tool.strength,facing};
  const grab=tool.brush==='grab';
  let stroke,points=[],powers=[],spacing=tool.radius*.15;
  const begin=()=>surface.begin(frame?{...options,facing:frame.direction(facing),xyz:frame.local(options.xyz)}:options);
  let originalPoints;
  function refine(trail){
    const groups=new Array(original.index.count/3).fill(0);
    for(const g of original.groups)groups.fill(g.materialIndex,g.start/3,(g.start+g.count)/3);
    const result=refinePatch(originalPoints??=Array.from({length:original.attributes.position.count},(_,i)=>read(i)),original.index.array,groups,
      frame?{...options,xyz:frame.local(options.xyz),trail:trail.map(frame.local),facing:frame.direction(facing)}:{...options,trail});
    surface=brushMesh(result.points.length,i=>result.points[i],result.indices);
    copy.setIndex(result.indices);
    position=new THREE.Float32BufferAttribute(result.points.length*3,3);
    copy.setAttribute('position',position);
    copy.deleteAttribute('normal');copy.deleteAttribute('uv');
    if(copy.groups.length){
      copy.clearGroups();
      result.groups.forEach((label,i)=>{
        const g=copy.groups.at(-1);
        if(g?.materialIndex===label)g.count+=3;else copy.addGroup(i*3,3,label);
      });
    }
  }
  function update(){
    surface.index.forEach((j,i)=>{
      const p=stroke.output[j];
      const [x,y,z]=frame?frame.world(p):p;
      v.set(x,z,-y).multiplyScalar(.001).applyMatrix4(inverse);
      position.setXYZ(i,v.x,v.y,v.z);
    });
    position.needsUpdate=true;
    copy.computeVertexNormals();
  }
  mesh.geometry=copy;
  return {
    original,copy,
    sample(point,final,pressure=1){
      const next=xyz(v.copy(point).sub(root.position).multiplyScalar(1000));
      if(!stroke){
        options.xyz=next;
        if(grab)options.mirrorX=tool.mirrorX;
        if(tool.refine){
          options.refine=true;
          refine([]);
        }else surface=brushMesh(position.count,read,copy.index.array);
        stroke=begin();
      }
      if(grab){
        const d=next.map((n,i)=>n-options.xyz[i]);
        const scale=Math.min(1,tool.radius*.5/(Math.hypot(...d)*tool.strength));
        options.delta=d.map(n=>Number((n*scale).toFixed(4)));
        stroke.add(frame?frame.direction(options.delta):options.delta);
        update();return;
      }
      const last=points.at(-1);
      if(last&&Math.hypot(...next.map((x,i)=>x-last[i]))<(final ? .001 : spacing))return;
      if(points.length===128){
        points=points.filter((_,i)=>i%2===0);
        powers=powers.filter((_,i)=>i%2===0);
        spacing*=2;
        stroke=begin();
        points.forEach((p,i)=>stroke.add(frame?frame.local(p):p,powers[i]));
      }
      points.push(next);
      powers.push(final&&powers.length?powers.at(-1):pressure);
      stroke.add(frame?frame.local(next):next,powers.at(-1));
      update();
    },
    result(){
      if(grab)return options.delta.some(Boolean)?options:null;
      const [xyz,...trail]=points;
      if(tool.refine&&trail.length){
        refine(trail);
        stroke=begin();
        points.forEach((p,i)=>stroke.add(frame?frame.local(p):p,powers[i]));
        update();
      }
      return {...options,xyz,trail,pressure:powers.some(p=>p!==1)?powers:undefined};
    },
    restore(){
      mesh.geometry=original;
      copy.dispose();
    }
  };
}
