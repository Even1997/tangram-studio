import React,{useEffect,useEffectEvent,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Search,Folder,Focus,Maximize2,Minimize2,Sun,Sunset,CloudSun,UserRound,Axis3D} from 'lucide-react';
import {Button,FormDialog,Input,TextArea} from './components.jsx';
import {Box,Boxes,Layers,LayoutGrid,Plus,Import,FileCheck2,Grid3X3,Orbit,Shapes,Ruler,Mouse,Scan,Undo2,Redo2,SlidersHorizontal,Move,RotateCw,Scaling,Move3D,Palette,Copy,Trash2,CodeXml,ChevronDown,Download,Check} from 'lucide-react';
import {Select} from './select.jsx';
import {ColorControl} from './color-control.jsx';
import {shapes,modifiers,viewLabels,characterLabel} from './model-tools.js';
import {StagePanel,StepFields,ToolFields} from './model-stage-panel.jsx';
import {formats,presets,finishes,topics,withMesh,modelLimits,modelUsage} from '../core/modeling.cjs';
import {useUiView} from './ui-view.js';
import {partsOf,editParts,groupOf} from '../core/model-parts.cjs';
import {instancesOf,stages} from '../core/model-steps.cjs';
import {dispose,parseModel} from './scene-models.js';
import {modelViewport} from './model-viewport.js';
import {portraitTool} from './model-portrait.js';
import {ReferenceFit} from './model-reference-fit.jsx';
import {characterOf,poses,reach,headFrame,headPose} from '../core/model-character.cjs';
import './model-studio.css';


const figureTabs={
  脸部:{keys:['contour','blinkL','blinkR','mouth','smile','turn'],options:{舒展:{blinkL:0,blinkR:0,mouth:0,smile:0},眨眼:{blinkL:100,blinkR:0,mouth:0,smile:54},轻笑:{blinkL:0,blinkR:0,mouth:28,smile:52}}},
  五官:{keys:['eyeGap','noseWidth','noseDepth','lipWidth','jaw','jawWidth'],options:{重置五官:{eyeGap:0,noseWidth:0,noseDepth:0,lipWidth:0,jaw:0,jawWidth:0}}},
  体型:{keys:['stature','build','tone'],options:{纤细:{build:-64,tone:8},健美:{build:0,tone:74},丰润:{build:64,tone:12}}},
  关节:{keys:['raiseL','bendL','raiseR','bendR','kneeL','kneeR'],options:{并立:{kneeL:0,kneeR:0},抬左脚:{kneeL:48,kneeR:0},抬右脚:{kneeL:0,kneeR:48}}},
  发型:{keys:['length','fringe','tint','gloss'],options:{短发:{length:0,fringe:8},齐肩:{length:56,fringe:19},蓬松:{length:86,fringe:61}}},
  衣着:{keys:['flare','pleat','warmth'],options:{收拢:{flare:-12,pleat:20},百褶:{flare:20,pleat:75},伞裙:{flare:65,pleat:45}}}
};

function ModelRange({label,value,min,max,change,step=1,integer=false}){
  const [draft,setDraft]=useState(null);
  const allowed=n=>n>=min&&n<=max&&(!integer||Number.isInteger(n));
  const invalid=draft!=null&&(draft===''||!allowed(Number(draft)));
  return <div className="model-range"><span title={label}>{label}</span>
    <input style={{'--level':(value-min)/(max-min)*100+'%'}} aria-label={label+'滑块'} type="range" {...{min,max,step,value}} onChange={e=>change(Number(e.target.value))}/>
    <Input aria-label={label} type="number" min={min} max={max} step={integer?1:step} value={draft??value} aria-invalid={invalid}
      onChange={e=>{
        const {value:raw,valueAsNumber:n}=e.target;
        setDraft(raw);
        if(allowed(n)&&n!==value)change(n);
      }}
      onBlur={()=>setDraft(null)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}/>
    {invalid&&<small role="status">{integer?'整数范围':'范围'} {min} – {max}，暂保留 {value}</small>}
  </div>;
}

function Finishes({surface,apply,disabled}){
  return <div className="model-finishes" role="group" aria-label="材质预设">
    {finishes.map(({name,metallic,roughness})=><button key={name} disabled={disabled}
      aria-pressed={Math.abs(surface?.metallic-metallic)<.001&&Math.abs(surface?.roughness-roughness)<.001}
      onClick={()=>apply({metallic,roughness})}>
      <i style={{'--pigment':surface?.color,'--shine':roughness*40+6+'%','--metal':metallic}}/>{name}
    </button>)}
  </div>;
}

function CopyFields({part,item,index,apply,parts,disabled}){
  const [draft,setDraft]=useState(item);
  function edit(action){
    const step={op:'copyEdit',part,index,action};
    if(action==='replace')Object.assign(step,draft);
    if(action==='detach'){
      let i=1;while(parts.has('piece'+i))i++;
      step.target='piece'+i;
    }
    apply(step);
  }
  return <>
    {Object.entries({xyz:'位移 · mm',rotation:'旋转 · °',size:'缩放 · 倍'}).map(([key,title])=><div key={key}>
      <small>{title}</small><div className="model-xyz">{draft[key].map((v,i)=><Input key={i} type="number" step="any"
        aria-label={'实例'+title.split(' ')[0]+' '+'XYZ'[i]} prefix={'XYZ'[i]} value={v}
        onChange={e=>setDraft({...draft,[key]:draft[key].map((x,j)=>i===j?Number(e.target.value):x)})}/>)}</div>
    </div>)}
    <Button primary className="model-apply" disabled={disabled||draft.size.some(n=>n<=0)} onClick={()=>edit('replace')}>应用实例变换</Button>
    <div className="model-row"><Button disabled={disabled} onClick={()=>edit('detach')}>转独立部件</Button>
      <Button disabled={disabled} onClick={()=>edit('remove')}>移除实例</Button></div>
  </>;
}

function ScultaTools({part,parts,recipe,disabled,apply,run,copyIndex,chooseCopy,view}){
  const [mode,setMode]=useState('截面'),[target,setTarget]=useState('');
  const [z,setZ]=useState(()=>Number(((part.min[2]+part.max[2])/2).toFixed(3)));
  const [count,setCount]=useState(2),[step,setStep]=useState([Math.ceil(part.size[0]*1.2),0,0]);
  const [result,setResult]=useState(null);
  const other=[...parts.keys()].filter(id=>id!==part.id);
  const copies='copies_'+part.id,list=instancesOf(partsOf(recipe.source)?.get(copies),part.id);
  const panel=useRef(null);
  useEffect(()=>{
    if(copyIndex==null||!list)return;
    setMode('实例');panel.current.open=true;
    panel.current.scrollIntoView({block:'nearest'});
  },[copyIndex,part.id]);
  const gap=mode==='间隙',instance=mode==='实例';
  function measure(){
    run('正在测量…',async()=>{
      const {measurement}=await window.tugou.modelReport(recipe,part.id,gap?{target}:{z});
      setResult({recipe,measurement});
    });
  }
  const m=result?.recipe===recipe&&result.measurement;
  useEffect(()=>{
    if(!m)return;
    const viewport=view.current;
    viewport.measure(part.id,m);
    return ()=>viewport.measure();
  },[part,m,view]);
  return <details ref={panel} className="model-block model-sculpt model-mesh" onToggle={e=>{if(!e.currentTarget.open){chooseCopy(null);setResult(null);}}}>
    <summary><Ruler/>测量与实例<ChevronDown/></summary>
    <div className="model-transform">{['截面','间隙','实例'].map(name=>
      <button key={name} aria-pressed={mode===name} onClick={()=>{setMode(name);setResult(null);chooseCopy(null);}}>{name}</button>)}</div>
    {instance?<>
      <p>共用原件的形状和材质。偏移量为相邻两件之间的距离，单位为毫米。</p>
      {list?<><label>当前实例<Select aria-label="当前实例" value={copyIndex??''} onChange={e=>chooseCopy(e.target.value===''?null:Number(e.target.value))}>
        <option value="">选择实例</option>{list.map((_,i)=><option key={i} value={i}>实例 {i+1}</option>)}
      </Select></label>
      {list[copyIndex]?<CopyFields key={copyIndex+':'+JSON.stringify(list[copyIndex])} item={list[copyIndex]} index={copyIndex} part={part.id} disabled={disabled} apply={apply} parts={parts}/>:
        <Button disabled={disabled} onClick={()=>apply({op:'remove',part:copies})}>移除实例组</Button>}</>:<>
        <label>新增数量<Input type="number" min={1} max={100} aria-label="实例数量" value={count} onChange={e=>setCount(Number(e.target.value))}/></label>
        <div className="model-xyz">{step.map((v,i)=><Input key={i} type="number" aria-label={'实例间距 '+'XYZ'[i]} prefix={'XYZ'[i]}
          value={v} onChange={e=>setStep(step.map((n,j)=>i===j?Number(e.target.value):n))}/>)}</div>
        <Button className="model-apply" disabled={disabled||!Number.isInteger(count)||count<1||count>100||!step.some(Boolean)}
          onClick={()=>apply({op:'instance',part:part.id,positions:Array.from({length:count},(_,i)=>step.map(x=>x*(i+1)))})}>创建实例</Button>
      </>}
    </>:<>
      {gap?<label>另一部件<Select aria-label="间隙目标" value={target} onChange={e=>{setTarget(e.target.value);setResult(null);}}>
        <option value="">{other.length?'选择部件':'请先添加部件'}</option>
        {other.map(id=><option key={id}>{id}</option>)}
      </Select></label>:<label>截面高度<Input aria-label="截面高度" type="number" step={.1} suffix="mm" value={z} onChange={e=>{setZ(e.target.value===''?'':Number(e.target.value));setResult(null);}}/></label>}
      <Button className="model-apply" disabled={disabled||(gap?!other.includes(target):z==='')} onClick={measure}>测量{mode}</Button>
      {m&&<p role="status">{gap?({CLEAR:'最小间隙 '+m.distance+' mm',CONTACT:'表面接触',INTERSECTING:'部件相交'})[m.status]:
        m.loops?m.loops+' 条轮廓 · 面积 '+m.area+' mm² · 周长 '+m.perimeter+' mm':'此高度没有截面'}</p>}
    </>}
  </details>;
}

