const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {atomicWrite,safePath,validateDocument,hash}=require('./storage.cjs');
const {hashFile}=require('./runtime-files.cjs');
const disk=require('./disk-directory.cjs');
const works=require('./project-work-files.cjs');
const {materialSource}=require('./materials.cjs');
const {workCategories}=require('./work-categories.cjs');
const layout=require('./project-folder-layout.cjs');

function overlaps(a,b){
  const rel=path.relative(a,b);
  return !rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));
}
function directoryId(namespace,location){
  const digest=hash(namespace+'/'+location).slice(0,32);
  return [digest.slice(0,8),digest.slice(8,12),digest.slice(12,16),digest.slice(16,20),digest.slice(20)].join('-');
}
function updateLink(item,relative,stat){
  return {type:item.type,entityId:item.entityId,name:item.name,fingerprint:item.fingerprint,relative,stamp:disk.stamp(stat),identity:disk.identity(stat),contentStamp:stat.size+':'+stat.mtimeNs};
}
class ProjectFolders {
  constructor(store,parents=[]){this.store=store;this.parents=parents;}
  async stateFile(id){await this.store.projectPath(id);return safePath(this.store.root,'project-folders',id+'.json');}
  async state(id){
    const file=await this.stateFile(id);
    try{return JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}
  }
  async checkpoint(id,state){await atomicWrite(await this.stateFile(id),JSON.stringify(state));}
  async journalFile(id){return (await this.stateFile(id))+'.pending';}
  async finishSave(id){await fs.rm(await this.journalFile(id),{force:true});}
  async recoverSave(id,state){
    const file=await this.journalFile(id);
    let intent;try{intent=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return;throw e;}
    const prev=await this.store.readSnapshot(id);
    if(prev.record.revision===intent.revision){
      validateDocument(intent.document,true);await this.store.verifyResources(intent.document);
      await this.push(id,intent.document,state);
      await this.store.writeRecord({...prev.record,document:intent.document,revision:intent.revision+1,updatedAt:new Date().toISOString()},prev);
    }
    await this.finishSave(id);
  }
  async root(state,id){
    if(!state)throw Error('请先选择项目文件夹');
    const root=await safePath(state.root),owner=await disk.privateFile(root,'owner');
    const marker=await disk.readBounded(owner,256).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(marker?.toString()===(state.owner||id))return root;
    if(!marker&&state.unmarked){
      const stat=await disk.optional(root);
      if(stat?.isDirectory()&&(!state.rootIdentity||disk.identity(stat)===state.rootIdentity))return root;
    }
    throw Error('项目文件夹已移动或未连接，请重新选择原文件夹');
  }
  async inspectDirectory(selected){
    const root=await fs.realpath(selected),internal=path.dirname(this.store.root);
    if(root===path.parse(root).root||overlaps(root,internal)||overlaps(internal,root))throw Error('请选择独立的项目文件夹，不能选择磁盘根目录或七巧的数据目录');
    const stat=await fs.stat(root,{bigint:true});
    if(!stat.isDirectory())throw Error('请选择文件夹');
    const marker=await disk.privateFile(root,'owner');
    const data=await disk.readBounded(marker,256).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(data)await this.store.projectPath(data.toString());
    else if(await disk.optional(path.dirname(marker)))throw Error('文件夹中已有同名的保留目录，请选择其他位置');
    const identity=disk.identity(stat);
    return {root,marker,owner:data?.toString()??null,identity,location:identity?identity+':'+stat.birthtimeNs:root};
  }
  async markDirectory(marker,id){
    const metadata=path.dirname(marker);
    await fs.mkdir(metadata);
    try{await fs.writeFile(marker,id,{flag:'wx'});}
    catch(e){await fs.rmdir(metadata).catch(()=>{});throw e;}
  }
  async writableRoot(state,id){
    const root=await this.root(state,id);
    if(state.unmarked){
      const {owner,marker}=await this.inspectDirectory(root);
      if(owner&&owner!==id)throw Error('此文件夹已绑定其他工程，请重新打开');
      if(!owner)await this.markDirectory(marker,id);
      delete state.unmarked;await this.checkpoint(id,state);
    }
    return root;
  }
  async openDirectory(selected){
    return this.store.serialize(async()=>{
      const {root,owner,identity,location}=await this.inspectDirectory(selected);
      let id=owner||directoryId('folder',location),state=await this.state(id);
      // A copied folder has the same marker. Keep its local edits separate from the original project.
      let copy=false;
      if(owner&&state&&path.relative(state.root,root)){
        const prior=state.rootIdentity?null:await disk.optional(state.root);
        const oldIdentity=state.rootIdentity||(prior&&disk.identity(prior));
        copy=oldIdentity&&identity?oldIdentity!==identity:Boolean(prior||await disk.optional(state.root));
      }else if(owner&&!state){
        copy=Boolean(await disk.optional(await this.store.projectPath(owner)));
      }
      if(copy){
        id=directoryId(owner,location);
        state=await this.state(id);
      }
      const next={...state,root,rootIdentity:identity,links:state?.links||{},...(!owner?{unmarked:true}:{}),...(owner&&owner!==id?{owner}:{})};
      if(!state||state.root!==root||state.rootIdentity!==identity)await this.checkpoint(id,next);
      try{await this.store.readSnapshot(id);}
      catch(e){if(e.code!=='ENOENT')throw e;await this.store.writeEmptyProject(id,path.basename(root));}
      return id;
    });
  }
  async ensureDefault(id){
    return this.store.serialize(async()=>{
      const existing=await this.state(id);
      if(existing)return existing;
      const {record,recovered}=await this.store.readSnapshot(id);
      if(recovered)throw Error('请先确认并保存已恢复的工程');
      let label=disk.safeLabel(record.document.name);
      while(Buffer.byteLength(label)>220)label=Array.from(label).slice(0,-1).join('');
      for(const [index,parent] of this.parents.entries()){
        let root;
        try{
          const base=await safePath(path.join(parent,'七巧项目'));
          await fs.mkdir(base,{recursive:true});
          for(let n=1;;n++){
            root=path.join(base,n===1?label:label+' ('+n+')');
            try{await fs.mkdir(root);break;}catch(e){
              if(e.code!=='EEXIST')throw e;
              // Resume our own folder if the process stopped before its checkpoint.
              const stat=await disk.optional(root);
              if(stat?.isDirectory()&&!stat.isSymbolicLink()){
                const owner=await this.inspectDirectory(root).catch(()=>null);
                if(owner?.owner===id){
                  const state={root,rootIdentity:owner.identity,links:{},initializing:true};
                  await this.checkpoint(id,state);return state;
                }
              }
            }
          }
        }catch(e){
          if(index+1<this.parents.length&&['EACCES','EPERM','EROFS','ENOTDIR','EEXIST'].includes(e.code))continue;
          throw e;
        }
        const {marker,identity}=await this.inspectDirectory(root);
        await this.markDirectory(marker,id);
        const state={root,rootIdentity:identity,links:{},initializing:true};
        await this.checkpoint(id,state);
        return state;
      }
    });
  }
  async bind(id,selected,expectedRevision){
    return this.store.serialize(async()=>{
      const {record}=await this.store.readSnapshot(id);
      if(record.revision!==expectedRevision)throw Error('工程已更新，请先重新打开工程');
      const {root,marker,owner,identity}=await this.inspectDirectory(selected);
      let state=await this.state(id);
      if(owner!==null&&owner!==(state?.owner||id))throw Error('此文件夹已绑定其他工程');
      if(owner===null)await this.markDirectory(marker,id);
      if(owner===null||!state)state={links:{},initializing:true};
      state.root=root;
      state.rootIdentity=identity;
      await this.checkpoint(id,state);
      if(state.initializing)await this.push(id,record.document,state);
      else await this.pullLocked(id,state);
      return {root};
    });
  }
  async locate(root,id,link,listing){
    let file,stat;
    try{file=await disk.resolveFile(root,link.relative);stat=await disk.optional(file);}
    catch(e){if(e.code!=='ENOTDIR'&&!e.message.includes('链接目录'))throw e;}
    const samePath=stat?.isFile()?{relative:link.relative,file,stat}:null;
    if(samePath&&(!link.identity||disk.identity(stat)===link.identity))return samePath;
    if(!link.identity)return link.absent?null:samePath;
    const entries=await listing();
    const matches=entries.filter(e=>e.type===link.type&&e.identity===link.identity);
    if(matches.length!==1)return link.absent?null:samePath;
    const relative=matches[0].relative,moved=await disk.resolveFile(root,relative),found=await disk.optional(moved);
    return found?.isFile()?{relative,file:moved,stat:found}:null;
  }
  async finishPrepared(id,state){
    const pending=state.writing;
    if(!pending)return;
    const file=await disk.resolveFile(state.root,pending.relative),stat=await disk.optional(file);
    if(stat?.isFile()&&await hashFile(file)===pending.digest){
      state.links[pending.key]=updateLink(pending,pending.relative,stat);
      if(pending.adoptName)state.links[pending.key].adoptName=true;
      if(pending.previous){
        const before=await disk.optional(await disk.resolveFile(state.root,pending.previous.relative));
        if(before&&disk.stamp(before)===pending.previous.stamp)await disk.recycle(state.root,pending.previous.relative);
      }
    }
    delete state.writing;await this.checkpoint(id,state);
  }
  async push(id,doc,state=undefined){
    state=state===undefined?await this.state(id):state;
    if(!state)return {};
    const root=await this.writableRoot(state,id), items=works.objects(doc),notes=[];
    if(state.layoutMove)await layout.finishMove(root,state,()=>this.checkpoint(id,state));
    await this.finishPrepared(id,state);
    let scanned;
    const listing=()=>scanned??=disk.scan(root,id);
    const initial=state.initializing?await works.initialFolders(root,doc,state.links):null;
    for(const [key,item] of items){
      const old=state.links[key];
      if(old&&old.name===item.name&&old.fingerprint===item.fingerprint)continue;
      // Rendered images live in the resource store. Only file imports and
      // existing source files participate in automatic directory writes.
      if(item.type==='video'&&item.data.generation)continue;
      if(item.type==='image'&&(materialSource(item.data)!=='imported'||
        (!item.data.importedImage&&(!old||old.absent))))continue;
      const place=initial?await initial(key,item):null;
      if(!old&&place?.trashed){
        const stat=await disk.optional(place.actual)||await disk.publish(place.actual,temp=>works.writeWork(this.store,id,item,temp));
        state.links[key]={...updateLink(item,place.relative,stat),absent:true,migratedTrash:true};
        await this.checkpoint(id,state);continue;
      }
      const found=old?.relative?await this.locate(root,id,old,listing):null;
      const same=found&&!old.absent&&(disk.stamp(found.stat)===old.stamp ||
        found.relative!==old.relative&&disk.identity(found.stat)===old.identity&&found.stat.size+':'+found.stat.mtimeNs===old.contentStamp);
      const conflict=Boolean(old&&!same);
      let parent=found?disk.parentOf(found.relative):old?.relative?disk.parentOf(old.relative):place?.parent||'';
      if(!old&&!initial&&Object.hasOwn(workCategories,item.type))parent=await works.categoryParent(root,item.type);
      if(!(await disk.optional(await disk.resolveFile(root,parent)))?.isDirectory())parent='';
      let relative;
      if(same&&item.name===old.name)relative=found.relative;
      else{
        let name=works.filename(item);
        if(conflict){
          const ext=path.extname(name);name=name.slice(0,name.length-ext.length)+'（本地副本）'+ext;
        }
        relative=await disk.available(root,parent,name);
        if(conflict)notes.push('磁盘版本已保留，本次编辑保存为 '+relative);
      }
      const file=await disk.resolveFile(root,relative);
      const previous=same&&found.relative!==relative?{relative:found.relative,stamp:disk.stamp(found.stat)}:null;
      const stat=await disk.publish(file,async temp=>{
        await works.writeWork(this.store,id,item,temp);
        const resource=item.data?.resource;
        const digest=!works.isWork(item.type)&&typeof resource==='string'&&/^[a-f0-9]{64}\./.test(resource)?resource.slice(0,64):await hashFile(temp);
        state.writing={key,type:item.type,entityId:item.entityId,name:item.name,fingerprint:item.fingerprint,relative,previous,digest,adoptName:conflict};
        await this.checkpoint(id,state);
      },same&&found.relative===relative?disk.stamp(found.stat):undefined);
      if(same&&found.relative!==relative){
        const oldStat=await disk.optional(found.file);
        if(oldStat&&disk.stamp(oldStat)===previous.stamp)await disk.recycle(root,found.relative);
      }
      state.links[key]=updateLink(item,relative,stat);
      if(conflict)state.links[key].adoptName=true;
      delete state.writing;
      await this.checkpoint(id,state);
    }
    for(const [key,link] of Object.entries(state.links)){
      if(items.has(key))continue;
      if(link.type==='image'){
        delete state.links[key];
        await this.checkpoint(id,state);
        continue;
      }
      if(link.absent)continue;
      const found=await this.locate(root,id,link,listing);
      if(found&&disk.stamp(found.stat)===link.stamp){await disk.recycle(root,found.relative);link.absent=true;}
      else delete state.links[key];
      await this.checkpoint(id,state);
    }
    if(state.initializing){delete state.initializing;await this.checkpoint(id,state);}
    return {diskFolder:root,...(notes.length?{diskNotice:notes.join('；')}:{})};
  }
  async pullLocked(id,state,selected,opening=false){
    const root=await this.root(state,id);
    const saveLayout=()=>this.checkpoint(id,state);
    if(state.layoutMove)await layout.finishMove(root,state,saveLayout);
    await this.recoverSave(id,state);
    await this.finishPrepared(id,state);
    const prev=await this.store.readSnapshot(id);
    if(prev.recovered)throw Error('工程已从备份恢复，请先确认并保存工程');
    if(state.initializing)await this.push(id,prev.record.document,state);
    let doc,modelChanged=false,stateChanged=false,scanned;
    const listing=()=>scanned??=disk.scan(root,id);
    const load=async()=>doc??=(await this.store.readSnapshot(id,'all')).record.document;
    const warnings=[];
    for(const [key,link] of Object.entries(state.links)){
      if(!link.relative)continue;
      const found=await this.locate(root,id,link,listing);
      if(!found){
        if(link.absent&&!link.migratedTrash)continue;
        delete link.migratedTrash;
        const prior=await load();doc=works.removeWork(prior,link.type,link.entityId);modelChanged||=doc!==prior;
        const placeholder=works.objects(doc,key).get(key);if(placeholder)link.fingerprint=placeholder.fingerprint;
        link.absent=true;stateChanged=true;continue;
      }
      const moved=found.relative!==link.relative,changed=disk.stamp(found.stat)!==link.stamp;
      if(!moved&&!changed&&!link.absent&&!link.adoptName)continue;
      try{
        const prior=await load(),old=works.objects(prior,key).get(key);
        const name=link.adoptName||moved&&disk.leaf(found.relative)!==disk.leaf(link.relative)?works.displayName(link.type,found.relative):link.name;
        // Renaming a file may change its ctime without touching its contents.
        const renamedOnly=moved&&link.identity&&disk.identity(found.stat)===link.identity&&found.stat.size+':'+found.stat.mtimeNs===link.contentStamp;
        let data=(changed&&!renamedOnly)||link.absent||!old?await works.readWork(this.store,link.type,found.file):undefined;
        if(data!==undefined&&link.mappedIds)data=works.copyData(link.type,data,link.entityId);
        const checked=await fs.stat(found.file,{bigint:true});
        if(disk.stamp(checked)!==disk.stamp(found.stat))throw Error('读取时文件已更改，请刷新');
        if(data!==undefined||old?.name!==name){
          const next=works.replaceWork(prior,link.type,link.entityId,name,data);
          validateDocument(next,true);await this.store.verifyResources(next);doc=next;modelChanged=true;
        }
        state.links[key]=updateLink(works.objects(doc,key).get(key),found.relative,checked);
        if(link.mappedIds)state.links[key].mappedIds=true;
        stateChanged=true;
      }catch(e){
        if(selected===found.relative)throw e;
        warnings.push(disk.leaf(found.relative)+'：'+e.message);
      }
    }
    let selectedItem;
    if(selected!==undefined){
      const type=disk.typeOf(selected),file=await disk.resolveFile(root,selected);
      const link=Object.values(state.links).find(l=>!l.absent&&l.relative===selected);
      if(link)selectedItem={type:link.type,entityId:link.entityId};
      else{
        const prior=await load(),before=await fs.stat(file,{bigint:true}),data=await works.readWork(this.store,type,file);
        const after=await fs.stat(file,{bigint:true});if(disk.stamp(before)!==disk.stamp(after))throw Error('读取时文件已更改，请重试');
        const entityId=randomUUID(),mappedIds=works.copyNeeded(prior,type,data);
        const next=works.replaceWork(prior,type,entityId,works.displayName(type,selected),mappedIds?works.copyData(type,data,entityId):data);
        validateDocument(next,true);await this.store.verifyResources(next);
        doc=next;modelChanged=true;stateChanged=true;
        const key=type+':'+entityId;
        state.links[key]=updateLink(works.objects(doc,key).get(key),selected,after);
        if(mappedIds)state.links[key].mappedIds=true;
        selectedItem={type,entityId};
      }
    }
    if(modelChanged)await this.store.writeRecord({...prev.record,document:doc,revision:prev.record.revision+1,updatedAt:new Date().toISOString()},prev);
    if(stateChanged)await this.checkpoint(id,state);
    if(opening&&!state.categoryLayout){
      try{await layout.organizeLegacyRoot(root,state,this.parents,saveLayout);}
      catch(error){warnings.push('旧项目目录整理尚未完成，下次打开会重试：'+error.message);}
    }
    return {root,changed:modelChanged,revision:prev.record.revision+(modelChanged?1:0),warning:warnings.join('；'),item:selectedItem};
  }
  async needsRefresh(id){
    return this.store.serialize(async()=>{
      const state=await this.state(id);
      if(!state)return false;
      if(state.initializing||state.layoutMove||state.writing||await disk.optional(await this.journalFile(id)))return true;
      const root=await this.root(state,id);
      let scanned;
      const listing=()=>scanned??=disk.scan(root,id);
      for(const link of Object.values(state.links)){
        if(!link.relative)continue;
        if(link.adoptName||link.migratedTrash)return true;
        const found=await this.locate(root,id,link,listing);
        if(found ? link.absent||found.relative!==link.relative||disk.stamp(found.stat)!==link.stamp : !link.absent)return true;
      }
      return false;
    });
  }
  async refresh(id,selected,opening=false){
    return this.store.serialize(async()=>{
      const state=await this.state(id);
      return state?this.pullLocked(id,state,selected,opening):{root:null,changed:false};
    });
  }
  async list(id){
    const state=await this.state(id);if(!state)return {root:null,entries:[]};
    const root=await this.root(state,id),entries=await disk.scan(root,id);
    const links=new Map(Object.values(state.links).filter(l=>!l.absent).map(l=>[l.relative,l]));
    for(const entry of entries){const link=links.get(entry.relative);if(link&&entry.type===link.type)entry.entityId=link.entityId;}
    const cut=entries.find(entry=>entry.relative==='剪辑' && entry.type==='folder');
    if(cut && (cut.cutWorkspace || !(await fs.readdir(await disk.resolveFile(root,'剪辑'))).length)){
      cut.cutWorkspace=true;
      cut.timelines=await require('./cut-project.cjs').listTimelines(root);
    }
    entries.push(...await disk.trashEntries(root));
    return {root,entries};
  }
  async file(id,entryId){const state=await this.state(id);return disk.resolveFile(await this.root(state,id),disk.fromId(entryId));}
  async manage(id,action,input,trashItem){
    return this.store.serialize(async()=>{
      const state=await this.state(id),root=await this.writableRoot(state,id);
      if(action==='emptyTrash')return disk.emptyTrash(root,input.ids,trashItem);
      if(action==='createFile'){
        const relative=await works.createFile(this.store,id,root,input);
        return {id:disk.diskId(relative),...await this.pullLocked(id,state,input.type==='text'?undefined:relative)};
      }
      const batch=action==='batch',operation=batch?input.action:action;
      if(batch&&(!['copy','move','trash','restore'].includes(operation)||!Array.isArray(input.ids)||!input.ids.length))throw Error('批量文件操作无效');
      let ids=batch?[...new Set(input.ids)]:[input.id];
      if(batch&&operation!=='restore')ids=ids.filter(child=>!ids.some(parent=>parent!==child&&disk.within(disk.fromId(child),disk.fromId(parent))));
      if(batch&&operation==='move'){
        const names=new Set(),parent=disk.fromId(input.parentId);
        for(const entry of ids){
          const source=disk.fromId(entry),name=disk.leaf(source),target=disk.join(parent,name);
          if(!source||disk.within(parent,source)||names.has(name.toLowerCase()))throw Error('所选项目存在目标路径冲突');
          if(target!==source)await disk.available(root,parent,name,{exact:true});
          names.add(name.toLowerCase());
        }
      }
      let first,count=0;
      try{
        for(const entryId of ids){
          const result=await disk.operate(root,operation,{...input,id:entryId});first??=result;count++;
        }
      }catch(e){
        if(!count)throw e;
        await this.pullLocked(id,state);
        throw Error('磁盘已完成 '+count+' 项，请刷新查看其余项目。'+e.message);
      }
      return {id:first,...await this.pullLocked(id,state)};
    });
  }
}
module.exports={ProjectFolders,overlaps};
