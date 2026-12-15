const {vec3}=require('gl-matrix');
const earcut=require('earcut');
const Clipper=require('clipper-lib');
const sub=(a,b)=>vec3.sub([],a,b),cross=(a,b)=>vec3.cross([],a,b),dot=vec3.dot;
const unit=v=>vec3.normalize([],v),along=(p,n,d)=>vec3.scaleAndAdd([],p,n,d);
const number=v=>Number.isFinite(v)&&Math.abs(v)<=100000;
const vector=p=>Array.isArray(p)&&p.length===3&&p.every(number);

function validateFace({op,xyz,normal,inset=0,depth,end,delta,bevel,segments,bounds,extra}){
  if(extra!==undefined&&(!Array.isArray(extra)||extra.length>127||!['vertex','edge'].includes(op)||
    !extra.every(item=>Array.isArray(item)&&item.length===(op==='edge'?2:1)&&item.every(vector))))
    throw Error('点或边的附加选区无效，每次最多选择 128 项');
  if(bounds!==undefined&&(!Array.isArray(bounds)||bounds.length!==2||!bounds.every(vector)||bounds[0].some((v,i)=>v>=bounds[1][i])))
    throw Error('选区基准需要原部件的最小和最大坐标');
  if(segments!==undefined&&(!Number.isInteger(segments)||segments<1||segments>32||op!=='edge'||bevel===undefined))
    throw Error('倒角分段须为 1–32 的整数，且需指定单边倒角宽度');
  if(op==='vertex'||op==='edge'){
    if(!vector(xyz)||op==='edge'&&(!vector(end)||!vec3.distance(end,xyz)))throw Error('请提供顶点或边的两个不同端点');
    if(bevel!==undefined){
      if(op!=='edge'||!number(bevel)||bevel<=0||delta!==undefined)throw Error('单边倒角需要正宽度，不可同时移动');
    }else if(!vector(delta)||!delta.some(Boolean))throw Error('请指定非零位移');
    return;
  }
  if(op!=='face')throw Error('请选择点、边或面');
  if(!vector(xyz)||!vector(normal)||!vec3.length(normal))throw Error('请提供面上的点和外法线');
  if(!number(inset)||inset<0||!number(depth)||!depth)throw Error('内缩不能为负，深度不能为零');
}

function meshBounds(pts){
  const min=pts[0].slice(),max=min.slice();
  for(const p of pts){
    vec3.min(min,min,p);vec3.max(max,max,p);
  }
  return [min,max];
}

// Join normal seams before walking the shared half edges of a single plane.
function surfaceMesh(count,read,indices){
  const pts=[],seen=new Map();
  const ids=Array.from({length:count},(_,i)=>{
    const p=read(i),key=p.join(',');
    if(!seen.has(key))seen.set(key,pts.push(p)-1);
    return seen.get(key);
  });
  const faces=Array.from({length:indices.length/3},(_,i)=>[ids[indices[i*3]],ids[indices[i*3+1]],ids[indices[i*3+2]]]);
  return {pts,faces};
}
function faceNeighbors({pts,faces}){
  const edges=new Map();
  const key=(a,b)=>a*pts.length+b;
  for(const f of faces)for(let i=0;i<3;i++)edges.set(key(f[i],f[(i+1)%3]),f);
  return (a,b)=>edges.get(key(b,a));
}
function planarFace(mesh,xyz,normal,seed,adjacent){
  const {pts,faces}=mesh,n=unit(normal);
  function aligned(face){
    const [a,b,c]=face.map(i=>pts[i]);
    return Math.abs(dot(sub(xyz,a),n))<=.002&&dot(unit(cross(sub(b,a),sub(c,a))),n)>=.9999999;
  }
  if(!seed)for(const face of faces){
    if(!aligned(face))continue;
    let inside=true;
    for(let i=0;i<3;i++){
      const j=face[i],k=face[(i+1)%3],edge=sub(pts[k],pts[j]);
      if(dot(cross(edge,sub(xyz,pts[j])),n)<-.001*vec3.length(edge))inside=false;
    }
    if(inside){seed=face;break;}
  }
  if(!seed)throw Error('没有找到指定平面，请在面内重新选择');
  adjacent??=faceNeighbors(mesh);
  const selected=new Set([seed]),rim=new Map();
  let area=0;
  for(const f of selected){
    const [a,b,c]=f.map(i=>pts[i]);
    area+=vec3.length(cross(sub(b,a),sub(c,a)))/2;
    for(let i=0;i<3;i++){
      const j=f[i],k=f[(i+1)%3],next=adjacent(j,k);
      if(next&&(selected.has(next)||aligned(next)))selected.add(next);
      else{
        if(rim.has(j))throw Error('边界相接，请选择轮廓互不接触的平面');
        rim.set(j,k);
      }
    }
  }
  const loops=[];
  let outer;
  for(const start of [...rim.keys()]){
    if(!rim.has(start))continue;
    const loop=[];
    let cur=start,signed=0;
    while(rim.has(cur)){
      loop.push(cur);
      const next=rim.get(cur);
      signed+=dot(n,cross(sub(pts[cur],xyz),sub(pts[next],xyz)));
      rim.delete(cur);cur=next;
    }
    if(cur!==start||loop.length<3||!signed)throw Error('面轮廓未闭合，请重新选面');
    if(signed>0){
      if(outer)throw Error('请选择单个相连平面');
      outer=loop;
    }else loops.push(loop);
  }
  if(!outer)throw Error('没有找到外轮廓，请重新选面');
  return {selected,loops:[outer,...loops],n,area};
}

