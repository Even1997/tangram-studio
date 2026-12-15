const {vec3}=require('gl-matrix');
const valid=n=>Number.isFinite(n)&&Math.abs(n)<=1e5;
const point=v=>Array.isArray(v)&&v.length===3&&v.every(valid);
function validateStroke({brush,xyz,radius,strength,trail=[],facing,delta,mirrorX,pressure,refine}){
  if(refine!==undefined&&typeof refine!=='boolean')throw Error('局部细分应为开关');
  if(!['inflate','smooth','flatten','grab'].includes(brush)||!valid(strength)||!strength||Math.abs(strength)>1||strength<0&&brush!=='inflate'||
    !valid(radius)||radius<=0||!point(xyz))throw Error('雕刻需要中心、正半径和有效力度（0 到 1，膨胀可用负值内推）');
  if(!Array.isArray(trail)||trail.length>127||!trail.every(point))throw Error('笔迹最多追加 127 个三维坐标');
  if(pressure!==undefined&&(!Array.isArray(pressure)||brush==='grab'||pressure.length!==trail.length+1||!pressure.every(n=>Number.isFinite(n)&&n>0&&n<=1)))throw Error('压感值需与笔迹逐点对应且大于 0、不超过 1');
  if(facing!==undefined&&(!point(facing)||!facing.some(Boolean)))throw Error('请提供非零朝向向量');
  if(brush==='grab'){
    if(!point(delta)||!delta.some(Boolean)||trail.length||mirrorX!==undefined&&typeof mirrorX!=='boolean')throw Error('抓取需要非零位移，不接受笔迹；镜像须为布尔值');
    if(vec3.length(delta)*strength>radius*.5+.001)throw Error('抓取位移过大，请增大半径或降低力度');
  }else if(delta!==undefined||mirrorX!==undefined)throw Error('只有抓取支持位移和左右对称');
}

// Depth at the actual projected vertex, independent of screen resolution.
function frontLayer(pts,indices,facing){
  if(!facing)return ()=>true;
  const n=vec3.normalize([],facing);
  const u=vec3.normalize([],vec3.cross([],n,Math.abs(n[0])<.8?[1,0,0]:[0,1,0])),v=vec3.cross([],n,u);
  const projected=pts.map(p=>[vec3.dot(p,u),vec3.dot(p,v),vec3.dot(p,n)]);
  const min=projected[0].slice(),max=min.slice();
  for(const p of projected){vec3.min(min,min,p);vec3.max(max,max,p);}
  const size=Math.min(128,Math.ceil(Math.sqrt(pts.length)/2));
  const cell=(x,k)=>Math.min(size-1,Math.floor((x-min[k])*size/(max[k]-min[k]||1)));
  const grid=Array.from({length:size*size},()=>[]);
  let entries=0;
  for(let i=0;i<indices.length;i+=3){
    const a=projected[indices[i]],b=projected[indices[i+1]],c=projected[indices[i+2]];
    const dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-a[0],ey=c[1]-a[1],det=dx*ey-dy*ex;
    if(det<=1e-12)continue;
    const tri={a,b,c,dx,dy,ex,ey,det};
    const x0=cell(Math.min(a[0],b[0],c[0]),0),x1=cell(Math.max(a[0],b[0],c[0]),0);
    const y0=cell(Math.min(a[1],b[1],c[1]),1),y1=cell(Math.max(a[1],b[1],c[1]),1);
    entries+=(y1-y0+1)*(x1-x0+1);
    if(entries>4000000)throw Error('重叠面过多，请先简化网格或旋转视图');
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)grid[y*size+x].push(tri);
  }
  const cache=new Int8Array(pts.length);
  return i=>{
    if(cache[i])return cache[i]>0;
    const [x,y,z]=projected[i];
    for(const {a,b,c,dx,dy,ex,ey,det} of grid[cell(y,1)*size+cell(x,0)]){
      const s=((x-a[0])*ey-(y-a[1])*ex)/det,t=(dx*(y-a[1])-dy*(x-a[0]))/det;
      if(s>=-1e-8&&t>=-1e-8&&s+t<=1+1e-8&&a[2]+s*(b[2]-a[2])+t*(c[2]-a[2])>z+.00001){
        cache[i]=-1;return false;
      }
    }
    cache[i]=1;return true;
  };
}