function UVLayout({view,part,disabled,apply}){
  const canvas=useRef(null);
  const [visible,setVisible]=useState(false),[count,setCount]=useState(0);
  useEffect(()=>{
    if(visible&&!disabled)setCount(view.current.drawUV(part.id,canvas.current));
  },[part,visible,disabled,view]);
  return <details className="model-block model-uv" onToggle={e=>setVisible(e.currentTarget.open)}>
    <summary><Grid3X3/>UV 布局<ChevronDown/></summary>
    {visible&&<>
      <canvas ref={canvas} aria-label="UV 轮廓" width="512" height="512" hidden={!count}/>
      {count?<small>{count.toLocaleString()} 个三角面 · 0–1 区间</small>:
        <Button disabled={disabled} className="model-apply" onClick={()=>apply({op:'append',part:part.id,expression:modifiers['UV 展开']})}>展开当前部件</Button>}
    </>}
  </details>;
}

function MeshTools({part,view,disabled,apply,close,repick}){
  const [op,setOp]=useState(repick?.op||'face'),[info,setInfo]=useState('');
  const [hover,setHover]=useState('');
  const [params,change]=useState({depth:0,inset:0});
  const [result,setResult]=useState({});
  const active=useRef();
  const quit=useEffectEvent(close);
  const commit=useEffectEvent(()=>{if(result.step&&!disabled)apply({...result.step,part:part.id});});
  const face=op==='face',edge=op==='edge';
  const reset=()=>face?{depth:repick?.depth||0,inset:repick?.inset||0}:
    repick?.bevel?{bevel:repick.bevel,segments:repick.segments||1}:{delta:repick?.delta||[0,0,0]};
  useEffect(()=>{
    if(disabled)return;
    const viewport=view.current;
    setInfo('');setHover('');change(reset());setResult({});
    active.current=viewport.mesh(part.id,op,{
      hover:setHover,mode:id=>{if(!repick)setOp(id);},commit:()=>commit(),
      pick(info,error){
        setInfo(info);setResult({error});change(reset());
      },
      change:patch=>change(p=>patch.delta?patch:{...p,...patch}),
      close:()=>quit()
    });
    return ()=>{viewport.stopMesh();active.current=null;};
  },[op,part,disabled,view]);
  useLayoutEffect(()=>{
    if(info&&active.current)setResult(active.current.show(params));
  },[info,params]);
  const width=Number((Math.min(...part.size)/10).toPrecision(2));
  const modes=[['vertex','点'],['edge','边'],['face','面']];
  const label=modes.find(([key])=>key===op)[1];
  const {depth,inset,delta,bevel,segments}=params;
  const action=face?inset?depth<0?'凹槽':'凸台':'推拉':delta?'移动'+label:segments>1?'圆角':'斜切';
  const detail=face?(inset?'留边 '+inset+' · ':'')+'深度 '+depth+' mm':delta?delta.join(' / ')+' mm':bevel+' mm · '+segments+' 段';
  const hint=face?'选择一个平面，沿法线拖动':edge?'选择一条棱边，移动或倒角':'选择顶点，拖动调整位置';
  const actions=face?[
    ['推拉','M2 15h20M12 12V3m-4 4 4-4 4 4',{depth:depth||width,inset:0}],
    ['凹槽','M1 5h5v9h12V5h5',{depth:-Math.abs(depth||width),inset:inset||width}],
    ['凸台','M1 14h5V5h12v9h5',{depth:Math.abs(depth||width),inset:inset||width}]
  ]:edge?[
    ['移动边','M4 10h16M8 6l-4 4 4 4m8-8 4 4-4 4',{delta:[0,0,0]}],
    ['斜切','M3 17V11L12 2h9',{bevel:bevel||width,segments:1}],
    ['圆角','M3 17v-4A11 11 0 0 1 14 2h7',{bevel:bevel||width,segments:8}]
  ]:[];
  const number=(title,key,min,max)=>{
    const count=key==='segments';
    return <label className="model-mesh-field">{title}<Input aria-label={title} type="number" step={count?1:.1} min={min} max={max}
      value={params[key]} suffix={count?'段':'mm'} onChange={e=>change({...params,[key]:Number(e.target.value)})}/></label>;
  };
  return <div className="model-block model-sculpt model-mesh mesh-inspector">
    <h3><Grid3X3/>{repick?'重选'+label:'网格编辑'}<small title={part.id}>{part.id}</small><Button onClick={close}>{repick?'放弃重选':'退出网格'}</Button></h3>
    <div className="model-transform mesh-levels" role="group" aria-label="选择层级">
      {modes.map(([id,title],i)=>
        <button key={id} disabled={!!repick&&op!==id} aria-pressed={op===id} aria-keyshortcuts={String(i+1)} aria-label={title} onClick={()=>setOp(id)}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinejoin="round">
            <path opacity=".63" d="M12 2 22 7V17L12 22 2 17V7ZM2 7 12 12 22 7M12 12V22"/>
            {i===0?<circle cx="12" cy="12" r="2.65" fill="currentColor"/>:i===1?<path d="M2 7 12 12" strokeWidth="3"/>:<path d="M2 7 12 12V22L2 17Z" fill="currentColor"/>}
          </svg>{title}<kbd>{i+1}</kbd>
        </button>)}
    </div>
    <div className="mesh-readout"><span>{info?'已选'+label:hover?'指向'+label:'选择'+label}</span><strong>{info||hover||'—'}</strong></div>
    {info?<>{actions.length>0&&<div className="mesh-actions">
      {actions.map(([name,d,next])=><button key={name} aria-pressed={action===name} onClick={()=>change(next)}>
        <svg viewBox="0 0 24 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d}/></svg>{name}
      </button>)}
    </div>}
    {face?<>{number('留边宽度','inset',0)}{number('推拉深度','depth')}</>:
      delta?<div className="model-xyz">{delta.map((v,i)=><Input key={i} aria-label={'位移 '+'XYZ'[i]} prefix={'XYZ'[i]} type="number" step={.1} value={v}
        onChange={e=>change({delta:delta.map((n,j)=>i===j?Number(e.target.value):n)})}/>)}</div>:
      <>{number('倒角宽度','bevel',0)}{number('分段','segments',1,32)}
        <input aria-label="分段滑块" type="range" min={1} max={32} value={segments} onChange={e=>change({...params,segments:Number(e.target.value)})}/></>}
    </>:<p>{repick?'正在查看这一步之前的形状。点击新的位置，沿用原参数。':hint+'。'+(face?'可留边挖槽，也可向外做凸台。':edge?'圆角需选择完整的凸棱。':'')}</p>}
    {result.thickness!=null&&<div className="mesh-wall" role="status">
      <span>最薄处 {Number(result.thickness.toFixed(3))} mm</span>
      <strong>槽底余厚 {Number((result.thickness+depth).toFixed(3))} mm</strong>
      <meter aria-label="槽底剩余厚度" min={0} max={result.thickness} value={result.thickness+depth}/>
    </div>}
    {result.error&&<p role="alert">{result.error}</p>}
    {info&&<div className="model-row">
      <Button onClick={()=>active.current?.cancel()}>取消</Button>
      <Button primary disabled={!result.step||disabled} onClick={()=>apply({...result.step,part:part.id})}>应用编辑</Button>
    </div>}
    <div className="mesh-keys">
      {info&&<span><kbd>Enter</kbd> 应用编辑</span>}
      {!face&&<span><kbd>Ctrl / ⌘</kbd> 点击加选或减选</span>}
      {edge&&<span><kbd>Shift</kbd> 点击选中一圈边</span>}
      <span><kbd>Shift</kbd> 拖动时按整毫米吸附</span>
      <span><kbd>Alt</kbd> 拖动旋转视图</span>
      <span><kbd>Esc</kbd> {info?'取消选择':repick?'放弃重选':'退出网格'}</span>
    </div>
    {view.current&&createPortal(<div className="mesh-hud" aria-live="polite">
      <b>{info?action:label+'选择'}</b>{info?detail:hover||hint}
    </div>,view.current.overlay)}
  </div>;
}

