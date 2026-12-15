import * as THREE from 'three';
import {characterOf,headFrame} from '../core/model-character.cjs';

// Keep the five layers of each eye together. All offsets start at the original pose.
export function portraitTool(recipe,parts,apply){
  const doll=characterOf(recipe)==='doll',frame=headFrame(recipe);
  const params=new Map(recipe.params.map(p=>[p.key,p]));
  const anchors=(doll?['eyeL','eyeR','smile']:['IrisL','IrisR','Smile']).map(id=>parts.find(p=>p.id===id));
  if(anchors.some(p=>!p)||!['spacing','eyeLift','lipLift'].every(k=>params.has(k)))return null;
  const corners=anchors.map(p=>p.min.map((v,i)=>(v+p.max[i])/2));
  function adjust(index,point){
    const origin=frame.local(corners[index]),now=frame.local(point);
    const values={};
    const change=(key,d)=>{
      const {value,min,max}=params.get(key);
      values[key]=THREE.MathUtils.clamp(Math.round((value+d)*10)/10,min,max);
      return values[key]-value;
    };
    const x=index===2?0:change('spacing',(now[0]-origin[0])*(index?1:-1));
    const z=change(index===2?'lipLift':'eyeLift',now[2]-origin[2]);
    const y=index===2?-(doll?.53:.99)*z:(doll?.36:.43)*x-(doll?.17:.49)*z;
    return {values,x,y,z};
  }
  return {corners,apply:(point,index)=>{
    const {values}=adjust(index,point);
    if(Object.keys(values).some(k=>params.get(k).value!==values[k]))apply(values);
  },portrait(objects,index){
    const items=[];
    for(const [id,mesh] of objects){
      const eye=/^(eye|glint|White|Rim|Iris|Glow|Pupil|Glimmer|Dot|Lash|Wing|Brow)[LR]$/.test(id);
      if(index===2?/^(smile|Smile|Tongue)$/.test(id):eye)
        items.push({mesh,start:mesh.position.clone(),side:id.endsWith('L')?-1:1});
    }
    return {
      update(point){
        const {x,y,z}=adjust(index,point);
        for(const {mesh,start,side} of items){
          const [dx,dy,dz]=frame.world([x*side,y,z]);
          mesh.position.copy(start).add(new THREE.Vector3(dx,dz-(doll?100:128),-dy).multiplyScalar(.001));
        }
      },
      restore(){for(const {mesh,start} of items)mesh.position.copy(start);}
    };
  }};
}
