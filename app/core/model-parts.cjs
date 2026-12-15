const {recipeOf,program}=require('./modeling.cjs');
const {validateStroke}=require('./model-stroke.cjs');
const {headFrame,headPose}=require('./model-character.cjs');
const {validateFace}=require('./model-face.cjs');
const {editStage,instancesOf,instanceExpr,meshGuard,enabledSource,splitTop}=require('./model-steps.cjs');
const identifier=/^[A-Za-z_]\w{0,47}$/;
const validNumber=n=>Number.isFinite(n)&&Math.abs(n)<=100000;
// Preserve declarations in place: a function or a scalar may sit between two parts.
function parseSource(source){
  const rows=source.split(/\r?\n/),parts=new Map(),bindings=new Map();
  let last;
  for(const [index,row] of rows.entries()){
    const comment=row.match(/^(?:"(?:\\.|[^"\\])*"|[^"#])*(#.*)$/)?.[1]||'';
    const code=row.slice(0,row.length-comment.length).trimEnd();
    if(!code.trim())continue;
    if(/^\s*\|/.test(code)&&last){
      last.lines.set(index,comment);
      parts.set(last.id,parts.get(last.id)+' '+code.trim());
      continue;
    }
    last=null;
    if(/^\s*(?:def\s+\w+|inst|instance|section|clearance|features|facts)\s*\(/.test(code))continue;
    const m=code.match(/^(\s*([a-zA-Z_]\w{0,47})\s*=\s*)(.+)$/);
    if(!m||bindings.has(m[2]))return null;
    const id=m[2];
    last={id,lines:new Map([[index,comment]]),index,prefix:m[1]};
    bindings.set(id,last);
    parts.set(id,m[3]);
  }
  function write(next){
    for(const [id,{lines,prefix,index}] of bindings){
      if(next.get(id)===parts.get(id))continue;
      for(const [i,note] of lines){
        const code=i===index&&next.has(id)?prefix+next.get(id):'';
        rows[i]=note?code+(code?' ':'')+note:code||null;
      }
    }
    for(const [id,expr] of next)if(!bindings.has(id))rows.push(id+' = '+expr);
    return rows.filter(row=>row!==null).join(source.includes('\r\n')?'\r\n':'\n');
  }
  return {parts,write};
}
function partsOf(source){return parseSource(source)?.parts||null;}
const grouping=/\s*\|\s*group\(\s*"([^"\\]*)"\s*\)\s*$/;
function groupOf(expr){return expr?.match(grouping)?.[1]||'';}
// Edit named definitions, not the generated triangles. Recompile the complete change once.
function editParts(recipe,steps){
  const input=recipe?recipeOf(recipe):{name:'新模型',source:'',params:[]},parsed=parseSource(input.source);
  if(!parsed)throw Error('请为每个部件单独赋值并使用唯一名称，函数可用 def 定义');
  const parts=new Map(parsed.parts);
  if(!Array.isArray(steps)||!steps.length||steps.length>40)throw Error('每次可执行 1–40 项建模操作');
  if(!recipe&&steps[0]?.op!=='add')throw Error('空模型请先用 add 新建部件');
  for(const step of steps){
    const {op,axis,count,radius,part,xyz,expression,target,color,key,value}=step||{};
    if(op==='parameter'){
      const p=input.params.find(p=>p.key===key);
      if(!p||!validNumber(value)||value<p.min||value>p.max)throw Error('参数不存在或超出范围');
      const joint=/^(raise|bend|knee)(L|R)$/.exec(key);
      if(joint){
        const index=(joint[1]==='knee'?2:0)+(joint[2]==='R'?1:0);
        for(const target of input.params)if(target.key.startsWith('ik'+index))target.value=0;
      }
      p.value=value;continue;
    }
    if(typeof part!=='string'||!identifier.test(part))throw Error('请指定有效部件 ID');
    if(op==='add'?parts.has(part):!parts.has(part))throw Error('部件已存在或找不到：'+part);
    const current=parts.get(part),group=groupOf(current),prior=current?.replace(grouping,'');
    const guard=expr=>{
      const fill=s=>s.replace(/{{(\w+)}}/g,(_,key)=>input.params.find(p=>p.key===key)?.value);
      const rows=enabledSource(parsed.write(parts)).split('\n');
      const index=rows.findIndex(s=>s.split('=')[0].trim()===part);
      return meshGuard(fill(enabledSource('part = '+expr).slice(7)),fill(rows.slice(0,index).join('\n')));
    };
    const assign=expr=>parts.set(part,expr+(group?' | group("'+group+'")':''));
    if(op==='group'){
      const path=step.group;
      if(typeof path!=='string'||path.length>80||path&&path.split('/').some(s=>!s.trim()||!/^[-\p{L}\p{N}_ .]+$/u.test(s)))throw Error('分组路径最多 80 字，使用 / 分层，留空移出分组');
      parts.set(part,prior+(path?' | group("'+path+'")':''));
      continue;
    }
    if(['add','replace','append'].includes(op)){
      if(typeof expression!=='string'||!expression.trim()||/[\r\n;]/.test(expression)||expression.length>4000)throw Error('请提供单行 Sculta 表达式');
      if(op==='replace')parts.set(part,expression);
      else assign(op==='append'?prior+' | '+expression:expression);
    }else if(op==='stage'){
      if(step.action==='replace'&&/^mesh_edit\(\{.*\}\)$/.test(expression)){
        const m=JSON.parse(expression.slice(10,-1));
        if(m.guard===undefined){
          const prefix=splitTop(prior,'|').slice(0,step.index).join(' | ');
          assign(editStage(prior,{...step,expression:'mesh_edit('+JSON.stringify({...m,guard:guard(prefix)})+')'}));
          continue;
        }
      }
      assign(editStage(prior,step));
    }else if(['face','vertex','edge'].includes(op)){
      validateFace(step);
      const {normal,inset,depth,end,delta,bevel,segments,bounds,extra}=step;
      assign(prior+' | mesh_edit('+JSON.stringify({op,xyz,normal,inset,depth,end,delta,bevel,segments,bounds,extra,guard:guard(prior)})+')');
    }else if(op==='sculpt'||op==='densify'){
      const pose=prior.match(headPose)?.[0]||'';
      const base=prior.slice(0,prior.length-pose.length);
      if(op==='densify'){
        // Zero rotation requests linear subdivision without rounding the silhouette.
        assign(base+' | deform("twist",axis=z,angle=0,subdivs=1) | smooth()'+pose);
        continue;
      }
      validateStroke(step);
      const {brush,strength,trail=[],facing,delta,mirrorX=false,refine,pressure}=step;
      const frame=pose&&headFrame(input);
      const local=p=>frame?frame.local(p):p,vector=p=>p&&frame?frame.direction(p):p;
      const args=[brush,...local(xyz),radius,strength];
      if(trail.length||facing||delta)args.push(trail.map(local));
      if(facing||delta)args.push(vector(facing));
      if(delta)args.push(vector(delta),mirrorX);
      if(refine||pressure)args[10]={refine,pressure};
      assign(base+' | sculpt('+JSON.stringify(args).slice(1,-1)+')'+pose);
    }else if(op==='lattice'){
      const {corners}=step;
      if(!Array.isArray(corners)||corners.length!==8||!corners.every(p=>Array.isArray(p)&&p.length===3&&p.every(validNumber)))throw Error('控制笼需要 8 个三维坐标');
      assign(prior+' | deform("lattice", corners=['+corners.map(p=>'('+p.join(',')+')').join(',')+'], subdivs=1)');
    }else if(['union','subtract','intersect','fuse','conform'].includes(op)){
      if(part===target||!parts.has(target))throw Error('请选择另一个已有部件作为目标');
      const tool=parts.get(target).replace(grouping,'');
      if(op==='conform'){
        const {thickness}=step;
        if(!validNumber(thickness)||thickness<=0)throw Error('贴面厚度必须大于零');
        assign(prior+' | intersect('+tool+' | solidify('+thickness+', offset=1)) | smooth()');
        continue;
      }
      const method={union:'add',subtract:'cut',intersect:'intersect',fuse:'add'}[op];
      const {voxel=0}=step;
      if(op==='fuse'&&(!validNumber(voxel)||voxel<0))throw Error('体素尺寸不能为负数，填 0 自动计算');
      const finish=op==='fuse'?' | remesh(voxel_size='+voxel+') | subsurf(levels=1, crease=false) | smooth()':'';
      assign(prior+' | '+method+'('+tool+')'+finish);
      parts.delete(target);
    }else if(op==='instance'){
      const {positions,rotations,scale=1}=step;
      const list=a=>Array.isArray(a)&&a.length>0&&a.length<=100&&a.every(p=>Array.isArray(p)&&p.length===3&&p.every(validNumber));
      if(!list(positions)||rotations!==undefined&&(!list(rotations)||![1,positions.length].includes(rotations.length))||!validNumber(scale)||scale<=0)
        throw Error('实例需要 1–100 组坐标、对应的旋转角和正比例');
      const key='copies_'+part;
      if(!identifier.test(key))throw Error('原件 ID 最多 41 个字符才能添加实例');
      if(parts.has(key))throw Error('此部件已有实例组，请先编辑或移除原组');
      parts.set(key,instanceExpr(part,positions.map((xyz,i)=>({xyz,rotation:rotations?.[i]||rotations?.[0]||[0,0,0],size:Array(3).fill(scale)}))));
    }else if(op==='copyEdit'){
      const {index,action,rotation,size}=step;
      const id='copies_'+part,list=instancesOf(parts.get(id),part);
      if(!Number.isInteger(index)||!list?.[index])throw Error('请选择原件下的有效实例');
      const item=list[index];
      if(action==='replace'){
        if(xyz===undefined&&rotation===undefined&&size===undefined)throw Error('请输入位移、旋转或缩放');
        list[index]={xyz:xyz===undefined?item.xyz:xyz,rotation:rotation===undefined?item.rotation:rotation,size:size===undefined?item.size:size};
      }else if(action==='detach'||action==='remove'){
        if(action==='detach'){
          if(typeof target!=='string'||!identifier.test(target)||parts.has(target))throw Error('请为独立部件指定新的 ID');
          parts.set(target,prior+' | scale('+item.size.join(',')+') | rot('+item.rotation.join(',')+') | move('+item.xyz.join(',')+')'+(group?' | group("'+group+'")':''));
        }
        list.splice(index,1);
      }else throw Error('实例只能修改、移除或转为独立部件');
      if(list.length)parts.set(id,instanceExpr(part,list));else parts.delete(id);
    }else if(op==='mirror'||op==='linear'||op==='radial'){
      if(op!=='linear'&&!['x','y','z'].includes(axis))throw Error('请选择 x、y 或 z 轴');
      if(op!=='mirror'&&(!Number.isInteger(count)||count<2||count>100))throw Error('阵列数量应为 2–100 的整数');
      if(op==='radial'&&(!validNumber(radius)||radius<=0))throw Error('阵列半径必须大于零');
      if(op==='linear'&&(!Array.isArray(xyz)||xyz.length!==3||!xyz.every(validNumber)||!xyz.some(Boolean)))throw Error('请提供非零阵列间距');
      const expression=op==='mirror'?'mirror('+axis+')':op==='linear'?'array('+count+', ('+xyz.join(', ')+'))':'radial('+count+', r='+radius+', axis='+axis+')';
      assign(prior+' | '+expression);
    }else if(op==='remove'){
      parts.delete(part);
      if(parts.get('copies_'+part)?.startsWith('inst('+part+','))parts.delete('copies_'+part);
    }else if(op==='duplicate'){
      if(typeof target!=='string'||!identifier.test(target)||parts.has(target))throw Error('请指定新的部件 ID');
      parts.set(target,current);
    }else if(['move','scale','rotate'].includes(op)){
      if(!Array.isArray(xyz)||xyz.length!==3||!xyz.every(validNumber)||op==='scale'&&xyz.some(n=>n<=0))throw Error('需要三个有效的坐标值，缩放倍数须为正');
      assign(prior+' | '+op+'('+xyz.join(', ')+')');
    }else if(op==='material'){
      if(typeof color!=='string'||!/^#[a-f0-9]{6}$/i.test(color))throw Error('需要 #RRGGBB 颜色');
      const {metallic=.1,roughness=.45}=step;
      if(![metallic,roughness].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw Error('金属度和粗糙度须在 0–1 之间');
      const rgb=color.slice(1).match(/../g).map(c=>(parseInt(c,16)/255).toFixed(5));
      const marker=' | mat("'+part+'_surface", color=(';
      const start=prior.lastIndexOf(marker);
      const base=start>=0&&!prior.slice(start+marker.length).includes('|')?prior.slice(0,start):prior;
      assign(base+marker+rgb.join(', ')+'), metallic='+metallic+', roughness='+roughness+')');
    }else throw Error('未知的部件操作');
  }
  if(!parts.size)throw Error('至少保留一个部件');
  const source=parsed.write(parts);
  const result=recipeOf({...input,source,params:input.params.filter(p=>source.includes('{{'+p.key+'}}'))});
  program(result);
  return result;
}
module.exports={partsOf,editParts,groupOf};
