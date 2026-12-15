import React,{useState} from 'react';
import {ChevronDown,Layers,ArrowUp,ArrowDown,Eye,EyeOff,Trash2} from 'lucide-react';
import {Input,Button,TextArea} from './components.jsx';
import {Select} from './select.jsx';
import {ColorControl} from './color-control.jsx';
import {literalFields,modifierChoices,modifiers,shapes} from './model-tools.js';
import {operation,stages,splitTop,numericList} from '../core/model-steps.cjs';
import {profileOf} from './model-profiles.js';
import {ProfileEditor} from './model-profile-editor.jsx';

const names=Object.fromEntries([...shapes.map(([label,,expr])=>[expr.split('(')[0],label]),
  ...Object.entries(modifiers).map(([label,expr])=>[expr.split('(')[0],label])]);
Object.assign(names,{move:'移动',rot:'旋转',scale:'缩放',tube:'路径管',deform:'变形',mat:'材质',sculpt:'雕刻',mesh_edit:'网格编辑',load:'导入网格',figure:'人体底模',detail:'人物细节'});
function labelOf(expr){
  const {name,args}=operation(expr);
  if(name==='mesh_edit'){
    const m=meshOptions(args[0]);
    if(m?.op==='face')return m.inset?m.depth<0?'挖槽':'凸台':'推拉';
    if(m?.op==='edge')return m.bevel?m.segments>1?'单边圆角':'单边倒角':'移动边';
    if(m?.op==='vertex')return '移动顶点';
  }
  if(name==='deform')return ({bend:'弯曲',twist:'扭曲',taper:'锥化',curve:'沿曲线变形',lattice:'控制笼'})[args[0]?.replaceAll('"','')]||'变形';
  return Object.hasOwn(names,name)?names[name]:name==='{{material}}'?'默认材质':name;
}

function meshOptions(value){
  try{return JSON.parse(value);}catch{return null;}
}

function MeshFields({value,change}){
  const m=meshOptions(value);
  if(!m)return null;
  const fields=m.op==='face'?[['depth','推拉深度'],['inset','留边宽度']]:
    m.bevel!=null?[['bevel','倒角宽度'],['segments','分段']]:Array.isArray(m.delta)?[[0,'位移 X'],[1,'位移 Y'],[2,'位移 Z']]:[];
  const target=m.delta??m;
  return <div className="model-fields">{fields.map(([k,label])=>
    <label key={k}>{label}<Input aria-label={label} type="number" step={k==='segments'?1:'any'} value={target[k]??(k==='segments'?1:0)}
      onChange={e=>{
        target[k]=Number(e.target.value);
        change('mesh_edit('+JSON.stringify(m)+')');
      }}/></label>)}</div>;
}

