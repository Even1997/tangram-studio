import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Button,FormDialog,Input,TextArea} from './components.jsx';
import {Box,Boxes,Layers,LayoutGrid,Plus,Import,FileCheck2,Grid3X3,Orbit,Shapes,Ruler,Mouse,Scan,Undo2,Redo2,SlidersHorizontal,Move,RotateCw,Scaling,Move3D,Palette,Copy,Trash2,CodeXml,ChevronDown,Download,Check} from 'lucide-react';
import {Select} from './select.jsx';
import {ColorControl} from './color-control.jsx';
import {shapes,modifiers,viewLabels,literalFields} from './model-tools.js';
import {formats,presets,topics,withMesh} from '../core/modeling.cjs';
import {useUiView} from './ui-view.js';
import {partsOf,editParts} from '../core/model-parts.cjs';
import {dispose,parseModel} from './scene-models.js';
import {modelViewport} from './model-viewport.js';
import './model-studio.css';

function ToolFields({expression,change}){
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

export function ModelStudio({node,close,apply,session,onStatus}){
  const [original,setOriginal]=useState(session?.original||node.data.design);
  const inspector=useRef(),host=useRef(),view=useRef(),lastEdit=useRef({});
  const [history,setHistory]=useState(session?.history||{prev:[],recipe:original?.recipe||session?.initial||presets[0],next:[]});
  const {recipe,prev,next}=history;
  const [surface,setSurface]=useState(null);
  const [picked,pick]=useState(session?.picked||''),[operation,setOperation]=useState('move'),[vector,setVector]=useState([0,0,0]);
  const parts=partsOf(recipe.source),selected=parts?.has(picked)?picked:'';
  const [busy,setBusy]=useState(''),[error,setError]=useState('');
  const [ready,setReady]=useState(null),[size,setSize]=useState(''),[failure,setFailure]=useState(''),[retry,setRetry]=useState(0);
  const [format,setFormat]=useState('glb'),[discard,setDiscard]=useState(false);
  const [viewName,setViewName]=useState('live'),[drawing,setDrawing]=useState(''),[wire,setWire]=useState(false);
  const [operand,setOperand]=useState('');
  const [shapePage,setShapePage]=useState(0);
  const [report,setReport]=useState(null),[help,setHelp]=useState('');
  useEffect(()=>{if(report)inspector.current.scrollTop=0;},[report]);
  const [modifier,setModifier]=useState('倒角'),[expression,setExpression]=useState(modifiers['倒角']);
  const [onlyPart,setOnlyPart]=useState(false);
  useEffect(()=>{setReport(null);setDrawing('');setViewName('live');setOnlyPart(false);setOperand('');},[recipe,selected]);
  const dirty=recipe!==(original?.recipe||session?.initial||presets[0]),valid=ready===recipe&&!busy;
  // Accept external commits without rebuilding the WebGL viewport or clearing the selection.
  const incoming=node.data.design;
  if(!dirty&&!busy&&(incoming?.resource!==original?.resource||JSON.stringify(incoming?.recipe)!==JSON.stringify(original?.recipe))){
    setOriginal(incoming);
    setHistory({prev:[],recipe:incoming?.recipe||presets[0],next:[]});
    setDiscard(false);setError('');
  }
  useEffect(()=>{
    try{view.current=modelViewport(host.current,pick);}catch{setFailure('无法启动 3D 预览，请检查显卡与硬件加速设置');}
    return ()=>{view.current?.dispose();view.current=null;};
  },[]);
  useEffect(()=>{
    if(!view.current)return;
    let active=true;
    setFailure('');setReady(null);
    const timer=setTimeout(async()=>{
      try{
        const cached=original?.recipe===recipe;
        const bytes=cached?await fetch('tugou-media://original/'+original.resource).then(r=>{
          if(!r.ok)throw Error('模型文件不可用');return r.arrayBuffer();
        }):(await window.tugou.previewModel(recipe)).buffer;
        if(!active)return;
        const model=await parseModel(bytes);
        if(!active){dispose(model);return;}
        setSize(view.current.show(model));setReady(recipe);
      }catch(e){if(active)setFailure(e.message);}
    },180);
    return ()=>{active=false;clearTimeout(timer);};
  },[recipe,retry,original]);
  function focusPart(part){
    if(!valid||!parts?.has(part)||!view.current?.focus(part))throw Error('部件不存在或尚未完成预览');
    pick(part);setDrawing('');setViewName('live');
  }
  useUiView('model3d',{
    get:()=>({nodeId:node.id,selected,dirty,busy:!!busy,ready:!!valid,view:viewName,wireframe:wire}),
    blocked:()=>busy?'请等待建模操作完成':null,
    restore:state=>pick(state.selected||''),navigate:({part})=>focusPart(part)
  });
  useEffect(()=>{setSurface(view.current?.select(selected));},[ready,selected]);
  function partEdit(steps){
    try{edit(editParts(recipe,steps));}catch(e){setError(e.message);}
  }
  function addPart(expr){
    let i=1;while(parts.has('part'+i))i++;
    const id='part'+i;
    partEdit([{op:'add',part:id,expression:expr+' | move(0, 0, 60) | {{material}}'}]);
    pick(id);
  }
  function edit(patch,key){
    const now=Date.now(),merge=key&&key===lastEdit.current.key&&now-lastEdit.current.time<550;
    lastEdit.current={key,time:now};
    setHistory({prev:merge?prev:[...prev.slice(-39),recipe],recipe:{...recipe,...patch},next:[]});
    setDiscard(false);setError('');
  }
  function travel(back){
    lastEdit.current={};setError('');
    setHistory(back?{prev:prev.slice(0,-1),recipe:prev.at(-1),next:[recipe,...next]}:
      {prev:[...prev,recipe],recipe:next[0],next:next.slice(1)});
  }
  async function run(message,fn){
    setBusy(message);setError('');setDiscard(false);
    try{await fn();}catch(e){setError(e.message);}finally{setBusy('');}
  }
  const importMesh=()=>run('正在导入…',async()=>{
    const file=await window.tugou.importMesh();
    if(!file)return;
    const next=withMesh(!original&&!dirty?null:recipe,file);
    await window.tugou.previewModel(next);
    edit(next);pick(next.source.split('\n').at(-1).split(' ')[0]);
  });
  const draw=name=>run('正在出图…',async()=>{
    const png=name==='live'?'':await window.tugou.modelDrawing(recipe,name);
    setViewName(name);setDrawing(png);
  });
  useEffect(()=>{if(ready)view.current?.wireframe(wire);},[wire,ready]);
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
    Object.assign(session,{history,original,picked,dirty,busy:!!busy,
      save:()=>valid&&save(),travel:back=>{if(!busy&&(back?prev:next).length)travel(back);},
      confirmClose:()=>setDiscard(true)});
    onStatus();
  },[session,history,original,picked,busy,valid]);
  function slider(label,value,min,max,change,step=1){
    return <div key={label} className="model-range"><span>{label}</span>
      <input style={{'--level':(value-min)/(max-min)*100+'%'}} aria-label={label+'滑块'} type="range" {...{min,max,step,value}} onChange={e=>change(Number(e.target.value))}/>
      <Input aria-label={label} type="number" {...{min,max,step,value}} onChange={e=>change(e.target.value===''?'':Number(e.target.value))}/></div>;
  }
  const line=selected?parts.get(selected):'';
  const shape=line.split('|')[0].trim();
  const booleanOp=['并集','差集','交集'].includes(modifier);
  const other=operand!==selected&&parts?.has(operand)?operand:'';
  function applyModifier(){
    if(!booleanOp||!other)return partEdit([{op:'append',part:selected,expression}]);
    const op={'并集':'union','差集':'subtract','交集':'intersect'}[modifier];
    partEdit([{op,part:selected,target:other}]);
    setOperand('');
  }
  const partColor=surface?.color||recipe.color;
  const transforms=[['move','移动',Move],['rotate','旋转',RotateCw],['scale','缩放',Scaling]];
  const modeUnit={move:'mm',scale:'倍',rotate:'°'}[operation];
  function duplicate(){
    let i=1;while(parts.has('copy'+i))i++;
    const target='copy'+i;
    partEdit([{op:'duplicate',part:selected,target},{op:'move',part:target,xyz:[40,0,0]}]);pick(target);
  }
  const content=<>
    <div className="model-toolbar">
      <Box className="model-logo"/>
      <Input aria-label="模型名称" disabled={!!busy} value={recipe.name} maxLength={64} onChange={e=>edit({name:e.target.value},'name')}/>
      {(dirty||session&&!original)&&<small>未保存</small>}
      <div/>
      <Button icon={<Import/>} disabled={!!busy} onClick={importMesh}>导入网格</Button>
      <Button icon={<FileCheck2/>} disabled={!valid} onClick={()=>run('正在检查…',async()=>setReport(await window.tugou.modelReport(recipe,selected)))}>检查模型</Button>
      <Button icon={<Undo2/>} disabled={!!busy||!prev.length} onClick={()=>travel(true)}>撤销</Button>
      <Button icon={<Redo2/>} disabled={!!busy||!next.length} onClick={()=>travel(false)}>重做</Button>
    </div>
    <div className="model-studio">
      <aside className="model-parts" aria-label="部件和模板">
        <div className="model-block model-tree">
          <h3><Layers/>模型部件<small>{parts?.size}</small></h3>
          <button disabled={!!busy} aria-pressed={!selected} onClick={()=>pick('')}><Boxes/>全部模型</button>
          {parts?[...parts].map(([id,line])=>{
            const [label,Shape]=shapes.find(([,,expr])=>line.startsWith(expr.slice(0,expr.lastIndexOf('(')+1)))||['部件',Box];
            return <button key={id} title={id} disabled={!!busy} aria-pressed={selected===id} onClick={()=>pick(id)}>
              <Shape/><span>{id}</span><small>{label}</small>
            </button>;
          }):<small>每行写一个命名部件后即可选择</small>}
        </div>
        {parts&&<div className="model-block">
          <h3><Plus/>添加部件</h3>
          <div className="model-transform model-categories">{['基础','曲线与面'].map((title,i)=><button key={title} aria-pressed={shapePage===i} onClick={()=>setShapePage(i)}>{title}</button>)}</div>
          <div className="model-shapes">{shapes.slice(shapePage*9,shapePage*9+9).map(([label,Shape,shape])=>
            <button key={label} disabled={!!busy} onClick={()=>addPart(shape)}><Shape/>{label}</button>)}</div>
        </div>}
        <div className="model-block model-presets">
          <h3><LayoutGrid/>模型模板</h3>
          {presets.map((p,i)=><button key={p.name} disabled={!!busy} onClick={()=>{edit({...p,assets:[]});pick('');}}>
            <svg viewBox="0 0 56 42" aria-hidden="true" style={{color:p.color}}>
              {i===1?<><path d="M5 17v8a23 10 0 0 0 46 0v-8" fill="currentColor"/>
                <ellipse cx="28" cy="17" rx="23" ry="10" fill="currentColor"/>
                <ellipse cx="28" cy="17" rx="23" ry="10" fill="white" opacity=".34"/>
                <ellipse cx="28" cy="17" rx="9" ry="4" fill="currentColor"/></>:
                <>{[0,...(i===2?[1]:[])].map(t=><g key={t} transform={t?'translate(7 -4) scale(.75)':i?'translate(0 5)':''}>
                  <path d="M3 17 31 6 53 15 53 25 25 36 3 27Z" fill={t?'#dfd7c3':'currentColor'}/>
                  <path d="M3 17 31 6 53 15 25 26Z" fill="white" opacity=".32"/>
                  <path d="M25 26 53 15 53 25 25 36Z" fill="black" opacity=".16"/>
                </g>)}</>}
            </svg>
            {p.name}
          </button>)}
        </div>
      </aside>
      <section aria-label="模型预览" className="model-stage">
        <div ref={host} data-model-view=""/>
        <div className="model-size"><Ruler/>{size||'宽 × 深 × 高'}</div>
        {drawing&&<img className="model-drawing" alt={viewLabels[viewName]} src={drawing}/>}
        <div className="model-views">
          <Select aria-label="预览视角" disabled={!valid} value={viewName} onChange={e=>draw(e.target.value)}>
            <option value="live">自由视角</option>
            {Object.entries(viewLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </Select>
          {drawing?<Button icon={<Orbit/>} onClick={()=>draw('live')}>返回编辑</Button>:<>
            <Button aria-pressed={wire} icon={<Grid3X3/>} onClick={()=>setWire(!wire)}>线框</Button>
            <Button icon={<Scan/>} onClick={()=>view.current?.fit()}>适应视图</Button>
          </>}
        </div>
        {!drawing&&<small><Mouse/>点选部件　·　拖动旋转　·　滚轮缩放</small>}
      </section>
      <aside ref={inspector} className="model-inspector" aria-label="模型属性">
        <fieldset disabled={!!busy}>
          {report&&<div className="model-block model-report">
            <h3><FileCheck2/>模型检查<Button onClick={()=>setReport(null)}>关闭</Button></h3>
            {Object.entries(report.parts).filter(([key])=>!selected||key===selected).map(([key,p])=><p key={key}>
              <b>{key}</b> · {p.watertight?'封闭':'存在开口'} · {p.tris} 面<br/>体积 {p.volume.toFixed(1)} mm³ · 边界边 {p.boundary_edges}
            </p>)}
            {report.facts?.features?.wall_thickness&&<p>最小壁厚 {report.facts.features.wall_thickness.min?.toFixed(2)??'未知'} mm</p>}
            <p>{report.lint.clean?'未发现质量问题':report.lint.findings.length+' 条提示'} · {report.lint.contacts.length} 组接触关系</p>
            <details><summary>详细报告<ChevronDown/></summary><pre>{report.report+'\n'+report.lint.text+'\n'+JSON.stringify(report.facts?.features||{},null,2)}</pre></details>
          </div>}
          <div className="model-block model-selection">
            <h3><SlidersHorizontal/>{selected?'部件属性':'模型属性'}
              {selected&&<Button disabled={!valid} icon={<Scan/>} onClick={()=>focusPart(selected)}>聚焦部件</Button>}
            </h3>
            <div className="model-row model-selected"><Box/><b title={selected||recipe.name}>{selected||recipe.name}</b>
              {selected&&<><Button icon={<Copy/>} disabled={!valid} onClick={duplicate}>复制</Button>
                <Button icon={<Trash2/>} className="model-remove" disabled={parts.size===1} onClick={()=>partEdit([{op:'remove',part:selected}])}>删除部件</Button></>}
            </div>
          </div>
          {selected&&<ToolFields expression={shape} change={value=>partEdit([{op:'replace',part:selected,expression:value+line.slice(shape.length)}])}/>}
          {selected&&<div className="model-block">
            <h3><Move3D/>变换<small>{modeUnit}</small></h3>
            <div className="model-transform" role="group" aria-label="变换方式">
              {transforms.map(([op,label,Glyph])=><button key={op} aria-pressed={op===operation} onClick={()=>{setOperation(op);setVector(Array(3).fill(op==='scale'?1:0));}}><Glyph/>{label}</button>)}
            </div>
            <div className="model-xyz">{vector.map((v,i)=><Input key={i} aria-label={'部件 '+'XYZ'[i]} prefix={'XYZ'[i]} type="number" value={v} onChange={e=>setVector(vector.map((n,j)=>j===i?Number(e.target.value):n))}/>)}</div>
            <Button type="default" className="model-apply" disabled={!valid} onClick={()=>partEdit([{op:operation,part:selected,xyz:vector}])}>应用变换</Button>
          </div>}
          {selected&&<div className="model-block model-modifiers">
            <h3><Shapes/>修改器</h3>
            <Select aria-label="修改器" value={modifier} onChange={e=>{setOperand('');setModifier(e.target.value);setExpression(modifiers[e.target.value]);}}>
              {Object.keys(modifiers).map(k=><option key={k} value={k}>{k}</option>)}
            </Select>
            {booleanOp&&<Select aria-label="运算部件" value={other} onChange={e=>setOperand(e.target.value)}>
              <option value="">自定义形体</option>
              {[...parts.keys()].filter(id=>id!==selected).map(id=><option key={id} value={id}>{id}</option>)}
            </Select>}
            {booleanOp&&other?<p>结果保留在 {selected}，合并后移除 {other}。</p>:<>
            <ToolFields expression={expression} change={setExpression}/>
            <Input aria-label="修改器参数" value={expression} onChange={e=>setExpression(e.target.value)}/></>}
            <Button disabled={!valid||!expression.trim()} onClick={applyModifier}>应用修改器</Button>
          </div>}
          {selected&&<div className="model-block"><h3><Palette/>部件颜色</h3>
            <div className="model-color"><ColorControl aria-label="选中部件颜色" disabled={!valid} value={partColor} onChange={e=>partEdit([{op:'material',part:selected,...surface,color:e.target.value}])}/>{partColor}</div>
          </div>}
          {recipe.params.length>0&&<div className="model-block">
            <h3><Ruler/>模型尺寸<small>mm</small></h3>
            {recipe.params.map((p,i)=>slider(p.label,p.value,p.min,p.max,value=>edit({params:recipe.params.map((x,j)=>i===j?{...x,value}:x)},p.key),p.max-p.min<=10?.1:1))}
          </div>}
          {recipe.source.includes('{{material}}')&&<div className="model-block">
            <h3><Palette/>表面材质</h3>
            <div className="model-color"><ColorControl aria-label="模型材质颜色" value={recipe.color} onChange={e=>edit({color:e.target.value})}/>{recipe.color}</div>
            {slider('金属度',recipe.metallic,0,1,metallic=>edit({metallic},'metallic'),.01)}
            {slider('粗糙度',recipe.roughness,0,1,roughness=>edit({roughness},'roughness'),.01)}
          </div>}
          <details className="model-block"><summary><CodeXml/>建模指令<ChevronDown/></summary><TextArea aria-label="建模指令" rows={6} value={recipe.source} maxLength={16000} onChange={e=>edit({source:e.target.value},'source')}/>
            <div className="model-help">{topics.map((topic,i)=><button key={topic} onClick={()=>run('读取参考…',async()=>setHelp(await window.tugou.modelSpec(topic)))}>{['语法','文法','曲线','变形','重网格','UV','实例'][i]}</button>)}</div>
            {help&&<pre>{help}</pre>}
          </details>
        </fieldset>
      </aside>
    </div>
    {(discard||error||failure||busy||!valid)&&<div className="model-status" aria-live="polite">
      {discard?<><strong>还有修改未保存</strong><Button onClick={()=>setDiscard(false)}>继续编辑</Button><Button onClick={close}>放弃修改</Button></>:
        error||failure?<><span role="alert">{error||failure}</span>{failure&&<Button onClick={()=>setRetry(n=>n+1)}>重试</Button>}</>:
        busy||'正在生成模型预览…'}
    </div>}
    <footer className="model-actions">
      <Select aria-label="模型导出格式" value={format} onChange={e=>setFormat(e.target.value)}>{formats.filter(f=>f!=='stp').map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}</Select>
      <Button icon={<Download/>} disabled={!valid} onClick={()=>run('正在导出…',()=>window.tugou.exportModel(recipe,format,viewName==='live'?'quad':viewName,onlyPart?selected:''))}>导出模型</Button>
      {selected&&<label><input type="checkbox" checked={onlyPart} onChange={e=>setOnlyPart(e.target.checked)}/> 仅导出选中部件</label>}
      <span/>
      <Button primary icon={<Check/>} disabled={!valid} onClick={save}>保存模型</Button>
    </footer>
  </>;
  return session?<section className="model-dialog model-workspace" aria-label="3D 建模">{content}</section>:
    <FormDialog title="3D 编辑器" className="model-dialog" width="97vw" close={()=>{if(!busy)dirty?setDiscard(true):close();}}>{content}</FormDialog>;
}
