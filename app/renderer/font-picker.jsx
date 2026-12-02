import React, {useEffect,useMemo,useRef,useState} from 'react';
import {Select,Progress} from 'antd';
import {Icon} from './components.jsx';
import {loadTextFont} from './font-face.js';
import {findBuiltinFont} from '../core/builtin-fonts.cjs';
import {fontFaces,builtinFace,requestedWeight,textFontWeight,nearestWeight,weightLabel} from '../core/font-weights.cjs';
import './controls.css';

export function FontPicker({layer,onChange,compact=false}) {
  const [library,setLibrary]=useState(null),[loading,setLoading]=useState(false),[pending,setPending]=useState(null),[error,setError]=useState(''),[downloads,setDownloads]=useState({});
  const alive=useRef(true),request=useRef(0),select=useRef(null),currentLayer=useRef(layer.id);currentLayer.current=layer.id;
  const applying=!!pending,shown=pending?.layerId===layer.id?pending.font:layer;
  async function refresh(){
    const id=++request.current;setLoading(true);
    try{const result=await window.tugou.fontCommand('font.library',{});if(alive.current&&id===request.current){setLibrary(result);setDownloads(previous=>({...Object.fromEntries((result.builtin||[]).flatMap(f=>f.faces||[]).map(f=>[f.id,f])),...previous}));setError(result.warning||'');}}
    catch(e){if(alive.current&&id===request.current){setLibrary(null);setError(e.message);}}
    finally{if(alive.current&&id===request.current)setLoading(false);}
  }
  useEffect(()=>{alive.current=true;refresh();const off=window.tugou.onFontDownload(state=>setDownloads(previous=>({...previous,[state.id]:state})));return()=>{alive.current=false;off();};},[]);
  async function download(id){
    setError('');
    try{await window.tugou.fontCommand('font.download',{id});}
    catch(e){if(alive.current)setError('字体下载失败：'+e.message);}
  }
  function label(text,face){
    const state=face&&downloads[face.id];
    return <span className="font-option-label"><span>{text}</span>{face&&state?.status!=='ready'&&(state?.status==='downloading'?<span role="progressbar" aria-label="字体下载进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={state.percent} title={`下载中 ${state.percent}%`}><Progress type="circle" strokeColor="var(--accent)" trailColor="var(--line)" percent={state.percent} size={18} strokeWidth={10} showInfo={false}/></span>:<button type="button" className="font-cloud" data-font-id={face.id} disabled={layer.locked||applying} title={state?.status==='error'?'下载失败，点击重试':'点击下载，完成后离线可用'} aria-label={state?.status==='error'?'重试字体下载':'下载字体'} onMouseDown={e=>{e.preventDefault();e.stopPropagation();}} onKeyDown={e=>{if(e.key==='Enter'||e.key===' ')e.stopPropagation();}} onClick={e=>{e.stopPropagation();download(face.id);}}>{state?.status==='error'?<Icon name="sync"/>:<Icon name="cloudDownload"/>}</button>)}</span>;
  }
  const custom=(library?.custom||[]).map(f=>({value:`custom:${f.projectId}:${f.jobId||''}`,label:f.name+(f.ready?'':' · 未生成'),searchText:f.name,disabled:!f.ready,font:f}));
  const builtin=(library?.builtin||[]).map(f=>({value:'builtin:'+f.family,label:label(f.name,builtinFace({fontFamily:f.family,fontWeight:requestedWeight(shown)})),title:f.name,searchText:[f.family,f.name,...f.aliases].join(' ')}));
  const system=(library?.system||[]).map(f=>({value:'local:'+f.family,label:f.name,searchText:[f.family,f.name,...f.aliases].join(' ')}));
  const localNames=useMemo(()=>{
    const names=new Map();
    for(const font of library?.system||[])for(const name of [font.name,...font.aliases])names.set(name.toLowerCase(),font);
    for(const font of library?.system||[])names.set(font.family.toLowerCase(),font);
    return names;
  },[library]);
  const family=shown.fontFamily||'Microsoft YaHei',local=localNames.get(family.toLowerCase());
  const currentBuiltin=shown.fontSource!=='system'&&findBuiltinFont(shown.fontFamily);
  const [unreadable,setUnreadable]=useState('');
  const inspectWeight=requestedWeight(shown),inspectItalic=shown.italic??shown.fontStyle?.includes('italic');
  useEffect(()=>{
    let active=true;
    setUnreadable('');
    if(local&&!currentBuiltin&&!shown.fontResource){
      loadTextFont({fontFamily:family,fontSource:'system',fontWeight:inspectWeight,italic:inspectItalic})
        .catch(()=>{if(active)setUnreadable(family);});
    }
    return ()=>{active=false;};
  },[family,local,currentBuiltin,shown.fontResource,inspectWeight,inspectItalic]);
  function weightsFor(font){
    if(font.fontResource)return [400];
    const builtin=font.fontSource!=='system'&&findBuiltinFont(font.fontFamily);
    return builtin?fontFaces(builtin).map(f=>f.weight).sort((a,b)=>a-b):localNames.get(font.fontFamily?.toLowerCase())?.weights||[400];
  }
  const weights=weightsFor(shown),weight=textFontWeight(shown);
  const weightOptions=weights.map(value=>({value,label:label(weightLabel(value),builtinFace({...shown,fontWeight:value})),title:weightLabel(value)}));
  if(!weights.includes(weight))weightOptions.push({value:weight,label:weightLabel(weight)+'（现有）',disabled:true});
  const value=shown.fontResource?`custom:${shown.fontResource.projectId}:${shown.fontResource.jobId}`:currentBuiltin?'builtin:'+currentBuiltin.family:'local:'+(local?.family||family);
  const verified=library&&!library.warning&&!loading&&!applying;
  const missing=verified&&!shown.fontResource&&!currentBuiltin&&!local;
  if(![...custom,...builtin,...system].some(f=>f.value===value))(shown.fontResource?custom:currentBuiltin?builtin:system).unshift({value,label:missing?family+'（本机缺失）':currentBuiltin?.name||family,searchText:family,disabled:!!missing});
  const missingNames=new Set();
  if(verified){
    for(const run of shown.textRuns||[{}]){
      const font={...shown,...run},name=font.fontFamily||family;
      if(!font.fontResource&&!localNames.has(name.toLowerCase())&&(font.fontSource==='system'||!findBuiltinFont(name)))missingNames.add(name);
    }
  }
  const options=[...(custom.length?[{label:'自定义字体',options:custom}]:[]),...(builtin.length?[{label:'字体目录',options:builtin}]:[]),{label:'本机字体',options:system}];
  async function choose(next){
    const layerId=layer.id;setError('');
    try{
      let patch;
      if(next.startsWith('local:'))patch={fontFamily:next.slice(6),fontSource:'system',fontResource:null};
      else if(next.startsWith('builtin:'))patch={fontFamily:next.slice(8),fontSource:null,fontResource:null};
      else {const f=custom.find(f=>f.value===next)?.font;if(!f)return;patch=await window.tugou.fontCommand('font.face',{projectId:f.projectId,jobId:f.jobId});}
      patch.fontWeight=nearestWeight(weightsFor(patch),requestedWeight(layer));
      setPending({layerId,font:patch});
      await loadTextFont(patch);
      if(alive.current&&currentLayer.current===layerId)onChange(patch);
    }catch(e){if(alive.current)setError('字体加载失败：'+e.message);}
    finally{if(alive.current)setPending(null);}
  }
  async function chooseWeight(fontWeight){
    const layerId=layer.id;setPending({layerId,font:{...layer,fontWeight}});setError('');
    try{await loadTextFont({...layer,fontWeight});if(alive.current&&currentLayer.current===layerId)onChange({fontWeight});}
    catch(e){if(alive.current)setError('字重加载失败：'+e.message);}
    finally{if(alive.current)setPending(null);}
  }
  return <div className="font-picker" onKeyDown={e=>e.stopPropagation()}>
    <label>字体
    <span className="studio-select"><Select ref={select} aria-label="字体" value={value} options={options} suffixIcon={<Icon name={loading?'loading':'collapse'}/>} disabled={layer.locked||applying} loading={loading}
      showSearch={{optionFilterProp:'searchText'}} placeholder="搜索字体" virtual listHeight={280}
      classNames={{popup:{root:'studio-select-popup'}}} notFoundContent={loading?'正在读取字体…':'没有匹配的字体'}
      onOpenChange={open=>{if(open)refresh().then(()=>requestAnimationFrame(()=>select.current?.scrollTo({index:0})));}} onSelect={next=>choose(next)}/></span>
    </label>
    <label>粗细
      <span className="studio-select"><Select aria-label="字体粗细" labelRender={compact?option=>weightLabel(option.value).split(' · ')[0]:undefined} value={weight} options={weightOptions} suffixIcon={<Icon name="collapse"/>} disabled={layer.locked||applying||weights.length===1}
        classNames={{popup:{root:'studio-select-popup'}}} onSelect={chooseWeight}/></span>
    </label>
    {error&&<small role="alert">{error}</small>}
    {unreadable===family&&<small role="alert">无法加载本机字体「{family}」，当前使用替代字体显示。</small>}
    {missingNames.size>0&&<small role="status">本机缺少字体「{[...missingNames].join('」、「')}」，当前使用替代字体显示。可安装原字体或选择其他字体。</small>}
  </div>;
}
