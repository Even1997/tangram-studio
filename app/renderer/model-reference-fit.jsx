import React,{useEffect,useState} from 'react';
import {Button,FormDialog} from './components.jsx';
import {analyzeImage} from './beauty-engine.js';
import {characterOf,fitPortrait,fitPose} from '../core/model-character.cjs';

const faceLabels=['左侧眼睛中心','右侧眼睛中心','左侧脸颊外缘','右侧脸颊外缘','左侧嘴角','右侧嘴角','下巴最低点'];
const bodyLabels=['左侧肩关节','右侧肩关节','左侧髋关节','右侧髋关节','左侧手腕','右侧手腕','左侧脚踝','右侧脚踝'];
export function ReferenceFit({file,recipe,close,apply}){
  const [body,setBody]=useState(false);
  const labels=body?bodyLabels:faceLabels,fit=body?fitPose:fitPortrait;
  const [url,setUrl]=useState(''),[marks,setMarks]=useState([]),[status,setStatus]=useState('正在本机识别…');
  const [size,setSize]=useState(null),[pending,setPending]=useState(false);
  useEffect(()=>{
    if(file.size>32*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)){
      setStatus('请选择不超过 32 MiB 的 PNG、JPEG 或 WebP 图片');return;
    }
    const src=URL.createObjectURL(file);
    setUrl(src);
    return ()=>URL.revokeObjectURL(src);
  },[file]);
  async function detect(image){
    const w=image.naturalWidth,h=image.naturalHeight;
    if(w*h>16000000){setStatus('图片过大，请先裁切人物区域');return;}
    setSize([w,h]);
    try{
      const {faces,poses}=await analyzeImage(image,image.src,!body,body);
      if(!image.isConnected)return;
      if(body){
        const pts=poses.length===1&&poses[0].landmarks,ids=[12,11,24,23,16,15,28,27];
        if(!pts||ids.some(i=>!pts[i]||pts[i][3]<.58||pts[i].slice(0,2).some(v=>v<0||v>1))){
          setStatus('请使用单人正面全身照，或手动标点。');return;
        }
        const detected=ids.map(i=>[pts[i][0]*w,pts[i][1]*h]);
        fitPose(recipe,detected);
        setMarks(prev=>prev.length?prev:detected);
        setStatus('已识别全身姿态。可拖动关节点微调。');
        return;
      }
      if(faces.length!==1){setStatus(faces.length?'有多张脸，请手动标出主角。':'没有识别到正脸，请手动标点。');return;}
      const points=faces[0].points;
      const detected=[468,473,234,454,61,291,152].map(i=>[points[i][0]*w,points[i][1]*h]);
      fitPortrait(recipe,detected);
      setMarks(prev=>prev.length?prev:detected);
      setStatus('已完成本机识别，可拖动标点微调。');
    }catch{setStatus('自动识别不可用，请手动标点。');}
  }
  function locate(e){
    const rect=e.currentTarget.getBoundingClientRect();
    return [(e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height].map((v,i)=>Math.max(0,Math.min(1,v))*size[i]);
  }
  let values,error;
  if(marks.length===labels.length)try{values=fit(recipe,marks);}catch(e){error=e.message;}
  return <FormDialog title="按照片或插画调整比例" width={820} className="model-fit" close={close}>
    {characterOf(recipe)==='figure'&&<div className="model-transform figure-edit">
      {['面部比例','全身姿态'].map((name,i)=><button key={name} aria-pressed={body===!!i} disabled={pending} onClick={()=>{
        if(body===!!i)return;
        setMarks([]);setStatus('正在本机识别…');setBody(!!i);
      }}>{name}</button>)}
    </div>}
    <p aria-live="polite">{error||(values&&!status?'拖动标点或用方向键微调，数值限制在当前模板范围内。':status)} {size&&marks.length<labels.length&&'按画面从左到右，点击'+labels[marks.length]+'（'+(marks.length+1)+'/'+labels.length+'）'}</p>
    {url&&<div key={String(body)} className="model-fit-image" onPointerDown={e=>{
      if(size&&e.button===0&&marks.length<labels.length&&!e.target.closest('button')){setStatus('');setMarks([...marks,locate(e)]);}
    }} onPointerMove={e=>{
      if(e.target.hasPointerCapture(e.pointerId)){
        const point=locate(e);
        setMarks(marks.map((m,i)=>i===Number(e.target.dataset.index)?point:m));
      }
    }}>
      <img src={url} draggable={false} alt="人物参考图" onLoad={e=>detect(e.target)} onError={()=>setStatus('无法打开图片，请重新选择')}/>
      {marks.map(([x,y],i)=><button key={i} data-index={i} aria-label={labels[i]} title={labels[i]}
        style={{left:x/size[0]*100+'%',top:y/size[1]*100+'%'}} onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
        onKeyDown={e=>{
          const d={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
          if(!d)return;
          e.preventDefault();setMarks(marks.map((m,j)=>i!==j?m:m.map((n,k)=>Math.max(0,Math.min(size[k],n+d[k])))));
        }}>{i+1}</button>)}
    </div>}
    <p>{body?'以正面站姿估算四肢位置。侧身和遮挡可能失准，可在「关节」中拖动手脚修正前后距离。':values?recipe.params.filter(p=>p.key in values).map(p=>p.label+' '+values[p.key]).join('　'):'仅在本机读取图片。以正脸为准，调整当前模板的五官比例。'}</p>
    <div className="model-fit-actions">
      <Button disabled={!marks.length||pending} onClick={()=>{setMarks([]);setStatus('');}}>重新标点</Button>
      <Button disabled={!marks.length||pending} onClick={()=>setMarks(marks.slice(0,-1))}>退一步</Button>
      <Button disabled={pending} onClick={close}>取消</Button>
      <Button primary disabled={!values||pending} onClick={async()=>{
        setPending(true);
        try{await apply(values);close();}catch(e){setStatus(e.message);setPending(false);}
      }}>{pending?'正在生成…':body?'应用姿态':'应用比例'}</Button>
    </div>
  </FormDialog>;
}