// Offset each corner along its angle bisector so the border is measured perpendicularly.
function offsetLoop(points,n,width){
  const normals=points.map((p,i)=>unit(cross(n,sub(points[(i+1)%points.length],p))));
  const inner=points.map((p,i)=>{
    const a=normals[(i+points.length-1)%points.length],b=normals[i];
    if(dot(a,b)<-.99999)throw Error('内缩拐角过窄，请调整轮廓');
    return along(p,vec3.add([],a,b),width/(1+dot(a,b)));
  });
  if(inner.some((p,i)=>dot(sub(inner[(i+1)%points.length],p),sub(points[(i+1)%points.length],points[i]))<=0))
    throw Error('内缩量过大，已超出平面边界');
  return inner;
}

// Clip just the two endpoint fans. Never cut another part of the mesh with the same plane.
function chamfer(mesh,[u,v],width,segments=1){
  const pts=mesh.pts.slice(),faces=[],rim=[],cuts=new Map();
  const shared=mesh.faces.filter(f=>f.includes(u)&&f.includes(v));
  if(shared.length!==2)throw Error('倒角需要两个相邻面');
  const [a,b]=shared.map(f=>{
    const [p,q,r]=f.map(i=>pts[i]);
    return unit(cross(sub(q,p),sub(r,p)));
  });
  const n=unit(vec3.add([],a,b)),d=width*Math.sqrt(Math.max(0,(1-dot(a,b))/2));
  if(d<1e-6||dot(a,b)<-.99999)throw Error('请选择向外凸起的棱边');
  const outside=i=>i===u||i===v;
  function cut(i,j){
    if(!outside(i))[i,j]=[j,i];
    const key=i*mesh.pts.length+j;
    if(cuts.has(key))return cuts.get(key);
    const edge=sub(pts[j],pts[i]),span=-dot(edge,n);
    if(span<=d+1e-6)throw Error('请选择完整凸棱，或减小倒角宽度');
    const id=pts.push(along(pts[i],edge,d/span))-1;
    cuts.set(key,id);return id;
  }
  for(const f of mesh.faces){
    if(!f.some(outside)){faces.push(f);continue;}
    let start,end;
    const polygon=[];
    for(let k=0;k<3;k++){
      const i=f[k],j=f[(k+1)%3];
      if(!outside(i))polygon.push(i);
      if(outside(i)===outside(j))continue;
      const p=cut(i,j);
      polygon.push(p);
      if(outside(i))start=p;else end=p;
    }
    rim.push([start,end]);
    for(let k=2;k<polygon.length;k++)faces.push([polygon[0],polygon[k-1],polygon[k]]);
  }
  if(segments>1){
    const cap=roundEdge(pts,[...cuts.values()],u,v,n,d,width,segments);
    return {pts,faces:faces.concat(cap),cap};
  }
  const center=[0,0,0];
  for(const i of cuts.values())vec3.add(center,center,pts[i]);
  const mid=pts.push(vec3.scale(center,center,1/cuts.size))-1;
  const cap=rim.map(([i,j])=>{
    if(dot(cross(sub(pts[i],center),sub(pts[j],center)),n)<=0)throw Error('此处倒角会重叠，请改选凸棱');
    return [i,j,mid];
  });
  return {pts,faces:faces.concat(cap),cap};
}

