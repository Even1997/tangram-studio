import {operation,numericList,splitTop,transformOf} from '../core/model-steps.cjs';
import {mat4,vec3} from 'gl-matrix';

const names={tube:'轨迹',sweep:'扫掠',deform:'变形路径',extrude2d:'拉伸',revolve:'旋转轮廓',loft:'放样',sheet:'曲面'};
const points=(rows,d)=>Array.isArray(rows)&&rows.length>1&&rows.every(row=>Array.isArray(row)&&row.length===d&&row.every(Number.isFinite));
const tuples=rows=>'['+rows.map(row=>'('+row.join(',')+')').join(',')+']';
const number=n=>Number(n.toFixed(4));

// Only bind literal control points. A hand-written macro or formula stays editable as source.
export function profileOf(expr){
  const {name,args}=operation(expr);
  if(!Object.hasOwn(names,name))return;
  const opts={};
  const free=[];
  for(const a of args){
    const pair=splitTop(a,'=');
    if(pair.length===2)opts[pair[0]]=pair[1];else free.push(a);
  }
  const spec={name,opts,sets:[],kind:'line',samples:32,degree:3};
  const add=(title,rows,d,plane='xyz',z=0)=>{
    if(!points(rows,d)||!Number.isFinite(z))throw Error();
    spec.sets.push({title,rows,plane,z});
  };
  try{
    if(['sweep','tube','deform'].includes(name)){
      if(name==='deform'&&!/^['"]curve['"]$/.test(free[0]))return;
      const raw=name==='deform'?opts.path:free[name==='tube'?0:1];
      const path=operation(raw);
      if(['bezier','nurbs','bspline'].includes(path.name)){
        spec.kind=path.name==='bspline'?'nurbs':path.name;
        add('路径',numericList(path.args[0]),3);
        for(const entry of path.args.slice(1)){
          const [key,value]=splitTop(entry,'=');
          if(key==='weights')spec.weights=numericList(value);
          else if(key==='degree')spec.degree=Number(value);
          else if(key==='segs')spec.samples=Number(value);
          else return;
        }
      }else add('路径',numericList(raw),3);
      const length=spec.sets[0].rows.length;
      spec.weights??=Array(length).fill(1);
      if(!Number.isInteger(spec.samples)||!Number.isInteger(spec.degree)||!Array.isArray(spec.weights)||spec.weights.length!==length||!spec.weights.every(Number.isFinite))return;
      if(name==='sweep')add('截面',numericList(free[0]),2,'xy');
      if(name==='tube'&&free[1])opts.r=free[1];
    }else if(name==='extrude2d'){
      const z0=Number(free[1]),z1=Number(free[2]);
      if(!Number.isFinite(z1))return;
      spec.z1=z1;
      add('外轮廓',numericList(free[0]),2,'xy',z0);
      if(opts.holes)numericList(opts.holes).forEach((rows,i)=>add('内孔 '+(i+1),rows,2,'xy',z0));
    }else if(name==='revolve')add('截面',numericList(free[0]),2,'xz');
    else if(name==='loft')numericList(free[0]).forEach(([z,rows],i)=>add('截面 '+(i+1),rows,2,'xy',z));
    else numericList(free[0]).forEach((rows,i)=>add('第 '+(i+1)+' 行',rows,3));
    if(!spec.sets.length)return;
    return spec;
  }catch{return;}
}

export function profileExpr({name,sets,opts:values,kind,samples,degree,weights,z1}){
  const opts={...values},rows=sets[0].rows,args=[];
  if(name==='tube'||name==='sweep'||name==='deform'){
    let path=tuples(rows);
    if(kind!=='line'){
      const extras=kind==='nurbs'?', degree='+degree+', weights=['+weights.join(',')+']':'';
      path=kind+'('+path+extras+', segs='+samples+')';
    }
    if(name==='deform'){args.push('"curve"');opts.path=path;}
    else{
      if(name==='sweep')args.push(tuples(sets[1].rows));
      args.push(path);
    }
  }else if(name==='extrude2d'){
    args.push(tuples(rows),sets[0].z,z1);
    if(sets.length>1)opts.holes='['+sets.slice(1).map(s=>tuples(s.rows)).join(',')+']';
    else delete opts.holes;
  }else if(name==='loft')args.push('['+sets.map(s=>'('+s.z+','+tuples(s.rows)+')').join(',')+']');
  else if(name==='sheet')args.push('['+sets.map(s=>tuples(s.rows)).join(',')+']');
  else args.push(tuples(rows));
  for(const [key,value] of Object.entries(opts))args.push(key+'='+value);
  return name+'('+args.join(', ')+')';
}
export function profileHandles(set,following,origin){
  const m=transformOf(following);
  if(!m)return;
  if(origin)mat4.translate(m,m,origin);
  const inv=mat4.invert([],m);
  if(!inv)return;
  const {plane,rows,z}=set;
  return {corners:rows.map(([a,b,c])=>vec3.transformMat4([],plane==='xz'?[a,0,b]:[a,b,c??z],m)),
    local(point){
      const [x,y,h]=vec3.transformMat4([],point,inv).map(number);
      return plane==='xz'?[x,h]:plane==='xy'?[x,y]:[x,y,h];
    }};
}
