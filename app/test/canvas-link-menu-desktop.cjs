// Drag real handles in an isolated project; never loads user data or submits generation.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {bridge}=require('../core/mcp.cjs');
const out=path.resolve('test-results/canvas-link-menu');fs.mkdirSync(out,{recursive:true});const profile=fs.realpathSync(fs.mkdtempSync(path.join(out,'profile-')));
const parent=path.join(profile,'projects');fs.mkdirSync(parent);
require('../core/desktop-platform.cjs').defaultProjectParents=()=>[parent];
process.env.TUGOU_DATA_DIR=profile;process.env.TUGOU_BUILD_DIR=path.join(out,'dist');delete process.env.TUGOU_DEV_PREVIEW;process.argv.push('--mcp-enable');
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({...require('../core/preference-values.cjs').defaults,autoCheck:false,notifyTasks:false}));
const report={checks:[],errors:[]};let finished=false;
const check=(name,v)=>{assert.ok(v,name);report.checks.push(name);console.log('PASS '+name);};
const finish=code=>{if(finished)return;finished=true;fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));app.exit(code);};
setTimeout(()=>{report.failure='timeout';finish(1);},120000);
app.on('browser-window-created',(_,w)=>{
 w.setIgnoreMouseEvents(true);w.show=()=>{};w.focus=()=>{};w.webContents.setBackgroundThrottling(false);
 w.webContents.on('console-message',e=>{if(e.level==='error')report.errors.push(e.message);});
 w.webContents.once('did-finish-load',async()=>{
  const js=s=>w.webContents.executeJavaScript(s,true),delay=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async s=>{for(let i=0;i<160;i++){if(report.errors.length)throw Error(report.errors.join('\n'));if(await js(s))return;await delay(50);}throw Error('Timeout '+s);};
  const call=async(method,args={})=>{const r=await bridge(path.join(profile,'mcp-session.json'),method,args,{reconnectTimeoutMs:0,signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error(JSON.stringify(r.error));return r.value;};
  const state=()=>call('get_state'),run=async(command,args={})=>{
    let snapshot=await state();
    for(let i=0;i<80&&snapshot.busy;i++){await delay(100);snapshot=await state();}
    const r=await call('run_command',{command,args,expectedRevision:snapshot.revision});await delay(150);return r;
  };
  const objects=async kind=>{
    const result=[];
    for(const {id} of (await call('query_objects',{kind,limit:100})).objects)
      result.push((await call('get_object',{kind,id})).object);
    return result;
  };
  const nodes=()=>objects('canvasNode'),edges=()=>objects('edge');
  const point=selector=>js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  const blank=()=>js(`(()=>{const r=document.querySelector('.react-flow__pane').getBoundingClientRect();return {x:Math.round(r.right-100),y:Math.round(r.bottom-100)}})()`);
  const key=async keyCode=>{w.webContents.sendInputEvent({type:'keyDown',keyCode});w.webContents.sendInputEvent({type:'keyUp',keyCode});await delay(180);};
  const click=async label=>{await js(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.getAttribute('aria-label')===${JSON.stringify(label)}||e.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)throw Error('missing button');b.click()})()`);await delay(180);};
  const search=async value=>{await js(`(()=>{const e=document.querySelector('[aria-label="搜索节点类型"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.focus()})()`);await delay(160);};
  const labels=()=>js(`Array.from(document.querySelectorAll('.canvas-node-picker [role="menuitem"]'),e=>e.textContent.trim())`);
  const capture=async name=>{w.showInactive();await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');fs.writeFileSync(path.join(out,name+'.png'),(await w.webContents.capturePage()).toPNG());};
  const drag=async(a,b)=>{w.showInactive();await delay(100);w.webContents.sendInputEvent({type:'mouseMove',...a});w.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...a});await delay(80);for(let i=1;i<=8;i++){w.webContents.sendInputEvent({type:'mouseMove',x:Math.round(a.x+(b.x-a.x)*i/8),y:Math.round(a.y+(b.y-a.y)*i/8),button:'left',modifiers:['leftbuttondown']});await delay(45);}w.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...b});await delay(250);};
  const open=async(id,type='source')=>{await drag(await point(`[data-id="${id}"] .react-flow__handle.${type}`),await blank());await wait(`!!document.querySelector('.canvas-node-picker')`);};
  const choose=async text=>{await search(text);await key('Enter');await wait(`!document.querySelector('.canvas-node-picker')`);};
  const equalState=(a,b)=>a.revision===b.revision&&a.dirty===b.dirty&&JSON.stringify(a.history)===JSON.stringify(b.history);
  try{
   await wait(`!!document.querySelector('.studio-header')`);
   await run('project.create',{name:'画布音频验收'});
   await run('ui.navigate',{workspace:'canvas'});
   const audioProject=(await state()).projectId;
   w.showInactive();await wait(`!!document.querySelector('.react-flow__pane')`);
   const wav=path.join(profile,'录音.WAV'),other=path.join(profile,'替换.wav'),broken=path.join(profile,'损坏.wav');
   const fixture=require('./workflow-fixtures.cjs').audio;
   fs.writeFileSync(wav,fixture);fs.writeFileSync(other,fixture);fs.writeFileSync(broken,fixture.subarray(0,12));
   let files=[],dialog;
   require('electron').dialog.showOpenDialog=async(_,options)=>{dialog=options;return {canceled:!files.length,filePaths:files};};
   const importLabel='导入图片、视频或音频';
   await click(importLabel);check('cancel keeps the canvas empty',!(await nodes()).length);
   check('general picker includes images, video and audio',['png','mp4','wav','mp3','flac','ogg','m4a','weba'].every(ext=>dialog.filters[0].extensions.includes(ext)));
   await click('添加节点');await wait(`!!document.querySelector('.canvas-node-picker')`);await choose('音频节点');
   await wait(`!!document.querySelector('[aria-label="添加音频"]')`);
   const sound=(await nodes())[0];assert.equal(sound.data.mediaKind,'audio');
   await capture('empty-audio');
   files=[wav];await click('添加音频');
   const player=`document.querySelector('[data-id="${sound.id}"] audio')`;
   const playAudio=async()=>{
     await wait(`!!${player}`);
     await js(`(async()=>{const a=${player};a.muted=true;await a.play()})()`);
     await wait(`${player}.currentTime>0 && ${player}.duration===1`);
     await js(`${player}.pause()`);
   };
   await playAudio();
   check('audio node has a dedicated filter and plays WAV',dialog.filters.length===1&&dialog.filters[0].name==='音频'&&!dialog.filters[0].extensions.includes('mp4'));
   await capture('audio-loaded');
   const firstId=(await nodes())[0].data.assetId;
   files=[other,broken];await click('替换音频');
   await wait(`document.querySelector('.canvas-workspace .message')?.textContent.includes('损坏.wav')`);
   check('failed replacement keeps original node and assets',(await nodes())[0].data.assetId===firstId&&(await state()).counts.assets===1);
   files=[other];await click('替换音频');await wait(`${player}?.getAttribute('aria-label')==='替换.wav'`);
   await run('history.undo');check('undo restores original audio',(await nodes())[0].data.assetId===firstId);
   await run('history.redo');const replaced=(await nodes())[0].data.assetId;
   assert.notEqual(replaced,firstId);
   await run('project.save');await run('project.create',{name:'切换画布'});await run('project.open',{id:audioProject});
   await run('ui.navigate',{nodeId:sound.id});await playAudio();
   check('audio plays after reopening the project',(await nodes())[0].data.assetId===replaced);
   files=[wav,other];await click(importLabel);
   await wait(`document.querySelector('.canvas-workspace .message')?.textContent.includes('已导入 2')`);
   const batch=await nodes();check('multi-select creates separate audio nodes',batch.length===3&&batch.every(n=>n.data.mediaKind==='audio')&&batch[1].position.x!==batch[2].position.x);
   await run('project.save');
   await run('project.create',{name:'拉线节点选择验收'});
   const a=(await run('canvas.create',{type:'text',position:{x:40,y:30},properties:{name:'提示词',text:'保留原始内容'}})).id;
   const b=(await run('canvas.create',{type:'config',position:{x:450,y:30},properties:{name:'已有生成台',prompt:'原始提示词'}})).id;
   await run('ui.navigate',{workspace:'canvas',overview:true});await run('project.save');await delay(250);
   const rightAt=await blank();
   const expected=await js(`(()=>{const r=document.querySelector('.react-flow').getBoundingClientRect(),m=new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform);return {x:(${rightAt.x}-r.left-m.e)/m.a,y:(${rightAt.y}-r.top-m.f)/m.d}})()`);
   await js(`document.querySelector('.react-flow__pane').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:${rightAt.x},clientY:${rightAt.y}}))`);
   await wait(`!!document.querySelector('.canvas-node-picker')`);
   assert.deepEqual(await labels(),['图片节点','文字提示词','图片生成台','3D 建模','视频节点','视频生成台','音频节点','智能工具','基础处理','素材处理','动图']);
   check('pane menu exposes basic nodes, four tool groups and clipboard state',await js(`document.querySelector('.node-picker-actions button').disabled && document.querySelector('.node-picker-actions').textContent.includes('查看全部节点')`));
   const pickLabel=label=>js(`[...document.querySelectorAll('.canvas-node-picker [role=menuitem]')].find(e=>e.textContent.trim()===${JSON.stringify(label)}).click()`);
   await js(`Promise.allSettled(document.querySelector('.canvas-node-dropdown').getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished))`);
   await capture('pane-node-menu');
   for(const [group,tools] of require('../core/canvas-tools.cjs').groups){
     await pickLabel(group);
     await wait(`document.querySelectorAll('.node-tool-option').length===${Object.keys(tools).length}`);
     assert.deepEqual(await js(`Array.from(document.querySelectorAll('.node-tool-option'),e=>e.textContent.trim())`),Object.values(tools));
   }
   await pickLabel('基础处理');await wait(`!!document.querySelector('.node-tool-option')`);
   check('opening basic tools exposes mirror without exposing cutout',(await labels()).includes('水平镜像')&&!(await labels()).includes('主体抠图'));
   await search('抠图');assert.deepEqual(await labels(),['主体抠图']);await key('Enter');
   const tool=(await nodes()).find(n=>n.type==='imageTool');check('search reaches a collapsed group',tool?.data.operation==='cutout');
   check('tool is created at the original right-click point',Math.abs(tool.position.x-expected.x)<2&&Math.abs(tool.position.y-expected.y)<2);
   await run('history.undo');await run('project.save');
   const initial=await state();await open(a);
   check('drag from output to blank opens picker without white screen',await js(`!!document.querySelector('.studio-header')&&document.querySelector('[aria-label="搜索节点类型"]').placeholder.includes('可连接')`));
   const choices=await labels();check('output picker lists compatible generators only',choices.length===2&&choices.includes('图片生成台')&&choices.includes('视频生成台'));
   check('picker stays inside the window',await js(`(()=>{const r=document.querySelector('.canvas-node-picker').getBoundingClientRect();return r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()`));await capture('output-menu-dark');
   const opened=await state();report.opening={before:{revision:initial.revision,dirty:initial.dirty,history:initial.history},after:{revision:opened.revision,dirty:opened.dirty,history:opened.history}};
   check('opening picker changes no document or undo state',equalState(initial,opened));await key('Escape');await wait(`!document.querySelector('.canvas-node-picker')`);
   check('Escape cancels without nodes or edges',(await nodes()).length===2&&(await edges()).length===0&&equalState(initial,await state()));
   await open(a);await choose('图片生成台');const linked=(await nodes()).find(n=>n.id!==a&&n.id!==b),link=(await edges())[0];
   check('selecting generator creates a configured node and outgoing edge',linked.type==='config'&&linked.data.mode==='image'&&link.source===a&&link.target===linked.id);
   check('node and link share one undo step',(await state()).history.undo===initial.history.undo+1);await run('history.undo');check('undo removes node and link together',(await nodes()).length===2&&(await edges()).length===0);await run('history.redo');check('redo restores node and link',(await nodes()).length===3&&(await edges()).length===1);await run('history.undo');
   await open(b,'target');const incoming=await labels();check('dragging from input offers upstream text and image nodes',incoming.includes('文字提示词')&&incoming.includes('图片节点')&&!incoming.includes('图片生成台')&&!incoming.includes('音频节点'));
   await choose('文字提示词');const upstream=(await nodes()).find(n=>n.id!==a&&n.id!==b),reverse=(await edges())[0];check('input-origin creation connects new node into existing target',upstream.type==='text'&&reverse.source===upstream.id&&reverse.target===b);await run('history.undo');
   await open(a);const p=await js(`(()=>{const r=document.querySelector('.react-flow__pane').getBoundingClientRect();return {x:Math.round(r.x+8),y:Math.round(r.y+8)}})()`);w.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...p});w.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...p});await wait(`!document.querySelector('.canvas-node-picker')`);
   await click('添加节点');await wait(`!!document.querySelector('.canvas-node-picker')`);check('outside cancellation clears pending connection',await js(`document.querySelector('[aria-label="搜索节点类型"]').placeholder==='搜索节点…'`));await choose('文字提示词');check('ordinary creation after cancellation adds no stale edge',(await nodes()).length===3&&(await edges()).length===0);await run('history.undo');
   await drag(await point(`[data-id="${a}"] .react-flow__handle.source`),await point(`[data-id="${b}"] .react-flow__handle.target`));check('direct connection to an existing handle still works',(await edges()).length===1&&(await nodes()).length===2&&!await js(`!!document.querySelector('.canvas-node-picker')`));await run('history.undo');
   const beforeInvalid=await state();await drag(await point(`[data-id="${b}"] .react-flow__handle.source`),await point(`[data-id="${a}"] .react-flow__handle.target`));check('invalid direct connection is ignored without crashing',equalState(beforeInvalid,await state())&&(await edges()).length===0&&await js(`!!document.querySelector('.studio-header')`));
   w.setSize(960,720);await click('系统菜单');await click('切换浅色主题');await key('Escape');await js(`document.activeElement?.blur()`);
   await wait(`![...document.querySelectorAll('.ant-popover')].some(e=>e.checkVisibility({opacityProperty:true,visibilityProperty:true}))`);
   await run('ui.navigate',{overview:true});await open(a);check('compact light menu remains visible and in bounds',await js(`(()=>{const r=document.querySelector('.canvas-node-picker').getBoundingClientRect();return document.documentElement.dataset.theme==='light'&&r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()`));await capture('output-menu-light');await key('Escape');
   check('original nodes and content remain intact',(await nodes()).find(n=>n.id===a).data.text==='保留原始内容'&&(await nodes()).find(n=>n.id===b).data.prompt==='原始提示词');
   const file=path.join(profile,'样片.mp4'),movie=require('./workflow-fixtures.cjs').video;
   fs.writeFileSync(file,movie);
   require('electron').dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
   const input=(await run('canvas.create',{type:'emptyVideo',position:{x:0,y:650}})).id;
   await run('ui.navigate',{nodeId:input});await click('添加视频');
   const play=async id=>{
     await run('ui.navigate',{nodeId:id});
     const selector='[data-id="'+id+'"] video';
     await wait(`!!document.querySelector(${JSON.stringify(selector)})`);
     const video=await js(`(async()=>{const v=document.querySelector(${JSON.stringify(selector)});v.muted=true;await v.play();return {width:v.videoWidth,duration:v.duration}})()`);
     assert.equal(video.width,128);assert.ok(video.duration>0);
   };
   await play(input);check('imported MP4 plays on the canvas',true);
   let videoRequest;
   const server=require('node:http').createServer(async(req,res)=>{
     const assetUrl='https://media.fixture.invalid/native-output.mp4';
     if(req.method==='POST'){
       const chunks=[];for await(const chunk of req)chunks.push(chunk);
       videoRequest=JSON.parse(Buffer.concat(chunks));
       if(['/v1/video_generation','/v2/video_generation'].includes(req.url))res.end(JSON.stringify({task_id:'native-task'}));
       else if(req.url==='/api/v3/contents/generations/tasks')res.end(JSON.stringify({id:'native-task'}));
       else if(req.url==='/v1/videos')res.end(JSON.stringify({id:'fixture',status:'queued'}));
       else {res.statusCode=404;res.end();}
     }else if(req.url==='/api/v3/contents/generations/tasks/native-task')res.end(JSON.stringify({status:'succeeded',content:{video_url:assetUrl}}));
     else if(req.url==='/v2/query/video_generation/native-task')res.end(JSON.stringify({task:{status:'succeeded',content:{url:assetUrl}}}));
     else if(req.url==='/v1/query/video_generation?task_id=native-task')res.end(JSON.stringify({status:'Success',file_id:'test-file'}));
     else if(req.url==='/v1/files/retrieve?file_id=test-file')res.end(JSON.stringify({file:{download_url:assetUrl}}));
     else if(req.url==='/native-output.mp4'){
       res.statusCode=req.headers.authorization?403:200;res.end(movie);
     }
     else if(req.url.endsWith('/content'))res.end(movie);
     else res.end(JSON.stringify({status:'completed'}));
   });
   await new Promise(r=>server.listen(0,'127.0.0.1',r));
   const transport=global.fetch,localOrigin='http://127.0.0.1:'+server.address().port;
   // Exercise the real address resolver while confining every HTTP(S) request to this fixture.
   const official={sora:'https://api.openai.com',ark:'https://ark.cn-beijing.volces.com',minimax:'https://api.minimax.cn',gateway:'https://relay.fixture.invalid'};
   const origins=new Set([...Object.values(official),'https://media.fixture.invalid']);
   global.fetch=(input,init)=>{
     const target=new URL(input.url||input);
     if(origins.has(target.origin))return transport(localOrigin+target.pathname+target.search,init);
     if(['https:','http:'].includes(target.protocol)&&target.origin!==localOrigin)throw Error('Unexpected fixture address: '+target.origin);
     return transport(input,init);
   };

   try{
     await js(`tugou.saveConnection({baseUrl:'http://127.0.0.1:${server.address().port}/v1',apiKey:'fixture',videoModel:'fixture-video'})`);
     const desk=(await run('canvas.create',{type:'video',position:{x:500,y:650},properties:{prompt:'海面日出'}})).id;
     await run('ui.navigate',{nodeId:desk});
     const scope='[data-id="'+desk+'"]';
     const inputMode=JSON.stringify(scope+' .video-input-mode [role=status]');
     const toggleFrames=()=>js(`document.querySelector(${JSON.stringify(scope+' [role=switch][aria-label="指定首尾帧"]')}).click()`);
     await wait(`document.querySelector(${inputMode})?.textContent==='自动 · 文生视频'`);
     const inspector='.generation-inspector';
     const popup='.ant-popover:not(.ant-popover-hidden) .desk-popover';
     const openSpec=async(container,label)=>{
       const selector=JSON.stringify(container+' .video-spec-trigger[aria-label="'+label+'"]');
       await wait(`document.querySelector(${selector})&&!document.querySelector(${selector}).disabled`);
       await js(`document.querySelector(${selector}).click()`);
       await wait(`document.querySelector(${selector}).getAttribute('aria-expanded')==='true'`);
       await wait(`document.querySelectorAll('.ant-popover:not(.ant-popover-hidden)').length===1&&![...document.querySelectorAll('.ant-popover:not(.ant-popover-hidden)')].some(el=>getComputedStyle(el).opacity!=='1'||el.getAnimations().some(a=>a.playState==='running'))`);
     };
     const option=text=>`[...document.querySelectorAll('${popup} button')].find(b=>b.textContent.trim()===${JSON.stringify(text)})`;
     const pick=async text=>{await wait(`!!${option(text)}&&!${option(text)}.disabled`);await js(`${option(text)}.click()`);};
     const setNumber=async(label,value)=>{
       const selector=JSON.stringify(popup+' input[aria-label="'+label+'"]');
       await wait(`!!document.querySelector(${selector})`);
       await js(`(()=>{const input=document.querySelector(${selector});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
     };
     const shows=(container,label,value)=>wait(`document.querySelector(${JSON.stringify(container+' [aria-label="'+label+'"] small')})?.textContent===${JSON.stringify(value)}`);
     await openSpec(scope,'时长');
     check('generic quick choices are 5, 10, 15 and 30 seconds',await js(`[...document.querySelectorAll('${popup} [aria-label="常用时长"] button')].map(b=>b.textContent).join('/')==='5 秒/10 秒/15 秒/30 秒/自定义'`));
     await pick('30 秒');await shows(inspector,'时长','30 秒');
     await openSpec(inspector,'尺寸');await pick('9:16');await pick('1080p');await shows(scope,'尺寸','1080 × 1920');
     await openSpec(scope,'尺寸');await capture('video-size-presets');await pick('自定义宽高');
     await setNumber('视频宽度','0');await wait(`${option('应用尺寸')}.disabled`);await key('Escape');
     await shows(scope,'尺寸','1080 × 1920');
     await openSpec(scope,'尺寸');await pick('自定义宽高');
     await setNumber('视频宽度','960');await setNumber('视频高度','544');await pick('应用尺寸');await shows(inspector,'尺寸','960 × 544');
     await openSpec(inspector,'时长');await pick('自定义');await setNumber('自定义时长','31');await wait(`${option('应用时长')}.disabled`);
     await setNumber('自定义时长','7');await pick('应用时长');await shows(scope,'时长','7 秒');
     check('preset and custom choices synchronize between canvas and inspector; invalid drafts cannot be applied',true);
     await js(`document.querySelector(${JSON.stringify(scope+' .desk-run')}).click()`);
     await wait(`document.querySelector(${JSON.stringify(scope+' .desk-locate-btn')})!=null`);
     let resultNode;
     for(let i=0;i<80&&!resultNode;i++){const list=await nodes(),assetId=list.find(n=>n.id===desk)?.data.outputAssetId;resultNode=list.find(n=>assetId&&n.data.assetId===assetId);if(!resultNode)await delay(100);}
     assert.ok(resultNode?.data.assetId);await play(resultNode.id);await run('project.save');
     check('custom duration and dimensions reach the video provider',videoRequest.seconds==='7'&&videoRequest.size==='960x544');
     check('generated video returns to the canvas and plays',true);
     await run('ui.navigate',{nodeId:desk});
     await toggleFrames();
     const slot=side=>scope+' [data-frame="'+side+'"]';
     const thumb=side=>js(`document.querySelector(${JSON.stringify(slot(side)+' img')})?.getAttribute('alt')||''`);
     await wait(`document.querySelectorAll(${JSON.stringify(scope+' .video-frame-slot')}).length===2`);
     assert.equal(await thumb('first'),'');assert.equal(await thumb('last'),'');
     const frameImages={};
     for(const [side,name,color] of [['last','落日',[224,110,64]],['first','日出',[89,166,186]]]){
       const file=path.join(profile,name+'.png');
       const pixels=Buffer.alloc(96*54*4);
       for(let y=0;y<54;y++)for(let x=0;x<96;x++){
         const sun=Math.hypot(x-(side==='first'?24:70),y-29)<8;
         const shade=y>38?0.55:0.8+0.2*y/38;
         pixels.set(sun?[255,227,158,255]:[...color.map(v=>Math.round(v*shade)),255],4*(y*96+x));
       }
       const bytes=await require('../core/cloud-pixels.cjs').encode({width:96,height:54,data:pixels});
       fs.writeFileSync(file,bytes);frameImages[side]=bytes;
       require('electron').dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});
       await click(side==='last'?'选择尾帧图片':'选择首帧图片');await click('从电脑选择');
       await wait(`document.querySelector(${JSON.stringify(slot(side)+' img')})?.naturalWidth>0`);
       if(side==='last')assert.equal(await thumb('first'),'');
       await toggleFrames();
       const single=side==='last';
       await wait(`document.querySelector(${inputMode})?.textContent===${JSON.stringify(single?'自动 · 首帧生视频':'自动 · 多图参考')}`);
       const labels=await js(`Array.from(document.querySelectorAll(${JSON.stringify(scope+' .node-frame-label')}),el=>el.textContent)`);
       assert.deepEqual(labels,single?['首帧']:['参考图 1','参考图 2']);
       if(!single){
         await run('ui.navigate',{nodeId:desk});
         await capture('video-auto-references');
       }
       videoRequest=null;
       await js(`document.querySelector(${JSON.stringify(scope+' .desk-run')}).click()`);
       for(let i=0;i<80&&!videoRequest;i++)await delay(100);
       const uri=side=>'data:image/png;base64,'+frameImages[side].toString('base64');
       if(single)assert.equal(videoRequest.first_frame_url,uri('last'));
       else assert.deepEqual(videoRequest['input_reference[]'],[uri('last'),uri('first')]);
       await wait(`!document.querySelector(${JSON.stringify(scope+' [aria-label="指定首尾帧"]')}).disabled`);
       await toggleFrames();
       await wait(`document.querySelector(${JSON.stringify(slot(side)+' img')})?.naturalWidth>0`);
     }
     check('automatic inputs select the correct modes, send ordered images and keep links through toggles',true);
     const start=await thumb('first'),end=await thumb('last');await click('交换首尾帧');
     assert.equal(await thumb('first'),end);assert.equal(await thumb('last'),start);
     const swapped=(await nodes()).find(n=>n.id===desk).data,connections=await edges();
     for(const side of ['first','last']){
       const edge=connections.find(e=>e.target===desk&&e.source===swapped[side+'FrameId']);
       assert.ok(edge);
       await wait(`(()=>{const p=document.getElementById(${JSON.stringify(edge.id)}),h=document.querySelector(${JSON.stringify(slot(side)+' .react-flow__handle')});if(!p||!h)return false;const tip=p.getPointAtLength(p.getTotalLength()).matrixTransform(p.getScreenCTM()),r=h.getBoundingClientRect();return Math.abs(tip.y-r.top-r.height/2)<2&&Math.abs(tip.x-r.left)<3})()`);
     }
     check('both swapped wires end at their labeled ports',true);
     await click('移除首帧');assert.equal(await thumb('first'),'');assert.equal(await thumb('last'),start);
     await click('选择首帧图片');await wait(`!!document.querySelector('.video-frame-library button')`);
     await js(`[...document.querySelectorAll('.video-frame-library button')].find(b=>b.title===${JSON.stringify(end)}).click()`);
     await wait(`document.querySelector(${JSON.stringify(slot('first')+' img')})?.naturalWidth>0`);
     const frameSource=(await nodes()).find(n=>n.id===desk).data.lastFrameId;
     await click('移除尾帧');
     await run('ui.navigate',{workspace:'canvas',overview:true});
     await drag(await point('[data-id="'+frameSource+'"] .react-flow__handle.source'),await point(slot('last')+' .react-flow__handle'));
     await wait(`document.querySelector(${JSON.stringify(slot('last')+' img')})?.alt===${JSON.stringify(start)}`);
     check('dragging an image to the last-frame port preserves the first frame',await thumb('first')===end);
     await run('ui.navigate',{nodeId:desk});
     await capture('video-first-last-frames');
     await js(`document.querySelector(${JSON.stringify(scope+' .desk-run')}).click()`);
     for(let i=0;i<80&&!videoRequest?.first_frame_url;i++)await delay(100);
     assert.equal(videoRequest.first_frame_url,'data:image/png;base64,'+frameImages.last.toString('base64'));
     assert.equal(videoRequest.last_frame_url,'data:image/png;base64,'+frameImages.first.toString('base64'));
     await run('project.save');
     const saved=await js(`tugou.open(${JSON.stringify((await state()).projectId)})`);
     const savedDesk=saved.document.tugouCanvas.nodes.find(n=>n.id===desk);
     check('video output choices persist across mode changes and project reopen',savedDesk.data.seconds===7&&savedDesk.data.size==='960x544'&&videoRequest.seconds==='7'&&videoRequest.size==='960x544');
     const pair=require('../core/workflow-nodes.cjs').connectedFrames(saved.document.tugouCanvas,saved.document.assets,savedDesk);
     check('explicit slots survive tail-first selection, swap, removal, library replacement, submission and reopen',pair.first.asset.name===end&&pair.last.asset.name===start);
     const selectVideoConnection=async(provider,videoModel)=>{
       await js(`tugou.saveConnection({baseUrl:${JSON.stringify(official[provider])},apiKey:'fixture',videoModel:${JSON.stringify(videoModel)}})`);
       const projectId=(await state()).projectId;
       const loaded=new Promise(resolve=>w.webContents.once('did-finish-load',resolve));w.reload();await loaded;
       await wait(`!!document.querySelector('.studio-header')`);
       for(let i=0;i<80;i++){
         const current=await state();
         if(current.projectId===projectId&&!current.busy){
           const reply=await bridge(path.join(profile,'mcp-session.json'),'run_command',{command:'ui.navigate',args:{workspace:'canvas',nodeId:desk},expectedRevision:current.revision});
           if(reply.ok)break;
           if(reply.error?.code!=='CONFLICT')throw Error(JSON.stringify(reply.error));
         }
         await delay(100);
       }
     };
     await selectVideoConnection('sora','sora-2-pro');
     await shows(scope,'时长','7 秒（不可用）');await openSpec(scope,'时长');
     check('fixed model offers supported durations only',await js(`!${option('自定义')}&&!!${option('20 秒')}`));await pick('8 秒');
     await shows(scope,'尺寸','960 × 544（不可用）');await openSpec(scope,'尺寸');
     check('fixed model includes its extra ratios without custom or auto',await js(`!!${option('7:4')}&&!!${option('4:7')}&&!${option('自定义宽高')}&&!${option('自动')}`));
     await pick('7:4');await pick('1024p');await shows(scope,'尺寸','1792 × 1024');
     for(const [protocol,model,seconds,resolution] of [['gateway','relay/MiniMax-H3',15,'2K'],['ark','doubao-seedance-2-5-260628',30,'720p'],['minimax','MiniMax-H3',15,'2K'],['minimax','MiniMax-Hailuo-02',6,'1080P']]){
       const gateway=protocol==='gateway';
       await run('project.save');await selectVideoConnection(protocol,gateway?'bytedance/seedance-2.0-fast':model);
       if(gateway)await run('canvas.update',{id:desk,properties:{model}});
       const caps=await run('models.videoCapabilities',{model,videoMode:'frames'});
       assert.equal(caps.model,model);assert.equal(caps.protocol,gateway?'minimax':protocol);
       assert.ok(caps.models.includes(caps.profileModel)&&caps.modes.includes('frames'));
       await openSpec(scope,'时长');await pick(seconds+' 秒');
       await openSpec(scope,'尺寸');await pick(resolution);await key('Escape');
       const previous=(await nodes()).find(n=>n.id===desk).data.outputAssetId;
       await wait(`!document.querySelector(${JSON.stringify(scope+' .desk-run')}).disabled`);
       await js(`document.querySelector(${JSON.stringify(scope+' .desk-run')}).click()`);
       let produced;
       for(let i=0;i<100&&!produced;i++){
         const list=await nodes(),output=list.find(n=>n.id===desk)?.data.outputAssetId;
         if(output&&output!==previous)produced=list.find(n=>n.data.assetId===output);
         if(!produced)await delay(100);
       }
       assert.ok(produced,model+' output node');assert.equal(videoRequest.duration,seconds);assert.equal(videoRequest.resolution,resolution);
       assert.equal(videoRequest.model,model);
       if(videoRequest.content)assert.deepEqual(videoRequest.content.slice(1).map(x=>x.role),['first_frame','last_frame']);
       else assert.ok(videoRequest.first_frame_image&&videoRequest.last_frame_image);
       await play(produced.id);check(model+' submits native frames, downloads and plays the result',true);
       if(gateway)await run('canvas.update',{id:desk,properties:{model:''}});
     }
     await run('ui.navigate',{workspace:'canvas',nodeId:desk});
     await js(`document.querySelector(${JSON.stringify(scope+' .generation-model')}).click()`);
     await pick('模型连接');
     await wait(`!!document.querySelector('.connection-dialog .supplier-key')`);
     await click('添加 / 管理');
     await wait(`!!document.querySelector('.supplier-model-dialog [aria-label="模型 ID"]')`);
     await wait(`!document.querySelector('.supplier-model-dialog').getAnimations({subtree:true}).some(a=>a.playState==='running')`);
     const modelInput=await point('.supplier-model-dialog [aria-label="模型 ID"]');
     for(const type of ['mouseDown','mouseUp'])w.webContents.sendInputEvent({type,button:'left',clickCount:1,...modelInput});
     await wait(`[...document.querySelectorAll('.ant-select-item-option')].some(b=>b.textContent==='MiniMax-H3')`);
     check('official models appear with advanced settings closed',await js(`!document.querySelector('.supplier-model-dialog .supplier-protocol').open`));
     await js(`[...document.querySelectorAll('.ant-select-item-option')].find(b=>b.textContent==='MiniMax-H3').click()`);
     await wait(`[...document.querySelectorAll('[aria-label="新模型用途"] label')].some(e=>e.textContent==='视频生成'&&e.querySelector('input').checked)`);
   }finally{global.fetch=transport;server.closeAllConnections();server.close();}
   check('no renderer errors',report.errors.length===0);finish(0);
  }catch(e){report.failure=e.stack;console.error(e);try{await capture('failure');}catch{}finish(1);}
 });
});require('../desktop-main.cjs');
