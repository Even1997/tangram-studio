// Sculta expressions can contain nested pipes, lists, comprehensions and quoted labels.
// Split only at the requested depth. The engine still parses and validates the actual code.
function splitTop(text,delimiter=','){
  const items=[];
  let start=0,depth=0,quote='';
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quote){
      if(c==='\\')i++;
      else if(c===quote)quote='';
    }else if(c==='"'||c==="'")quote=c;
    else if('([{'.includes(c))depth++;
    else if(')]}'.includes(c))depth--;
    else if(!depth&&c===delimiter){items.push(text.slice(start,i).trim());start=i+1;}
  }
  items.push(text.slice(start).trim());
  return items;
}
function operation(expr){
  const m=expr.match(/^(\w+)\s*\((.*)\)$/);
  if(!m)return {name:expr,args:[]};
  return {name:m[1],args:m[2].trim()?splitTop(m[2]):[]};
}
function stages(line){
  const list=splitTop(line,'|');
  if(list.length>1&&/^group\(/.test(list.at(-1)))list.pop();
  return list.map((s,index)=>{
    const disabled=index>0&&s.startsWith('skip_step(')&&s.endsWith(')');
    const expression=disabled?s.slice(10,-1):s;
    return {index,expression,disabled};
  });
}
function editStage(line,{index,action,expression,to}){
  const list=stages(line),item=list[index];
  if(!Number.isInteger(index)||!item||index===0&&action!=='replace')throw Error('请选择可编辑的步骤；原形只能替换');
  if(action==='replace'){
    if(typeof expression!=='string'||!expression.trim()||expression.length>32000||/[\r\n;]/.test(expression)||
      splitTop(expression,'|').length!==1||splitTop(expression,'#').length!==1||/^(?:skip_step|group)\s*\(/.test(expression.trim()))
      throw Error('请提供单个步骤，分组请使用部件分组');
    item.expression=expression.trim();
  }else if(action==='toggle')item.disabled=!item.disabled;
  else if(action==='remove')list.splice(index,1);
  else if(action==='move'){
    if(!Number.isInteger(to)||to<1||to>=list.length)throw Error('步骤位置超出范围');
    list.splice(index,1);list.splice(to,0,item);
  }else throw Error('请选择修改、停用、移动或移除步骤');
  return list.map(s=>s.disabled?'skip_step('+s.expression+')':s.expression).join(' | ');
}
function enabledSource(source){
  if(!source.includes('skip_step('))return source;
  return source.split('\n').map(row=>{
    if(!row.includes('skip_step('))return row;
    const [code,...comments]=splitTop(row,'#');
    const active=splitTop(code,'|').filter((s,i)=>!i||!s.startsWith('skip_step(')||!s.endsWith(')'));
    return [active.join(' | '),...comments].join('#');
  }).join('\n');
}
function numericList(value){
  if(!value||!/^[\d.\-+eE,\s()[\]]+$/.test(value))return;
  try{
    return JSON.parse(value.replaceAll('(','[').replaceAll(')',']')
      .replace(/(^|[,\[\s-])\./g,'$10.').replace(/,\s*]/g,']'));
  }catch{return;}
}
const triple=p=>Array.isArray(p)&&p.length===3&&p.every(n=>Number.isFinite(n)&&Math.abs(n)<=100000);
function instancesOf(expr,part){
  if(!expr?.startsWith('inst('+part+','))return;
  const {args}=operation(expr);
  const options=Object.fromEntries(args.slice(1).map(s=>splitTop(s,'=')));
  if(options.name!=='"copies_'+part+'"'||Object.keys(options).some(k=>!['at','rot','name','scale'].includes(k)))return;
  const at=numericList(options.at),rot=numericList(options.rot||'[(0,0,0)]'),sc=numericList(options.scale||'1');
  if(!at?.length||!Array.isArray(at)||!at.every(triple)||!Array.isArray(rot)||!rot.every(triple)||
    ![1,at.length].includes(rot.length)||!(typeof sc==='number'||Array.isArray(sc)&&sc.length===at.length&&sc.every(triple)))return;
  return at.map((xyz,i)=>({xyz,rotation:rot[i]||rot[0],size:typeof sc==='number'?[sc,sc,sc]:sc[i]}));
}
function instanceExpr(part,copies){
  if(!copies.length||copies.length>100||copies.some(c=>!triple(c.xyz)||!triple(c.rotation)||!triple(c.size)||c.size.some(n=>n<=0)))
    throw Error('实例需要 1–100 组有效坐标、旋转角和正缩放比例');
  const list=k=>'['+copies.map(c=>'('+c[k].join(',')+')').join(',')+']';
  return 'inst('+part+',at='+list('xyz')+',rot='+list('rotation')+',scale='+list('size')+',name="copies_'+part+'")';
}
// Bounding-box coordinates alone cannot distinguish faces on a rotated symmetric solid.
function meshGuard(expr,source=''){
  const direct=splitTop(expr,'|').filter(stage=>/^(rot|rotate|mirror|cut|union|intersect|subtract|deform|remesh)\s*\(/.test(stage))
    .map(stage=>stage.replace(/\s+/g,'').replaceAll('(','[').replaceAll(')',']')).join('~');
  // Track only the named shapes and definitions actually used by this selection.
  const definitions=new Map(),used=new Set();
  for(const row of source.replace(/\r?\n\s*\|/g,' |').split('\n')){
    const m=row.match(/^\s*(?:def\s+)?(\w+)\s*(?:\([^)]*\)\s*)?=(.*)$/);
    if(m)definitions.set(m[1]+(/^\s*def\s/.test(row)?'(':''),m[2].split('#')[0].replace(/"[^"]*"/g,''));
  }
  const pending=[expr];
  let stamp=2166136261;
  while(pending.length){
    for(const token of pending.pop().match(/[A-Za-z_]\w*(?:\s*\()?/g)||[]){
      const name=token.replace(/\s/g,'');
      if(used.has(name)||!definitions.has(name))continue;
      used.add(name);
      const value=definitions.get(name);
      for(const c of name+'='+value.replace(/\s/g,''))stamp=Math.imul(stamp^c.charCodeAt(0),16777619);
      pending.push(value);
    }
  }
  return direct+(used.size?'~ref'+(stamp>>>0):'');
}
function transformOf(following,allowSculpt=false){
  const {mat4}=require('gl-matrix');
  const m=mat4.create();
  for(const {expression,disabled} of following){
    if(disabled)continue;
    const {name,args}=operation(expression);
    if(['deform','bend','twist','lattice'].includes(name)||!allowSculpt&&['mesh_edit','sculpt'].includes(name))return;
    if(!['move','translate','scale','rot','rotate'].includes(name))continue;
    const v=args.map(Number);
    if(!v.every(Number.isFinite))return;
    const t=mat4.create();
    if(name==='scale')mat4.scale(t,t,[v[0],v[1]??v[0],v[2]??v[0]]);
    else if(name==='rot'||name==='rotate'){
      mat4.rotateZ(t,t,(v[2]||0)*Math.PI/180);
      mat4.rotateY(t,t,(v[1]||0)*Math.PI/180);
      mat4.rotateX(t,t,(v[0]||0)*Math.PI/180);
    }else if(v.length===3)mat4.translate(t,t,v);else return;
    mat4.multiply(m,t,m);
  }
  return m;
}
module.exports={splitTop,operation,stages,editStage,enabledSource,numericList,instancesOf,instanceExpr,meshGuard,transformOf};
