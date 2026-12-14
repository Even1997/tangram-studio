import React,{useEffect,useRef,useState} from 'react';
import {Button,FormDialog,Input,TextArea} from './components.jsx';
import {Box,Boxes,Layers,LayoutGrid,Plus,Cylinder,Globe,Ruler,Mouse,Scan,Sparkles,ArrowUp,Undo2,Redo2,SlidersHorizontal,Move,RotateCw,Scaling,Move3D,Palette,Copy,Trash2,CodeXml,ChevronDown,Download,Check} from 'lucide-react';
import {Select} from './select.jsx';
import {ColorControl} from './color-control.jsx';
import {formats,presets} from '../core/modeling.cjs';
import {useUiView} from './ui-view.js';
import {partsOf,editParts} from '../core/model-parts.cjs';
import {dispose,parseModel} from './scene-models.js';
import {modelViewport} from './model-viewport.js';
import './model-studio.css';

export function ModelStudio({node,directors,close,apply}){
  const original=useRef(node.data.design).current;
  const host=useRef(),view=useRef(),lastEdit=useRef({});
  const [history,setHistory]=useState({prev:[],recipe:original?.recipe||presets[0],next:[]});
  const {recipe,prev,next}=history;
  const [surface,setSurface]=useState(null);
  const [picked,pick]=useState(''),[operation,setOperation]=useState('move'),[vector,setVector]=useState([0,0,0]);
  const parts=partsOf(recipe.source),selected=parts?.has(picked)?picked:'';
  const [prompt,setPrompt]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const [ready,setReady]=useState(null),[size,setSize]=useState(''),[failure,setFailure]=useState(''),[retry,setRetry]=useState(0);
  const [format,setFormat]=useState('glb'),[discard,setDiscard]=useState(false);
  const [target,setTarget]=useState(directors.find(d=>d.data.scene.objects.some(o=>o.modelNodeId===node.id))?.id||'');
  const dirty=recipe!==(original?.recipe||presets[0]),valid=ready===recipe&&!busy;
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
  useUiView('model3d',{get:()=>({nodeId:node.id,selected,dirty,busy:!!busy,ready:!!valid}),restore:state=>pick(state.selected||'')});
  useEffect(()=>{setSurface(view.current?.select(selected));},[ready,selected]);
  function partEdit(steps){
    try{edit(editParts(recipe,steps));}catch(e){setError(e.message);}
  }
  function addPart(shape){
    let i=1;while(parts.has('part'+i))i++;
    const id='part'+i;
    const expr={box:'box(60, 60, 50)',cyl:'cyl(30, 50)',sphere:'sphere(30)'}[shape];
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
  const ask=()=>run('正在设计…',async()=>{
    const result=await window.tugou.designModel(prompt,recipe,selected);
    edit(result);setPrompt('');
  });
  const save=send=>run('正在保存…',async()=>{
    if(node.data.design?.resource!==original?.resource)throw Error('模型已在其他位置更新，请重新打开');
    const design=original?.recipe===recipe?original:await window.tugou.saveModel(recipe);
    const thumb=await view.current.thumbnail();
    const image=await window.tugou.storeRaster(thumb,recipe.name);
    apply({...design,preview:image.resource},send,target);
  });
  function slider(label,value,min,max,change,step=1){
    return <div key={label} className="model-range"><span>{label}</span>
      <input style={{'--level':(value-min)/(max-min)*100+'%'}} aria-label={label+'滑块'} type="range" {...{min,max,step,value}} onChange={e=>change(Number(e.target.value))}/>
      <Input aria-label={label} type="number" {...{min,max,step,value}} onChange={e=>change(e.target.value===''?'':Number(e.target.value))}/></div>;
  }
  const shapes=[['box','方体',Box],['cyl','圆柱',Cylinder],['sphere','球体',Globe]];
  const partColor=surface?.color||recipe.color;
  const transforms=[['move','移动',Move],['rotate','旋转',RotateCw],['scale','缩放',Scaling]];
  const modeUnit={move:'mm',scale:'倍',rotate:'°'}[operation];
  function duplicate(){
    let i=1;while(parts.has('copy'+i))i++;
    const target='copy'+i;
    partEdit([{op:'duplicate',part:selected,target},{op:'move',part:target,xyz:[40,0,0]}]);pick(target);
  }
  return <FormDialog title="3D 编辑器" className="model-dialog" width="97vw" close={()=>{if(!busy)dirty?setDiscard(true):close();}}>
    <div className="model-toolbar">
      <Box className="model-logo"/>
      <Input aria-label="模型名称" disabled={!!busy} value={recipe.name} maxLength={64} onChange={e=>edit({name:e.target.value},'name')}/>
      {dirty&&<small>未保存</small>}
      <div/>
      <Button icon={<Undo2/>} disabled={!!busy||!prev.length} onClick={()=>travel(true)}>撤销</Button>
      <Button icon={<Redo2/>} disabled={!!busy||!next.length} onClick={()=>travel(false)}>重做</Button>
    </div>
    <div className="model-studio">
      <aside className="model-parts" aria-label="部件和模板">
        <div className="model-block model-tree">
          <h3><Layers/>模型部件<small>{parts?.size}</small></h3>
          <button disabled={!!busy} aria-pressed={!selected} onClick={()=>pick('')}><Boxes/>全部模型</button>
          {parts?[...parts].map(([id,line])=>{
            const [,label,Shape]=shapes.find(([shape])=>line.startsWith(shape+'('))||[null,'部件',Box];
            return <button key={id} title={id} disabled={!!busy} aria-pressed={selected===id} onClick={()=>pick(id)}>
              <Shape/><span>{id}</span><small>{label}</small>
            </button>;
          }):<small>每行写一个命名部件后即可选择</small>}
        </div>
        {parts&&<div className="model-block">
          <h3><Plus/>添加部件</h3>
          <div className="model-shapes">{shapes.map(([shape,label,Shape])=>
            <button key={shape} disabled={!!busy} onClick={()=>addPart(shape)}><Shape/>{label}</button>)}</div>
        </div>}
        <div className="model-block model-presets">
          <h3><LayoutGrid/>模型模板</h3>
          {presets.map((p,i)=><button key={p.name} disabled={!!busy} onClick={()=>{edit(p);pick('');}}>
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
      <section aria-label="模型预览与 AI 编辑">
        <div className="model-stage">
          <div ref={host} data-model-view=""/>
          <div className="model-size"><Ruler/>{size||'宽 × 深 × 高'}</div>
          <Button icon={<Scan/>} onClick={()=>view.current?.fit()}>适应视图</Button>
          <small><Mouse/>点选部件　·　拖动旋转　·　滚轮缩放</small>
        </div>
        <div className="model-command">
          <div className="model-scope"><Sparkles/><strong>AI 编辑</strong><span title={selected||'全部模型'}>{selected?'仅修改 '+selected:'全部模型'}</span></div>
          <TextArea aria-label="建模要求" value={prompt} rows={2} maxLength={3000} disabled={!!busy}
            placeholder={selected?'例：上移 10 毫米，改成蓝色金属…':'描述新模型，或告诉 AI 你想改哪里…'}
            onChange={e=>setPrompt(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&prompt.trim()&&!busy)ask();}}/>
          <div><small>使用已配置的文本模型</small><Button primary icon={<ArrowUp/>} disabled={!!busy||!prompt.trim()} onClick={ask}>{selected?'AI 修改部件':'AI 建模'}</Button></div>
        </div>
      </section>
      <aside className="model-inspector" aria-label="模型属性">
        <fieldset disabled={!!busy}>
          <div className="model-block model-selection">
            <h3><SlidersHorizontal/>{selected?'部件属性':'模型属性'}</h3>
            <div className="model-row model-selected"><Box/><b title={selected||recipe.name}>{selected||recipe.name}</b>
              {selected&&<><Button icon={<Copy/>} disabled={!valid} onClick={duplicate}>复制</Button>
                <Button icon={<Trash2/>} className="model-remove" disabled={parts.size===1} onClick={()=>partEdit([{op:'remove',part:selected}])}>删除部件</Button></>}
            </div>
          </div>
          {selected&&<div className="model-block">
            <h3><Move3D/>变换<small>{modeUnit}</small></h3>
            <div className="model-transform" role="group" aria-label="变换方式">
              {transforms.map(([op,label,Glyph])=><button key={op} aria-pressed={op===operation} onClick={()=>{setOperation(op);setVector(Array(3).fill(op==='scale'?1:0));}}><Glyph/>{label}</button>)}
            </div>
            <div className="model-xyz">{vector.map((v,i)=><Input key={i} aria-label={'部件 '+'XYZ'[i]} prefix={'XYZ'[i]} type="number" value={v} onChange={e=>setVector(vector.map((n,j)=>j===i?Number(e.target.value):n))}/>)}</div>
            <Button type="default" className="model-apply" disabled={!valid} onClick={()=>partEdit([{op:operation,part:selected,xyz:vector}])}>应用变换</Button>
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
          <details className="model-block"><summary><CodeXml/>建模指令<ChevronDown/></summary><TextArea aria-label="建模指令" rows={6} value={recipe.source} maxLength={16000} onChange={e=>edit({source:e.target.value},'source')}/></details>
        </fieldset>
      </aside>
    </div>
    {(discard||error||failure||busy||!valid)&&<div className="model-status" aria-live="polite">
      {discard?<><strong>还有修改未保存</strong><Button onClick={()=>setDiscard(false)}>继续编辑</Button><Button onClick={close}>放弃修改</Button></>:
        error||failure?<><span role="alert">{error||failure}</span>{failure&&<Button onClick={()=>setRetry(n=>n+1)}>重试</Button>}</>:
        busy||'正在生成预览，首次使用需下载约 1.24 MB 建模组件…'}
    </div>}
    <footer className="model-actions">
      <Select aria-label="模型导出格式" value={format} onChange={e=>setFormat(e.target.value)}>{formats.map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}</Select>
      <Button icon={<Download/>} disabled={!valid} onClick={()=>run('正在导出…',()=>window.tugou.exportModel(recipe,format))}>导出模型</Button>
      <span/>
      <Select aria-label="目标导演台" value={target} onChange={e=>setTarget(e.target.value)}>
        <option value="">新建导演台</option>
        {directors.map((d,i)=><option key={d.id} value={d.id}>{i+1} · {d.data.name}</option>)}
      </Select>
      <Button disabled={!valid} onClick={()=>save(true)}>保存并送入导演台</Button>
      <Button primary icon={<Check/>} disabled={!valid} onClick={()=>save(false)}>保存模型</Button>
    </footer>
  </FormDialog>;
}