// The two long cut lines may contain extra vertices from the original triangulation.
// Keep every one of them, and stop each circular strip at the actual end planes.
function roundEdge(pts,ids,u,v,n,d,width,segments){
  const axis=unit(sub(pts[v],pts[u])),side=cross(axis,n);
  const half=Math.asin(Math.min(1,d/width)),radius=width/Math.tan(half);
  const span=width*Math.cos(half),eps=Math.min(span*.001,1e-5);
  const lateral=i=>dot(sub(pts[i],pts[u]),side);
  const rails=[-1,1].map(sign=>ids.filter(i=>Math.abs(lateral(i)-sign*span)<eps)
    .sort((i,j)=>dot(sub(pts[i],pts[j]),axis)));
  const invalid=()=>{throw Error('棱边两端需要平整端面，请改选完整凸棱或使用斜切');};
  if(rails.some(row=>row.length<2))invalid();
  const ends=[u,v].map((id,k)=>{
    const p=pts[id],a=pts[rails[0].at(-k)],b=pts[rails[1].at(-k)];
    const normal=unit(cross(sub(a,p),sub(b,p))),slope=dot(normal,axis);
    if(Math.abs(slope)<1e-5)invalid();
    return {p,normal,slope,chord:[]};
  });
  for(const i of ids){
    if(Math.abs(Math.abs(lateral(i))-span)<eps)continue;
    const end=ends.find(e=>Math.abs(dot(e.normal,sub(pts[i],e.p)))<eps);
    if(!end||Math.abs(lateral(i))>span)invalid();
    end.chord.push(i);
  }
  const strips=[rails[0]],cap=[];
  for(let i=1;i<segments;i++){
    const angle=half*(2*i/segments-1);
    const offset=along(vec3.scale([],side,radius*Math.sin(angle)),n,radius*(Math.cos(angle)-Math.cos(half))-d);
    const row=ends.map(({p,normal,slope})=>pts.push(along(vec3.add([],p,offset),axis,-dot(normal,offset)/slope))-1);
    if(dot(sub(pts[row[1]],pts[row[0]]),axis)<=0)invalid();
    strips.push(row);
  }
  strips.push(rails[1]);
  function patch(loop){
    const center=loop.reduce((sum,i)=>vec3.add(sum,sum,pts[i]),[0,0,0]);
    const mid=pts.push(vec3.scale(center,center,1/loop.length))-1;
    loop.forEach((i,j)=>cap.push([i,loop[(j+1)%loop.length],mid]));
  }
  for(let i=1;i<strips.length;i++)patch([...strips[i],...strips[i-1].slice().reverse()]);
  ends.forEach(({chord},k)=>{
    const loop=strips.map(row=>row.at(-k)).concat(chord.sort((i,j)=>lateral(j)-lateral(i)));
    patch(k?loop:loop.reverse());
  });
  return cap;
}