function SculptTools({part,parts,apply,disabled,view,frame,portrait}){
  const [open,setOpen]=useState(portrait),[brush,setBrush]=useState(portrait?'grab':'inflate');
  const [mirror,setMirror]=useState(!!frame);
  const [refine,setRefine]=useState(false),[brushError,setBrushError]=useState('');
  const [radius,setRadius]=useState(Math.max(1,Math.round(Math.max(...part.size)/4))),[power,setPower]=useState(40);
  const [mode,setMode]=useState(portrait?'brush':'fuse'),[target,setTarget]=useState('');
  const [voxel,setVoxel]=useState(0),[thickness,setThickness]=useState(1);
  const [region,setRegion]=useState('top'),[delta,setDelta]=useState([0,0,0]);
  const cage=mode==='lattice',fuse=mode==='fuse';
  const other=parts.find(p=>p.id===target&&p.id!==part.id);
  const commit=useEffectEvent(apply);
  useEffect(()=>{
    if(!open||disabled)return;
    const viewport=view.current;
    if(cage){
      const corners=Array.from({length:8},(_,i)=>[0,1,2].map(j=>(i&(1<<j)?part.max:part.min)[j]));
      viewport.tool({part:part.id,corners,apply:(xyz,index)=>commit({op:'lattice',part:part.id,corners:corners.map((p,i)=>i===index?xyz:p)})});
    }else if(mode==='brush'&&radius>0&&radius<=100000){
      viewport.tool({part:part.id,brush:brush==='push'?'inflate':brush,radius,strength:(brush==='push'?-1:1)*power/100,
        frame,refine,mirrorX:brush==='grab'&&mirror,error:setBrushError,apply:options=>commit({op:'sculpt',part:part.id,...options})});
    }
    return ()=>viewport.tool(null);
  },[open,disabled,cage,mode,part,view,brush,radius,power,mirror,frame,refine]);
  function submit(){
    const step={op:mode,part:part.id};
    if(cage){
      step.corners=Array.from({length:8},(_,i)=>{
        const move=region==='top'?i>=4:region==='bottom'?i<4:i===Number(region);
        return delta.map((d,j)=>(i&(1<<j)?part.max:part.min)[j]+(move?d:0));
      });
    }else if(fuse)Object.assign(step,{target,voxel});
    else Object.assign(step,{target,thickness});
    apply(step);
  }
  return <details className="model-block model-sculpt" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><Shapes/>有机造型<ChevronDown/></summary>
    <div className="model-transform" role="group" aria-label="有机造型">
      {[['fuse','平滑融合'],['conform','曲面贴合'],['lattice','控制笼'],['brush','雕刻']].map(([id,label])=>
        <button key={id} aria-pressed={mode===id} onClick={()=>setMode(id)}>{label}</button>)}
    </div>
    {mode==='brush'?<>
      <p>{brush==='grab'?'按住轮廓向外拉或向内收，滚轮放大看细节。':'在部件正面拖动雕刻，松开完成一笔。'}按 Esc 取消，拖动空白处旋转。</p>
      <Select aria-label="雕刻笔刷" value={brush} onChange={e=>setBrush(e.target.value)}>
        <option value="grab">抓取 · 捏形</option>
        <option value="inflate">膨胀</option><option value="push">内推</option><option value="smooth">平滑</option><option value="flatten">压平</option>
      </Select>
      {brush==='grab'&&<label className="model-mirror"><input type="checkbox" checked={mirror} onChange={e=>setMirror(e.target.checked)}/>左右对称 · {frame?'跟随头部':'以 X = 0 为轴'}</label>}
      <label className="model-mirror"><input type="checkbox" checked={refine} onChange={e=>setRefine(e.target.checked)}/>沿笔迹局部细分</label>
      {brushError&&<p role="alert">{brushError}</p>}
      {brush!=='grab'&&<small>数位笔按压力调整力度 · 仅影响可见表面</small>}
      <label>半径<Input aria-label="笔刷半径" type="number" min={.1} max={100000} step={.1} value={radius} suffix="mm" onChange={e=>setRadius(Number(e.target.value))}/></label>
      {!(radius>0&&radius<=100000)&&<small>半径应大于 0，最大 100000 毫米。</small>}
      <label>力度 {power}%<input aria-label="笔刷力度" type="range" min="1" max="100" value={power} onChange={e=>setPower(Number(e.target.value))}/></label>
      <div className="model-row"><small>{part.triangles.toLocaleString()} 面</small>
        <Button disabled={disabled||part.triangles*16>modelLimits.triangles} title="增加网格密度，保留当前轮廓"
          onClick={()=>apply({op:'densify',part:part.id})}>加密网格</Button>
      </div>
    </>:cage?<><p>拖动蓝色角点，松开应用。也可以输入偏移量（毫米），Z 轴朝上。</p>
      <Select aria-label="控制区域" value={region} onChange={e=>setRegion(e.target.value)}>
        <option value="top">顶面</option><option value="bottom">底面</option>
        {['左前下','右前下','左后下','右后下','左前上','右前上','左后上','右后上'].map((name,i)=><option key={i} value={i}>{name}角</option>)}
      </Select>
      <div className="model-xyz">{delta.map((v,i)=><Input key={i} aria-label={'偏移 '+ 'XYZ'[i]} prefix={'XYZ'[i]} type="number" value={v}
        onChange={e=>setDelta(delta.map((n,j)=>i===j?Number(e.target.value):n))}/>)}</div>
    </>:<>
      <p>{fuse?'选择与当前部件相交的形体。融合后保留当前名称，移除另一件。体素填 0 自动计算。':'当前部件只保留落在目标表面外壳内的部分。先移动到相交位置，目标会保留。'}</p>
      <Select aria-label="造型目标" value={other?.id||''} onChange={e=>setTarget(e.target.value)}>
        <option value="">选择目标部件</option>
        {parts.filter(p=>p.id!==part.id).map(p=><option key={p.id} value={p.id}>{p.id}</option>)}
      </Select>
      <label>{fuse?'体素尺寸':'贴面厚度'}<Input type="number" min={0} step={.1} value={fuse?voxel:thickness} suffix="mm"
        onChange={e=>(fuse?setVoxel:setThickness)(Number(e.target.value))}/></label>
    </>}
    {mode!=='brush'&&<Button type="default" className="model-apply" onClick={submit}
      disabled={disabled||(cage?!delta.some(Boolean):!other||(fuse?voxel<0:thickness<=0))}>应用造型</Button>}
  </details>;
}

