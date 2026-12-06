import React, {useState} from 'react';
import {Button,FormDialog,Icon} from './components.jsx';
import './cut-directory.css';

export function CutTimelineList({timelines,query,sortBy,sortDir,open}){
  const visible=timelines.filter(item=>item.name.toLocaleLowerCase().includes(query)).sort((a,b)=>
    (sortDir==='desc'?-1:1)*(sortBy==='updatedAt'?a.updatedAt-b.updatedAt:a.name.localeCompare(b.name,'zh-CN',{numeric:true})));
  if(!visible.length)return <div className="cut-directory-empty">{query?'没有匹配的时间线':'暂无时间线，点击「新建时间线」开始剪辑。'}</div>;
  return <div className="cut-directory-list">
    <div className="cut-directory-head"><span>时间线</span><span>画幅</span><span>帧率</span><span>修改时间</span></div>
    {visible.map(row=><button type="button" key={row.id} data-timeline-id={row.id} title={'双击打开「'+row.name+'」'}
      onDoubleClick={e=>{e.stopPropagation();open(row.id);}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();open(row.id);}}}>
      <strong><Icon name="cut"/>{row.name}</strong><span>{row.width && row.height ? row.width+' × '+row.height:'—'}</span>
      <span>{row.fps ? row.fps+' fps':'—'}</span><time>{row.updatedAt?new Date(row.updatedAt).toLocaleString(): '—'}</time>
    </button>)}
  </div>;
}

const resolutions = {'720p':[1280,720], '1080p':[1920,1080], '2K':[2560,1440], '4K':[3840,2160]};

function Choices({label,name,options,value,onChange}){
  return <fieldset className="cut-choice-group"><legend>{label}</legend>
    <div className="cut-choices">{options.map(option=>
      <label key={option}>
        <input type="radio" name={name} value={option} checked={value===option} onChange={()=>onChange(option)}/>
        <span>{name==='orientation' && <i aria-hidden="true" className={option==='横屏'?'cut-wide':'cut-tall'}/>}
          {option}</span>
      </label>
    )}</div>
  </fieldset>;
}

export function CutTimelineDialog({dialog,busy,progress,close,submit}){
  const create=dialog.mode==='create';
  const [preset,setPreset]=useState('1080p');
  const [size,setSize]=useState(resolutions['1080p']);
  const [fps,setFps]=useState(30);
  const [direction,setDirection]=useState('横屏');
  const [width,height]=size.map(Number);
  const orientation=width===height || !width || !height ? direction : width>height ? '横屏' : '竖屏';
  function choosePreset(next){
    setPreset(next);
    if(resolutions[next]){
      const [long,short]=resolutions[next];
      setSize(orientation==='竖屏'?[short,long]:[long,short]);
    }
  }
  function chooseOrientation(next){
    setDirection(next);
    if(next!==orientation)setSize([size[1],size[0]]);
  }
  function confirm(event){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    if(!create){submit('append',{assetId:dialog.assetId,timelineId:form.get('timeline')});return;}
    submit('create',{name:form.get('name').trim(),width,height,fps});
  }
  const percent = typeof progress?.percent === 'number' ? Math.max(0, Math.min(100, Math.round(progress.percent))) : null;
  return <FormDialog title={create?'新建时间线':'选择要加入的时间线'} close={close} width={create?448:400}>
    <form className="cut-directory-form" onSubmit={confirm}>
      <fieldset className="cut-form-fields" disabled={busy}>
        {create ? <>
          <label>名称<input name="name" autoFocus required maxLength={100} defaultValue="未命名时间线"/></label>
          <Choices label="画幅方向" name="orientation" options={['横屏','竖屏']} value={orientation} onChange={chooseOrientation}/>
          <div className="cut-resolution">
            <Choices label="分辨率" name="resolution" options={[...Object.keys(resolutions),'自定义']} value={preset} onChange={choosePreset}/>
            {preset==='自定义' ? <div className="cut-custom-size">
              {['宽度','高度'].map((label,index)=><label key={label}>{label}
                <span><input type="number" name={index?'height':'width'} required min={16} max={8192} step={1}
                  value={size[index]} onChange={e=>setSize(index?[size[0],e.target.value]:[e.target.value,size[1]])}/><small>px</small></span>
              </label>)}
            </div> : <output className="cut-size-readout">{width} × {height} px</output>}
          </div>
          <Choices label="帧率（fps）" name="fps" options={[24,25,30,50,60]} value={fps} onChange={setFps}/>
        </> : <label>目标时间线<select name="timeline" autoFocus>{dialog.timelines.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      </fieldset>
      {busy && <div className="cut-prepare-progress" role="status" aria-live="polite">
        <div className="cut-prepare-head">
          <span><Icon name="loading"/>{progress?.message || '正在准备剪辑器…'}</span>
          {percent !== null && <small>{percent}%</small>}
        </div>
        <progress aria-label="剪辑启动进度" value={percent ?? undefined} max={100}/>
      </div>}
      <footer><Button onClick={close} disabled={busy}>取消</Button><Button primary type="submit" disabled={busy}>{busy?(create?'正在创建…':'正在加入…'):(create?'创建并打开':'加入时间线')}</Button></footer>
    </form>
  </FormDialog>;
}