// Intersect a convex solid with the chord planes of all selected fillets.
// Shared cuts keep adjacent strips welded, including where three ridges meet.
function bevelSet(mesh,groups,width,segments){
  const pts=mesh.pts.slice(),planes=[],eps=1e-6;
  if(groups.length*segments*mesh.faces.length>2000000)throw Error('选区过密，请减少棱边或圆角分段');
  for(const [u,v] of groups){
    const normals=mesh.faces.filter(f=>f.includes(u)&&f.includes(v)).map(f=>{
      const [a,b,c]=f.map(i=>pts[i]);
      return unit(cross(sub(b,a),sub(c,a)));
    });
    const [a,b]=normals,cos=b&&dot(a,b);
    if(normals.length!==2||Math.abs(cos)>.999999)throw Error('请选取完整凸棱');
    if(pts.some((p,i)=>i!==u&&i!==v&&normals.every(n=>dot(n,sub(p,pts[u]))>-eps)))throw Error('多边倒角需要完整凸棱，请拆分选区');
    const half=Math.acos(cos)/2,mid=unit(vec3.add([],a,b)),side=unit(sub(b,a));
    const r=width/Math.tan(half),center=along(pts[u],mid,-r/Math.cos(half));
    for(let k=0;k<segments;k++){
      const theta=half*((2*k+1)/segments-1);
      const n=along(vec3.scale([],mid,Math.cos(theta)),side,Math.sin(theta));
      planes.push([n,dot(n,center)+r*Math.cos(half/segments),u,v]);
    }
  }
  let polygons=mesh.faces.slice();
  for(const [n,h,u,v] of planes){
    if(mesh.pts.some((p,i)=>i!==u&&i!==v&&dot(p,n)>h-eps))throw Error('倒角将跨过相邻顶点，请减小宽度');
    const edges=new Map(),rim=new Set(),next=[];
    for(const f of polygons){
      const clipped=[];
      for(let i=0;i<f.length;i++){
        const a=f[i],b=f[(i+1)%f.length],x=dot(pts[a],n)-h,y=dot(pts[b],n)-h;
        if(x<=eps)clipped.push(a);
        if(Math.abs(x)<=eps)rim.add(a);
        if(x>eps&&y< -eps||x< -eps&&y>eps){
          const key=a<b?a+':'+b:b+':'+a;
          if(!edges.has(key))edges.set(key,pts.push(vec3.lerp([],pts[a],pts[b],x/(x-y)))-1);
          clipped.push(edges.get(key));rim.add(edges.get(key));
        }
      }
      if(clipped.length>=3)next.push(clipped);
    }
    if(rim.size<3)throw Error('相邻倒角相交，请减小宽度');
    const ids=[...rim],center=ids.reduce((p,i)=>along(p,pts[i],1/ids.length),[0,0,0]);
    const x=unit(sub(pts[ids[0]],center)),y=cross(n,x);
    const angle=i=>Math.atan2(dot(sub(pts[i],center),y),dot(sub(pts[i],center),x));
    next.push(ids.sort((a,b)=>angle(a)-angle(b)));
    polygons=next;
  }
  const faces=[];
  for(const f of polygons){
    if(f.length===3){faces.push(f);continue;}
    const center=pts.push(f.reduce((p,i)=>along(p,pts[i],1/f.length),[0,0,0]))-1;
    f.forEach((i,j)=>faces.push([i,f[(j+1)%f.length],center]));
  }
  return {pts,faces,ids:groups.flat()};
}

function moveVertices(mesh,changed,delta){
  const pts=mesh.pts.slice();
  for(const i of changed)pts[i]=vec3.add([],pts[i],delta);
  for(const f of mesh.faces){
    if(!f.some(i=>changed.has(i)))continue;
    const [a,b,c]=f.map(i=>pts[i]),[x,y,z]=f.map(i=>mesh.pts[i]);
    if(dot(cross(sub(b,a),sub(c,a)),cross(sub(y,x),sub(z,x)))<=0)
      throw Error('移动距离过大，侧面会翻转');
  }
  return {pts,faces:mesh.faces};
}