function PartTree({parts,selected,pick,busy,stats,editGroup,character}){
  const [query,setQuery]=useState('');
  const term=query.trim().toLowerCase(),groups=new Map(),matches=[];
  for(const [id,line] of parts){
    const group=groupOf(line);
    const title=character?characterLabel(id):id;
    if(term&&!(group+' '+id+' '+title).toLowerCase().includes(term))continue;
    matches.push(id);
    if(!groups.has(group))groups.set(group,[]);
    const [label,Shape]=shapes.find(([,,expr])=>line.startsWith(expr.slice(0,expr.lastIndexOf('(')+1)))||['部件',Box];
    groups.get(group).push(<button key={id} title={id} disabled={busy} aria-pressed={selected===id} onClick={()=>pick(id)}>
      <Shape/><span>{title}</span>{!character&&<small>{label}</small>}
    </button>);
  }
  return <>
    {(parts.size>6||query)&&<Input aria-label="查找部件" placeholder="搜索部件或分组" prefix={<Search size={14}/>} allowClear value={query} onChange={e=>setQuery(e.target.value)}/>}
    {term&&matches.length>1&&(matches.length<=40?
      <PartGroup key={term} path="" count={matches.length} disabled={busy} apply={group=>editGroup(matches,group)}/>:
      <small>匹配 {matches.length} 件，缩小到 40 件内可批量分组</small>)}
    <div className="model-list" key={term}>
      <button disabled={busy} aria-pressed={!selected} onClick={()=>pick('')}><Boxes/>全部模型</button>
      {[...groups].map(([path,items])=>path?<details key={path} open>
        <summary title={path}><Folder/><span>{path}</span><small>{items.length}</small><ChevronDown/></summary>{items}
      </details>:<React.Fragment key="root">{items}</React.Fragment>)}
      {!groups.size&&<small>没有匹配的部件</small>}
    </div>
    {stats&&<div className="model-usage">{[['parts',stats.instances?'含 '+stats.instances+' 个实例':'部件'],['triangles','三角面'],['characters','字符']].map(([key,label])=>
      <small key={key} className={stats[key]>=modelLimits[key]*.9?'near-limit':''}>{label}<span>{stats[key].toLocaleString()} / {modelLimits[key].toLocaleString()}</span></small>)}</div>}
  </>;
}

function PartGroup({path,apply,count,disabled}){
  const [draft,setDraft]=useState(path);
  return <form className="model-group" onSubmit={e=>{e.preventDefault();apply(draft.trim());}}>
    <Input aria-label={count?'批量分组':'部件分组'} placeholder={count?'分组名':'分组，如 头部/花饰'} allowClear maxLength={80} value={draft} onChange={e=>setDraft(e.target.value)}/>
    <Button type="submit" disabled={disabled||draft.trim()===path}>{count?'分组 '+count+' 件':draft.trim()?'分组':'移出'}</Button>
  </form>;
}

