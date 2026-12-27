const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
const {Client}=require('@modelcontextprotocol/sdk/client/index.js'),{StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js');
const desktopMain=path.resolve(process.env.TUGOU_TEST_APP||'desktop-main.cjs'),appRoot=path.dirname(desktopMain);
// Isolate the official CLI and consent dialog. Never access a developer account or submit a paid request.
const wan=require(path.join(appRoot,'core/happywan.cjs')),wanCalls=[];
wan.HappyWan=class extends wan.HappyWan{
  constructor(confirm){
    super(confirm,{find:async()=>'fixture',run:async(_file,args)=>{
      wanCalls.push(args);
      const [command]=args;
      if(command==='download')fs.writeFileSync(path.join(args[args.indexOf('--output-dir')+1],'movie.mp4'),require('./workflow-fixtures.cjs').video);
      const result=command==='whoami'?{activeRegion:'cn',regions:{cn:{loggedIn:true,token:'private-token'}}}:
        args.includes('--dry-run')?{model:'happywan',dryRun:true}:{taskId:'9223372036854775808'};
      return JSON.stringify({ok:true,schemaVersion:1,command,result});
    }});
  }
};
const official=require(path.join(appRoot,'core/official-cli.cjs')),fixture=require('./official-cli-fixture.cjs').fixture();
official.OfficialCli=class extends official.OfficialCli{
  constructor(confirm){super(confirm,fixture);}
};
const out=path.resolve('test-results/mcp-parity');
fs.mkdirSync(out,{recursive:true});
const sandbox=fs.mkdtempSync(path.join(out,'run-')),profile=path.join(sandbox,'profile'),projectParent=path.join(sandbox,'projects');
fs.mkdirSync(profile);fs.mkdirSync(projectParent);
process.env.TUGOU_DATA_DIR=profile;
process.env.TUGOU_MCP_FILES=path.join(profile,'files');
process.env.TUGOU_BUILD_DIR=path.join(out,'dist');
if(process.env.TUGOU_TEST_APP)delete process.env.TUGOU_BUILD_DIR;
delete process.env.TUGOU_DEV_PREVIEW;
process.argv.push('--mcp-enable');
require(path.join(appRoot,'core/desktop-platform.cjs')).defaultProjectParents=()=>[projectParent];
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({...require('../core/preference-values.cjs').defaults,autoCheck:false,notifyTasks:false}));
let transport;
const passed=[],commands=new Set();
function finish(error){
  if(error)console.error(error);
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({passed,commands:[...commands],error:error?.stack},null,2));
  transport?.close();app.exit(error?1:0);
}
setTimeout(()=>finish(Error('验收超时')),process.env.TANGRAM_TEST_LARGE_TRANSFER==='1'?40*60*1000:240000);
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
 try{
  const session=path.join(profile,'mcp-session.json');
  for(let n=0;n<150&&!fs.existsSync(session);n++)await delay(100);
  transport=new StdioClientTransport({command:process.env.TUGOU_MCP_BINARY||process.execPath,args:[path.join(appRoot,'core/mcp.cjs'),'--session',session],env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stderr:'pipe'});
  const client=new Client({name:'workspace-parity',version:'1'});await client.connect(transport);
  const call=async(name,args={})=>{const r=await client.callTool({name,arguments:args},undefined,{timeout:30*60*1000});if(r.isError)throw Object.assign(Error(r.content[0].text),r.structuredContent?.error);return r.structuredContent;};
  const run=async(command,args={})=>{
    for(let n=0;n<80;n++){
      const state=await call('get_state');
      if(!state.busy)try{
        const result=await call('run_command',{command,args,expectedRevision:state.revision});commands.add(command);
        if(result.taskId&&['directory.importFile','asset.import'].includes(command)){
          const id=result.taskId;
          let wait;
          do{wait=await call('run_command',{command:'task.wait',args:{id,timeoutMs:20000}});}while(wait.timedOut);
          assert.equal(wait.task.status,'completed',wait.task.message);
          return (await call('run_command',{command:'task.result',args:{id}})).result;
        }
        return result;
      // Completed generations publish result nodes asynchronously. Re-read the revision on a stale edit.
      }catch(e){if(!['BUSY','CONFLICT'].includes(e.code))throw e;}
      await delay(75);
    }
    throw Error(command+' 持续忙碌');
  };
  const done=label=>{passed.push(label);console.log('PASS',label);};
  const discovered=await call('list_commands',{search:'创建目录',schemas:true});
  assert.ok(discovered.commands.some(c=>c.name==='directory.createFolder'&&c.inputSchema));assert.equal(client.getServerVersion().version,require('../package.json').version);done('客户端握手和中文命令发现');
  await run('project.create',{name:'工作区验收'});
  const project=(await call('get_state')).projectId,root=(await win.webContents.executeJavaScript("window.tugou.projectFolder('list',"+JSON.stringify(project)+")")).root;
  assert.ok(path.relative(projectParent,root)&&!path.relative(projectParent,root).startsWith('..'));
  const diskFile=id=>path.join(root,require('../core/disk-directory.cjs').fromId(id));
  const folder=(await run('directory.createFolder',{name:'创作资料'})).id;
  const nested=(await run('directory.createFolder',{parentId:folder,name:'子目录'})).id;
  let file=(await run('directory.createFile',{parentId:nested,type:'text',name:'说明.txt',text:'初稿'})).id;
  const {stamp}=await run('directory.readText',{id:file});
  await run('directory.writeText',{id:file,stamp,text:'定稿'});assert.equal(fs.readFileSync(diskFile(file),'utf8'),'定稿');
  await assert.rejects(run('directory.writeText',{id:file,stamp,text:'过期'}));
  file=(await run('directory.rename',{id:file,name:'说明二.txt'})).id;
  const copy=(await run('directory.copy',{id:file,parentId:folder})).id;
  file=(await run('directory.move',{id:file,parentId:'root'})).id;
  let bin=(await run('directory.trash',{id:copy})).id;
  assert.ok((await run('directory.list',{parentId:'trash'})).entries.some(e=>e.id===bin));
  const restored=(await run('directory.restore',{id:bin})).id;
  assert.equal(fs.readFileSync(diskFile(restored),'utf8'),'定稿');
  bin=(await run('directory.trash',{id:restored})).id;
  assert.equal((await run('directory.emptyTrash',{ids:[bin]})).moved,1);
  assert.equal((await run('directory.list',{search:'说明二'})).total,1);done('真实磁盘层级、复制移动、旧文本保护和两级回收站');
  const files=process.env.TUGOU_MCP_FILES;
  const pictureIds=[];
  for(const color of ['red','green']){
    const name=color+'.png',image=path.join(files,name);
    await require('sharp')({create:{width:8,height:8,channels:3,background:color}}).png().toFile(image);
    const imported=(await run('directory.importFile',{parentId:nested,path:name})).id;
    const asset=(await run('asset.addFromDirectory',{id:imported})).id;pictureIds.push(asset);
    assert.equal((await run('asset.addFromDirectory',{id:imported})).id,asset);
    await run('directory.exportFile',{id:imported,path:'out/'+name});
    assert.deepEqual(fs.readFileSync(image),fs.readFileSync(path.join(files,'out',name)));
    await assert.rejects(run('directory.exportFile',{id:imported,path:'out/'+name}));
  }
  await assert.rejects(run('directory.importFile',{path:'../outside.png'}));
  await run('asset.favorite',{id:pictureIds[0],favorite:true});
  assert.deepEqual((await run('asset.search',{favoritesOnly:true})).objects.map(a=>a.id),[pictureIds[0]]);
  await run('asset.favorite',{id:pictureIds[0],favorite:false});
  assert.equal((await run('asset.search',{favoritesOnly:true})).total,0);done('目录图片、去重、收藏、导出及路径限制');
  const office=async(type,name)=>{
    const created=await run('directory.createFile',{parentId:nested,type,name});
    assert.ok(fs.existsSync(diskFile(created.id)));return created.entityId;
  };
  const word=await office('word','报告'),book=await office('excel','数据');
  assert.equal((await run('word.open',{id:word})).workspace,'word');
  assert.equal((await run('excel.open',{id:book})).workspace,'excel');
  assert.equal((await run('workspace.show',{workspace:'directory'})).workspace,'directory');
  const body={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'重点',marks:[{type:'bold'}]}]}]};
  await run('word.setContent',{id:word,body});
  await run('word.export',{id:word,path:'out/report.docx'});
  const importedWord=(await run('word.import',{path:'out/report.docx'})).id;
  const content=(await run('word.get',{id:importedWord})).document.body;
  assert.ok(JSON.stringify(content).includes('重点')&&JSON.stringify(content).includes('bold'));
  await assert.rejects(run('word.setContent',{id:word,body:{type:'doc',content:[{type:'unsupported'}]}}));done('目录 Word 与编辑器共用文稿、局部格式和 DOCX 往返');
  await run('excel.addSheet',{id:book,name:'预算'});const sheet={id:book,sheet:'预算'};
  await run('excel.setCells',{...sheet,cells:[{address:'A1',input:'4'},{address:'A2',input:'=A1*2'}]});
  await run('excel.formatRange',{...sheet,range:'A1:A2',style:{bold:true,color:'#2158ab'}});
  await run('excel.mergeRange',{...sheet,range:'B1:C1',merge:true});
  await run('excel.mergeRange',{...sheet,range:'B1:C1',merge:false});
  await run('excel.editRowsColumns',{...sheet,axis:'row',at:1,count:1,remove:false});
  await run('excel.renameSheet',{...sheet,name:'费用'});
  await run('excel.removeSheet',{id:book,sheet:'Sheet1'});
  await run('excel.export',{id:book,path:'out/book.xlsx'});
  const importedBook=(await run('excel.import',{path:'out/book.xlsx'})).id;
  const restoredSheet=(await run('excel.get',{id:importedBook})).document.sheets[0];
  assert.equal(restoredSheet.name,'费用');assert.ok(restoredSheet.cells.A2.style.bold);assert.match(restoredSheet.cells.A3.f,/A2/);done('Excel 工作表、格式、合并、行列和 XLSX 公式往返');
  const create=async(type,args={})=>(await run('canvas.create',{type,position:{x:10,y:10},...args})).id;
  const wanCommands=(await call('list_commands',{search:'HappyWan',schemas:true})).commands;
  for(const name of ['models.happywanStatus','models.videoCapabilities','canvas.create','generation.start'])assert.ok(wanCommands.some(c=>c.name===name));
  assert.deepEqual(await run('models.happywanStatus'),{installed:true,loggedIn:true,region:'cn'});
  const model='happywan-cli',spec=await run('models.videoCapabilities',{model,videoMode:'first'});
  assert.deepEqual(spec.customSeconds,{min:3,max:45});assert.deepEqual(spec.ratios,['adaptive']);
  assert.equal((await run('models.videoCapabilities',{protocol:spec.protocol,seconds:45})).profileModel,'happywan');
  await assert.rejects(run('models.videoCapabilities',{model:'ordinary-video',seconds:45}),e=>e.code==='INVALID_ARGUMENT');
  const wanNode=await create('video',{properties:{prompt:'风吹麦田',model,seconds:45,videoRatio:'16:9'}});
  const dialog=require('electron').dialog,show=dialog.showMessageBox;
  let approvals=0;
  dialog.showMessageBox=async(_window,options)=>{
    assert.match(options.message,/HappyWan.*积分/);assert.match(options.detail,/45 秒/);assert.equal(options.defaultId,0);
    approvals++;return {response:1};
  };
  try{
    const args={nodeId:wanNode,requestId:'happywan-once'},receipt=await run('generation.start',args);
    assert.equal((await run('generation.start',args)).taskId,receipt.taskId);
    const task=(await run('task.wait',{id:receipt.taskId,timeoutMs:15000})).task;
    assert.equal(task.status,'completed',task.message);assert.equal(task.remoteId,'9223372036854775808');
    const output=(await run('task.result',{id:receipt.taskId})).result.assets[0];
    assert.equal(output.kind,'video');assert.equal(task.context.model,model);
    const saved=JSON.parse(fs.readFileSync(path.join(profile,'workspace','results',task.id+'.json'),'utf8')).assets[0];
    assert.equal(output.id,saved.id);assert.equal(saved.generation.model,model);
    assert.deepEqual(fs.readFileSync(path.join(profile,'workspace','resources',saved.resource)),require('./workflow-fixtures.cjs').video);
    assert.equal(approvals,1);assert.equal(wanCalls.filter(a=>a.includes('--yes')).length,1);
    done('发现 HappyWan CLI、隔离登录状态、确认一次、去重提交并取回视频');
  }finally{dialog.showMessageBox=show;}
  const discoveredCli=(await call('list_commands',{search:'官方 CLI',schemas:true})).commands;
  for(const name of ['models.officialAccounts','models.videoCapabilities','models.imageCapabilities','canvas.create','generation.start'])
    assert.ok(discoveredCli.some(c=>c.name===name&&c.inputSchema),name);
  const {accounts}=await run('models.officialAccounts');
  assert.deepEqual(accounts.map(p=>p.id),['libtv-cli','dreamina-cli','kling-cli','happywan-cli']);
  assert.ok(accounts.every(p=>p.loggedIn&&p.installed));assert.doesNotMatch(JSON.stringify(accounts),/PRIVATE|private-token/);
  await assert.rejects(run('models.imageCapabilities',{model:'happywan-cli'}),e=>e.code==='INVALID_ARGUMENT');
  const sourceImage=await create('asset',{sourceId:pictureIds[0]});
  const cliResults=[];
  try{
    for(const {id:model,label,image} of accounts.filter(p=>p.image)){
      const only=await run('models.officialAccounts',{provider:model});
      assert.equal(only.accounts.length,1);
      const img=await run('models.imageCapabilities',{model});
      assert.equal(img.profileModel,image.model);assert.equal(img.count,1);
      const movie=await run('models.videoCapabilities',{model,videoMode:'first'});
      assert.deepEqual(movie.ratios,['adaptive']);
      for(const mode of ['image','video']){
        const before=fixture.state.submissions.length,confirmations=[];
        const properties={model,prompt:'云海 & --help',...(mode==='image'?{imageRatio:'16:9',imageResolution:img.resolutions[0]}:{seconds:5,videoResolution:movie.resolutions[0]})};
        const nodeId=await create(mode==='image'?'config':'video',{properties});
        await run('canvas.connect',{source:sourceImage,target:nodeId});
        dialog.showMessageBox=async(_window,options)=>{
          assert.ok(options.message.includes(label));assert.equal(options.defaultId,0);
          assert.match(options.detail,/1 张参考图/);confirmations.push(options.detail);return {response:1};
        };
        fixture.state.downloadError=mode==='video';
        const args={nodeId,requestId:model+'-'+mode},receipt=await run('generation.start',args);
        assert.equal((await run('generation.start',args)).taskId,receipt.taskId);
        let task=(await run('task.wait',{id:receipt.taskId,timeoutMs:15000})).task;
        if(fixture.state.downloadError){
          assert.equal(task.status,'failed');assert.ok(task.cliReceipt.id);
          fixture.state.downloadError=false;
          const retry={id:task.id,requestId:args.requestId+'-retry'},resumed=await run('task.retry',retry);
          assert.equal((await run('task.retry',retry)).taskId,resumed.taskId);
          const resumedTask=(await run('task.wait',{id:resumed.taskId,timeoutMs:15000})).task;
          assert.deepEqual(resumedTask.cliReceipt,task.cliReceipt);task=resumedTask;
        }
        assert.equal(task.status,'completed',task.message);
        assert.equal(fixture.state.submissions.length,before+1);
        assert.equal(confirmations.length,model==='dreamina-cli'?2:1);
        if(model==='dreamina-cli')assert.match(confirmations.at(-1),/10 积分/);
        assert.equal(task.cliProvider,model);assert.ok(task.cliReceipt.id);assert.doesNotMatch(JSON.stringify(task),/PRIVATE/);
        const result=(await run('task.result',{id:task.id})).result;
        assert.equal(result.nodeId,nodeId);assert.equal(result.assets[0].kind,mode);
        const saved=JSON.parse(fs.readFileSync(path.join(profile,'workspace','results',task.id+'.json'),'utf8')).assets[0];
        assert.equal(saved.generation.model,model);assert.equal(saved.id,result.assets[0].id);
        cliResults.push({nodeId,assetId:saved.id,mode});
        assert.deepEqual(fs.readFileSync(path.join(profile,'workspace','resources',saved.resource)),mode==='image'?await fixture.image():require('./workflow-fixtures.cjs').video);
      }
      done(label+' 官方 CLI 状态、参考图生图与视频、确认、去重和文件核验');
    }
  }finally{dialog.showMessageBox=show;}
  const audioCommands=(await call('list_commands',{search:'音频',schemas:true})).commands;
  for(const name of ['asset.import','canvas.create','canvas.setAudioAsset'])assert.ok(audioCommands.some(c=>c.name===name&&c.inputSchema));
  const wav=require('./workflow-fixtures.cjs').audio;
  fs.writeFileSync(path.join(files,'录音.wav'),wav);
  const sound=(await run('asset.import',{path:'录音.wav'})).ids[0];
  const audioNode=await create('emptyAudio'),direct=await create('asset',{sourceId:sound});
  await assert.rejects(run('canvas.setAudioAsset',{id:audioNode,assetId:pictureIds[0]}),/音频素材/);
  await run('canvas.setAudioAsset',{id:audioNode,assetId:sound});
  await run('asset.export',{id:sound,path:'out/录音.wav'});
  assert.deepEqual(fs.readFileSync(path.join(files,'out/录音.wav')),wav);
  done('中文发现音频命令、导入、按类型绑定和原文件逐字节导出');
  const desk=await create('video',{properties:{prompt:'云层缓慢移动',seconds:8,size:'1280x720'}});
  for(const source of [audioNode,direct])await assert.rejects(run('canvas.connect',{source,target:desk}),e=>e.code==='INVALID_LINK');
  const compile=()=>run('canvas.compile',{id:desk}),nodes=[];
  assert.equal((await compile()).videoMode,'text');
  for(const [i,id] of pictureIds.entries()){
    const source=await create('asset',{sourceId:id});nodes.push(source);
    await run('canvas.connect',{source,target:desk});assert.equal((await compile()).videoMode,i?'references':'first');
  }
  const frames=await create('video',{properties:{prompt:'晨昏变化',videoMode:'frames',seconds:6,size:'720x1280'}});
  await run('canvas.connect',{source:nodes[1],target:frames,frame:'last'});
  await assert.rejects(run('canvas.compile',{id:frames}),/首帧/);
  await run('canvas.connect',{source:nodes[0],target:frames,frame:'first'});
  const result=await run('canvas.compile',{id:frames});
  assert.deepEqual(result.references.map(r=>r.nodeId),nodes);assert.equal(result.seconds,6);assert.equal(result.size,'720x1280');
  assert.ok((await run('models.videoCapabilities',{model:'sora-2',protocol:'sora'})).seconds.includes(8));done('视频自动模式、两路帧角色、时长和尺寸');
  const videoBytes=Buffer.from('000000186674797069736f6d00000000','hex'),requests=[];
  const server=require('node:http').createServer(async(req,res)=>{
    if(req.method==='POST'){
      const chunks=[];for await(const part of req)chunks.push(part);
      requests.push(JSON.parse(Buffer.concat(chunks)));res.end(JSON.stringify({id:'fixture',status:'queued'}));
    }else if(req.url.endsWith('/content'))res.end(videoBytes);
    else res.end(JSON.stringify({status:'completed'}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const configure=async(command,args)=>run(command,{settingsRevision:(await run('models.status')).revision,...args});
    const provider=await configure('models.provider.create',{name:'验收模拟服务',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1'});
    const key=await configure('models.key.create',{providerId:provider.id,name:'本地测试',apiKey:'fixture'});
    await configure('models.key.update',{id:key.id,patch:{videoProtocol:'json'}});
    await configure('models.set',{id:key.id,models:[{id:'fixture',purposes:['video']}]});
    await configure('models.assign',{purpose:'video',keyId:key.id,modelId:'fixture'});
    const params={nodeId:frames,requestId:'test-frames'};
    const {taskId}=await run('generation.start',params);
    assert.equal((await run('generation.start',params)).taskId,taskId);
    assert.equal((await run('task.wait',{id:taskId,timeoutMs:10000})).task.status,'completed');
    const receipt=(await run('task.result',{id:taskId})).result;
    assert.equal(receipt.assets[0].kind,'video');assert.equal(requests.length,1);
    for(const [i,field] of ['first_frame_url','last_frame_url'].entries())
      assert.equal(requests[0][field],'data:image/png;base64,'+fs.readFileSync(path.join(files,['red.png','green.png'][i])).toString('base64'));
    done('模拟供应商实际收到首尾帧，重复提交去重，同一客户端取回视频结果');
  }finally{server.closeAllConnections();server.close();}
  const video=path.join(files,'clip.mp4'),fd=fs.openSync(video,'wx');
  try{fs.writeSync(fd,Buffer.from('000000186674797069736f6d00000000','hex'));fs.ftruncateSync(fd,257*1024*1024);}finally{fs.closeSync(fd);}
  const asset=(await run('asset.import',{path:'clip.mp4'})).ids[0],node=await create('emptyVideo');
  await run('canvas.setVideoAsset',{id:node,assetId:asset});
  assert.equal((await run('asset.export',{id:asset,path:'out/clip.mp4'})).bytes,fs.statSync(video).size);
  done('超过旧上限的 257 MiB 媒体传输夹具导入、绑定和流式导出');
  if(process.env.TANGRAM_TEST_LARGE_TRANSFER==='1'){
    const bytes=10*1024**3+1,source=path.join(files,'large.mp4'),handle=fs.openSync(source,'wx');
    try{fs.writeSync(handle,videoBytes);fs.ftruncateSync(handle,bytes);fs.writeSync(handle,Buffer.from('end'),0,3,bytes-3);}finally{fs.closeSync(handle);}
    const incoming=await run('directory.importFile',{path:'large.mp4',parentId:nested});
    const outgoing=await run('directory.exportFile',{id:incoming.id,path:'out/large.mp4'});
    assert.equal(incoming.bytes,bytes);assert.equal(outgoing.bytes,bytes);assert.match(incoming.sha256,/^[a-f0-9]{64}$/);assert.equal(incoming.sha256,outgoing.sha256);
    for(const temp of [source,diskFile(incoming.id),path.join(files,'out/large.mp4')]){
      assert.ok(!path.relative(sandbox,temp).startsWith('..'));fs.unlinkSync(temp);
    }
    done('真实目录流式往返 10 GiB + 1 字节，逐字节计算的 SHA-256 相同');
  }
  await run('project.save');await run('project.create',{name:'切换测试'});await run('project.open',{id:project});
  for(const {nodeId,assetId,mode} of cliResults){
    assert.equal((await call('get_object',{kind:'canvasNode',id:nodeId})).object.data.outputAssetId,assetId);
    assert.equal((await call('get_object',{kind:'asset',id:assetId})).object.kind,mode);
  }
  done('官方 CLI 断点续取不重复扣费请求，重开后六个图像和视频结果仍关联生成台');
  for(const id of [audioNode,direct]){
    const {object}=await call('get_object',{kind:'canvasNode',id});
    assert.equal(object.data.mediaKind,'audio');assert.equal(object.data.assetId,sound);
  }
  assert.equal((await call('get_object',{kind:'asset',id:sound})).object.kind,'audio');
  done('重开后保留直接创建和先建后绑两种音频节点');
  assert.deepEqual((await run('word.get',{id:word})).document.body,body);assert.equal((await run('excel.get',{id:book})).document.sheets[0].name,'费用');done('切换并重开工程保持 Office 编辑');
  finish();
 }catch(error){finish(error);}
}));
require(desktopMain);
