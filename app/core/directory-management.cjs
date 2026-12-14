const pages = require('./pages.cjs');
const ppt = require('./presentations.cjs');
const collections = { model3d: 'models3d', prompt: 'modules', recipe: 'recipes', ppt: 'presentations', word: 'wordDocuments', excel: 'workbooks' };
const maxTextBytes = 4*1024*1024;
const uid = () => globalThis.crypto.randomUUID();
const fail = message => { throw new Error(message); };

function validateDirectory(state) {
  if (state === undefined) return;
  if (!state || !Array.isArray(state.folders) || !state.files || typeof state.files !== 'object' || Array.isArray(state.files)) fail('工程目录格式无效');
  const parents = new Map();
  for (const folder of state.folders) {
    if (!folder || typeof folder.id !== 'string' || !/^folder:[a-zA-Z0-9-]+$/.test(folder.id) || parents.has(folder.id)) fail('文件夹标识无效');
    cleanName(folder.name);
    parents.set(folder.id, folder.parentId);
  }
  const allowed = new Set(['root','trash', ...['canvas','layers','ppt','model3d','word','excel','image','video','audio','text','model','prompt','recipe'].map(k=>'cat:'+k)]);
  const validParent = id => allowed.has(id) || parents.has(id);
  for (const parent of parents.values()) if (!validParent(parent)) fail('文件夹位置无效');
  for (const [id, data] of Object.entries(state.files)) {
    if (!/^(canvas|layers|ppt|model3d|word|excel|image|video|audio|text|model|prompt|recipe):.+$/.test(id) || !data || !validParent(data.parentId)) fail('文件位置无效');
  }
  const checked = new Set();
  for (const id of parents.keys()) {
    const path = new Set();
    for (let p=id; parents.has(p) && !checked.has(p); p=parents.get(p)) {
      if (path.has(p)) fail('文件夹不能包含自身');
      path.add(p);
    }
    for (const p of path) checked.add(p);
  }
}
function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 80 || /[\\/\x00-\x1f]/.test(name) || name === '.' || name === '..') fail('名称需为 1–80 个字符，且不能包含路径分隔符或控制字符');
  return name;
}

function entriesOf(groups, state = {}, times = {}) {
  const entries=[];
  for (const group of groups) {
    const folderId = 'cat:'+group.id;
    entries.push({id:folderId, parentId:'root', name:group.label, icon:group.icon, type:'folder', system:true});
    for (const item of group.items) {
      const place = state.files?.[item.id], time = times[item.id];
      const updates = [item.updatedAt, time?.updatedAt, place?.updatedAt, item.createdAt].map(value => value ? new Date(value).getTime() : NaN).filter(Number.isFinite);
      const updatedAt = updates.length ? new Date(Math.max(...updates)).toISOString() : undefined;
      entries.push({...item, createdAt:item.createdAt || time?.createdAt, updatedAt, parentId:place?.parentId || folderId, trashed:place?.parentId==='trash'});
    }
  }
  for (const folder of state.folders || []) entries.push({...folder,type:'folder',trashed:folder.parentId==='trash'});
  // Automatic categories have no independent creation date. Their activity comes from their members.
  const categories = new Map(entries.filter(e=>e.system).map(e=>[e.id,e]));
  for (const entry of entries) {
    const category = categories.get(entry.parentId);
    if (category && entry.updatedAt && (!category.updatedAt || Date.parse(entry.updatedAt)>Date.parse(category.updatedAt))) category.updatedAt=entry.updatedAt;
  }
  return entries;
}

