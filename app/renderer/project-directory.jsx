import React,{useEffect,useRef,useState} from 'react';
import {Button,EmptyState} from './components.jsx';
import {DirectoryWorkspace} from './directory.jsx';

export function ProjectDirectory({record,folder,focusEntry,onOpen,onOpenFolder,onCreateProject,busy,onError,onOpenCut,onCutVideo,cutProgress}){
  const [progress,setProgress]=useState(null),request=useRef(null);
  const id=record?.id;
  useEffect(()=>window.tugou.onDirectoryImportProgress(event=>{if(event.id===request.current)setProgress(event);}),[]);
  const choose=()=>folder.perform('bind').catch(e=>onError(e.message));
  async function manage(action,payload){
    if(action==='export')return window.tugou.projectFolder('export',id,{id:payload.id});
    if(action==='import'){
      const requestId=crypto.randomUUID();request.current=requestId;
      try{return await window.tugou.projectFolder('import',id,{id:payload.parentId,requestId});}
      finally{request.current=null;setProgress(null);await folder.list();}
    }
    const result=await folder.perform('manage',{action,payload});
    return action==='emptyTrash'?result:result?.id;
  }
  if(!folder.root)return <section className="directory-workspace is-empty-project" aria-label="项目文件夹">
    <EmptyState icon="open" title="打开项目文件夹" description={id
      ? "打开磁盘上的文件夹，或关联当前工程，将已有作品保存到所选位置。"
      : "选择磁盘上的文件夹，即可浏览和编辑里面的文件。"}>
      <div className="project-folder-choices">
        <Button primary icon="open" disabled={busy} onClick={onOpenFolder}>打开文件夹…</Button>
        {id ? <Button disabled={busy} onClick={choose}>关联当前工程…</Button>
          : <Button icon="add" disabled={busy} onClick={onCreateProject}>新建工程</Button>}
      </div>
    </EmptyState>
  </section>;
  return <DirectoryWorkspace record={record} entries={folder.entries} rootPath={folder.root} focusEntry={focusEntry}
    onChooseFolder={choose} onReveal={folder.reveal}
    onRefresh={()=>folder.perform('refresh').catch(e=>onError(e.message))} onManage={manage}
    onOpen={onOpen} onOpenCut={onOpenCut} onCutVideo={onCutVideo} onCreateProject={onCreateProject} busy={busy} importProgress={progress} cutProgress={cutProgress}
    cancelImport={()=>window.tugou.cancelDirectoryImport(request.current)}/>;
}
