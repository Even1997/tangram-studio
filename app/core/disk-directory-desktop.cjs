const fs=require('node:fs/promises');
const {watch}=require('node:fs');
const path=require('node:path');
const disk=require('./disk-directory.cjs');
const {folderPickerOptions,isFinderPackage}=require('./file-manager.cjs');
const {safePath}=require('./storage.cjs');
const {copyVerifiedFile}=require('./stream-file.cjs');
const {mediaResponse}=require('./media.cjs');

async function projectFileResponse(projects,url,request){
  const [id,...segments]=url.pathname.slice(1).split('/');
  const relative=segments.map(segment=>{const name=decodeURIComponent(segment);return disk.validName(name);}).join('/');
  if(!['GET','HEAD'].includes(request.method)||!['image','video','audio'].includes(disk.typeOf(relative)))return new Response(null,{status:404});
  const file=await projects.folders.file(id,disk.diskId(relative));
  return mediaResponse(file,request.headers.get('range'),{method:request.method,signal:request.signal});
}
function registerDiskDirectory({projects,window,handle,dialog,imports,shell,platform=process.platform}){
  const folders=projects.folders;
  let observer,watchKey,timer;
  function stop(){observer?.close();observer=null;watchKey=null;clearTimeout(timer);}
  function notify(id){clearTimeout(timer);timer=setTimeout(()=>{if(!window.isDestroyed())window.webContents.send('tugou:project-folder-change',id);},220);}
  window.once('closed',stop);
  handle('projectFolder',async(action,id,input={})=>{
    if(action==='unwatch'){if(watchKey?.id===id)stop();return;}
    if(action==='bind'||action==='openDirectory'){
      const current=id?await folders.state(id):null,isBinding=action==='bind';
      const pick=await dialog.showOpenDialog(window,folderPickerOptions(platform,current?.root,isBinding));
      if(pick.canceled||!pick.filePaths.length)return null;
      const directory=pick.filePaths[0];
      return isBinding?folders.bind(id,directory,input.revision):folders.openDirectory(directory);
    }
    if(action==='list')return folders.list(id);
    if(action==='needsRefresh')return folders.needsRefresh(id);
    if(action==='refresh')return folders.refresh(id);
    if(action==='open')return folders.refresh(id,disk.fromId(input.id));
    if(action==='manage')return folders.manage(id,input.action,input.payload,file=>shell.trashItem(file));
    if(action==='importFile'||action==='exportFile'){
      const scoped=require('./automation-files.cjs');
      const external=await scoped.filePath(scoped.filesDirectory(require('electron').app.getPath('userData')),input.path);
      return projects.serialize(async()=>{
        const state=await folders.state(id),root=await folders.writableRoot(state,id);
        const importing=action==='importFile',parent=disk.fromId(input.parentId??'root');
        if(importing&&!(await fs.stat(await disk.resolveFile(root,parent))).isDirectory())throw Error('请选择目标文件夹');
        const relative=importing?await disk.available(root,parent,path.basename(external),{exact:true}):disk.fromId(input.id);
        const internal=await disk.resolveFile(root,relative),source=importing?external:internal,target=importing?internal:external;
        if(!importing){
          if(await disk.optional(target))throw Error('目标位置已有同名文件');
          await fs.mkdir(path.dirname(target),{recursive:true});
        }
        let receipt;
        await disk.publish(target,async temp=>{receipt=await copyVerifiedFile(source,path.dirname(temp),()=>temp);});
        return {id:disk.diskId(relative),bytes:receipt.bytes,digest:receipt.digest,...(importing?await folders.pullLocked(id,state):{})};
      });
    }
    const state=await folders.state(id),root=await folders.root(state,id);
    if(action==='watch'){
      if(watchKey?.id===id&&watchKey.root===root)return;
      stop();watchKey={id,root};
      observer=watch(root,{recursive:true},(_event,name)=>{
        const parts=String(name||'').split(path.sep);
        if(!parts.includes(disk.privateName)&&!parts.some(s=>s.startsWith('.tugou-write-')||s.startsWith('.tugou-copy-')))notify(id);
      });
      observer.on('error',()=>{stop();notify(id);});return;
    }
    const rel=disk.fromId(input.id||'root'),file=await disk.resolveFile(root,rel);
    if(action==='snapshot'){
      const type=disk.typeOf(rel);
      if(!['ppt','word','excel'].includes(type))throw Error('此文件不支持文稿预览');
      const item=await require('./project-work-files.cjs').readWork(projects,type,file);
      if(type==='ppt'){
        const {record}=await projects.readSnapshot(id);
        require('./presentations.cjs').validate([item],record.document.assets);
      }
      return item;
    }
    if(action==='details'){
      const link=Object.values(state.links).find(item=>!item.absent&&item.relative===rel);
      if(!link)return {};
      const {record}=await projects.readSnapshot(id,'all');
      const groups=require('./project-directory.cjs').directoryGroups(record.document);
      const row=groups.find(group=>group.id===link.type)?.items.find(item=>item.entityId===link.entityId);
      return {uses:row?.uses||[],meta:row?.meta};
    }
    if(action==='reveal'){
      const info=await disk.optional(file);
      if(!info || (!info.isFile()&&!info.isDirectory()))throw Error('此项目已移动或不存在，请刷新目录');
      if(info.isDirectory()&&!isFinderPackage(platform,file)){
        const error=await shell.openPath(file);
        if(error)throw Error('无法打开文件夹。'+error);
      }else{
        shell.showItemInFolder(file);
      }
      return;
    }
    if(action==='text')return disk.readText(file);
    if(action==='export'){
      if(!rel||!(await fs.stat(file)).isFile())throw Error('请选择文件');
      const pick=await dialog.showSaveDialog(window,{title:'另存文件',defaultPath:disk.leaf(rel)});
      if(pick.canceled||!pick.filePath)return null;
      const target=await safePath(path.dirname(pick.filePath),path.basename(pick.filePath)), prior=await disk.optional(target);
      if(path.resolve(target)!==file)await disk.publish(target,temp=>fs.copyFile(file,temp,fs.constants.COPYFILE_EXCL),prior?disk.stamp(prior):undefined);
      return input.id;
    }
    if(action==='import'){
      const pick=await dialog.showOpenDialog(window,{title:'将文件复制到项目文件夹',properties:['openFile','multiSelections']});
      if(pick.canceled||!pick.filePaths.length)return null;
      const controller=new AbortController(),requestId=input.requestId;imports.set(requestId,controller);
      let first,last=0;
      try{
        for(const [i,source] of pick.filePaths.entries()){
          const original=await safePath(path.dirname(source),path.basename(source)), name=disk.validName(path.basename(source));
          if(path.dirname(original)===file){first??=disk.diskId(disk.join(rel,name));continue;}
          const next=await disk.available(root,rel,name);
          await disk.publish(await disk.resolveFile(root,next),temp=>copyVerifiedFile(original,path.dirname(temp),()=>temp,{signal:controller.signal,onProgress:(bytes,total)=>{
            const now=Date.now();if(!window.isDestroyed()&&(!bytes||bytes===total||now-last>180)){last=now;window.webContents.send('tugou:directory-import-progress',{id:requestId,name,index:i+1,count:pick.filePaths.length,bytes,total});}
          }}));
          first??=disk.diskId(next);
        }
        return first;
      }catch(e){if(controller.signal.aborted)return first||null;throw e;}
      finally{imports.delete(requestId);notify(id);}
    }
    throw Error('未知磁盘目录操作');
  });
}
module.exports={registerDiskDirectory,projectFileResponse};
