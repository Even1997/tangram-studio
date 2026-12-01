import React,{useEffect,useState} from 'react';
import {pptHostApi} from './ppt-host-api.js';
import {Button} from './components.jsx';

export function InstalledPpt({version, openStudio, ...props}) {
  const [loaded,setLoaded]=useState(null);
  useEffect(()=>{
    let live=true;
    const base='tugou-studio://ppt/'+encodeURIComponent(version)+'/';
    const script=document.createElement('script'), css=document.createElement('link');
    globalThis.tugouPptHostV1=pptHostApi;
    let component,styled=false;
    const ready=()=>{if(live&&styled&&component)setLoaded({version,component});};
    const failed=()=>{if(live)setLoaded({version,error:true});};
    css.rel='stylesheet';css.href=base+'editor.css';css.onload=()=>{styled=true;ready();};css.onerror=failed;
    script.src=base+'editor.js';script.onerror=failed;
    script.onload=()=>{
      component=globalThis.TugouPptStudio?.PresentationsWorkspace;
      if(typeof component!=='function')failed();else ready();
    };
    document.head.append(css,script);
    return ()=>{live=false;script.remove();css.remove();delete globalThis.TugouPptStudio;};
  },[version]);
  if(loaded?.version!==version)return <div role="status">正在打开 PPT 工作室…</div>;
  if(loaded.error)return <section role="alert"><p>PPT 工作室加载失败，请检查组件安装。</p><Button onClick={openStudio}>管理工作室</Button></section>;
  const Editor=loaded.component;
  return <Editor {...props}/>;
}