export function ModelStudio({node,close,apply,session,onStatus}){
  const [original,setOriginal]=useState(session?.original||node.data.design);
  const inspector=useRef(),host=useRef(),compass=useRef(),view=useRef(),lastEdit=useRef({});
  const pendingPreview=useRef(null);
  const sculptPreview=useRef(null);
  const [history,setHistory]=useState(session?.history||{prev:[],recipe:original?.recipe||session?.initial||presets[0],next:[]});
  const {recipe,prev,next}=history;
  const [surface,setSurface]=useState(null);
  const [picked,setPicked]=useState(session?.picked||''),[operation,setOperation]=useState('move'),[vector,setVector]=useState([0,0,0]);
  const [copyIndex,chooseCopy]=useState(null);
  function pick(id,index=null){setGallery(false);setPicked(id);chooseCopy(index);if(index!=null||id!==picked)setStack('');}
  const [geometry,setGeometry]=useState(original?.parts||[]);
  const [handles,setHandles]=useState(null);
  const [counts,setCounts]=useState(null);
  const [isolated,setIsolated]=useState(false);
  const [editing,setEditing]=useState('');
  const [stack,setStack]=useState(session?.stageDraft?.part||'');
  const [stageDraft,stageChange]=useState(session?.stageDraft??null),[trial,setTrial]=useState(null);
  const drafting=!!stageDraft;
  const pickFromView=useEffectEvent((id,index)=>{if(!drafting&&!busy)pick(id,index);});
  function setStageDraft(draft){
    stageChange(draft);setTrial(null);setError('');
  }
  const [light,setLight]=useState('soft');
  const lines=useMemo(()=>partsOf(recipe.source),[recipe.source]);
  const parts=useMemo(()=>{
    if(!lines||!geometry.length)return lines;
    const visible=new Set(geometry.map(p=>p.id));
    return new Map([...lines].filter(([id])=>visible.has(id)));
  },[lines,geometry]);
  const selected=parts?.has(picked)?picked:'';
  const meshMode=!!selected&&selected===editing;
  const locked=drafting||meshMode;
  const stepMode=!!selected&&selected===stack&&!meshMode;
  useEffect(()=>{setEditing('');},[selected,recipe]);
  const [busy,setBusy]=useState(''),[error,setError]=useState('');
  const [ready,setReady]=useState(null),[size,setSize]=useState(''),[failure,setFailure]=useState(''),[retry,setRetry]=useState(0);
  const errorLine=Number((error||failure).match(/第 (\d+) 行/)?.[1]);
  function revealLine(){
    const field=inspector.current.querySelector('textarea[aria-label="建模指令"]');
    field.closest('details').open=true;
    const lines=field.value.split('\n'),line=lines[errorLine-1];
    if(line===undefined)return;
    const offset=lines.slice(0,errorLine-1).join('\n').length+(errorLine>1?1:0);
    field.focus();
    field.setSelectionRange(offset,offset+line.length);
    field.scrollIntoView({block:'center'});
  }
  const [format,setFormat]=useState('glb'),[discard,setDiscard]=useState(false);
  const [viewName,setViewName]=useState('live'),[drawing,setDrawing]=useState(''),[wire,setWire]=useState(false);
  const [normals,setNormals]=useState(false);
  const [operand,setOperand]=useState(''),[warnings,setWarnings]=useState([]);
  const [shapePage,setShapePage]=useState(0);
  const [gallery,setGallery]=useState(false),[wide,setWide]=useState(false);
  const [grid,setGrid]=useState(true);
  useEffect(()=>{
    if(!wide)return;
    function restore(e){
      if(e.key==='Escape'&&!e.isComposing){e.stopPropagation();setWide(false);}
    }
    window.addEventListener('keydown',restore,true);
    return ()=>window.removeEventListener('keydown',restore,true);
  },[wide]);
  const [report,setReport]=useState(null),[help,setHelp]=useState('');
  useEffect(()=>{if(report){setWide(false);inspector.current.scrollTop=0;}},[report]);
  const [modifier,setModifier]=useState('倒角'),[expression,setExpression]=useState(modifiers['倒角']);
  useEffect(()=>{setModifier('倒角');setExpression(modifiers['倒角']);setVector([0,0,0]);setOperation('move');},[selected]);
  const [onlyPart,setOnlyPart]=useState(false);
  const [rig,setRig]=useState(false),[hand,setHand]=useState(false);
  const [quadFaces,setQuadFaces]=useState(4000);
  const [features,setFeatures]=useState(false);
  const [reference,setReference]=useState(null);
  const [fitting,setFitting]=useState(false);
  const character=characterOf(recipe);
  const [section,setSection]=useState('脸部');
  const closeup=section==='脸部'||section==='五官'||section==='发型';
  const canRig=(character||recipe.assets?.length>0)&&['glb','blend'].includes(format)&&!onlyPart;
  useEffect(()=>{setReport(null);setDrawing('');setViewName('live');setOperand('');},[recipe.source,recipe.assets,recipe.params,recipe.metallic,recipe.roughness,recipe.color,selected]);
  useEffect(()=>{setOnlyPart(false);},[selected]);
  const dirty=!!stageDraft||recipe!==(original?.recipe||session?.initial||presets[0]),valid=ready===recipe&&!busy;
  const nameError=!recipe.name.trim()?'请填写模型名称':'';
  const canWrite=valid&&!meshMode&&!stageDraft&&!nameError;
  // Accept external commits without rebuilding the WebGL viewport or clearing the selection.
  const incoming=node.data.design;
  if(!dirty&&!busy&&(incoming?.resource!==original?.resource||JSON.stringify(incoming?.recipe)!==JSON.stringify(original?.recipe))){
    setOriginal(incoming);
    setHistory({prev:[],recipe:incoming?.recipe||presets[0],next:[]});
    setDiscard(false);setError('');
  }
  useEffect(()=>{
    try{view.current=modelViewport(host.current,pickFromView,compass.current);}catch{setFailure('无法启动 3D 预览，请检查显卡与硬件加速设置');}
    return ()=>{view.current?.dispose();view.current=null;};
  },[]);
  useEffect(()=>{
    if(!view.current)return;
    // A rename does not change the mesh or the current camera framing.
    if(!trial&&ready&&ready!==recipe&&['source','assets','params','metallic','roughness','color'].every(k=>recipe[k]===ready[k])){
      setReady(recipe);
      return;
    }
    let active=true;
    setFailure('');setReady(null);
    const timer=setTimeout(async()=>{
      try{
        const cached=!trial&&original?.recipe===recipe;
        // Keep only the last slider position waiting behind the current geometry pass.
        if(!cached&&pendingPreview.current)await pendingPreview.current.catch(()=>{});
        if(!active)return;
        const prepared=sculptPreview.current;
        sculptPreview.current=null;
        let preview=original;
        if(trial)preview=trial.result;
        else if(prepared?.recipe===recipe)preview=prepared.result;
        else if(!cached){
          pendingPreview.current=window.tugou.previewModel(recipe);
          try{preview=await pendingPreview.current;}finally{pendingPreview.current=null;}
        }
        const bytes=cached?await fetch('tugou-media://original/'+original.resource).then(r=>{
          if(!r.ok)throw Error('模型文件不可用');return r.arrayBuffer();
        }):preview.bytes.buffer;
        if(!active)return;
        const model=await parseModel(bytes);
        if(!active){dispose(model);return;}
        setCounts(modelUsage(recipe.source,preview.parts,preview));
        setWarnings(preview.warnings||[]);
        setHandles(preview.handles);setGeometry(preview.parts);setSize(view.current.show(model,preview.parts));setReady(recipe);
      }catch(e){if(active)setFailure(e.message);}
    },original?.recipe===recipe||sculptPreview.current?.recipe===recipe?0:180);
    return ()=>{active=false;clearTimeout(timer);};
  },[recipe,retry,original,trial]);
  function focusPart(part){
    if(locked)throw Error('请先应用或取消当前编辑');
    if(!valid||!parts?.has(part)||!view.current?.focus(part))throw Error('部件不存在或尚未完成预览');
    pick(part);setDrawing('');setViewName('live');
  }
  useUiView('model3d',{
    get:()=>({nodeId:node.id,selected,dirty,busy:!!busy,ready:!!valid,view:viewName,wireframe:wire,normals,light}),
    blocked:()=>busy?'请等待建模操作完成':null,
    restore:state=>pick(state.selected||''),navigate:({part})=>focusPart(part)
  });
  useEffect(()=>{setSurface(view.current?.select(selected,copyIndex));},[ready,selected,copyIndex]);
  useEffect(()=>{if(isolated)chooseCopy(null);},[isolated]);
  useEffect(()=>{
    if(!selected)setIsolated(false);
    view.current?.isolate(isolated?selected:'');
  },[ready,selected,isolated]);
  function partEdit(steps){
    try{edit(editParts(recipe,steps));}catch(e){setError(e.message);}
  }
  function pose(values){
    partEdit(Object.entries(values).map(([key,value])=>({op:'parameter',key,value})));
  }
  const faceId=character==='doll'?'face':'Face';
  const editFeatures=useEffectEvent(pose);
  const portrait=useMemo(()=>character&&character!=='figure'&&portraitTool(recipe,geometry,v=>editFeatures(v)),[recipe,geometry,character]);
  useEffect(()=>{
    if(!portrait||selected||drawing){setFeatures(false);return;}
    if(!features||!valid)return;
    const viewport=view.current;
    viewport.tool(portrait);
    return ()=>viewport.tool(null);
  },[features,valid,portrait,selected,drawing]);
  useEffect(()=>{
    if(!['doll','figure'].includes(character)||selected||drawing){setHand(false);return;}
    if(!hand||!valid)return;
    if(character==='figure'){
      const locks=section==='发型',corners=locks?handles?.locks:handles?.limbs;
      if(!corners||hand!==(locks?'lock':'ik')){setHand(false);return;}
      const viewport=view.current;
      viewport.tool({corners,apply:(point,index)=>{
        const values={};
        if(locks){
          const [x,y,z]=point.map((n,i)=>n-corners[index][i]);
          const angle=recipe.params.find(p=>p.key==='turn').value*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
          point=[x*c+y*s,y*c-x*s,z];
        }
        for(const [i,axis] of ['X','Y','Z'].entries()){
          const key=hand+index+axis,{value,min,max}=recipe.params.find(p=>p.key===key);
          values[key]=Math.max(min,Math.min(max,Math.round((point[i]+(locks?value:0))*10)/10));
        }
        pose(values);
      }});
      return ()=>viewport.tool(null);
    }
    const wrist=geometry.find(p=>p.id==='handR');
    if(!wrist)return;
    const viewport=view.current;
    viewport.tool({hand:true,corners:[wrist.min.map((n,i)=>(n+wrist.max[i])/2)],apply:([x,,z])=>{
      try{pose(reach(x,z));}catch(e){setError(e.message);}
    }});
    return ()=>viewport.tool(null);
  },[character,hand,valid,geometry,selected,drawing,recipe,handles,section]);
  function sculpt(step){
    return run('正在计算造型…',async()=>{
      if(trial?.repick){
        const {part,...pick}=step;
        step={op:'stage',part,index:trial.index,action:'replace',expression:'mesh_edit('+JSON.stringify(pick)+')'};
      }
      const next=editParts(recipe,[step]);
      const result=trial?.recipe.source===next.source?trial.result:await window.tugou.previewModel(next,[step]);
      if(step.op==='copyEdit'&&step.action!=='replace')chooseCopy(null);
      if(trial?.repick)setTrial(null);
      edit(next,null,result);
      return true;
    });
  }
  function reselect(index,repick){
    return run('正在恢复选区…',async()=>{
      const expression=stages(line).slice(0,index).filter(s=>!s.disabled).map(s=>s.expression).join(' | ');
      const before=editParts(recipe,[{op:'replace',part:selected,expression}]);
      const result=await window.tugou.previewModel(before);
      setTrial({repick,index,result,recipe:before});
      setReport(null);setDrawing('');setViewName('live');setReady(null);setEditing(selected);inspector.current.scrollTop=0;
    });
  }
  function exitMesh(){
    setTrial(null);setEditing('');setError('');
  }
  function previewStage(step){
    return run('正在预览步骤…',async()=>{
      const next=editParts(recipe,[step]);
      setTrial({recipe:next,result:await window.tugou.previewModel(next,[step])});
    });
  }
  function matchReference(){
    run('正在对照参考图…',async()=>{
      if(reference.size>32*1024*1024)throw Error('参考图最大 32 MiB');
      const next=await window.tugou.matchCharacter(recipe,new Uint8Array(await reference.arrayBuffer()),await view.current.thumbnail());
      edit(next,null,await window.tugou.previewModel(next));
    });
  }
  function addPart(expr){
    let i=1;while(lines.has('part'+i))i++;
    const id='part'+i;
    partEdit([{op:'add',part:id,expression:expr+' | move(0, 0, 60) | {{material}}'}]);
    pick(id);
  }
  function edit(patch,key,preview){
    const now=Date.now(),merge=key&&key===lastEdit.current.key&&now-lastEdit.current.time<550;
    lastEdit.current={key,time:now};
    const updated={...recipe,...patch};
    if(preview)sculptPreview.current={recipe:updated,result:preview};
    setHistory({prev:merge?prev:[...prev.slice(-39),recipe],recipe:updated,next:[]});
    setDiscard(false);setError('');
  }
  function travel(back){
    lastEdit.current={};setError('');
    setHistory(back?{prev:prev.slice(0,-1),recipe:prev.at(-1),next:[recipe,...next]}:
      {prev:[...prev,recipe],recipe:next[0],next:next.slice(1)});
  }
  async function run(message,fn){
    setBusy(message);setError('');setDiscard(false);
    try{return await fn();}catch(e){setError(e.message);}finally{setBusy('');}
  }
  async function importMesh(scene){
    const file=await window.tugou.importMesh(scene);
    if(!file)return;
    const next=withMesh(!original&&!dirty?null:recipe,file);
    const preview=await window.tugou.previewModel(next);
    edit(next,null,preview);pick(next.source.split('\n').at(-1).split(' ')[0]);
  }
  const draw=name=>run('正在出图…',async()=>{
    const png=name==='live'?'':await window.tugou.modelDrawing(recipe,name);
    setViewName(name);setDrawing(png);
  });
  useEffect(()=>{if(ready)view.current?.wireframe(wire);},[wire,ready]);
  useEffect(()=>{view.current?.normals(normals);},[normals]);
  useEffect(()=>{view.current?.grid(grid);},[grid]);
  useEffect(()=>{view.current?.lighting(light);},[light]);
  const save=()=>run('正在保存…',async()=>{
    if(node.data.design?.resource!==original?.resource)throw Error('模型已在其他位置更新，请重新打开');
    const design=original?.recipe===recipe?original:await window.tugou.saveModel(recipe);
    const thumb=await view.current.thumbnail();
    const image=await window.tugou.storeRaster(thumb,recipe.name);
    const saved={...design,preview:image.resource};
    await apply(saved);
    if(session){setOriginal(saved);setHistory(h=>({...h,recipe:saved.recipe}));}
  });
  useLayoutEffect(()=>{
    if(!session)return;
    if(session.askClose){delete session.askClose;setDiscard(true);}
    Object.assign(session,{history,original,picked,stageDraft,dirty,busy:!!busy,
      save:()=>canWrite&&save(),travel:back=>{if(!busy&&!locked&&(back?prev:next).length)travel(back);},
      confirmClose:()=>setDiscard(true)});
    onStatus();
  },[session,history,original,picked,busy,valid,canWrite,stageDraft,locked]);
  function slider(label,value,min,max,change,step=1){
    return <ModelRange key={label} {...{label,value,min,max,change,step}}/>;
  }
  const line=selected?parts.get(selected):'';
  const frame=useMemo(()=>character&&headPose.test(line.replace(/\s*\|\s*group\([^)]*\)$/,''))?headFrame(recipe):null,[character,recipe,line]);
  const selectedGeometry=geometry.find(p=>p.id===selected);
  const partSize=(isolated||meshMode)&&selectedGeometry?.size;
  const shape=stages(line)[0].expression;
  const booleanOp=['并集','差集','交集'].includes(modifier);
  const other=operand!==selected&&parts?.has(operand)?operand:'';
  const ids=selected?[...parts.keys()]:[];
  const bases=ids.slice(0,ids.indexOf(selected));
  function applyModifier(){
    if(!booleanOp||!other)return sculpt({op:'append',part:selected,expression});
    const op={'并集':'union','差集':'subtract','交集':'intersect'}[modifier];
    sculpt({op,part:selected,target:other});
    setOperand('');
  }
  const partColor=surface?.color||recipe.color;
  const transforms=[['move','移动',Move],['rotate','旋转',RotateCw],['scale','缩放',Scaling]];
  const modeUnit={move:'mm',scale:'倍',rotate:'°'}[operation];
  function duplicate(){
    let i=1;while(lines.has('copy'+i))i++;
    const target='copy'+i;
    partEdit([{op:'duplicate',part:selected,target},{op:'move',part:target,xyz:[40,0,0]}]);pick(target);
  }
  const content=<>
    <div className="model-toolbar" inert={locked}>
      <Box className="model-logo"/>
      <Input aria-label="模型名称" disabled={!!busy} value={recipe.name} maxLength={64} onChange={e=>edit({name:e.target.value},'name')}/>
      {(dirty||session&&!original)&&<small>未保存</small>}
      <div/>
      <Button icon={<Import/>} disabled={!!busy} onClick={()=>run('正在导入…',()=>importMesh(false))}>导入网格</Button>
      <Button disabled={!!busy} onClick={()=>run('正在导入…',()=>importMesh(true))} title="按部件拆开 GLB 场景">导入场景</Button>
      <Button icon={<FileCheck2/>} disabled={!valid} onClick={()=>run('正在检查…',async()=>setReport(await window.tugou.modelReport(recipe,selected)))}>检查模型</Button>
      <Button icon={<Undo2/>} disabled={!!busy||!prev.length} onClick={()=>travel(true)}>撤销</Button>
      <Button icon={<Redo2/>} disabled={!!busy||!next.length} onClick={()=>travel(false)}>重做</Button>
    </div>
    <div className="model-studio" data-wide={wide}>
      <aside className="model-parts" aria-label="部件和模板" inert={locked}>
        <div className="model-library" role="group" aria-label="模型资源">
          <button aria-pressed={!gallery} onClick={()=>setGallery(false)}><Layers/>部件</button>
          <button aria-pressed={gallery} onClick={()=>setGallery(true)}><LayoutGrid/>模板库</button>
        </div>
        {!gallery&&<div>
        <div className="model-block model-tree">
          {parts?<PartTree character={character} parts={parts} selected={selected} pick={pick} busy={!!busy} stats={counts}
            editGroup={(ids,group)=>partEdit(ids.map(part=>({op:'group',part,group})))}/>:<small>请为每个部件单独赋值并使用唯一名称</small>}
        </div>
        {parts&&<div className="model-block">
          <h3><Plus/>添加部件</h3>
          <div className="model-transform model-categories">{['基础','曲线与面'].map((title,i)=><button key={title} aria-pressed={shapePage===i} onClick={()=>setShapePage(i)}>{title}</button>)}</div>
          <div className="model-shapes">{shapes.slice(shapePage*9,shapePage*9+9).map(([label,Shape,shape])=>
            <button key={label} disabled={!!busy} onClick={()=>addPart(shape)}><Shape/>{label}</button>)}</div>
        </div>}
        </div>}
        {gallery&&<div className="model-presets">
          <small>选择模板替换当前模型，可撤销</small>
          {presets.map((p,i)=><button key={p.name} disabled={!!busy} onClick={()=>{
            setShapePage(0);edit({...p,assets:[]});pick('');
          }}>
            <i aria-hidden="true" style={{backgroundPositionX:i*100/(presets.length-1)+'%'}}/>{p.name}
          </button>)}
        </div>}
      </aside>
      <section aria-label="模型预览" className="model-stage">
        <div ref={host} data-model-view=""/>
        <div ref={compass} hidden={!!drawing} className="model-compass" role="group" aria-label="视图方向">
          {['X','Y','Z'].map((axis,i)=><button key={axis} aria-label={axis+' 轴视图'} title={['右视 / 左视','后视 / 前视','俯视 / 仰视'][i]+' · 再次点击翻转'} onClick={()=>view.current?.align(i)}><span>{axis}</span></button>)}
        </div>
        {drawing&&<img className="model-drawing" alt={viewLabels[viewName]} src={drawing}/>}
        <div className="model-views">
          <Select aria-label="预览视角" disabled={!canWrite} value={viewName} onChange={e=>draw(e.target.value)}>
            <option value="live">自由视角</option>
            {Object.entries(viewLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </Select>
          {drawing?<Button icon={<Orbit/>} onClick={()=>draw('live')}>返回编辑</Button>:<>
            <Button aria-pressed={wire} icon={<Grid3X3/>} onClick={()=>setWire(!wire)}>线框</Button>
            <Button aria-pressed={normals} title="按表面法线方向着色" onClick={()=>setNormals(!normals)}>法线</Button>
            <Button aria-pressed={grid} title="切换地面网格" icon={<Axis3D/>} onClick={()=>setGrid(!grid)}>地面</Button>
            <Button icon={<Scan/>} onClick={()=>view.current?.fit()}>适应视图</Button>
          </>}
          <Button iconOnly disabled={locked} title={wide?'恢复面板 (Esc)':'放大视口'} icon={wide?<Minimize2/>:<Maximize2/>} aria-pressed={wide} onClick={()=>setWide(!wide)}/>
        </div>
        {!drawing&&!meshMode&&<div className="model-lights" role="group" aria-label="预览灯光">
          {[['soft','柔光',CloudSun],['rim','轮廓光',Sunset],['even','均匀光',Sun],['portrait','人像',UserRound]].map(([id,label,Icon])=>
            <button key={id} aria-pressed={light===id} onClick={()=>setLight(id)}><Icon/>{label}</button>)}
          <span><Mouse/>{features?'拖动眼睛或嘴部蓝点':hand==='ik'?'拖动手腕或脚踝 · 转动视角调整前后':hand==='lock'?'拖动发梢 · Esc 取消':hand?'拖动右手蓝点':'拖动旋转 · 滚轮缩放'}</span>
        </div>}
      </section>
      <aside ref={inspector} className="model-inspector" aria-label="模型属性">
        <fieldset disabled={!!busy}>
          {report&&<div className="model-block model-report">
            <h3><FileCheck2/>模型检查<Button onClick={()=>setReport(null)}>关闭</Button></h3>
            {Object.entries(report.parts).filter(([key])=>!selected||key===selected).map(([key,p])=><p key={key}>
              <b title={key}>{character?characterLabel(key):key}</b> · {p.watertight?'封闭':'存在开口'} · {p.tris} 面<br/>体积 {p.volume.toFixed(1)} mm³ · 边界边 {p.boundary_edges}
            </p>)}
            {report.facts?.features?.wall_thickness&&<p>最小壁厚 {report.facts.features.wall_thickness.min?.toFixed(2)??'未知'} mm</p>}
            <p>{report.lint.clean?'未发现质量问题':report.lint.findings.length+' 条提示'} · {report.lint.contacts.length} 组接触关系</p>
            <details><summary>详细报告<ChevronDown/></summary><pre>{report.report+'\n'+report.lint.text+'\n'+JSON.stringify(report.facts?.features||{},null,2)}</pre></details>
          </div>}
          {!meshMode&&<div className="model-block model-selection" inert={drafting}>
            <h3><SlidersHorizontal/>{selected?'部件属性':'模型属性'}
              {selected&&<Button disabled={!valid} icon={<Scan/>} onClick={()=>focusPart(selected)}>聚焦部件</Button>}
            </h3>
            <div className="model-row model-selected"><Box/><b title={selected||recipe.name}>{selected&&character?characterLabel(selected):selected||recipe.name}</b>
              {selected&&<><Button icon={<Copy/>} disabled={!valid} onClick={duplicate}>复制</Button>
                <Button icon={<Trash2/>} className="model-remove" disabled={parts.size===1} onClick={()=>partEdit([{op:'remove',part:selected}])}>删除部件</Button></>}
            </div>
          </div>}
          {selected&&!meshMode&&<div className="model-block model-organize" inert={drafting}>
            <div className="model-row">
              <Button icon={<Focus/>} aria-pressed={isolated} disabled={!valid||!!drawing} onClick={()=>setIsolated(!isolated)}>{isolated?'显示全部':'仅看此部件'}</Button>
              <Button icon={<Grid3X3/>} disabled={!valid||!!drawing} onClick={()=>{setReport(null);setEditing(selected);inspector.current.scrollTop=0;}}>编辑网格</Button>
            </div>
            <PartGroup key={selected+':'+groupOf(line)} path={groupOf(line)} apply={group=>partEdit([{op:'group',part:selected,group}])}/>
          </div>}
          {meshMode&&selectedGeometry?<MeshTools part={selectedGeometry} view={view} apply={sculpt} disabled={!valid} close={exitMesh} repick={trial?.repick}/>:<>
          {selected&&<StagePanel key={'steps:'+selected} part={selected} line={line} bases={bases} apply={sculpt} view={view}
            trial={previewStage} stageDraft={stageDraft} setStageDraft={setStageDraft} reselect={reselect}
            disabled={!valid||!!drawing} open={stepMode} toggle={open=>setStack(open?selected:'')}/>}
          <div className="model-rest" inert={drafting}>
          {!stepMode&&selectedGeometry&&<SculptTools key={selected} part={selectedGeometry} parts={geometry} apply={sculpt} disabled={!valid||!!drawing} view={view}
            frame={frame} portrait={!!character&&selected.toLowerCase()==='face'}/>}
          {!stepMode&&selected&&<ToolFields expression={shape} change={value=>partEdit([{op:'stage',part:selected,index:0,action:'replace',expression:value}])}/>}
          {selected&&<div className="model-block">
            <h3><Move3D/>变换<small>{modeUnit}</small></h3>
            <div className="model-transform" role="group" aria-label="变换方式">
              {transforms.map(([op,label,Glyph])=><button key={op} aria-pressed={op===operation} onClick={()=>{setOperation(op);setVector(Array(3).fill(op==='scale'?1:0));}}><Glyph/>{label}</button>)}
            </div>
            <div className="model-xyz">{vector.map((v,i)=><Input key={i} aria-label={'部件 '+'XYZ'[i]} prefix={'XYZ'[i]} type="number" value={v} onChange={e=>setVector(vector.map((n,j)=>j===i?Number(e.target.value):n))}/>)}</div>
            <Button type="default" className="model-apply" disabled={!valid} onClick={()=>partEdit([{op:operation,part:selected,xyz:vector}])}>应用变换</Button>
          </div>}
          {selectedGeometry&&<ScultaTools key={'measure:'+selected} part={selectedGeometry} recipe={recipe} parts={parts} disabled={!valid} apply={sculpt} run={run} view={view} copyIndex={copyIndex} chooseCopy={chooseCopy}/>}
          {selected&&!stepMode&&<div className="model-block model-modifiers">
            <h3><Shapes/>修改器</h3>
            <Select aria-label="修改器" value={modifier} onChange={e=>{const id=e.target.value;setOperand('');setModifier(id);setExpression(id==='贴合'&&bases.length?'on('+bases[0]+', gap=0)':modifiers[id]);}}>
              {Object.keys(modifiers).map(k=><option key={k} value={k}>{k}</option>)}
            </Select>
            {booleanOp&&<Select aria-label="运算部件" value={other} onChange={e=>setOperand(e.target.value)}>
              <option value="">自定义形体</option>
              {ids.filter(id=>id!==selected).map(id=><option key={id} value={id}>{id}</option>)}
            </Select>}
            {booleanOp&&other?<p>结果保留在 {selected}，合并后移除 {other}。</p>:<>
            <StepFields expression={expression} change={setExpression} bases={bases}/>
            <Input aria-label="修改器参数" value={expression} onChange={e=>setExpression(e.target.value)}/></>}
            <Button disabled={!valid||!expression.trim()||modifier==='贴合'&&!bases.length} onClick={applyModifier}>应用修改器</Button>
            {warnings.some(w=>w.includes('1-segment chamfer'))&&<p role="status">模型中有棱边不支持多段圆角，已改为单段斜切。可撤销后选择上沿或下沿。</p>}
          </div>}
          {selectedGeometry&&<UVLayout part={selectedGeometry} view={view} disabled={!valid} apply={sculpt}/>}
          {selectedGeometry?.watertight&&<details className="model-block">
            <summary>四边面重拓扑<ChevronDown/></summary>
            <ModelRange label="目标面数" value={quadFaces} min={200} max={30000} change={setQuadFaces} step={100} integer/>
            <p>需要本机 Blender 4.3+。目标数量为估算值，重新布线会改变细节、UV 和材质分区。</p>
            <Button disabled={!canWrite} onClick={()=>run('正在生成四边面…',()=>window.tugou.exportModel(recipe,'blend','quad',selected,false,quadFaces))}>导出四边面 BLEND</Button>
            {!line.includes('figure(')&&<>
              <p>替换会固定部件的当前形状，转为三角面继续雕刻，可撤销。</p>
              <Button disabled={!canWrite} onClick={()=>run('正在重新布线…',async()=>{
                const next=await window.tugou.remeshModel(recipe,selected,quadFaces);
                edit(next,null,await window.tugou.previewModel(next));
              })}>重拓扑并替换部件</Button>
            </>}
          </details>}
          {selected&&<div className="model-block"><h3><Palette/>部件材质</h3>
            <div className="model-color"><ColorControl aria-label="选中部件颜色" disabled={!valid} value={partColor} onChange={e=>partEdit([{op:'material',part:selected,...surface,color:e.target.value}])}/>{partColor}</div>
            <Finishes surface={surface} disabled={!valid} apply={values=>partEdit([{op:'material',part:selected,color:partColor,...values}])}/>
          </div>}
          </div></>}
          <div className="model-rest" inert={locked} hidden={meshMode}>
          {character&&!selected&&parts?.has(faceId)&&<div className="model-block model-sculpt">
            <h3><Focus/>人物塑形</h3>
            <div className="model-transform">
              <button disabled={!valid||!!drawing||!portrait} aria-pressed={features} onClick={()=>{
                setHand(false);setFeatures(!features);
                if(!features)view.current.portrait(faceId);else view.current.fit();
              }}>{features?'结束调整':'调整五官'}</button>
              <button disabled={!valid||!!drawing} onClick={()=>{pick(faceId);view.current.portrait(faceId);}}>捏脸型</button>
            </div>
            <p>{features?'拖动一只眼睛，双眼同步调整间距和高度。上下拖动嘴部，按 Esc 取消。':'拖动五官调整比例，或用对称笔刷修整脸颊和下巴。'}</p>
          </div>}
          {character&&!selected&&<div className="model-block model-pose">
            <h3><Move3D/>人物姿势</h3>
            <div className="model-transform">{Object.entries(poses[character]).map(([name,values])=>
              <button key={name} aria-pressed={Object.entries(values).every(([k,v])=>recipe.params.some(p=>p.key===k&&p.value===v))} onClick={()=>pose(values)}>{name}</button>)}</div>
            {character==='doll'&&<Button disabled={!valid||!!drawing} aria-pressed={hand} onClick={()=>{setFeatures(false);setHand(!hand);if(!hand)view.current.fit();}}>{hand?'结束拖动':'拖动右手'}</Button>}
            <details className="model-reference">
              <summary>参考图调参<ChevronDown/></summary>
              <input type="file" aria-label="人物参考图" accept="image/png,image/jpeg,image/webp" onChange={e=>setReference(e.target.files[0])}/>
              <Button disabled={!reference||!valid||!!drawing} onClick={()=>setFitting(true)}>本机识别与标点</Button>
              {fitting&&<ReferenceFit file={reference} recipe={recipe} close={()=>setFitting(false)} apply={async values=>{
                const next=editParts(recipe,Object.entries(values).map(([key,value])=>({op:'parameter',key,value})));
                const preview=await window.tugou.previewModel(next);
                edit(next,null,preview);
              }}/>}
              <p>也可将参考图和当前预览发给已配置的视觉模型，调整服装和姿态。</p>
              <Button disabled={!reference||!valid||!!drawing} onClick={matchReference}>用视觉模型调整</Button>
            </details>
          </div>}
          {recipe.params.length>0&&<div className="model-block">
            {character==='figure'?<>
              <h3><Ruler/>人物调整<button type="button" className="figure-focus" onClick={()=>view.current.portrait(closeup?'hair0':'body')}>{closeup?'面部特写':'正面全身'}</button></h3>
              <div className="model-transform figure-tabs">{Object.keys(figureTabs).map(key=><button key={key} aria-pressed={section===key} onClick={()=>{setSection(key);setHand(false);}}>{key}</button>)}</div>
              {handles&&!selected&&['关节','发型'].includes(section)&&<div className="model-transform figure-edit">
                <button disabled={!valid||!!drawing} aria-pressed={!!hand} onClick={()=>{
                  const locks=section==='发型';
                  setHand(hand?false:locks?'lock':'ik');
                  if(!hand)locks?view.current.portrait('hair0'):view.current.fit();
                }}>{hand?'结束拖动':section==='发型'?'梳理发束':'拖动四肢'}</button>
                <button onClick={()=>pose(Object.fromEntries(recipe.params.filter(p=>p.key.startsWith(section==='发型'?'lock':'ik')).map(p=>[p.key,0])))}>
                  {section==='发型'?'还原发束':'还原落点'}</button>
              </div>}
            </>:<h3><Ruler/>模型参数<small>mm / °</small></h3>}
            {recipe.params.map((p,i)=>(character!=='figure'||figureTabs[section].keys.includes(p.key))&&slider(p.label,p.value,p.min,p.max,value=>edit(
              character==='figure'&&section==='关节'?editParts(recipe,[{op:'parameter',key:p.key,value}]):{params:recipe.params.map((x,j)=>i===j?{...x,value}:x)},p.key),p.max-p.min<=10?.1:1))}
            {character==='figure'&&<div className="model-transform">{Object.entries(figureTabs[section].options).map(([key,values])=><button key={key} onClick={()=>pose(values)}>{key}</button>)}</div>}
          </div>}
          {recipe.source.includes('{{material}}')&&<div className="model-block">
            <h3><Palette/>表面材质</h3>
            <div className="model-color"><ColorControl aria-label="模型材质颜色" value={recipe.color} onChange={e=>edit({color:e.target.value})}/>{recipe.color}</div>
            <Finishes surface={recipe} apply={edit}/>
            {slider('金属度',recipe.metallic,0,1,metallic=>edit({metallic},'metallic'),.01)}
            {slider('粗糙度',recipe.roughness,0,1,roughness=>edit({roughness},'roughness'),.01)}
          </div>}
          <details className="model-block"><summary><CodeXml/>建模指令<ChevronDown/></summary><TextArea aria-label="建模指令" rows={6} value={recipe.source} maxLength={modelLimits.characters} onChange={e=>edit({source:e.target.value},'source')}/>
            <div className="model-help">{topics.map((topic,i)=><button key={topic} onClick={()=>run('读取参考…',async()=>setHelp(await window.tugou.modelSpec(topic)))}>{['语法','文法','曲线','变形','重网格','UV','实例'][i]}</button>)}</div>
            {help&&<pre>{help}</pre>}
          </details>
          </div>
        </fieldset>
      </aside>
    </div>
    {(discard||nameError||error||failure||busy||!valid)&&<div className="model-status" aria-live="polite">
      {discard?<><strong>还有修改未保存</strong><Button onClick={()=>setDiscard(false)}>继续编辑</Button><Button onClick={close}>放弃修改</Button></>:
        nameError?<span role="alert">{nameError}</span>:
        error||failure?<><span role="alert">{error||failure}</span>{errorLine>0&&<Button onClick={revealLine}>定位指令</Button>}{failure&&<Button onClick={()=>setRetry(n=>n+1)}>重试</Button>}</>:
        busy||'正在生成模型预览…'}
    </div>}
    <footer className="model-actions">
      <Select aria-label="模型导出格式" value={format} onChange={e=>setFormat(e.target.value)}>{formats.filter(f=>f!=='stp').map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}</Select>
      <Button icon={<Download/>} disabled={!canWrite} onClick={()=>run('正在导出…',()=>window.tugou.exportModel(recipe,format,viewName==='live'?'quad':viewName,onlyPart?selected:'',!!canRig&&rig))}>导出模型</Button>
      {canRig&&<label title={character?'导出人物骨骼与蒙皮':'仅用于正面朝前、双臂斜伸的直立 A 姿人物。按体型估算骨骼与权重。'}><input type="checkbox" checked={rig} onChange={e=>setRig(e.target.checked)}/> {character?'带骨骼':'A 姿人形自动绑定'}</label>}
      {selected&&<label><input type="checkbox" checked={onlyPart} onChange={e=>setOnlyPart(e.target.checked)}/> 仅导出选中部件</label>}
      <span/>
      {!stageDraft&&<div className="model-size" title={partSize?'当前部件 · 宽 × 深 × 高':'全部模型 · 宽 × 深 × 高'}><Ruler/>{partSize?partSize.map(v=>Number(v.toFixed(2))).join(' × ')+' mm':size||'宽 × 深 × 高'}</div>}
      {stageDraft&&<small>{trial?'步骤预览中':'步骤未应用'} · 请应用或还原</small>}
      <Button primary icon={<Check/>} disabled={!canWrite} onClick={save}>保存模型</Button>
    </footer>
  </>;
  return session?<section className="model-dialog model-workspace" aria-label="3D 建模">{content}</section>:
    <FormDialog title="3D 编辑器" className="model-dialog" width="97vw" close={()=>{if(!busy)dirty?setDiscard(true):close();}}>{content}</FormDialog>;
}