// Clip the back surface to the actual pocket footprint. Depth varies linearly
// inside each triangle, so the minimum occurs at a clipped vertex.
function pocketThickness(mesh,origin,x,y,n,flat,triangles){
  const floor=[];
  for(let i=0;i<triangles.length;i+=3){
    const points=triangles.slice(i,i+3).map(j=>[flat[2*j],flat[2*j+1]]);
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
    floor.push({points,left:Math.min(...xs),right:Math.max(...xs),bottom:Math.min(...ys),top:Math.max(...ys)});
  }
  const projected=mesh.pts.map(p=>{
    const v=sub(p,origin);
    return [dot(v,x),dot(v,y),-dot(v,n)];
  });
  let limit=Infinity;
  for(const face of mesh.faces){
    const a=projected[face[0]],b=projected[face[1]],c=projected[face[2]];
    if(Math.min(a[2],b[2],c[2])>=limit||Math.max(a[2],b[2],c[2])<=1e-6)continue;
    if((b[0]-a[0])*(c[1]-a[1])>=(b[1]-a[1])*(c[0]-a[0]))continue;
    const l=Math.min(a[0],b[0],c[0]),r=Math.max(a[0],b[0],c[0]);
    const lo=Math.min(a[1],b[1],c[1]),hi=Math.max(a[1],b[1],c[1]);
    for(const {points,left,right,bottom,top} of floor){
      if(l>right||r<left||lo>top||hi<bottom)continue;
      let polygon=[a,b,c];
      for(let k=0;k<3&&polygon.length;k++){
        const u=points[k],v=points[(k+1)%3];
        const side=p=>(v[0]-u[0])*(p[1]-u[1])-(v[1]-u[1])*(p[0]-u[0]);
        const clipped=[];
        let p=polygon.at(-1),d=side(p);
        for(const q of polygon){
          const e=side(q);
          if((d<0)!==(e<0))clipped.push(vec3.lerp([],p,q,d/(d-e)));
          if(e>=0)clipped.push(q);
          p=q;d=e;
        }
        polygon=clipped;
      }
      for(const p of polygon)if(p[2]>1e-6)limit=Math.min(limit,p[2]);
    }
  }
  if(!Number.isFinite(limit))throw Error('未找到槽底下方的实体，请检查网格是否封闭');
  return limit;
}