// Both the viewport and the export process work in Z-up millimetres.
function brushMesh(count,read,faces){
  // glTF splits vertices along normal seams. Move all copies together.
  const unique=new Map(),pts=[];
  const index=Array.from({length:count},(_,i)=>{
    const [x,y,z]=read(i);
    const key=[x,y,z].join(',');
    if(!unique.has(key))unique.set(key,pts.push([1000*x,-1000*z,1000*y])-1);
    return unique.get(key);
  });
  const indices=Uint32Array.from(faces,i=>index[i]);
  const links=pts.map(()=>new Set());
  for(let i=0;i<indices.length;i+=3)for(let k=0;k<3;k++){
    const a=indices[i+k],b=indices[i+(k+1)%3];
    links[a].add(b);links[b].add(a);
  }

  return {pts,index,begin({brush,radius,strength,facing,xyz,mirrorX}){
    const normals=pts.map(()=>[0,0,0]),best=new Float64Array(pts.length);
    const a=[],b=[],normal=[];
    for(let i=0;i<indices.length;i+=3){
      const p=pts[indices[i]];
      vec3.cross(normal,vec3.sub(a,pts[indices[i+1]],p),vec3.sub(b,pts[indices[i+2]],p));
      for(let j=i;j<i+3;j++)vec3.add(normals[indices[j]],normals[indices[j]],normal);
    }
    for(const n of normals)vec3.normalize(n,n);
    const output=pts.slice();
    const visible=frontLayer(pts,indices,facing);
    if(brush==='grab'){
      const mirror=([x,y,z])=>[-x,y,z],other=mirror(xyz),opposite=facing&&mirror(facing);
      const weights=[],otherVisible=mirrorX&&opposite?frontLayer(pts,indices,opposite):visible;
      for(let i=0;i<pts.length;i++){
        const weight=(center,view)=>view&&vec3.dot(normals[i],view)<=0?0:
          Math.max(0,1-vec3.squaredDistance(pts[i],center)/(radius*radius))**2;
        const left=visible(i)?weight(xyz,facing):0,right=mirrorX&&otherVisible(i)?weight(other,opposite):0;
        // X cancels on the midline; overlapping brushes never double the depth.
        if(left||right)weights.push([i,(left-right)*strength,Math.max(left,right)*strength]);
      }
      return {output,add([x,y,z]){
        for(const [i,side,w] of weights)output[i]=vec3.add([],pts[i],[x*side,y*w,z*w]);
      },finish(){
        if(!weights.length)throw Error('抓取范围内没有顶点，请增大半径或先加密');
        for(const [i] of weights)pts[i]=output[i];
      }};
    }
    let last,lastPower,changed=false;
    // Closest point along the whole stroke: repeated samples never deepen a stationary dab.
    function add(center,power=1){
      const from=last||center,edge=vec3.sub([],center,from),length=vec3.squaredLength(edge);
      last=center;
      const axis=[0,0,0],moves=[];
      for(let i=0;i<pts.length;i++){
        const p=pts[i],n=normals[i];
        if(facing&&vec3.dot(n,facing)<=0)continue;
        const t=length?Math.max(0,Math.min(1,vec3.dot(vec3.sub(a,p,from),edge)/length)):0;
        const nearest=vec3.scaleAndAdd(b,from,edge,t);
        const w=1-vec3.squaredDistance(p,nearest)/(radius*radius);
        if(w<=0||!visible(i))continue;
        if(brush==='flatten')vec3.scaleAndAdd(axis,axis,n,w*w);
        const pressure=length?lastPower+(power-lastPower)*t:power;
        const gain=w*w*pressure;
        if(gain<=best[i])continue;
        best[i]=gain;
        moves.push({i,nearest:brush==='flatten'?nearest.slice():null});
      }
      vec3.normalize(axis,axis);
      for(const {i,nearest} of moves){
        const p=pts[i],d=[0,0,0];
        if(brush==='smooth'){
          for(const j of links[i])vec3.add(d,d,pts[j]);
          vec3.sub(d,vec3.scale(d,d,1/links[i].size),p);
        }else if(brush==='inflate')vec3.scale(d,normals[i],radius*.25);
        else vec3.scale(d,axis,vec3.dot(vec3.sub(a,nearest,p),axis));
        output[i]=vec3.scaleAndAdd([],p,d,best[i]*strength);
      }
      lastPower=power;
      if(moves.length)changed=true;
    }
    return {add,output,finish(){
      if(!changed)throw Error('笔刷范围内没有顶点，请增大半径或先细分');
      output.forEach((p,i)=>{pts[i]=p;});
    }};
  }};
}
// Split each edge once, including both faces on a material boundary.
function refinePatch(points,indices,groups,{xyz,radius,mirrorX,facing,trail=[]}){
  const pts=points.map(([x,y,z])=>[1000*x,-1000*z,1000*y]);
  const visible=frontLayer(pts,indices,facing);
  const centers=[xyz,...trail],r2=radius*radius;
  const reflected=mirrorX&&facing?frontLayer(pts,indices,[-facing[0],facing[1],facing[2]]):visible;
  const near=new Uint8Array(pts.length);
  const edge=[],point=[],delta=[];
  for(const [j,b] of centers.entries()){
    const a=centers[j-1]||b;
    vec3.sub(edge,b,a);
    const len=vec3.squaredLength(edge);
    const min=vec3.min([],a,b).map(x=>x-radius),max=vec3.max([],a,b).map(x=>x+radius);
    for(let i=0;i<pts.length;i++){
      if(near[i])continue;
      const v=pts[i];
      if(v[1]<min[1]||v[1]>max[1]||v[2]<min[2]||v[2]>max[2])continue;
      for(let sign=1;sign>=(mirrorX?-1:1);sign-=2){
        const x=sign*v[0];
        if(x<min[0]||x>max[0])continue;
        vec3.set(delta,x-a[0],v[1]-a[1],v[2]-a[2]);
        const t=len?Math.max(0,Math.min(1,vec3.dot(delta,edge)/len)):0;
        if(vec3.squaredLength(vec3.scaleAndAdd(point,delta,edge,-t))<=r2&&(sign===1?visible:reflected)(i)){
          near[i]=1;break;
        }
      }
    }
  }
  const ids=new Map(),key=points.map(p=>{
    const k=p.join(',');
    if(!ids.has(k))ids.set(k,ids.size);
    return ids.get(k);
  });
  const mid=new Map();
  function split(a,b){
    if(!near[a]&&!near[b]||vec3.distance(pts[a],pts[b])<radius*.18)return;
    const k=Math.min(key[a],key[b])*points.length+Math.max(key[a],key[b]);
    if(!mid.has(k))mid.set(k,output.push(vec3.lerp([],points[a],points[b],.5))-1);
    return mid.get(k);
  }
  const output=points.slice(),faces=[],labels=[];
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    const x=split(a,b),y=split(b,c),z=split(c,a);
    const push=(...t)=>{faces.push(...t);for(let j=0;j<t.length;j+=3)labels.push(groups[i/3]);};
    if(x&&y&&z)push(a,x,z,x,b,y,z,y,c,x,y,z);
    else if(x&&y)push(b,y,x,x,y,c,a,x,c);
    else if(y&&z)push(c,z,y,y,z,a,b,y,a);
    else if(z&&x)push(a,x,z,z,x,b,c,z,b);
    else if(x)push(a,x,c,x,b,c);
    else if(y)push(b,y,a,y,c,a);
    else if(z)push(c,z,b,z,a,b);
    else push(a,b,c);
    if(labels.length>330000)throw Error('局部细分超过 33 万面，请减小半径或先减面');
  }
  return {points:output,indices:faces,groups:labels};
}
module.exports={validateStroke,brushMesh,refinePatch};