function manageDirectory(document, entries, action, input) {
  const byId = new Map(entries.map(e => [e.id,e]));
  const children = new Map();
  for (const e of entries) {
    if (!children.has(e.parentId)) children.set(e.parentId,[]);
    children.get(e.parentId).push(e);
  }
  const state = document.directory || {folders:[],files:{}};
  const folders = new Map(state.folders.map(f=>[f.id,f])), files = {...state.files};
  const now = new Date().toISOString();
  const batch = action==='batch';
  if (batch && (!['copy','move','trash','restore'].includes(input.action) || !Array.isArray(input.ids) || !input.ids.length)) fail('请选择要批量操作的项目');
  if (batch) action=input.action;
  const selected=new Set(batch ? input.ids : [input.id]);
  const targets=[...selected].filter(id=>{
    if (!batch) return true;
    if (!byId.has(id) || byId.get(id).system) fail('选择中含有无法管理的项目');
    for(let p=byId.get(id).parentId;p;p=byId.get(p)?.parentId) if(selected.has(p))return false;
    return true;
  });
  const nameCounts=new Map();
  const increment=(counts,name)=>counts.set(name,(counts.get(name)||0)+1);
  const addChild=(parentId, entry)=>{
    if(nameCounts.has(parentId))increment(nameCounts.get(parentId),entry.name.toLocaleLowerCase());
    if(!children.has(parentId))children.set(parentId,[]);
    children.get(parentId).push(entry);
  };
  const within = (id, ancestor) => {
    for (let p=id; p; p=byId.get(p)?.parentId) if (p===ancestor) return true;
    return false;
  };
  function destination(parentId) {
    if (parentId !== 'root' && (byId.get(parentId)?.type !== 'folder' || within(parentId,'trash'))) fail('请选择可用文件夹');
  }
  function nameIn(parentId, name, except, allowSuffix=false, keepExtension=false) {
    if (!nameCounts.has(parentId)) {
      const counts=new Map();
      for (const child of children.get(parentId)||[]) increment(counts,child.name.toLocaleLowerCase());
      nameCounts.set(parentId,counts);
    }
    const taken=nameCounts.get(parentId), key=name.toLocaleLowerCase(), original=byId.get(except);
    if (!taken.has(key) || taken.get(key)===1 && original?.parentId===parentId && original.name.toLocaleLowerCase()===key) return name;
    if (!allowSuffix) fail('此位置已有同名项目');
    const ext=keepExtension ? name.match(/\.[a-z][a-z0-9]{0,9}$/i)?.[0] || '' : '';
    const stem=ext ? name.slice(0,-ext.length) : name;
    for(let i=1;;i++) {
      const suffix = i===1?' 副本':' 副本 '+i;
      const next=stem.slice(0,80-suffix.length-ext.length)+suffix+ext;
      if (!taken.has(next.toLocaleLowerCase())) return next;
    }
  }
  function update(entry, fields) {
    if (entry.type==='folder') folders.set(entry.id,{...folders.get(entry.id),...fields,updatedAt:now});
    else files[entry.id]={...files[entry.id],parentId:entry.parentId,...fields,updatedAt:now};
  }
  function touch(id) {
    if (folders.has(id)) folders.set(id,{...folders.get(id),updatedAt:now});
  }
  function rename(entry,name) {
    if (entry.type==='folder') return update(entry,{name});
    if (pages.kinds.includes(entry.type)) document=pages.rename(document,entry.type,entry.entityId,name);
    else {
      const key=collections[entry.type] || 'assets';
      document={...document,[key]:document[key].map(obj=>obj.id===entry.entityId?{...obj,name}:obj)};
    }
    update(entry,{});
  }
  function makeFolder(parentId,name) {
    const id='folder:'+uid();
    folders.set(id,{id,parentId,name,createdAt:now,updatedAt:now});
    addChild(parentId,{id,name});
    return id;
  }
  function copyFile(entry,parentId,name) {
    let entityId;
    if (pages.kinds.includes(entry.type)) {
      const active=pages.group(document,entry.type).activeId;
      const result=pages.duplicate(document,entry.type,entry.entityId);
      entityId=result.id;
      document=pages.activate(pages.rename(result.document,entry.type,entityId,name),entry.type,active);
    } else {
      const key=collections[entry.type] || 'assets';
      const original=document[key].find(obj=>obj.id===entry.entityId);
      if (entry.type==='ppt' && document.presentations.length>=100) fail('每个工程最多可保存 100 份演示文稿');
      if (['model3d','word','excel'].includes(entry.type) && document[key].length >= 100) fail('同类文档最多可保存 100 份');
      const copy=entry.type==='ppt'?ppt.duplicate(original):{...original,id:uid()};
      entityId=copy.id;
      document={...document,[key]:[...document[key],{...copy,name,...(entry.type==='prompt'?{global:false}:{}),createdAt:now,updatedAt:now}]};
    }
    const id=entry.type+':'+entityId;
    files[id]={parentId,updatedAt:now};
    addChild(parentId,{id,name});
    return id;
  }
  let resultId;
  for (const targetId of targets) {
    const target=byId.get(targetId);
    let id=target?.id;
    if (action==='newText' || action==='import') {
      destination(input.parentId);
      let incoming=input.assets;
      if (action==='newText') {
        const name=nameIn(input.parentId,cleanName(input.name));
        if(typeof input.text!=='string') fail('请输入文本内容');
        const bytes=new TextEncoder().encode(input.text).length;
        if(bytes>maxTextBytes) fail('文本文件须在 4 MiB 以内');
        incoming=[{id:uid(),kind:'text',name,text:input.text,bytes,createdAt:now}];
      }
      if(!Array.isArray(incoming)||!incoming.length) fail('请选择要导入的文件');
      const additions=[];

      for (const asset of incoming) {
        const name=nameIn(input.parentId,asset.name,undefined,true,true);
        const fileId=(asset.kind||'image')+':'+asset.id;
        if(!id)id=fileId;
        if (asset.kind === 'word' || asset.kind === 'excel') {
          const {kind,...office} = asset, key = collections[kind];
          const list = document[key] || [];
          if (list.length >= 100) fail('同类文档最多可保存 100 份');
          document = {...document,[key]:[...list,{...office,name}]};
        } else additions.push({...asset,name});
        files[fileId]={parentId:input.parentId,updatedAt:now};
        addChild(input.parentId,{id:fileId,name});
      }
      document={...document,assets:[...document.assets,...additions]};
      touch(input.parentId);
    } else if (action==='mkdir') {
      destination(input.parentId);
      id=makeFolder(input.parentId,nameIn(input.parentId,cleanName(input.name)));
      touch(input.parentId);
    } else {
      if (!target || target.system) fail('请选择可管理的文件或文件夹');
      if (action!=='restore' && within(target.id,'trash')) fail('请先还原此项目');
      switch(action) {
        case 'editText': {
          if(target.type!=='text' || typeof input.text!=='string') fail('请选择可编辑的文本文件');
          const bytes=new TextEncoder().encode(input.text).length;
          if(bytes>maxTextBytes)fail('文本文件须在 4 MiB 以内');
          document={...document,assets:document.assets.map(a=>a.id===target.entityId?{...a,text:input.text,bytes,updatedAt:now}:a)};
          update(target,{});break;
        }
        case 'rename':
          rename(target,nameIn(target.parentId,cleanName(input.name),id));
          touch(target.parentId); break;
        case 'move':
        case 'copy': {
          destination(input.parentId);
          if (within(input.parentId,id)) fail('不能将文件夹放入自身或其子文件夹');
          const copying=action==='copy';
          const name=nameIn(input.parentId,target.name,copying?null:id,copying,target.type!=='folder');
          if (!copying) { update(target,{parentId:input.parentId}); touch(target.parentId); if(target.parentId!==input.parentId)addChild(input.parentId,{id,name}); }
          else {
            const queue=[{entry:target,parentId:input.parentId,name}];
            for (let n=0;n<queue.length;n++) {
              const job=queue[n], folder=job.entry.type==='folder';
              const newId=folder?makeFolder(job.parentId,job.name):copyFile(job.entry,job.parentId,job.name);
              if (!n) id=newId;
              if (folder) for (const child of children.get(job.entry.id)||[]) queue.push({entry:child,parentId:newId,name:child.name});
            }
          }
          touch(input.parentId); break;
        }
        case 'trash':
          update(target,{parentId:'trash',previousParentId:target.parentId}); touch(target.parentId); break;
        case 'restore': {
          if (target.parentId!=='trash') fail('请在回收站中选择要还原的项目');
          const old=(folders.get(id)||files[id]).previousParentId;
          const parentId=old && (old==='root'||byId.get(old)?.type==='folder'&&(!within(old,'trash')||batch&&selected.has(old)))?old:'root';
          const name=nameIn(parentId,target.name,undefined,true,target.type!=='folder');
          if(name!==target.name) rename(target,name);
          update(target,{parentId,previousParentId:undefined});addChild(parentId,{id,name});touch(parentId); break;
        }
        default: fail('未知目录操作');
      }
    }
    resultId ??= id;
  }
  document={...document,directory:{folders:[...folders.values()],files}};
  validateDirectory(document.directory);
  return {id:resultId,document};
}
module.exports={validateDirectory,entriesOf,manageDirectory};