export function ToolFields({expression,change}){
  const fields=literalFields(expression);
  if(!fields.length)return null;
  return <div className="model-fields">{fields.map(({label,value,index})=>{
    const text=value.startsWith('"');
    return <label key={label}>{label}<Input aria-label={label} type={text?'text':'number'} step="any" value={text?value.slice(1,-1):value}
      onChange={e=>{
        const next=e.target.value;
        if(text&&!/^[^"\\|]{1,80}$/.test(next)||!text&&!next)return;
        change(expression.slice(0,index)+(text?JSON.stringify(next):next)+expression.slice(index+value.length));
      }}/></label>;
  })}</div>;
}

function StepOptions({expression,change}){
  const {name,args}=operation(expression);
  const params={};
  const positional=[];
  for(const arg of args){
    const [k,v]=splitTop(arg,'=');
    if(v===undefined)positional.push(k);else params[k]=v;
  }
  function update(k,value){
    const next={...params,[k]:value};
    change(name+'('+[...positional,...Object.keys(next).filter(key=>next[key]!=null).map(key=>key+'='+next[key])].join(', ')+')');
  }
  const data={
    gear:{pressure_angle:['压力角',20]},
    solidify:{offset:['偏移比例',-1],open_top:['顶部开口',false]},
    subsurf:{crease:['保持折痕',false]},smooth:{weighted:['加权法线',true]},
    array:{union:['合并实体',true]},radial:{union:['合并实体',true]},mirror:{union:['合并实体',true]},
    mat:{alpha:['不透明度',1],metallic:['金属度',0],roughness:['粗糙度',.5],transmission:['透光率',0],ior:['折射率',1.5],emissive_strength:['发光强度',1],double_sided:['双面显示',false]}
  };
  const shape=['cyl','pipe','sphere','cone','torus','thread','arc_tube'].includes(name);
  const options=shape?{segs:['圆周段数',32]}:Object.hasOwn(data,name)&&data[name];
  if(!options||expression.includes('{{'))return null;
  return <div className="model-extra">
    {name==='mat'&&[['color','颜色'],['emissive','发光色']].map(([key,title])=>{
      const rgb=numericList(params[key]||(key==='color'?'(0.78,0.8,0.84)':'(0,0,0)'));
      if(!Array.isArray(rgb)||rgb.length!==3||rgb.some(n=>!Number.isFinite(n)||n<0||n>1))return null;
      const color='#'+rgb.map(n=>Math.round(n*255).toString(16).padStart(2,'0')).join('');
      return <label key={key}>{title}<ColorControl aria-label={title} value={color} onChange={e=>update(key,'('+e.target.value.slice(1).match(/../g).map(c=>(parseInt(c,16)/255).toFixed(5)).join(',')+')')}/></label>;
    })}
    {Object.entries(options).map(([key,[label,fallback]])=>{
      const value=params[key]??fallback;
      const check=typeof fallback==='boolean';
      if(!check&&!Number.isFinite(Number(value)))return null;
      return <label key={key}>{label}{check?<input type="checkbox" aria-label={label} checked={String(value)==='true'} onChange={e=>update(key,String(e.target.checked))}/>:
        <Input type="number" step="any" aria-label={label} value={value} onChange={e=>update(key,Number(e.target.value))}/>}</label>;
    })}
  </div>;
}

export function StepFields({expression,change,bases}){
  const {name,args}=operation(expression);
  if(name==='mesh_edit')return <MeshFields value={args[0]} change={change}/>;
  const nested=['cut','add','intersect','diff','union','sub'].includes(name)&&args[0]?splitTop(args[0],'|'):[];
  function replaceTool(index,value){
    const tool=nested.map((s,j)=>index===j?value:s).join(' | ');
    change(name+'('+[tool,...args.slice(1)].join(', ')+')');
  }
  const selector=/^(?:bevel|inset|extrude)\(\s*("[^"]*"|[a-z_]+)|^(?:color|mat)\(.+\bfaces\s*=\s*("[^"]*"|[a-z_]+)/.exec(expression);
  const token=selector?.[1]||selector?.[2],edge=expression.startsWith('bevel(');
  const custom=token?.startsWith('"');
  function replaceScope(next){
    const at=selector[0].lastIndexOf(token);
    change(expression.slice(0,at)+next+expression.slice(at+token.length));
  }
  return <>
    {nested.map((part,i)=>literalFields(part).length>0&&<div className="model-operand" key={i}>
      <small>运算对象 · {labelOf(part)}</small>
      <ToolFields expression={part} change={value=>replaceTool(i,value)}/>
    </div>)}
    {modifierChoices(expression,bases).map(({label,values,value,index})=>
      <label className="model-choice" key={label}>{label}<Select aria-label={label} value={value} onChange={e=>change(expression.slice(0,index)+e.target.value+expression.slice(index+value.length))}>
        {Object.entries(values).map(([id,title])=><option key={id} value={id}>{title}</option>)}
      </Select></label>)}
    {token&&<div className="model-selector">
      <button aria-pressed={!!custom} onClick={()=>replaceScope(custom?(edge?'vertical':'top'):(edge?'"sharp:35"':'"tag:top"'))}>
        {custom?'返回常用选区':edge?'按棱角筛选':'按标签或坐标筛选'}
      </button>
      {custom&&<><Input aria-label="选区条件" value={token.slice(1,-1)} onChange={e=>{
        if(!/["\\|;]/.test(e.target.value))replaceScope('"'+e.target.value+'"');
      }}/><small>{edge?'sharp:35 表示夹角阈值 35°':'如 tag:top、z>5 或 x<0，单位 mm'}</small></>}
    </div>}
    <ToolFields expression={expression} change={change}/>
    <StepOptions expression={expression} change={change}/>
  </>;
}

export function StagePanel({part,line,bases,apply,view,disabled,open,toggle,trial,stageDraft,setStageDraft,reselect}){
  const [index,select]=useState(stageDraft?.index??0);
  const list=stages(line),item=list[Math.min(index,list.length-1)];
  const expression=stageDraft?.expression??item.expression;
  const dirty=expression!==item.expression;
  const profile=profileOf(expression);
  const mesh=!dirty&&!item.disabled&&expression.startsWith('mesh_edit(')&&meshOptions(operation(expression).args[0]);
  function edit(value){
    setStageDraft(value===item.expression?null:{op:'stage',part,index:item.index,action:'replace',expression:value});
  }
  function submit(action,to){
    apply({op:'stage',part,index:item.index,action,to,...(action==='replace'?{expression}:{})}).then(ok=>{
      if(!ok)return;
      setStageDraft(null);
      if(action==='move')select(to);
    });
  }
  return <details open={open} className="model-block model-stack" onToggle={e=>toggle(e.currentTarget.open)}
    onKeyDown={e=>{if(dirty&&e.key==='Escape'){e.stopPropagation();edit(item.expression);}}}>
    <summary onClick={e=>{if(dirty)e.preventDefault();}}><Layers/>建模步骤 <small>{list.length}</small><ChevronDown/></summary>
    {open&&<>
      <div className="model-steps">{list.map(s=><button key={s.index} title={s.expression} aria-pressed={s===item} disabled={dirty}
        onClick={()=>select(s.index)}><small>{s.index||'原形'}</small><span>{labelOf(s.expression)}</span>{s.disabled&&<EyeOff/>}</button>)}</div>
      {item.index>0&&<div className="model-row">
        <Button title="上移一步" aria-label="上移一步" icon={<ArrowUp/>} disabled={disabled||dirty||item.index===1} onClick={()=>submit('move',item.index-1)}/>
        <Button title="下移一步" aria-label="下移一步" icon={<ArrowDown/>} disabled={disabled||dirty||item.index===list.length-1} onClick={()=>submit('move',item.index+1)}/>
        <Button icon={item.disabled?<Eye/>:<EyeOff/>} disabled={disabled||dirty} onClick={()=>submit('toggle')}>{item.disabled?'启用':'停用'}</Button>
        <Button title="移除步骤" aria-label="移除步骤" icon={<Trash2/>} disabled={disabled||dirty} onClick={()=>submit('remove')}/>
      </div>}
      {profile?<ProfileEditor key={item.index} spec={profile} following={list.slice(item.index+1)} change={edit} view={view} disabled={disabled}/>:
        <StepFields expression={expression} change={edit} bases={bases}/>}
      {mesh&&<Button className="model-apply" onClick={()=>reselect(item.index,mesh)}>重新选择{{face:'面',edge:'边',vertex:'点'}[mesh.op]}</Button>}
      <details><summary>步骤表达式<ChevronDown/></summary>
        <TextArea aria-label="步骤表达式" rows={3} value={expression} onChange={e=>edit(e.target.value)}/></details>
      <div className="model-row">
        <Button disabled={!dirty} onClick={()=>edit(item.expression)}>还原</Button>
        <Button disabled={disabled||!dirty||!expression.trim()||item.disabled} onClick={()=>trial(stageDraft)}>预览</Button>
        <Button primary disabled={disabled||!dirty||!expression.trim()} onClick={()=>submit('replace')}>应用步骤</Button>
      </div>
    </>}
  </details>;
}
