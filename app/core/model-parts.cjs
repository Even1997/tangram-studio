const {recipeOf,program}=require('./modeling.cjs');
const identifier=/^[A-Za-z_]\w{0,47}$/;
const validNumber=n=>Number.isFinite(n)&&Math.abs(n)<=100000;
function partsOf(source){
  const rows=source.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const parts=new Map();
  for(const row of rows){
    const m=row.match(/^([a-zA-Z_]\w{0,47})\s*=\s*(.+)$/);
    if(!m||parts.has(m[1]))return null;
    parts.set(m[1],m[2]);
  }
  return parts;
}
// Edit named definitions, not the generated triangles. Recompile the complete change once.
function editParts(recipe,steps,selected){
  const input=recipe?recipeOf(recipe):{name:'新模型',source:'',params:[]},parts=partsOf(input.source);
  if(!parts)throw Error('部件编辑要求每行一个独立的命名部件，请先检查建模指令');
  if(!Array.isArray(steps)||!steps.length||steps.length>40)throw Error('每次可执行 1–40 项建模操作');
  for(const step of steps){
    const {op,part,xyz,expression,target,color,key,value}=step||{};
    if(op==='parameter'){
      const p=input.params.find(p=>p.key===key);
      if(!p||!validNumber(value)||value<p.min||value>p.max)throw Error('参数不存在或超出范围');
      if(selected&&[...parts].some(([name,line])=>name!==selected&&line.includes('{{'+key+'}}')))throw Error('参数影响其他部件，请改为单独修改选中部件');
      p.value=value;continue;
    }
    if(typeof part!=='string'||!identifier.test(part))throw Error('请指定有效部件 ID');
    if(selected&&part!==selected)throw Error('只能修改选中的部件：'+selected);
    if(op==='add'?parts.has(part):!parts.has(part))throw Error('部件已存在或找不到：'+part);
    const prior=parts.get(part);
    if(['add','replace','append'].includes(op)){
      if(typeof expression!=='string'||!expression.trim()||/[\r\n;]/.test(expression)||expression.length>4000)throw Error('请提供单行 Sculta 表达式');
      parts.set(part,op==='append'?prior+' | '+expression:expression);
    }else if(op==='remove'){
      parts.delete(part);
    }else if(op==='duplicate'){
      if(typeof target!=='string'||!identifier.test(target)||parts.has(target))throw Error('请指定新的部件 ID');
      parts.set(target,prior);
    }else if(['move','scale','rotate'].includes(op)){
      if(!Array.isArray(xyz)||xyz.length!==3||!xyz.every(validNumber)||op==='scale'&&xyz.some(n=>n<=0))throw Error('需要三个有效的坐标值，缩放倍数须为正');
      parts.set(part,prior+' | '+op+'('+xyz.join(', ')+')');
    }else if(op==='material'){
      if(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))throw Error('需要 #RRGGBB 颜色');
      const {metallic=.1,roughness=.45}=step;
      if(![metallic,roughness].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw Error('金属度和粗糙度须在 0–1 之间');
      const rgb=color.slice(1).match(/../g).map(c=>(parseInt(c,16)/255).toFixed(5));
      parts.set(part,prior+' | mat("'+part+'_surface", color=('+rgb.join(', ')+'), metallic='+metallic+', roughness='+roughness+')');
    }else throw Error('未知的部件操作');
  }
  if(!parts.size)throw Error('至少保留一个部件');
  const source=[...parts].map(([id,line])=>id+' = '+line).join('\n');
  const result=recipeOf({...input,source,params:input.params.filter(p=>source.includes('{{'+p.key+'}}'))});
  program(result);
  return result;
}
module.exports={partsOf,editParts};
