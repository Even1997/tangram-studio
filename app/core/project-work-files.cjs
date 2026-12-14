const fs=require('node:fs/promises');
const path=require('node:path');
const pages=require('./pages.cjs');
const {hash,safePath,resourcePattern}=require('./storage.cjs');
const disk=require('./disk-directory.cjs');
const {workCategories,categoryForFolder}=require('./work-categories.cjs');

const collections={model3d:'models3d',ppt:'presentations',word:'wordDocuments',excel:'workbooks'};
const isPage=type=>pages.kinds.includes(type);
const isWork=type=>Object.hasOwn(disk.workExtensions,type);
function implicitBlank(doc,kind,data){
  if(doc.pages?.[kind])return false;
  const blank=pages.content({},kind,pages.group({},kind).activeId);
  return JSON.stringify(data)===JSON.stringify(blank);
}
function objects(doc,only) {
  const result=new Map();
  function add(type,item,data,ext,fingerprint){
    if(only && only!==type+':'+item.id)return;
    result.set(type+':'+item.id,{type,entityId:item.id,name:item.name,data,ext,fingerprint:fingerprint||hash(JSON.stringify(data))});
  }
  for(const type of pages.kinds){
    for(const page of pages.group(doc,type).items){
      if(only && only!==type+':'+page.id)continue;
      const data=page.ref?undefined:pages.content(doc,type,page.id);
      // A brand-new project has two editor placeholders, even before any work exists.
      if(implicitBlank(doc,type,data))continue;
      add(type,page,data,disk.workExtensions[type],page.ref?.hash);
    }
  }
  for(const [type,key] of Object.entries(collections)){
    for(const item of doc[key]||[])add(type,item,item,disk.workExtensions[type]);
  }
  for(const item of doc.assets||[]){
    if(only && only!==(item.kind||'image')+':'+item.id)continue;
    const type=item.kind||'image',resource=item.resource||item.dataUrl?.split('/api/studio/resource/')[1];
    const ext=resource&&resourcePattern.test(resource)?path.extname(resource):
      type==='text'?'.'+(item.textExtension||'txt'):item.dataUrl?.match(/^data:image\/(png|jpeg|webp);/)?.[1];
    if(!ext)continue;
    add(type,item,item,ext.startsWith('.')?ext:'.'+ext,hash(JSON.stringify([item.name,resource||item.dataUrl,item.text])));
  }
  return result;
}
function copyNeeded(doc,type,data){
  if(type==='canvas'){
    const nodes=new Set(data.tugouCanvas.nodes.map(n=>n.id));
    return pages.group(doc,'canvas').items.some(p=>(p.ref?.nodes||pages.content(doc,'canvas',p.id).tugouCanvas.nodes.map(n=>n.id)).some(id=>nodes.has(id)));
  }
  if(type==='ppt'){
    const ids=d=>[d.id,...d.slides.flatMap(s=>[s.id,...s.elements.map(e=>e.id),...(s.content?.blocks||[]).map(b=>b.id)])];
    const used=new Set((doc.presentations||[]).flatMap(ids));return ids(data).some(id=>used.has(id));
  }
  return false;
}
function copyData(type,data,namespace){
  const copyId=old=>hash(namespace+'/'+old).slice(0,32);
  return type==='ppt'?require('./presentations.cjs').duplicate(data,copyId):pages.copyContent(type,data,copyId);
}
function filename(work){
  const name=disk.safeLabel(work.name);
  return name.toLowerCase().endsWith(work.ext.toLowerCase())?name:name+work.ext;
}
function displayName(type,relative){
  const base=disk.leaf(relative),ext=disk.workExtensions[type]&&disk.typeOf(base)===type?path.extname(base):null;
  return (ext?base.slice(0,-ext.length):base).slice(0,isPage(type)?80:120)||'未命名';
}
async function categoryParent(root,type){
  const name=workCategories[type],dir=await disk.resolveFile(root,name);
  try{await fs.mkdir(dir);}
  catch(e){
    if(e.code!=='EEXIST')throw e;
    if(!(await fs.lstat(dir)).isDirectory())throw Error('无法创建分类文件夹：「'+name+'」已被文件占用');
  }
  return name;
}
async function createFile(store,id,root,input){
  const {type,name}=input;
  if(!Object.hasOwn(workCategories,type))throw Error('请选择有效的文件类型');
  disk.validName(name);
  let parent=disk.fromId(input.parentId);
  const category=categoryForFolder(parent);
  if(category && category!==type)throw Error('请在对应的分类目录中创建此类型');
  const ext=disk.workExtensions[type]||'.txt';
  const hasExtension=type==='text'?Boolean(path.extname(name)):disk.typeOf(name)===type;
  const filename=hasExtension?name:name+ext;
  disk.validName(filename);
  const title=displayName(type,filename);
  if(type==='text'&&(disk.typeOf(filename)!=='text'||typeof input.text!=='string'||Buffer.byteLength(input.text)>4*1024*1024))throw Error('请输入有效文本文件名，内容须在 4 MiB 以内');
  const data=isPage(type)?pages.content({},type,pages.group({},type).activeId):
    type==='model3d'?{id:crypto.randomUUID(),name:title,data:{}}:
    type==='ppt'?require('./presentations.cjs').create(title):
    type==='text'?{text:input.text}:require('./office.cjs').createOffice(type,title);
  if(!parent)parent=await categoryParent(root,type);
  const relative=await disk.available(root,parent,filename,{exact:true}),file=await disk.resolveFile(root,relative);
  await disk.publish(file,temp=>writeWork(store,id,{type,data},temp));
  return relative;
}
async function writeWork(store,projectId,work,file){
  const {type,data}=work;
  if(type==='word'||type==='excel')return fs.writeFile(file,await require('./office-files.cjs').exportOffice(type,data),{flag:'wx'});
  if(isPage(type)||type==='ppt'||type==='model3d'){
    const content=data??await store.readPage(projectId,work.fingerprint);
    return fs.writeFile(file,JSON.stringify({format:'tugou-work',version:1,type,content},null,2),{flag:'wx'});
  }
  if(type==='text')return fs.writeFile(file,data.text||'',{flag:'wx'});
  const resource=data.resource||data.dataUrl?.split('/api/studio/resource/')[1];
  if(resource&&resourcePattern.test(resource))return fs.copyFile(await safePath(store.root,'resources',resource),file,fs.constants.COPYFILE_EXCL);
  return fs.writeFile(file,await require('./generation.cjs').referenceBytes(store.root,data),{flag:'wx'});
}
async function readWork(store,type,file){
  if(type==='word'||type==='excel')return require('./office-files.cjs').importOffice(type,file);
  if(isWork(type)){
    const data=JSON.parse((await disk.readBounded(file,128*1024*1024)).toString('utf8').replace(/^\uFEFF/,''));
    if(data.format!=='tugou-work'||data.version!==1||data.type!==type||!data.content||typeof data.content!=='object')throw Error('七巧作品格式无效');
    return data.content;
  }
  if(type==='text'){
    const bytes=await disk.readBounded(file,4*1024*1024);
    return {kind:type,text:new TextDecoder('utf-8',{fatal:true}).decode(bytes),textExtension:path.extname(file).slice(1)||'txt',bytes:bytes.length};
  }
  if(type==='image'){
    const bytes=await disk.readBounded(file,64*1024*1024),dimensions=await require('sharp')(bytes).metadata();
    return require('./generation.cjs').saveImage(store.root,bytes,()=>({width:dimensions.width,height:dimensions.height}));
  }
  if(type==='model')return {...await require('./import-model.cjs').importModel(store.root,file),kind:type};
  if(type==='audio'||type==='video')return (await require('./media.cjs').importMedia(store.root,[file]))[0];
  throw Error('此格式可在系统文件管理器中查看');
}
function replaceWork(doc,type,id,name,data){
  if(isPage(type)){
    const g=pages.group(doc,type);
    if(!g.items.some(p=>p.id===id)){
      const next=implicitBlank(doc,type,pages.content(doc,type,g.activeId))
        ?{activeId:id,items:[{id,name}]}
        :{...g,items:[...g.items,{id,name,content:data}]};
      doc={...doc,pages:{...doc.pages,[type]:next}};
    }
    if(data!==undefined)doc=pages.storagePage(doc,type,id,{content:data});
    return pages.rename(doc,type,id,name);
  }
  const key=collections[type]||'assets', items=doc[key]||[], old=items.find(item=>item.id===id);
  const next={...old,...data,id,name};
  if(data?.resource)delete next.dataUrl;
  return {...doc,[key]:old?items.map(item=>item.id===id?next:item):[...items,next]};
}
function removeWork(doc,type,id){
  if(isPage(type)){
    const g=pages.group(doc,type);
    if(!g.items.some(item=>item.id===id))return doc;
    if(g.items.length>1)return pages.remove(doc,type,id);
    const blank=pages.content({},type,pages.group({},type).activeId);
    return pages.storagePage(doc,type,id,{content:blank});
  }
  const key=collections[type];
  // Image and media IDs may still be used by a slide, layer or generation history.
  if(!key||!doc[key]?.some(item=>item.id===id))return doc;
  return {...doc,[key]:doc[key].filter(item=>item.id!==id)};
}
async function initialFolders(root,doc,links){
  const folders=new Map((doc.directory?.folders||[]).map(f=>[f.id,f]));
  const home={relative:'',actual:root},built=new Map(),claimed=new Set();
  const reserved=new Set(Object.values(links).filter(link=>link.absent).map(link=>link.relative.toLowerCase()));
  async function bin(key,relative,folder){
    const h=hash(key).slice(0,32),id=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
    const dir=await disk.privateFile(root,'trash',id);
    await fs.mkdir(dir,{recursive:true});
    const info=await disk.privateFile(root,'trash',id,'info.json');
    if(!await disk.optional(info))await require('./storage.cjs').atomicWrite(info,JSON.stringify({relative}));
    const actual=await disk.privateFile(root,'trash',id,'item');
    if(folder)await fs.mkdir(actual,{recursive:true});
    return {relative,actual,trashed:true};
  }
  async function place(id,ancestors=new Set()){
    if(!folders.has(id))return home;
    if(built.has(id))return built.get(id);
    if(ancestors.has(id))return home;
    const folder=folders.get(id),deleted=folder.parentId==='trash';
    const parent=await place(deleted?folder.previousParentId:folder.parentId,new Set([...ancestors,id]));
    const name=disk.safeLabel(folder.name);
    let relative=disk.join(parent.relative,name),location;
    if(deleted)location=await bin(id,relative,true);
    else{
      let actual=await safePath(parent.actual,name),existing=await disk.optional(actual);
      for(let n=2;claimed.has(actual)||existing&&!existing.isDirectory();n++){
        relative=disk.join(parent.relative,name+' ('+n+')');
        actual=await safePath(parent.actual,disk.leaf(relative));existing=await disk.optional(actual);
      }
      await fs.mkdir(actual,{recursive:true});claimed.add(actual);
      location={relative,actual,trashed:parent.trashed};
    }
    built.set(id,location);return location;
  }
  for(const id of folders.keys())await place(id);
  return async (key,item)=>{
    const entry=doc.directory?.files?.[key],name=filename(item);
    if(entry?.parentId==='trash'){
      const parent=await place(entry.previousParentId);return bin(key,disk.join(parent.relative,name),false);
    }
    const parent=await place(entry?.parentId);
    if(!parent.trashed)return {parent:parent.relative};
    const ext=path.extname(name),base=path.basename(name,ext);
    let relative=disk.join(parent.relative,name),actual=await safePath(parent.actual,name);
    for(let n=2;reserved.has(relative.toLowerCase())||claimed.has(actual);n++){
      relative=disk.join(parent.relative,base+' ('+n+')'+ext);actual=await safePath(parent.actual,disk.leaf(relative));
    }
    reserved.add(relative.toLowerCase());
    return {trashed:true,relative,actual};
  };
}
module.exports={objects,filename,displayName,isWork,writeWork,readWork,replaceWork,removeWork,initialFolders,copyNeeded,copyData,categoryParent,createFile};
