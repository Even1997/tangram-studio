const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {ProjectStore}=require('../core/storage.cjs'),{createOffice}=require('../core/office.cjs');
const {importOffice,exportOffice}=require('../core/office-files.cjs'),ppt=require('../core/presentations.cjs');
const disk=require('../core/disk-directory.cjs'), {projectFileResponse}=require('../core/disk-directory-desktop.cjs');
async function fixture(t){
  const temp=await fs.realpath(os.tmpdir()),base=await fs.mkdtemp(path.join(temp,'tugou-disk-folder-'));
  t.after(async()=>{if(path.dirname(base)===temp)await fs.rm(base,{recursive:true,force:true});});
  const root=path.join(base,'现场资料'),store=new ProjectStore(path.join(base,'profile','workspace'));
  await fs.mkdir(root);await store.init();const rec=await store.create('项目');
  return {base,root,store,rec,folders:store.folders};
}
const writeText=(doc,text)=>({...doc,body:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]}});
test('publish on exFAT keeps the verified file and never overwrites an existing name',async t=>{
  const {root}=await fixture(t),target=path.join(root,'视频.mp4');
  t.mock.method(fs,'link',async()=>{throw Object.assign(Error('hard links unavailable'),{code:'EISDIR'});});
  await disk.publish(target,temp=>fs.writeFile(temp,'original'));
  await assert.rejects(disk.publish(target,temp=>fs.writeFile(temp,'replacement')),{code:'EEXIST'});
  assert.equal(await fs.readFile(target,'utf8'),'original');
  assert.deepEqual(await fs.readdir(root),['视频.mp4']);
});
test('self writes leave editors available while external work edits request a refresh',async t=>{
  const {root,store,rec,folders}=await fixture(t);
  await folders.bind(rec.id,root,rec.revision);
  const result=await folders.manage(rec.id,'createFile',{parentId:'root',type:'word',name:'会议纪要'});
  const file=await folders.file(rec.id,result.id);
  assert.equal(await folders.needsRefresh(rec.id),false);
  await fs.rename(file,path.join(path.dirname(file),'修改名称.docx'));
  assert.equal(await folders.needsRefresh(rec.id),true);
  await folders.refresh(rec.id);
  assert.equal(await folders.needsRefresh(rec.id),false);
  assert.equal((await store.readSnapshot(rec.id)).record.document.wordDocuments[0].name,'修改名称');
});
test('autosave and initial folder binding keep rendered images in the project resource store',async t=>{
  const {root,rec,store,folders}=await fixture(t);
  const bytes=await fs.readFile(path.join(__dirname,'../assets/brand/logo.png'));
  const resource=require('../core/storage.cjs').hash(bytes)+'.png';
  await fs.writeFile(path.join(store.root,'resources',resource),bytes);
  const assets=[
    {id:'output',name:'画布结果',generation:{taskId:'task',nodeId:'node'}},
    {id:'layer',name:'图层快照',layerSnapshot:{layerId:'one'}},
    {id:'merge',name:'合并图层'},
    {id:'retouch',name:'修图结果',toolResult:{tool:'retouch'}},
  ].map(asset=>({...asset,resource,kind:'image'}));
  const saved=await store.save(rec.id,{...rec.document,assets},rec.revision);
  await folders.bind(rec.id,root,saved.revision);
  assert.deepEqual((await folders.list(rec.id)).entries.filter(e=>e.type==='image'),[]);
  await store.save(rec.id,{...saved.document,assets:[...assets,{...assets[0],id:'new',name:'第二张'}]},saved.revision);
  const reopened=await store.readEditor(rec.id);
  assert.equal(reopened.document.assets.length,5);
  assert.deepEqual(await fs.readFile(path.join(store.root,'resources',resource)),bytes);
  assert.deepEqual((await folders.list(rec.id)).entries.filter(e=>e.type==='image'),[]);
});
test('removing a library image releases the link and preserves the directory original',async t=>{
  const {root,rec,store,folders}=await fixture(t);
  await folders.bind(rec.id,root,rec.revision);
  const bytes=await fs.readFile(path.join(__dirname,'../assets/brand/logo.png'));
  const file=path.join(root,'原图.png');
  await fs.writeFile(file,bytes);
  const selected=await folders.refresh(rec.id,'原图.png');
  const opened=await store.readEditor(rec.id);
  assert.ok(opened.document.assets.some(a=>a.id===selected.item.entityId));
  await store.save(rec.id,{...opened.document,assets:[]},opened.revision);
  assert.deepEqual(await fs.readFile(file),bytes);
  const row=(await folders.list(rec.id)).entries.find(e=>e.relative==='原图.png');
  assert.ok(row && !row.entityId && !row.trashed);
  assert.deepEqual((await store.readEditor(rec.id)).document.assets,[]);
});
test('new works use real category folders and respect explicit subfolders',async t=>{
  const {root,store,rec,folders}=await fixture(t);
  await folders.bind(rec.id,root,rec.revision);
  const create=(type,name,parentId='root')=>folders.manage(rec.id,'createFile',{type,name,parentId,text:'正文'});
  assert.deepEqual((await folders.list(rec.id)).entries,[]);
  const kinds=require('../core/work-categories.cjs').workCategories;
  for(const [type,category] of Object.entries(kinds)){
    const ext=disk.workExtensions[type]||'.txt',relative=category+'/首稿'+ext;
    const result=await create(type,'首稿');
    assert.equal(result.id,disk.diskId(relative));
    if(type!=='text')assert.equal(result.item.type,type);
    await assert.rejects(create(type,'首稿'),/同名/);
    assert.ok((await fs.stat(path.join(root,relative))).size>0);
  }
  await fs.mkdir(path.join(root,'Word','子目录'));
  await assert.rejects(create('excel','预算','disk:Word/子目录'),/分类/);
  assert.equal((await create('word','二稿','disk:Word/子目录')).id,'disk:Word/子目录/二稿.docx');
  await fs.mkdir(path.join(root,'客户'));
  assert.equal((await create('ppt','汇报','disk:客户')).id,'disk:客户/汇报.tangram-ppt');
  const doc=await store.readEditor(rec.id),book=createOffice('excel','全局新建');
  await store.save(rec.id,{...doc.document,workbooks:[...doc.document.workbooks,book]},doc.revision);
  assert.ok((await folders.list(rec.id)).entries.some(e=>e.relative==='Excel/全局新建.xlsx'&&e.entityId===book.id));
});
test('automatic folders isolate names, backfill on open, and keep explicit bindings',async t=>{
  const {base,root,store:old,rec}=await fixture(t);
  const store=new ProjectStore(old.root,[base]),parent=path.join(base,'七巧项目');
  const word=writeText(createOffice('word','设计说明'),'旧工程内容');
  await old.save(rec.id,{...rec.document,wordDocuments:[word]},rec.revision);
  await fs.mkdir(path.join(parent,'项目'),{recursive:true});
  await store.list();
  assert.equal(await store.folders.state(rec.id),null);
  const opened=await Promise.all([store.readEditor(rec.id),store.readEditor(rec.id)]);
  const expected=path.join(parent,'项目 (2)');
  assert.ok(opened.every(record=>record.diskFolder===expected));
  assert.equal((await importOffice('word',path.join(expected,'Word','设计说明.docx'))).body.content[0].content[0].text,'旧工程内容');
  const newProject=await store.create('项目');
  assert.equal(newProject.diskFolder,path.join(parent,'项目 (3)'));
  assert.deepEqual(await fs.readdir(path.join(parent,'项目')),[]);
  await store.folders.bind(newProject.id,root,newProject.revision);
  assert.equal((await new ProjectStore(old.root,[base]).readEditor(newProject.id)).diskFolder,root);
  await fs.rename(root,root+' moved');
  const missing=await store.readEditor(newProject.id);
  assert.equal(missing.diskFolder,root);assert.ok(missing.diskNotice);
  const blocked=path.join(base,'blocked');await fs.mkdir(blocked);await fs.writeFile(path.join(blocked,'七巧项目'),'保留');
  assert.equal((await new ProjectStore(old.root,[blocked,base]).create('后备目录')).diskFolder,path.join(parent,'后备目录'));
});
test('desktop project roots stay outside the installed executable and app bundle',()=>{
  const {defaultProjectParents:parents}=require('../core/desktop-platform.cjs');
  assert.deepEqual(parents({packaged:true,platform:'win32',executable:'F:/Tangram Studio/Tangram Studio.exe',documents:'D:/Docs'}),['F:\\','D:/Docs']);
  assert.deepEqual(parents({packaged:false,platform:'win32',source:'F:/Tangram-Studio/app',documents:'D:/Docs'}),['F:\\','D:/Docs']);
  assert.deepEqual(parents({packaged:true,platform:'darwin',executable:'/Applications/Tangram Studio.app/Contents/MacOS/Tangram Studio',documents:'/Users/me/Documents'}),['/Users/me/Documents']);
});
const value=doc=>doc.body.content[0].content[0].text;
test('opening a legacy project files loose works once, keeps conflicts, and resumes an interrupted move',async t=>{
  const {base,store,rec}=await fixture(t);
  const root=path.join(base,'七巧项目','旧工程'),sub=path.join(root,'客户');
  await fs.mkdir(sub,{recursive:true});await fs.mkdir(path.join(root,'Word'));
  const word=writeText(createOffice('word','手记'),'原稿');
  const saved=await store.save(rec.id,{...rec.document,wordDocuments:[word]},rec.revision);
  await store.folders.bind(rec.id,root,saved.revision);
  await fs.writeFile(path.join(root,'Word','手记.docx'),'同名原件');
  await fs.writeFile(path.join(root,'清单.txt'),'目录创建');
  await fs.writeFile(path.join(sub,'附件.txt'),'保持位置');
  const legacy=new ProjectStore(store.root,[base]),checkpoint=legacy.folders.checkpoint.bind(legacy.folders);
  legacy.folders.checkpoint=async(id,state)=>{
    if(!state.layoutMove&&await disk.optional(path.join(root,'Word','手记 (2).docx')))throw Error('模拟迁移落盘后中断');
    await checkpoint(id,state);
  };
  assert.match((await legacy.readEditor(rec.id)).diskNotice,/中断/);
  const restart=new ProjectStore(store.root,[base]),opened=await restart.readEditor(rec.id);
  assert.equal(opened.diskNotice,undefined);assert.equal(opened.document.wordDocuments[0].id,word.id);
  assert.equal(await fs.readFile(path.join(root,'Word','手记.docx'),'utf8'),'同名原件');
  assert.equal(await fs.readFile(path.join(sub,'附件.txt'),'utf8'),'保持位置');
  assert.equal(await fs.readFile(path.join(root,'文本','清单.txt'),'utf8'),'目录创建');
  assert.equal(await disk.optional(path.join(root,'手记.docx')),null);
  const linked=(await restart.folders.list(rec.id)).entries.filter(e=>e.entityId===word.id);
  assert.deepEqual(linked.map(e=>e.relative),['Word/手记 (2).docx']);
  await restart.save(rec.id,{...opened.document,wordDocuments:[writeText(word,'更新')]},opened.revision);
  assert.equal(value(await importOffice('word',path.join(root,linked[0].relative))),'更新');
  await fs.rename(path.join(root,'文本','清单.txt'),path.join(root,'清单.txt'));
  await restart.readEditor(rec.id);assert.equal(await fs.readFile(path.join(root,'清单.txt'),'utf8'),'目录创建');
});
test('existing works become distinct real files alongside an existing folder, with bidirectional editor saves after restart',async t=>{
  const {root,store,rec,folders}=await fixture(t);
  await fs.mkdir(path.join(root,'拍摄现场'));await fs.writeFile(path.join(root,'拍摄现场','清单.txt'),'磁盘原件');
  const word=writeText(createOffice('word','手记'),'初稿'),book=createOffice('excel','预算'),deck=ppt.create('演示');
  book.sheets[0].cells.A1={v:6};deck.slides[0].notes='原讲稿';
  const oldFolder={id:'folder:custom',name:'我的分组',parentId:'root'};
  const canvasData={version:1,nodes:[],edges:[],viewport:{x:10,y:0,zoom:1}};
  const saved=await store.save(rec.id,{...rec.document,width:1120,tugouCanvas:canvasData,wordDocuments:[word],workbooks:[book],presentations:[deck],directory:{folders:[oldFolder],files:{['word:'+word.id]:{parentId:oldFolder.id}}}},rec.revision);
  await folders.bind(rec.id,root,saved.revision);
  const tree=(await folders.list(rec.id)).entries;
  for(const name of ['拍摄现场/清单.txt','我的分组/手记.docx','预算.xlsx','演示.tangram-ppt','画布 1.tangram-canvas','图层页 1.tangram-layers'])assert.ok(tree.some(e=>e.relative===name),name);
  assert.ok(!tree.some(e=>e.system||e.name==='.tugou-project'));
  const wordFile=path.join(root,'我的分组','手记.docx'),excelFile=path.join(root,'预算.xlsx'),pptFile=path.join(root,'演示.tangram-ppt');
  assert.equal(value(await importOffice('word',wordFile)),'初稿');
  const next=await store.save(rec.id,{...saved.document,wordDocuments:[writeText(word,'土狗修改')]},saved.revision);
  assert.equal(value(await importOffice('word',wordFile)),'土狗修改');
  await fs.rename(path.join(root,'我的分组'),path.join(root,'改名的分组'));
  const moved=path.join(root,'改名的分组','手记.docx');await fs.writeFile(moved,await exportOffice('word',writeText(word,'外部修改')));
  const excel=await importOffice('excel',excelFile);excel.sheets[0].cells.A1={v:88};await fs.writeFile(excelFile,await exportOffice('excel',excel));
  const p=JSON.parse(await fs.readFile(pptFile));p.content.slides[0].notes='外部讲稿';await fs.writeFile(pptFile,JSON.stringify(p));
  const layersFile=path.join(root,'图层页 1.tangram-layers'),layer=JSON.parse(await fs.readFile(layersFile));layer.content.width=1640;await fs.writeFile(layersFile,JSON.stringify(layer));
  const canvasFile=path.join(root,'画布 1.tangram-canvas'),canvas=JSON.parse(await fs.readFile(canvasFile));canvas.content.tugouCanvas.viewport.zoom=1.4;await fs.writeFile(canvasFile,JSON.stringify(canvas));
  const restored=await new ProjectStore(store.root).readEditor(rec.id);
  assert.equal(restored.diskNotice,undefined);assert.ok(restored.revision>next.revision);
  assert.equal(restored.document.wordDocuments[0].id,word.id);assert.equal(value(restored.document.wordDocuments[0]),'外部修改');
  assert.equal(restored.document.workbooks[0].sheets[0].cells.A1.v,88);assert.equal(restored.document.presentations[0].slides[0].notes,'外部讲稿');
  assert.equal(restored.document.width,1640);assert.equal(restored.document.tugouCanvas.viewport.zoom,1.4);
});
test('native presentation preserves pending content, notes and image references, and exports an editable PowerPoint',async t=>{
  const {base,root,store,rec,folders}=await fixture(t),content=require('../core/presentation-content.cjs');
  const bytes=await require('sharp')({create:{width:24,height:24,channels:4,background:'#156abc'}}).png().toBuffer();
  const resource=require('../core/storage.cjs').hash(bytes)+'.png',asset={id:'photo',name:'现场照片',kind:'image',importedImage:true,resource};
  await fs.writeFile(path.join(store.root,'resources',resource),bytes);
  const deck=ppt.create('汇报'),slide=content.setContent(deck.slides[0],{text:'下一版的大纲草稿'});
  slide.notes='现场讲解';slide.elements.push(ppt.element('image',{assetId:asset.id}));deck.slides[0]=slide;
  const saved=await store.save(rec.id,{...rec.document,presentations:[deck],assets:[asset]},rec.revision);
  await folders.bind(rec.id,root,saved.revision);
  const workFile=path.join(root,'汇报.tangram-ppt'),native=JSON.parse(await fs.readFile(workFile,'utf8'));
  assert.deepEqual(native.content,deck);assert.deepEqual(await fs.readFile(path.join(root,'现场照片.png')),bytes);
  native.content.slides[0].notes='磁盘修订的讲稿';await fs.writeFile(workFile,JSON.stringify(native));
  const reopened=await new ProjectStore(store.root).readEditor(rec.id),work=reopened.document.presentations[0];
  assert.deepEqual(work,native.content);assert.equal(content.contentText(work.slides[0]),'下一版的大纲草稿');
  const output=path.join(base,'交付.pptx');
  await fs.writeFile(output,await require('../core/presentation-export.cjs').exportPresentation(work,reopened.document.assets,store.root));
  const zip=await require('jszip').loadAsync(await fs.readFile(output)),xml=await zip.file('ppt/slides/slide1.xml').async('string');
  assert.match(xml,/<p:pic>/);assert.match(xml,/演示文稿标题/);
  assert.match(await zip.file('ppt/notesSlides/notesSlide1.xml').async('string'),/磁盘修订的讲稿/);
});
test('conflicting edits keep both real files and external deletion is respected',async t=>{
  const {root,store,rec,folders}=await fixture(t),word=writeText(createOffice('word','手记'),'原文');
  const saved=await store.save(rec.id,{...rec.document,wordDocuments:[word]},rec.revision);
  await folders.bind(rec.id,root,saved.revision);const file=path.join(root,'手记.docx');
  await fs.writeFile(file,await exportOffice('word',writeText(word,'外部版本')));
  const result=await store.save(rec.id,{...saved.document,wordDocuments:[writeText(word,'本地版本')]},saved.revision);
  assert.match(result.diskNotice,/本地副本/);assert.equal(value(await importOffice('word',file)),'外部版本');
  const copy=path.join(root,'手记（本地副本）.docx');assert.equal(value(await importOffice('word',copy)),'本地版本');
  const external=await folders.refresh(rec.id,'手记.docx');assert.notEqual(external.item.entityId,word.id);
  await fs.unlink(copy);const opens=await store.readEditor(rec.id);assert.equal(opens.document.wordDocuments.length,1);
  assert.equal(value(opens.document.wordDocuments[0]),'外部版本');assert.ok(!(await fs.readdir(root)).includes('手记（本地副本）.docx'));
});
test('physical folder operations, recycling, missing parents, collision protection and bounded text edits',async t=>{
  const {root,rec,store,folders}=await fixture(t);
  await fs.writeFile(path.join(root,'画布 1.tangram-canvas'),'用户原件');
  const saved=await store.save(rec.id,{...rec.document,tugouCanvas:{version:1,nodes:[],edges:[],viewport:{x:5,y:0,zoom:1}}},rec.revision);
  await folders.bind(rec.id,root,saved.revision);assert.equal(await fs.readFile(path.join(root,'画布 1.tangram-canvas'),'utf8'),'用户原件');
  assert.ok((await fs.readdir(root)).includes('画布 1 (2).tangram-canvas'));
  const op=async(action,payload)=>(await folders.manage(rec.id,action,payload)).id;
  const folder=await op('mkdir',{parentId:'root',name:'目录'}),text=await op('newText',{parentId:folder,name:'笔记',text:'内容'});
  const stamp=(await folders.list(rec.id)).entries.find(e=>e.id===text).stamp;
  await op('editText',{id:text,text:'改过',stamp});await assert.rejects(op('editText',{id:text,text:'旧版',stamp}),/已被修改/);
  const copied=await op('copy',{id:folder,parentId:'root'}),moved=await op('move',{id:text,parentId:'root'});
  assert.equal(await fs.readFile(path.join(root,'目录 (2)','笔记.txt'),'utf8'),'改过');
  assert.equal(copied,'disk:目录 (2)');assert.equal(moved,'disk:笔记.txt');await op('rename',{id:moved,name:'新名称.txt'});
  const trashed=await op('trash',{id:'disk:新名称.txt'});assert.ok(!(await fs.readdir(root)).includes('新名称.txt'));
  await fs.writeFile(path.join(root,'新名称.txt'),'原位置被占用');
  assert.equal(await op('restore',{id:trashed}),'disk:新名称 (2).txt');
  const invalid=['disk:../别处','disk:.tugou-project/owner','disk:/绝对'];
  if(process.platform==='win32')invalid.push('disk:C:/坏','disk:CON');
  for(const id of invalid)await assert.rejects(folders.file(rec.id,id));
  await assert.rejects(op('move',{id:folder,parentId:folder}),/自身/);
});
test('clearing hands only confirmed items to the system, preserving names, subfolders and retry after failure',async t=>{
  const {base,root,rec,folders}=await fixture(t);
  await folders.bind(rec.id,root,rec.revision);
  const system=path.join(base,'system-bin');await fs.mkdir(system);
  const putInProject=async relative=>(await folders.manage(rec.id,'trash',{id:disk.diskId(relative)})).id;
  const names=['甲/info.json','乙/info.json','现场 文件夹/item','稍后.txt'];
  for(const name of names){
    const file=path.join(root,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,name);
  }
  const first=await putInProject(names[0]),second=await putInProject(names[1]),folder=await putInProject('现场 文件夹');
  const snapshot=[first,second,folder,first],later=await putInProject(names[3]);
  await fs.writeFile(path.join(root,names[0]),'原位新文件');
  const sent=[],destination=entry=>path.join(system,path.basename(path.dirname(path.dirname(entry))),path.basename(entry));
  const move=async file=>{
    const dest=destination(file);
    await fs.mkdir(path.dirname(dest),{recursive:true});await fs.rename(file,dest);sent.push({file,dest});
  };
  const empty=(ids,transfer)=>folders.manage(rec.id,'emptyTrash',{ids},transfer);
  await assert.rejects(empty([first,'disk:稍后.txt'],move),/回收站项目无效/);
  await assert.rejects(empty(snapshot),/系统回收站不可用/);
  assert.equal(sent.length,0);
  const result=await empty(snapshot,async file=>{
    if(file.includes(second.slice(4)))throw Error('volume refused');
    await move(file);
  });
  assert.equal(result.moved,2);
  assert.deepEqual(result.failed,[{id:second,name:'info.json',message:'volume refused'}]);
  assert.deepEqual(sent.map(e=>path.basename(e.file)),['info.json','现场 文件夹']);
  assert.equal(await fs.readFile(sent[0].dest,'utf8'),names[0]);
  assert.equal(await fs.readFile(path.join(sent[1].dest,'item'),'utf8'),names[2]);
  const reopened=new ProjectStore(folders.store.root).folders;
  const listed=async()=>(await reopened.list(rec.id)).entries.filter(e=>e.trashed).map(e=>e.id).sort();
  assert.deepEqual(await listed(),[second,later].sort());
  assert.deepEqual(await empty(snapshot,move),{moved:1,failed:[]});
  assert.deepEqual(await empty(snapshot,move),{moved:0,failed:[]});
  assert.deepEqual(await listed(),[later]);assert.equal(await fs.readFile(sent[2].dest,'utf8'),names[1]);
  await fs.rename(sent[0].dest,sent[0].file);
  await fs.writeFile(path.join(path.dirname(sent[0].file),'.DS_Store'),'view metadata');
  assert.deepEqual(await listed(),[first,later].sort());
  const restored=await reopened.manage(rec.id,'restore',{id:first});
  assert.equal(restored.id,'disk:甲/info (2).json');
  assert.equal(await fs.readFile(path.join(root,'甲/info (2).json'),'utf8'),names[0]);
  assert.equal(await fs.readFile(path.join(root,names[0]),'utf8'),'原位新文件');
  assert.deepEqual(await listed(),[later]);
  await empty([later],async()=>{throw Error('refused again');});
  await reopened.manage(rec.id,'restore',{id:later});
  assert.equal(await fs.readFile(path.join(root,names[3]),'utf8'),names[3]);
});
test('large external media lists by stat and previews a range past 10 GiB',async t=>{
  const {root,store,rec,folders}=await fixture(t);await folders.bind(rec.id,root,rec.revision);
  const size=10*1024**3+393, file=path.join(root,'素材.mp4');
  await fs.writeFile(file,'',{flag:'wx'});
  if(process.platform==='win32'){
    const sparse=require('node:child_process').spawnSync('fsutil',['sparse','setflag',file],{windowsHide:true});
    if(sparse.status!==0){t.skip('此卷未提供稀疏文件');return;}
  }
  const h=await fs.open(file,'r+');try{await h.truncate(size);await h.write(Buffer.from('TAIL'),0,4,size-4);}finally{await h.close();}
  const row=(await folders.list(rec.id)).entries.find(e=>e.name==='素材.mp4');assert.equal(row.bytes,size);
  const req=new Request(row.src,{headers:{Range:'bytes=-4'}}),result=await projectFileResponse(store,new URL(row.src),req);
  assert.equal(result.status,206);assert.equal(result.headers.get('Content-Range'),'bytes '+(size-4)+'-'+(size-1)+'/'+size);assert.equal(await result.text(),'TAIL');
  const bad=new URL('tugou-media://project-file/'+rec.id+'/%2e%2e%2fprivate.mp4');
  await assert.rejects(projectFileResponse(store,bad,new Request(bad)));
  const original=await fs.stat(file,{bigint:true});
  const {id}=await folders.manage(rec.id,'trash',{id:row.id});
  const receiver=path.join(path.dirname(root),'received-video.mp4');
  const handoff=await folders.manage(rec.id,'emptyTrash',{ids:[id]},named=>fs.rename(named,receiver));
  assert.deepEqual(handoff,{moved:1,failed:[]});
  const received=await fs.stat(receiver,{bigint:true});
  assert.equal(received.size,BigInt(size));assert.equal(disk.identity(received),disk.identity(original));
});
test('new works, copied native presentations and loose Word documents keep their own disk locations',async t=>{
  const {root,rec,store,folders}=await fixture(t);
  await folders.bind(rec.id,root,rec.revision);
  const deck=ppt.create('方案'),record=await store.save(rec.id,{...rec.document,presentations:[deck]},rec.revision);
  const location=path.join(root,'来稿');await fs.mkdir(location);
  const source=path.join(root,'PPT','方案.tangram-ppt'),copy=path.join(location,'方案副本.tugou-ppt');
  await fs.copyFile(source,copy);
  const selected=await folders.refresh(rec.id,'来稿/方案副本.tugou-ppt');
  const a=await store.readEditor(rec.id),duplicate=a.document.presentations.find(d=>d.id===selected.item.entityId);
  assert.ok(duplicate);assert.notEqual(duplicate.slides[0].id,deck.slides[0].id);
  const bytes=JSON.parse(await fs.readFile(copy));bytes.content.slides[0].notes='仅副本改动';await fs.writeFile(copy,JSON.stringify(bytes));
  const b=await store.readEditor(rec.id);
  assert.ok(b.revision>record.revision);assert.equal(b.document.presentations.find(d=>d.id===duplicate.id).slides[0].id,duplicate.slides[0].id);
  assert.equal(b.document.presentations.find(d=>d.id===duplicate.id).slides[0].notes,'仅副本改动');
  assert.notEqual(b.document.presentations.find(d=>d.id===deck.id).slides[0].notes,'仅副本改动');
  const file=path.join(location,'外部合同.docx'),word=writeText(createOffice('word','合同'),'外部初稿');
  await fs.writeFile(file,await exportOffice('word',word));const picked=await folders.refresh(rec.id,'来稿/外部合同.docx');
  const loaded=await store.readEditor(rec.id),item=loaded.document.wordDocuments[0];assert.equal(item.id,picked.item.entityId);
  await store.save(rec.id,{...loaded.document,wordDocuments:[writeText(item,'本地修订')]},loaded.revision);
  assert.equal(value(await importOffice('word',file)),'本地修订');assert.ok(!(await fs.readdir(root)).includes('外部合同.docx'));
  const pages=require('../core/pages.cjs');
  const canvas=path.join(location,'外部画布.tugou-canvas');
  await fs.writeFile(canvas,JSON.stringify({format:'tugou-work',version:1,type:'canvas',content:pages.content({},'canvas','canvas-main')}));
  const selectedCanvas=await folders.refresh(rec.id,'来稿/外部画布.tugou-canvas');
  const imported=await store.readEditor(rec.id);
  assert.deepEqual(pages.group(imported.document,'canvas').items.map(p=>p.id),[selectedCanvas.item.entityId]);
  await store.save(rec.id,{...imported.document,name:'项目改名'},imported.revision);
  assert.ok(!(await fs.readdir(root)).includes('画布 1.tangram-canvas'));
});
test('interrupted project commit resumes from the actual files without duplicating or reverting the work',async t=>{
  const {root,rec,store,folders}=await fixture(t);
  await folders.bind(rec.id,root,rec.revision);
  const word=writeText(createOffice('word','恢复测试'),'修改已落盘');
  store.writeRecord=async()=>{throw Error('模拟私有工程写入中断');};
  await assert.rejects(store.save(rec.id,{...rec.document,wordDocuments:[word]},rec.revision),/写入中断/);
  const restart=new ProjectStore(store.root),opened=await restart.readEditor(rec.id);
  assert.equal(opened.diskNotice,undefined);assert.equal(value(opened.document.wordDocuments[0]),'修改已落盘');
  assert.equal(opened.revision,rec.revision+1);
  assert.deepEqual((await folders.list(rec.id)).entries.filter(e=>e.type==='word').map(e=>e.relative),['Word/恢复测试.docx']);
  assert.equal((await restart.readEditor(rec.id)).revision,opened.revision);
});
test('legacy folders keep their hierarchy and recycled works can be restored without overwriting existing data',async t=>{
  const {root,rec,store,folders}=await fixture(t);
  const oldFolders=[
    {id:'folder:live',name:'资料',parentId:'root'},
    {id:'folder:discarded',name:'回收项目',parentId:'trash',previousParentId:'folder:live'},
    {id:'folder:nested',name:'子目录',parentId:'folder:discarded'}
  ];
  const first=writeText(createOffice('word','报告'),'文件夹中的第一份'),second=writeText(createOffice('word','报告'),'文件夹中的第二份');
  const other=writeText(createOffice('word','说明'),'单独回收的内容');
  const files={
    ['word:'+first.id]:{parentId:'folder:nested'},['word:'+second.id]:{parentId:'folder:nested'},
    ['word:'+other.id]:{parentId:'trash',previousParentId:'folder:live'}
  };
  await fs.writeFile(path.join(root,'资料'),'用户原件');
  const saved=await store.save(rec.id,{...rec.document,wordDocuments:[first,second,other],directory:{folders:oldFolders,files}},rec.revision);
  await folders.bind(rec.id,root,saved.revision);
  const before=await store.readEditor(rec.id),entries=(await folders.list(rec.id)).entries;
  assert.equal(before.document.wordDocuments.length,0);
  assert.deepEqual(entries.filter(row=>row.trashed).map(row=>row.name).sort(),['回收项目','说明.docx'].sort());
  assert.equal(await fs.readFile(path.join(root,'资料'),'utf8'),'用户原件');
  for(const row of entries.filter(row=>row.trashed))await folders.manage(rec.id,'restore',{id:row.id});
  const restoredRoot=path.join(root,'资料 (2)'),nested=path.join(restoredRoot,'回收项目','子目录');
  for(const [file,content] of [[path.join(nested,'报告.docx'),value(first)],[path.join(nested,'报告 (2).docx'),value(second)],[path.join(restoredRoot,'说明.docx'),value(other)]]){
    assert.equal(value(await importOffice('word',file)),content);
  }
  const restored=await store.readEditor(rec.id);
  assert.deepEqual(new Set(restored.document.wordDocuments.map(w=>w.id)),new Set([first.id,second.id,other.id]));
});
test('reconnecting a moved project folder preserves the editor links and does not make duplicate files',async t=>{
  const {base,root,rec,store,folders}=await fixture(t),word=writeText(createOffice('word','手记'),'搬移前');
  const saved=await store.save(rec.id,{...rec.document,wordDocuments:[word]},rec.revision);
  await folders.bind(rec.id,root,saved.revision);
  const moved=path.join(base,'移动后的真实目录');await fs.rename(root,moved);
  const offline=await store.readEditor(rec.id);assert.ok(offline.diskNotice);assert.equal(value(offline.document.wordDocuments[0]),'搬移前');
  await folders.bind(rec.id,moved,offline.revision);
  const opened=await store.readEditor(rec.id);assert.equal(opened.diskFolder,moved);assert.equal(opened.document.wordDocuments[0].id,word.id);
  await store.save(rec.id,{...opened.document,wordDocuments:[writeText(word,'搬移后')]},opened.revision);
  assert.equal(value(await importOffice('word',path.join(moved,'Word','手记.docx'))),'搬移后');
  assert.deepEqual((await folders.list(rec.id)).entries.filter(e=>e.type==='word').map(e=>e.relative),['Word/手记.docx']);
});
test('opening folders reuses their own project, preserves live copies and never populates them with the previous project',async t=>{
  const {base,root,store,rec,folders}=await fixture(t);
  const word=writeText(createOffice('word','现场手记'),'第一份');
  const saved=await store.save(rec.id,{...rec.document,wordDocuments:[word]},rec.revision);
  await folders.bind(rec.id,root,saved.revision);
  const incoming=path.join(base,'外部 项目');await fs.mkdir(incoming);await fs.writeFile(path.join(incoming,'清单.txt'),'只来自磁盘');
  const [id,again]=await Promise.all([folders.openDirectory(incoming),folders.openDirectory(incoming)]);
  assert.equal(id,again);assert.notEqual(id,rec.id);
  assert.equal((await store.readEditor(id)).document.name,'外部 项目');
  assert.deepEqual((await folders.list(id)).entries.map(e=>e.name),['清单.txt']);
  assert.deepEqual(await fs.readdir(incoming),['清单.txt']);
  await folders.manage(id,'mkdir',{parentId:'root',name:'新增'});
  assert.equal(await fs.readFile(path.join(incoming,'.tugou-project','owner'),'utf8'),id);
  assert.equal(await folders.openDirectory(incoming),id);
  assert.equal(await folders.openDirectory(root),rec.id);
  const copy=path.join(base,'复制的文件夹');await fs.cp(root,copy,{recursive:true});
  const copyId=await folders.openDirectory(copy);assert.notEqual(copyId,rec.id);
  assert.equal(await folders.openDirectory(copy),copyId);
  const adopted=await folders.refresh(copyId,'现场手记.docx'),copied=await store.readEditor(copyId);
  assert.equal(copied.document.wordDocuments[0].id,adopted.item.entityId);
  await store.save(copyId,{...copied.document,wordDocuments:[writeText(copied.document.wordDocuments[0],'只改副本')]},copied.revision);
  assert.equal(value(await importOffice('word',path.join(root,'现场手记.docx'))),'第一份');
  const moved=path.join(base,'搬移的原件');await fs.rename(root,moved);
  assert.equal(await folders.openDirectory(moved),rec.id);
  assert.equal((await store.readEditor(rec.id)).diskFolder,moved);
});
test('system file-manager actions open directories and reveal files, with platform-native chooser options',async t=>{
  const {base,root,rec,store,folders}=await fixture(t);
  await folders.bind(rec.id,root,rec.revision);
  const folder=path.join(root,'中文 子目录'),file=path.join(folder,'报价 & 照片.txt'),pkg=path.join(root,'示例.app');
  await fs.mkdir(folder);await fs.mkdir(pkg);await fs.writeFile(file,'文本');
  const {registerDiskDirectory}=require('../core/disk-directory-desktop.cjs');
  const {fileManagerLabel,folderName}=require('../core/file-manager.cjs');
  for(const platform of ['win32','darwin']){
    let invoke,options,failure='',calls=[];
    const picker={showOpenDialog:async(_,o)=>{options=o;return {canceled:true,filePaths:[]};}};
    registerDiskDirectory({projects:store,window:{once(){}},handle:(_,fn)=>{invoke=fn;},platform,dialog:picker,
      shell:{openPath:async p=>{calls.push(['open',p]);return failure;},showItemInFolder:p=>calls.push(['show',p])}});
    const command=id=>invoke('reveal',rec.id,{id});
    await command('root');await command('disk:中文 子目录');await command('disk:中文 子目录/报价 & 照片.txt');await command('disk:示例.app');
    assert.deepEqual(calls,[['open',root],['open',folder],['show',file],[platform==='darwin'?'show':'open',pkg]]);
    assert.equal(fileManagerLabel(platform,true),platform==='darwin'?'在 Finder 中打开':'在资源管理器中打开');
    assert.equal(fileManagerLabel(platform,false),platform==='darwin'?'在 Finder 中显示':'在资源管理器中显示');
    assert.equal(folderName(platform==='darwin'?'/Users/me/资料':'C:\\工作\\资料',platform),'资料');
    failure='system refused';await assert.rejects(command('disk:中文 子目录'),/无法打开文件夹/);
    const count=calls.length;
    for(const id of ['bin:invalid','disk:不存在','disk:../越界','disk:.tugou-project/owner'])await assert.rejects(command(id));
    assert.equal(calls.length,count);
    assert.equal(await invoke('openDirectory',null),null);assert.equal(options.buttonLabel,'打开');
    await invoke('bind',rec.id);assert.equal(options.buttonLabel,'关联文件夹');assert.equal(options.defaultPath,root);
    assert.deepEqual(options.properties,platform==='darwin'?['openDirectory','createDirectory']:['openDirectory']);
  }
  assert.equal((await store.list()).length,1);
  await assert.rejects(folders.openDirectory(base),/数据目录/);
  for(const name of ['CON','资料?','中文\\资料']){assert.throws(()=>disk.validName(name,'win32'));assert.equal(disk.validName(name,'darwin'),name);}
  for(const name of ['..','.','a/b','.tugou-project'])assert.throws(()=>disk.validName(name,'darwin'));
});
test('filesystem links cannot expose outside files or private project metadata',async t=>{
  const {base,root,rec,folders}=await fixture(t);
  const outside=path.join(base,'别处');await fs.mkdir(outside);await fs.writeFile(path.join(outside,'外部.txt'),'外部');
  await folders.bind(rec.id,root,rec.revision);await fs.symlink(outside,path.join(root,'连接'),process.platform==='win32'?'junction':'dir');
  assert.ok(!(await folders.list(rec.id)).entries.some(row=>row.name==='连接'||row.name==='外部.txt'));
  await assert.rejects(folders.file(rec.id,'disk:连接/外部.txt'),/链接/);
  await assert.rejects(folders.manage(rec.id,'newText',{parentId:'disk:连接',name:'写入.txt',text:'x'}),/链接/);
  await fs.writeFile(path.join(root,'我的文件.txt'),'仍可还原');
  const {id}=await folders.manage(rec.id,'trash',{id:'disk:我的文件.txt'});
  const slot=await disk.privateFile(root,'trash',id.slice(4));
  await fs.symlink(outside,path.join(slot,'files'),process.platform==='win32'?'junction':'dir');
  let calls=0;
  const handoff=await folders.manage(rec.id,'emptyTrash',{ids:[id]},()=>{calls++;});
  assert.equal(calls,0);assert.equal(handoff.moved,0);assert.match(handoff.failed[0].message,/链接/);
  assert.equal(await fs.readFile(path.join(slot,'item'),'utf8'),'仍可还原');
  assert.deepEqual(await fs.readdir(outside),['外部.txt']);
});
