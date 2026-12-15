import React,{useEffect,useState} from 'react';
import {ShapeUtils,Vector2} from 'three';
import {Button,Input} from './components.jsx';
import {Select} from './select.jsx';
import {profileExpr,profileHandles} from './model-profiles.js';

export function ProfileEditor({spec,following,change,view,disabled}){
  const [setIndex,chooseSet]=useState(0),[point,choosePoint]=useState(0);
  const {name,sets,opts,kind}=spec;
  const section=Math.min(setIndex,sets.length-1),set=sets[section],rows=set.rows;
  const i=Math.min(point,rows.length-1);
  const path=!!spec.weights&&!section,closed=!path&&name!=='sheet'||opts.closed==='true';
  function edit(fn){
    const next=structuredClone(spec);
    fn(next,next.sets[section]);
    change(profileExpr(next));
  }
  function resize(remove){
    edit(next=>{
      const affected=['sheet','loft'].includes(name)?next.sets:[next.sets[section]];
      for(const s of affected){
        if(remove)s.rows.splice(i,1);
        else{
          const a=s.rows[i],b=s.rows[i+1]||(closed?s.rows[0]:s.rows[i-1]);
          s.rows.splice(i+1,0,a.map((x,j)=>x+(b[j]-x)*(s.rows[i+1]||closed ? .5 : -.5)));
        }
      }
      if(path){
        if(remove)next.weights.splice(i,1);else next.weights.splice(i+1,0,1);
        next.degree=Math.min(next.degree,next.weights.length-1);
      }
    });
    if(!remove)choosePoint(i+1);
  }
  const handleSet=name==='extrude2d'?{...set,z:spec.z1}:set;
  const handles=profileHandles(handleSet,following,name==='sweep'&&section?sets[0].rows[0]:null);
  useEffect(()=>{
    if(!handles||disabled||rows.length>128)return;
    const viewport=view.current;
    viewport.tool({path:true,closed,corners:handles.corners,active:i,select:choosePoint,apply:(xyz,index)=>{
      edit((_,s)=>{s.rows[index]=handles.local(xyz);});choosePoint(index);
    }});
    return ()=>viewport.tool(null);
  },[handles,disabled]);
  function field(label,value,fn,min,max){
    return <label key={label}>{label}<Input type="number" aria-label={label} value={value} min={min} max={max} step="any" onChange={e=>edit((n,s)=>fn(n,s,Number(e.target.value)))}/></label>;
  }
  function option(label,key,initial,min){
    if(!Number.isFinite(Number(opts[key]??initial)))return;
    return field(label,opts[key]??initial,(n,s,v)=>n.opts[key]=v,min);
  }
  function addSection(){
    edit(n=>{
      const last=n.sets.at(-1),rows=last.rows;
      if(name==='extrude2d'){
        // Fit the new hole inside one unoccupied triangle, even on a concave profile.
        const rings=n.sets.map(s=>s.rows.map(p=>new Vector2(...p)));
        const triangles=ShapeUtils.triangulateShape(rings[0],rings.slice(1)),points=rings.flat();
        let r=0,cx,cy;
        for(const indices of triangles){
          const [a,b,c]=indices.map(i=>points[i]);
          const u=b.distanceTo(c),v=c.distanceTo(a),w=a.distanceTo(b),sum=u+v+w;
          const size=Math.abs(ShapeUtils.area([a,b,c]))/sum;
          if(size<=r)continue;
          r=size;cx=(a.x*u+b.x*v+c.x*w)/sum;cy=(a.y*u+b.y*v+c.y*w)/sum;
        }
        if(!r)return;
        n.sets.push({rows:[[-1,-1],[-1,1],[1,1],[1,-1]].map(([x,y])=>[cx+x*r,cy+y*r].map(v=>Number(v.toFixed(4))))});
      }else if(name==='loft')n.sets.push({z:last.z+10,rows});
      else n.sets.push({rows:rows.map((p,j)=>p.map((v,k)=>2*v-n.sets.at(-2).rows[j][k]))});
    });
    chooseSet(sets.length);choosePoint(0);
  }
  return <div className="model-profile">
    {sets.length>1&&<label>编辑区域<Select aria-label="编辑区域" value={section} onChange={e=>{chooseSet(Number(e.target.value));choosePoint(0);}}>
      {sets.map((s,j)=><option key={j} value={j}>{s.title}</option>)}</Select></label>}
    {path&&<label>曲线类型<Select aria-label="曲线类型" value={kind} onChange={e=>edit(n=>{n.kind=e.target.value;n.degree=Math.min(n.degree,rows.length-1);})}>
      <option value="line">折线</option><option value="bezier">贝塞尔</option><option value="nurbs">NURBS</option></Select></label>}
    <label>控制点<Select aria-label="控制点" value={i} onChange={e=>choosePoint(Number(e.target.value))}>
      {rows.map((_,j)=><option key={j} value={j}>{j+1} / {rows.length}</option>)}</Select></label>
    <div className="model-xyz">{rows[i].map((v,j)=>{
      const axis=(set.plane==='xz'?'XZ':'XYZ')[j];
      return <Input key={axis} type="number" aria-label={'控制点 '+axis} prefix={axis} value={v} step="any"
        onChange={e=>edit((_,s)=>s.rows[i][j]=Number(e.target.value))}/>;
    })}</div>
    <div className="model-row"><Button onClick={()=>resize(false)} disabled={rows.length>=128}>插入点</Button>
      <Button onClick={()=>resize(true)} disabled={rows.length<=(closed?3:2)}>删除点</Button></div>
    {path&&kind==='nurbs'&&<>
      {field('权重',spec.weights[i],(n,s,v)=>n.weights[i]=v,.01)}
      {field('次数',spec.degree,(n,s,v)=>n.degree=v,1,rows.length-1)}
    </>}
    {path&&kind!=='line'&&field('采样段数',spec.samples,(n,s,v)=>n.samples=v,2,512)}
    {name==='tube'&&option('管半径','r',4,.01)}
    {name==='sweep'&&<>{option('末端比例','scale_end',1,.01)}{option('扭转角度','twist',0)}</>}
    {['sweep','tube','sheet'].includes(name)&&<label>闭合<input type="checkbox" aria-label="闭合路径" checked={opts.closed==='true'} onChange={e=>edit(n=>n.opts.closed=String(e.target.checked))}/></label>}
    {name==='extrude2d'&&<>
      {field('底面高度',sets[0].z,(n,s,v)=>n.sets.forEach(t=>t.z=v))}
      {field('顶面高度',spec.z1,(n,s,v)=>n.z1=v)}
    </>}
    {name==='loft'&&field('截面高度',set.z,(n,s,v)=>s.z=v)}
    {['loft','sheet'].includes(name)&&option('壁厚','t',name==='loft'?0:2,0)}
    {name==='revolve'&&option('旋转段数','segs',32,3)}
    {['loft','sheet','extrude2d'].includes(name)&&<div className="model-row">
      <Button onClick={addSection}>{{loft:'新增截面',sheet:'新增一行',extrude2d:'添加内孔'}[name]}</Button>
      <Button disabled={name==='extrude2d'?!section:sets.length<=2} onClick={()=>{
        edit(n=>n.sets.splice(section,1));chooseSet(0);choosePoint(0);
      }}>移除当前</Button>
    </div>}
    <p>拖动控制点或输入毫米数值。{['sheet','loft'].includes(name)?'增删控制点会同步各层。':''}预览后可应用或还原。</p>
  </div>;
}
