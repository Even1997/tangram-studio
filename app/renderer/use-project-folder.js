import {useEffect,useRef,useState} from 'react';

export function useProjectFolder({record,present,dirtyRef,busy,busyRef,queue,setBusy,accept,visible,report}){
  const [view,setView]=useState({id:null,entries:[]});
  const current=useRef(null),listRequest=useRef(0),refreshNeeded=useRef(false),activeRefresh=useRef(null);
  const readers=useRef(0),id=record?.id, root=record?.diskFolder;
  current.current={id,root,visible,accept,report};
  async function list(projectId){
    const request=++listRequest.current;
    if(!projectId)return;
    const result=await window.tugou.projectFolder('list',projectId);
    if(current.current.id===projectId&&request===listRequest.current)setView({id:projectId,...result});
  }
  async function perform(action,input={},background=false,verifyTarget){
    const projectId=current.current.id;
    if(!projectId)return;
    if(!background && activeRefresh.current){
      const requestedRoot=current.current.root;
      await activeRefresh.current;
      if(current.current.id!==projectId || current.current.root!==requestedRoot)return;
    }
    if(busyRef.current||background&&(dirtyRef.current||queue.saving||readers.current)){if(background){refreshNeeded.current=true;return;}throw Error('请等待当前编辑保存后重试');}
    busyRef.current=true;setBusy(true);
    let finishRefresh;
    if(action==='refresh')activeRefresh.current=new Promise(done=>{finishRefresh=done;});
    try{
      const reconnect=action==='bind'&&current.current.root;
      if(!reconnect)await queue.flush();
      verifyTarget?.();
      if(projectId!==present.current?.id)return;
      const currentRevision=present.current.revision;
      const result=await window.tugou.projectFolder(action,projectId,{...input,revision:currentRevision});
      if(!result||current.current.id!==projectId)return result;
      if(reconnect)await queue.flush();
      if(action==='bind'||result.revision!==undefined&&result.revision!==currentRevision){
        const opened=await window.tugou.open(projectId);
        if(current.current.id===projectId)current.current.accept(opened);
      }
      if(result.warning)current.current.report(result.warning);
      if(current.current.visible)await list(projectId);
      return result;
    }finally{
      busyRef.current=false;setBusy(false);
      if(finishRefresh){activeRefresh.current=null;finishRefresh();}
    }
  }
  useEffect(()=>{
    let active=true,timer;
    if(!id||!root)return;
    const refresh=()=>{
      clearTimeout(timer);timer=setTimeout(async()=>{
        try{
          // Saves also notify the file watcher. Check disk stamps before locking the editor.
          const changed=await window.tugou.projectFolder('needsRefresh',id);
          if(!active||current.current.id!==id||current.current.root!==root)return;
          if(changed)await perform('refresh',{},true);
          else if(current.current.visible)await list(id);
        }catch(e){if(active)current.current.report(e.message);}
      },120);
    };
    const off=window.tugou.onProjectFolderChange(changed=>{if(changed===id)refresh();});
    window.tugou.projectFolder('watch',id).catch(e=>{if(active)current.current.report(e.message);});
    window.addEventListener('focus',refresh);
    return()=>{active=false;clearTimeout(timer);off();window.removeEventListener('focus',refresh);window.tugou.projectFolder('unwatch',id).catch(()=>{});};
  },[id,root]);
  useEffect(()=>{
    let active=true;
    if(id&&root&&visible)list(id).catch(e=>{if(active)current.current.report(e.message);});
    return()=>{active=false;listRequest.current++;};
  },[id,root,visible]);
  useEffect(()=>{
    if(!id||!root||!refreshNeeded.current||busyRef.current||dirtyRef.current||queue.saving)return;
    refreshNeeded.current=false;
    perform('refresh',{},true).catch(e=>current.current.report(e.message));
  },[id,root,busy,record]);
  async function withStableFolder(operation){
    readers.current++;
    try{if(activeRefresh.current)await activeRefresh.current;return await operation();}
    finally{
      readers.current--;
      if(!readers.current&&refreshNeeded.current&&!busyRef.current&&!dirtyRef.current&&!queue.saving){
        refreshNeeded.current=false;void perform('refresh',{},true).catch(e=>current.current.report(e.message));
      }
    }
  }
  return {root,entries:view.id===id&&view.root===root?view.entries:[],perform,list:()=>list(id),withStableFolder,waitForRefresh:()=>activeRefresh.current,
    reveal:(entryId='root')=>window.tugou.projectFolder('reveal',id,{id:entryId}).catch(e=>current.current.report(e.message))};
}
