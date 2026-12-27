import React,{useEffect,useState} from 'react';
import {Button} from './components.jsx';
import {Select} from './select.jsx';
import {providers,HAPPY_WAN_MODEL} from '../core/official-providers.cjs';

function OfficialLogin({provider}){
  const {id,label}=provider,happy=id===HAPPY_WAN_MODEL,kling=id==='kling-cli';
  const [status,setStatus]=useState(null),[region,setRegion]=useState('cn');
  const [busy,setBusy]=useState('officialStatus'),[error,setError]=useState('');
  async function run(action){
    setBusy(action);setError('');
    try{
      const next=await window.tugou.settings(action,happy&&action==='officialLogin'?{id,region}:{id});
      if(action==='officialInstall')return;
      setStatus(next);
      if(next.region)setRegion(next.region);
    }catch(e){if(action==='officialStatus')setStatus(null);setError(e.message);}
    finally{setBusy('');}
  }
  useEffect(()=>{run('officialStatus');},[]);
  const login=busy==='officialLogin',missing=status?.installed===false;
  const loginLabel=status?.loggedIn&&(!happy||status.region===region)?'重新登录':'登录 '+label;
  const site=status?.region==='global'?' · 国际站':status?.region==='cn'?' · 国内站':'';
  const state=login?'等待浏览器授权':busy==='officialStatus'?'正在检查登录状态':missing?'未检测到 '+label+' CLI':
    status?.loggedIn?'已登录'+site:!status||status.error?'无法获取登录状态':'尚未登录'+site;
  return <section className="official-login" aria-label={label+' CLI 登录'}>
    <div className="official-actions">
      <strong role="status">{state}</strong>
      <Button icon="refresh" iconOnly aria-label="刷新登录状态" disabled={!!busy} onClick={()=>run('officialStatus')}/>
      <Button icon="external" aria-label="安装指南" disabled={!!busy} onClick={()=>run('officialInstall')}>安装指南</Button>
    </div>
    {(error||status?.error)&&<small role="alert">{error||status.error}</small>}
    {missing?<small>安装官方 CLI 后，点击刷新检查登录状态。</small>:kling&&status?.loggedIn?
      <small>如需切换账号，请先在终端执行 kling logout，再刷新并登录。</small>:status&&!(kling&&status.error)&&<div className="official-actions">
      {happy&&<Select aria-label="HappyWan 站点" value={region} disabled={!!busy} onChange={e=>setRegion(e.target.value)}>
        <option value="cn">国内站</option><option value="global">国际站</option>
      </Select>}
      <Button type="default" aria-label={loginLabel} loading={login} disabled={!!busy} onClick={()=>run('officialLogin')}>{loginLabel}</Button>
      {login&&<small>请在浏览器中完成授权，稍后可刷新状态。</small>}
    </div>}
  </section>;
}

export function OfficialConnection({kind,id,onSelect,disabled}){
  const available=providers.filter(p=>!kind||p[kind]);
  const selected=available.find(p=>p.id===id)||available[0];
  return <div className="official-connection" data-keep-open>
    <div className="choice-tabs official-platforms" role="group" aria-label="官方 CLI 平台">
      {available.map(p=><Button key={p.id} aria-label={p.label} aria-pressed={selected===p} disabled={disabled} onClick={()=>onSelect(p.id)}>{p.label}</Button>)}
    </div>
    <OfficialLogin key={selected.id} provider={selected}/>
    {(kind?[kind]:['image','video']).map(type=>{
      const spec=selected[type];
      return spec&&<div className="official-spec" key={type}>
        <span>{type==='image'?'图片':'视频'}</span><strong>{spec.model}</strong>
        <small>{type==='image'?'单次 1 张':spec.min+'–'+spec.max+' 秒'} · {spec.resolutions.join(' / ')} · 最多 {spec.maxRefs} 张参考图</small>
      </div>;
    })}
    {!kind&&<small>使用 {selected.label} 账号授权，无需 API Key。生成前会确认，费用由平台收取。</small>}
  </div>;
}
