import React,{useState} from 'react';
import {Button,Input,ToolPopover} from './components.jsx';
import {supportsDuration,videoChoices} from '../core/video-settings.cjs';
import {providerOf} from '../core/official-providers.cjs';

function aspect(size){
  const [w,h]=size.split('x').map(Number);
  let a=w,b=h;
  while(b){[a,b]=[b,a%b];}
  return `${w/a}:${h/a}`;
}
const shortEdge=size=>Math.min(...size.split('x').map(Number));
const pixels=size=>size.replace('x',' × ');

export function VideoOutputChoices({settings,model,protocol,videoMode,disabled,onChange}){
  const seconds=settings.seconds??4,size=settings.size||'1280x720';
  const choices=videoChoices(model,protocol,{videoMode,seconds});
  const followsFrame=providerOf(model)&&choices.ratios[0]==='adaptive';
  const videoRatio=followsFrame?'adaptive':settings.videoRatio||choices.ratios?.[0];
  const range=choices.customSeconds;
  const [durationDraft,setDurationDraft]=useState(null),[dimensionDraft,setDimensionDraft]=useState(null);
  const isPreset=choices.sizes.includes(size),fixed=choices.known;
  const presets=choices.sizes.filter(value=>value!=='auto');
  const ratios=[...new Set(presets.map(aspect))];
  const ratio=isPreset&&size!=='auto'?aspect(size):null;
  const durationValid=/^\d+$/.test(durationDraft)&&supportsDuration(choices,Number(durationDraft));
  const dimensionsValid=dimensionDraft?.every(n=>/^\d{1,5}$/.test(n)&&Number(n)>0)&&Number(dimensionDraft[0])*Number(dimensionDraft[1])<=100000000;
  const editDimensions=()=>setDimensionDraft(size.includes('x')?size.split('x'):['1280','720']);
  function chooseRatio(next){
    const sizes=presets.filter(value=>aspect(value)===next);
    setDimensionDraft(null);
    onChange({size:sizes.find(value=>shortEdge(value)===shortEdge(size))||sizes[0]});
  }
  if(choices.native&&!choices.known)return <small className="muted">请选择已适配的原生视频模型</small>;
  return <div className="video-output-choices nodrag nowheel">
    <ToolPopover label="时长" description={`${seconds} 秒${!supportsDuration(choices,seconds)?'（不可用）':''}`} icon={null} showLabel disabled={disabled}
      triggerClassName="video-spec-trigger" className="desk-popover video-duration-picker"
      onOpenChange={open=>{if(open)setDurationDraft(range&&!choices.seconds.includes(seconds)?String(seconds):null);}}>
      <h3>视频时长</h3>
      <div className="resolution-choices video-duration-presets" role="group" aria-label="常用时长">
        {choices.seconds.map(n=><button type="button" key={n} aria-pressed={durationDraft===null&&seconds===n} onClick={()=>onChange({seconds:n})}>{n} 秒</button>)}
        {range&&<button type="button" data-keep-open aria-pressed={durationDraft!==null} onClick={()=>setDurationDraft(String(seconds))}>自定义</button>}
      </div>
      {!fixed&&<small className="muted">可生成的时长取决于所选模型。</small>}
      {range&&durationDraft!==null&&<>
        <label>自定义时长<Input aria-label="自定义时长" type="number" min={range.min} max={range.max} step={1} suffix="秒" value={durationDraft} onChange={e=>setDurationDraft(e.target.value)}/></label>
        {!durationValid&&<small role="status" className="node-warning">请输入 {range.min} 至 {range.max} 之间的整数秒数。</small>}
        <div className="node-popup-actions"><Button primary disabled={!durationValid} onClick={()=>onChange({seconds:Number(durationDraft)})}>应用时长</Button></div>
      </>}
    </ToolPopover>
    {choices.native?<ToolPopover label="尺寸" description={[settings.videoResolution||choices.resolutions[0],choices.ratios.length?videoRatio:''].filter(Boolean).join(' · ').replace('adaptive','自动')} icon={null} showLabel disabled={disabled} triggerClassName="video-spec-trigger" className="desk-popover generation-choice">
      <h3>分辨率</h3><div className="resolution-choices" role="group" aria-label="视频分辨率" data-keep-open>
        {choices.resolutions.map(r=><button type="button" key={r} aria-pressed={(settings.videoResolution||choices.resolutions[0])===r} onClick={()=>onChange({videoResolution:r})}>{r}</button>)}
      </div>
      {!!choices.ratios.length&&<><h3>画面比例</h3><div className="ratio-choices" role="group" aria-label="视频画面比例">
        {choices.ratios.map(r=><button type="button" key={r} aria-pressed={videoRatio===r} disabled={followsFrame} onClick={()=>onChange({videoRatio:r})}>{r==='adaptive'?'自动':r}</button>)}
      </div></>}
      {followsFrame&&<small className="muted">画面比例跟随首帧。</small>}
    </ToolPopover>:<ToolPopover label="尺寸" description={(size==='auto'?'自动':pixels(size))+(fixed&&!isPreset?'（不可用）':'')} icon={null} showLabel disabled={disabled}
      triggerClassName="video-spec-trigger" className="desk-popover generation-choice video-size-picker"
      onOpenChange={open=>{if(open){if(!fixed&&!isPreset)editDimensions();else setDimensionDraft(null);}}}>
      <h3>画面比例</h3>
      <div className="ratio-choices" role="group" aria-label="视频画面比例" data-keep-open>
        {ratios.map(id=>{
          const [w,h]=id.split(':').map(Number);
          return <button key={id} type="button" aria-pressed={!dimensionDraft&&ratio===id} onClick={()=>chooseRatio(id)}>
            <i aria-hidden="true" style={{width:22*w/Math.max(w,h),height:22*h/Math.max(w,h)}}/>{id}
          </button>;
        })}
      </div>
      {!fixed&&<div className="resolution-choices" role="group" aria-label="其他尺寸" data-keep-open>
        {choices.sizes.includes('auto')&&<button type="button" aria-pressed={!dimensionDraft&&size==='auto'} onClick={()=>{setDimensionDraft(null);onChange({size:'auto'});}}>自动</button>}
        <button type="button" aria-pressed={!!dimensionDraft} onClick={editDimensions}>自定义宽高</button>
      </div>}
      {!dimensionDraft&&ratio&&<div className="generation-resolution"><span>分辨率</span>
        <div className="resolution-choices" role="group" aria-label="视频分辨率">
          {presets.filter(value=>aspect(value)===ratio).map(value=><button type="button" key={value} aria-pressed={size===value} onClick={()=>onChange({size:value})}>{shortEdge(value)}p</button>)}
        </div>
      </div>}
      {!fixed&&dimensionDraft&&<>
        <div className="generation-dimensions">{['宽度','高度'].map((label,i)=><label key={label}>{label}
          <Input aria-label={'视频'+label} type="number" min={1} max={99999} step={1} suffix="px" value={dimensionDraft[i]}
            onChange={e=>setDimensionDraft(dimensionDraft.map((v,j)=>j===i?e.target.value:v))}/>
        </label>)}</div>
        {!dimensionsValid&&<small role="status" className="node-warning">宽高须为 1 至 99999 的整数，总像素最多一亿。</small>}
        <div className="node-popup-actions"><Button primary disabled={!dimensionsValid} onClick={()=>onChange({size:dimensionDraft.map(Number).join('x')})}>应用尺寸</Button></div>
      </>}
    </ToolPopover>}
  </div>;
}