function editFace(mesh,options,selection){
  validateFace(options);
  const {op,normal,inset=0,depth,delta,bevel,bounds}=options;
  let {xyz,end,extra=[]}=options;
  if(bounds&&!selection){
    const [min,max]=meshBounds(mesh.pts);
    const locate=p=>p.map((v,i)=>min[i]+(v-bounds[0][i])*(max[i]-min[i])/(bounds[1][i]-bounds[0][i]));
    xyz=locate(xyz);
    extra=extra.map(group=>group.map(locate));
    if(op==='edge')end=locate(end);
  }
  if(op!=='face'){
    const groups=[op==='vertex'?[xyz]:[xyz,end],...extra].map(group=>{
      const ids=group.map(p=>mesh.pts.findIndex(v=>vec3.distance(p,v)<.001));
      if(ids.includes(-1))throw Error('原选区已失效，请重新选择顶点或棱边');
      if(op==='edge'&&(ids[0]===ids[1]||!mesh.faces.some(f=>ids.every(i=>f.includes(i)))))throw Error('两个端点没有相连，请重新选择棱边');
      return ids;
    });
    const ids=groups.flat();
    if(bevel&&groups.length===1){
      try{return chamfer(mesh,ids,bevel,options.segments);}
      catch(error){
        if(!error.message.includes('平整端面'))throw error;
        // At an irregular end the existing faces, not a guessed end plane, trim each strip.
        return bevelSet(mesh,groups,bevel,options.segments);
      }
    }
    if(bevel)return bevelSet(mesh,groups,bevel,options.segments||1);
    return {...moveVertices(mesh,new Set(ids),delta),ids};
  }
  const {selected,n,loops}=selection||planarFace(mesh,xyz,normal);
  if(!inset){
    const changed=new Set();
    for(const f of selected)for(const i of f)changed.add(i);
    return {...moveVertices(mesh,changed,vec3.scale([],n,depth)),cap:[...selected]};
  }
  const pts=mesh.pts.slice(),faces=mesh.faces.filter(f=>!selected.has(f));
  const x=unit(sub(pts[loops[0][1]],pts[loops[0][0]])),y=cross(n,x);
  if(loops.length===1){
    const split=splitPocket(mesh,loops[0],pts,faces,x,y,n,inset,depth);
    if(split)return split;
  }
  const flat=[],caps=[],holes=[];
  for(const loop of loops){
    if(caps.length)holes.push(caps.length);
    const inner=offsetLoop(loop.map(i=>pts[i]),n,inset);
    const ring=inner.map(p=>pts.push(p)-1);
    const cap=inner.map(p=>pts.push(along(p,n,depth))-1);
    for(let i=0;i<loop.length;i++){
      const j=(i+1)%loop.length;
      faces.push([loop[i],loop[j],ring[j]],[loop[i],ring[j],ring[i]]);
      faces.push([ring[i],ring[j],cap[j]],[ring[i],cap[j],cap[i]]);
      const p=sub(inner[i],pts[loops[0][0]]);
      flat.push(dot(p,x),dot(p,y));
      caps.push(cap[i]);
    }
  }
  const triangles=earcut(flat,holes),top=[];
  if(triangles.length!==3*(caps.length+2*holes.length-2)||earcut.deviation(flat,holes,2,triangles)>1e-6)
    throw Error('内缩后边界或孔洞相交，请减小留边宽度');
  let thickness;
  if(depth<0){
    thickness=selection?.pocket?.inset===inset?selection.pocket.thickness:
      pocketThickness(mesh,pts[loops[0][0]],x,y,n,flat,triangles);
    if(selection)selection.pocket={inset,thickness};
    if(-depth>=thickness-.00001)throw Error('槽深会挖穿，选区最薄处约 '+Number(thickness.toFixed(4))+' mm，请减小深度或增加留边');
  }
  for(let i=0;i<triangles.length;i+=3)top.push([caps[triangles[i]],caps[triangles[i+1]],caps[triangles[i+2]]]);
  return {pts,faces:faces.concat(top),cap:top,thickness};
}
// A neck narrower than twice the margin separates a pocket into islands.
// Triangulate the border with one hole per island; do not bridge the slot.
function splitPocket(mesh,loop,pts,faces,x,y,n,inset,depth){
  const origin=pts[loop[0]],scale=1e5;
  const flat=loop.flatMap(i=>[dot(sub(pts[i],origin),x),dot(sub(pts[i],origin),y)]);
  const offset=new Clipper.ClipperOffset(32);
  const path=loop.map((_,i)=>({X:Math.round(flat[2*i]*scale),Y:Math.round(flat[2*i+1]*scale)}));
  offset.AddPath(path,Clipper.JoinType.jtMiter,Clipper.EndType.etClosedPolygon);
  const result=[];
  offset.Execute(result,-inset*scale);
  if(!result.length)throw Error('内缩量过大，已超出平面边界');
  if(result.length===1&&result[0].length===loop.length)return;
  const holes=[],rim=loop.slice(),cap=[];
  let thickness=Infinity;
  for(const segment of result){
    if(!Clipper.Clipper.Orientation(segment))throw Error('内缩产生嵌套轮廓，请减小宽度');
    const region=segment.flatMap(p=>[p.X/scale,p.Y/scale]);
    const ids=segment.map(({X,Y})=>pts.push(along(along(origin,x,X/scale),y,Y/scale))-1);
    const floor=ids.map(i=>pts.push(along(pts[i],n,depth))-1);
    holes.push(rim.length);rim.push(...ids);flat.push(...region);
    ids.forEach((a,i)=>{
      const j=(i+1)%ids.length;
      faces.push([a,ids[j],floor[j]],[a,floor[j],floor[i]]);
    });
    const t=earcut(region);
    if(depth<0)thickness=Math.min(thickness,pocketThickness(mesh,origin,x,y,n,region,t));
    for(let i=0;i<t.length;i+=3)cap.push([floor[t[i]],floor[t[i+1]],floor[t[i+2]]]);
  }
  if(-depth>=thickness-.00001)throw Error('槽深会挖穿，请减小深度');
  const border=earcut(flat,holes);
  if(earcut.deviation(flat,holes,2,border)>1e-6)throw Error('内缩后轮廓相交，请减小留边宽度');
  for(let i=0;i<border.length;i+=3)faces.push([rim[border[i]],rim[border[i+1]],rim[border[i+2]]]);
  return {pts,faces:faces.concat(cap),cap,thickness:depth<0?thickness:undefined};
}
module.exports={validateFace,surfaceMesh,meshBounds,faceNeighbors,planarFace,editFace};
