const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {safePath, atomicWrite} = require('./storage.cjs');

const privateName = '.tugou-project';
const tempPrefix = '.tugou-write-';
const workExtensions = {canvas:'.tangram-canvas', layers:'.tangram-layers', model3d:'.tangram-model', ppt:'.tangram-ppt', word:'.docx', excel:'.xlsx'};
const extensions = {
  image: ['png','jpg','jpeg','webp','gif','bmp','avif'],
  video: ['mp4','webm','mov','m4v','mkv','avi'], audio: ['mp3','wav','ogg','m4a','flac','weba','aac'],
  text: ['txt','md','csv','json','srt','vtt','log','yaml','yml'], model: ['obj','fbx'],
};
function typeOf(name) {
  const ext = path.extname(name).toLowerCase().replace(/^\.tugou-/,'.tangram-');
  return Object.keys(workExtensions).find(k=>workExtensions[k]===ext) ||
    Object.keys(extensions).find(k=>extensions[k].includes(ext.slice(1))) || 'file';
}
function reserved(name) {const n=name.toLowerCase();return n===privateName || n.startsWith(tempPrefix) || /^\.tugou-copy-[a-f0-9-]+\.tmp$/.test(n);}
function validName(name,platform=process.platform) {
  if (typeof name!=='string' || !name || name==='.' || name==='..' || name.length>255 || /[\/\x00]/.test(name) || reserved(name))
    throw Error('文件名无效或为系统保留名称');
  if (platform==='win32' && (/[<>:"\\|?*\x01-\x1f]/.test(name) || /[. ]$/.test(name) ||
      /^(con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))) throw Error('文件名无效或为系统保留名称');
  return name;
}
function safeLabel(value) {
  const name=String(value||'未命名').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,140).replace(/[. ]+$/,'') || '未命名';
  try{return validName(name);}catch{return '_'+name;}
}
function parts(relative) {
  if(typeof relative!=='string' || path.isAbsolute(relative))throw Error('项目相对路径无效');
  return relative==='' ? [] : relative.split('/').map(name=>validName(name));
}
const join=(parent,child)=>parent?parent+'/'+child:child;
const parentOf=rel=>rel.includes('/')?rel.slice(0,rel.lastIndexOf('/')):'';
const leaf=rel=>rel.slice(rel.lastIndexOf('/')+1);
const diskId=rel=>rel?'disk:'+rel:'root';
function fromId(id) {
  if(id==='root')return '';
  if(typeof id!=='string'||!id.startsWith('disk:')||!id.slice(5))throw Error('请选择磁盘中的文件或文件夹');
  const rel=id.slice(5);parts(rel);return rel;
}
const resolveFile=(root,relative)=>safePath(root,...parts(relative));
const optional=async file=>{try{return await fs.lstat(file,{bigint:true});}catch(e){if(e.code!=='ENOENT')throw e;return null;}};
const identity=s=>s.ino!==0n?s.dev+':'+s.ino:'';
const stamp=s=>identity(s)+':'+s.size+':'+s.mtimeNs+':'+s.ctimeNs;
const within=(rel,parent)=>rel===parent||rel.startsWith(parent+'/');
async function available(root,dir,name,{exact=false}={}) {
  validName(name);
  const ext=path.extname(name), stem=name.slice(0,name.length-ext.length);
  for(let n=1;;n++){
    const rel=join(dir,n===1?name:stem+' ('+n+')'+ext);
    if(!await optional(await resolveFile(root,rel)))return rel;
    if(exact)throw Error('目标位置已有同名项目');
  }
}
async function exclusiveCopy(source,target){
  try{await fs.link(source,target);}
  catch(e){
    // Windows exFAT reports EISDIR even for a regular staging file.
    if(!['EPERM','ENOTSUP','EOPNOTSUPP','EXDEV','ENOSYS','EISDIR'].includes(e.code))throw e;
    await fs.copyFile(source,target,fs.constants.COPYFILE_EXCL);
  }
}
async function publish(file,write,expected) {
  const dir=path.dirname(file), temp=path.join(dir,tempPrefix+randomUUID());
  try {
    await write(temp);
    if(expected!==undefined){
      const current=await optional(file);
      if(!current || !current.isFile() || stamp(current)!==expected)throw Error('磁盘文件已被修改，请刷新后重试');
      await fs.rename(temp,file);
    }else await exclusiveCopy(temp,file);
  }finally{await fs.rm(temp,{force:true});}
  return fs.stat(file,{bigint:true});
}
async function readBounded(file,limit) {
  const handle=await fs.open(file,'r');
  try{
    const before=await handle.stat({bigint:true});
    if(!before.isFile()||before.size>BigInt(limit))throw Error('文件超过此编辑器的读取范围');
    const buffer=Buffer.alloc(Number(before.size));let at=0;
    while(at<buffer.length){const {bytesRead}=await handle.read(buffer,at,buffer.length-at,at);if(!bytesRead)break;at+=bytesRead;}
    if(at!==buffer.length||stamp(before)!==stamp(await handle.stat({bigint:true})))throw Error('读取时文件已更改，请刷新');
    return buffer;
  }finally{await handle.close();}
}
async function scan(root,projectId,include) {
  await safePath(root);
  const entries=[], queue=[{relative:'',dir:root}];
  for(let i=0;i<queue.length;i++){
    const {relative,dir,cutWorkspace}=queue[i];
    let names;try{await resolveFile(root,relative);names=await fs.readdir(dir,{withFileTypes:true});}catch(e){if(i&&(['EACCES','EPERM','ENOENT','ENOTDIR'].includes(e.code)||e.message.includes('链接目录')))continue;throw e;}
    for(let j=0;j<names.length;j+=32){
      await Promise.all(names.slice(j,j+32).map(async item=>{
        if(cutWorkspace&&['.freecut-workspace.json','index.json','README.md','projects','media','content'].includes(item.name))return;
        if(reserved(item.name)||item.isSymbolicLink()||!item.isDirectory()&&!item.isFile())return;
        try{validName(item.name);}catch{return;}
        const rel=join(relative,item.name);
        if(include&&!include(rel))return;
        const file=path.join(dir,item.name),s=await optional(file);
        if(!s||(!s.isDirectory()&&!s.isFile()))return;
        const folder=s.isDirectory(),type=folder?'folder':typeOf(item.name);
        const row={id:diskId(rel),relative:rel,parentId:diskId(relative),name:item.name,type,
          identity:identity(s),stamp:stamp(s),createdAt:new Date(Number(s.birthtimeMs)).toISOString(),updatedAt:new Date(Number(s.mtimeMs)).toISOString()};
        if(folder){
          if(rel==='剪辑'){
            const marker=await optional(path.join(file,'.freecut-workspace.json'));
            if(marker?.isFile()&&marker.size<=4096n){
              const info=await fs.readFile(await safePath(file,'.freecut-workspace.json'),'utf8').then(JSON.parse).catch(()=>null);
              if(info?.schemaVersion)row.cutWorkspace=true;
            }
          }
          queue.push({relative:rel,dir:file,cutWorkspace:row.cutWorkspace});
        }
        else{
          row.bytes=Number(s.size);
          if(['image','video','audio'].includes(type)){
            row.src='tugou-media://project-file/'+projectId+'/'+rel.split('/').map(encodeURIComponent).join('/')+'?v='+s.mtimeNs;
            if(type==='image')row.thumbnail=row.src;
          }
        }
        entries.push(row);
      }));
    }
  }
  return entries;
}
const trashId=id=>'bin:'+id;
function binKey(id){if(typeof id!=='string'||!/^bin:[a-f0-9-]{36}$/.test(id))throw Error('回收站项目无效');return id.slice(4);}
const privateFile=(root,...components)=>safePath(root,privateName,...components);
async function recycle(root,rel) {
  if(!rel)throw Error('不能移动项目根目录');
  const source=await resolveFile(root,rel), key=randomUUID(),dir=await privateFile(root,'trash',key);
  await fs.mkdir(dir,{recursive:true});
  try{await atomicWrite(path.join(dir,'info.json'),JSON.stringify({relative:rel}));await fs.rename(source,path.join(dir,'item'));}
  catch(e){await fs.rm(path.join(dir,'info.json'),{force:true});await fs.rmdir(dir).catch(()=>{});throw e;}
  return trashId(key);
}
async function binItem(root,key) {
  const dir=await privateFile(root,'trash',key), legacy=await privateFile(root,'trash',key,'item');
  const legacyStat=await optional(legacy);
  if(!legacyStat){
    const returned=await privateFile(root,'trash',key,'files');
    const names=await fs.readdir(returned).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    if(!names.length)return null;
  }
  const info=await privateFile(root,'trash',key,'info.json');
  if(!await optional(info))return null;
  const {relative}=JSON.parse(await readBounded(info,256*1024));
  if(!parts(relative).length)throw Error('回收站缺少原始文件名');
  const named=await privateFile(root,'trash',key,'files',leaf(relative));
  const file=legacyStat?legacy:named;
  const stat=legacyStat||await optional(file);
  return stat?{dir,info,relative,named,file,stat}:null;
}
async function trashEntries(root){
  const dir=await privateFile(root,'trash'),entries=[];
  const names=await fs.readdir(dir,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  for(const item of names){
    if(!item.isDirectory()||!/^[a-f0-9-]{36}$/.test(item.name))continue;
    const entry=await binItem(root,item.name).catch(e=>{if(e.code==='ENOENT')return null;throw e;});if(!entry)continue;
    const {relative,stat:s}=entry;
    entries.push({id:trashId(item.name),parentId:'trash',trashed:true,type:s.isDirectory()?'folder':typeOf(relative),name:leaf(relative),bytes:s.isFile()?Number(s.size):undefined,updatedAt:new Date(Number(s.mtimeMs)).toISOString()});
  }
  return entries;
}
async function restore(root,id){
  const entry=await binItem(root,binKey(id));
  if(!entry)throw Error('此项目已移出工程回收站');
  const {relative,dir,info,file,named}=entry;
  let parent=parentOf(relative);if(!(await optional(await resolveFile(root,parent)))?.isDirectory())parent='';
  const rel=await available(root,parent,leaf(relative));
  await fs.rename(file,await resolveFile(root,rel));
  // Finder may leave view metadata behind. Only remove empty containers after the data has been restored.
  const removeEmpty=async folder=>fs.rmdir(folder).catch(e=>{if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code))throw e;});
  await removeEmpty(path.dirname(named));
  await fs.unlink(info);await removeEmpty(dir);return diskId(rel);
}
async function emptyTrash(root,ids,trashItem) {
  if(typeof trashItem!=='function')throw Error('系统回收站不可用');
  if(!Array.isArray(ids))throw Error('请选择工程回收站中的项目');
  const keys=new Set(ids.map(binKey)), failed=[];
  let moved=0;
  for(const key of keys){
    let name;
    try{
      const entry=await binItem(root,key);
      if(!entry)continue;
      name=leaf(entry.relative);
      if(entry.file!==entry.named){
        await fs.mkdir(path.dirname(entry.named),{recursive:true});
        if(await optional(entry.named))throw Error('回收站内已有同名文件');
        await fs.rename(entry.file,entry.named);
      }
      // Keep the original location record so a system Put Back reappears in this project's bin.
      await trashItem(entry.named);
      moved++;
    }catch(error){failed.push({id:trashId(key),name,message:error.message});}
  }
  return {moved,failed};
}
async function readText(file){
  if(typeOf(file)!=='text')throw Error('请选择文本文件');
  const before=stamp(await fs.stat(file,{bigint:true})),text=new TextDecoder('utf-8',{fatal:true}).decode(await readBounded(file,4*1024*1024));
  if(stamp(await fs.stat(file,{bigint:true}))!==before)throw Error('读取时文件已变化');
  return {text,stamp:before};
}
async function operate(root,action,payload) {
  if(action==='restore')return restore(root,payload.id);
  const parent=fromId(payload.parentId??'root'), dest=await resolveFile(root,parent);
  if(!(await fs.stat(dest)).isDirectory())throw Error('目标不是文件夹');
  if(action==='mkdir'||action==='newText'){
    let name=validName(payload.name);if(action==='newText'&&!path.extname(name))name+='.txt';
    const rel=await available(root,parent,name,{exact:true}),file=await resolveFile(root,rel);
    if(action==='mkdir')await fs.mkdir(file);
    else{if(typeof payload.text!=='string'||Buffer.byteLength(payload.text)>4*1024*1024)throw Error('文本须在 4 MiB 以内');await fs.writeFile(file,payload.text,{flag:'wx'});}
    return diskId(rel);
  }
  const rel=fromId(payload.id);if(!rel)throw Error('不能操作项目根目录');
  const file=await resolveFile(root,rel);
  if(action==='trash')return recycle(root,rel);
  if(action==='editText'){
    if(typeOf(rel)!=='text'||typeof payload.text!=='string'||Buffer.byteLength(payload.text)>4*1024*1024 || !payload.stamp)throw Error('请选择可编辑的文本文件');
    await publish(file,temp=>fs.writeFile(temp,payload.text,{flag:'wx'}),payload.stamp);return diskId(rel);
  }
  if(!['copy','move','rename'].includes(action))throw Error('未知文件操作');
  const targetDir=action==='rename'?parentOf(rel):parent;
  if(targetDir&&within(targetDir,rel))throw Error('不能将文件夹放到自身或其子目录');
  let name=action==='rename'?validName(payload.name):leaf(rel);
  const workExt=workExtensions[typeOf(rel)] && path.extname(rel).toLowerCase();
  if(action==='rename'&&workExt&&!(await fs.stat(file)).isDirectory()){
    if(!path.extname(name))name+=workExt;
    if(!name.toLowerCase().endsWith(workExt))throw Error('此作品的文件扩展名应为 '+workExt);
  }
  if(action!=='copy'&&join(targetDir,name)===rel)return diskId(rel);
  if(action==='rename'&&leaf(rel).toLowerCase()===name.toLowerCase()){
    const next=join(targetDir,name),target=await resolveFile(root,next),existing=await optional(target),source=await fs.stat(file,{bigint:true});
    if(!existing||identity(existing)&&identity(existing)===identity(source)){await fs.rename(file,target);return diskId(next);}
  }
  const next=await available(root,targetDir,name,{exact:action!=='copy'}),target=await resolveFile(root,next);
  if(action==='copy'){
    if((await fs.stat(file)).isDirectory()){
      const staging=await fs.mkdtemp(path.join(path.dirname(target),tempPrefix));
      try{
        const copy=path.join(staging,'item');
        await fs.cp(file,copy,{recursive:true,force:false,errorOnExist:true,filter:async p=>!(await fs.lstat(p)).isSymbolicLink()&&!reserved(path.basename(p))});
        if(await optional(target))throw Error('目标位置已有同名项目');
        await fs.rename(copy,target);
      }finally{await fs.rm(staging,{recursive:true,force:true});}
    }else await publish(target,temp=>fs.copyFile(file,temp,fs.constants.COPYFILE_EXCL));
  }else await fs.rename(file,target);
  return diskId(next);
}
module.exports={privateName,workExtensions,typeOf,safeLabel,validName,join,parentOf,leaf,within,diskId,fromId,resolveFile,privateFile,optional,identity,stamp,available,publish,readBounded,readText,scan,trashEntries,recycle,emptyTrash,operate};
