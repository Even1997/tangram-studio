const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http');
const {ProjectStore,validateDocument}=require('../core/storage.cjs'),{TaskQueue}=require('../core/tasks.cjs'),{WorkflowService}=require('../core/workflow-service.cjs');
const {workflowNode}=require('../core/workflow-nodes.cjs'),{sceneFrame}=require('../core/scene-animation.cjs'),{saveImage}=require('../core/generation.cjs'),{encode}=require('../core/cloud-pixels.cjs');
test('Responses preserves image references; retired modes fail before provider requests',async t=>{
  const root=path.resolve(__dirname,'../test-results/workflow-nodes');await fs.mkdir(root,{recursive:true});const profile=await fs.mkdtemp(path.join(root,'protocol-')),projects=new ProjectStore(profile);await projects.init();const record=await projects.create('协议验收'),tasks=new TaskQueue(profile);await tasks.init();
  const requests=[];const server=http.createServer(async(req,res)=>{const bytes=[];for await(const c of req)bytes.push(c);requests.push({url:req.url,headers:req.headers,raw:Buffer.concat(bytes).toString()});
    if(req.url.endsWith('/responses'))res.end(JSON.stringify({output:[{content:[{type:'output_text',text:'Responses 文本'}]}]}));
    else{res.statusCode=404;res.end();}
  });await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
  const settings={baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'fixture',model:'img',textModel:'txt',videoModel:'vid',textApiMode:'responses'};
  const service=new WorkflowService(projects,{readPrivate:async()=>settings},tasks,()=>({width:2,height:2})),asset={...await saveImage(profile,await encode({width:2,height:2,data:Buffer.alloc(16,255)}),()=>({width:2,height:2})),id:'picture'};
  const node=workflowNode('textgen',{x:0,y:0});node.data.prompt='识别参考';const source={id:'input',type:'asset',position:{x:0,y:0},data:{assetId:asset.id,role:'角色'}};
  const document={...record.document,assets:[asset],tugouCanvas:{version:1,nodes:[source,node],edges:[{id:'edge',source:source.id,target:node.id}],viewport:{x:0,y:0,zoom:1}}};
  const execute=async()=>{const task=await service.start(record.id,document,node.id);await tasks.execution;assert.equal(tasks.list().find(t=>t.id===task.id).status,'completed');return requests.filter(r=>r.url.endsWith('/videos')||r.url.endsWith('/responses')).at(-1);};
  let request=await execute(),body=JSON.parse(request.raw);assert.equal(body.input[0].content[1].type,'input_image');assert.match(body.input[0].content[1].image_url,/^data:image\/png;base64,/);
  const before=requests.length;
  for(const mode of ['audio']){
    node.type=mode;await assert.rejects(service.start(record.id,document,node.id),/已移除/);
    await assert.rejects(service.submit({compiled:{mode}}),/已移除/);
  }
  assert.equal(requests.length,before);
});
test('video references, frames, protocol limits and streamed results survive cancellation and retry',async t=>{
  const root=await fs.mkdtemp(path.join(await fs.realpath(require('node:os').tmpdir()),'tangram-video-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const store=new ProjectStore(root);await store.init();const record=await store.create('视频验收');
  const tasks=new TaskQueue(root);await tasks.init();
  const {videoBody}=require('../core/video-generation.cjs'),{compileWorkflow,nodeName}=require('../core/workflow-nodes.cjs');
  assert.equal(nodeName({type:'config',data:{name:'生成台'}}),'图片生成台');
  assert.equal(nodeName({type:'config',data:{name:'自定义镜头'}}),'自定义镜头');
  const desk=workflowNode('video',{x:0,y:0});Object.assign(desk.data,{prompt:'从日出到黄昏',videoMode:'frames',inputOrder:['B','A']});
  const assets=[],nodes=[desk],edges=[];
  for(const [i,id] of ['A','B'].entries()){
    const png=await encode({width:2,height:2,data:Buffer.alloc(16,100+i)});
    const asset={...await saveImage(root,png,()=>({width:2,height:2})),id};assets.push(asset);
    nodes.push({id,type:'asset',position:{x:i*320,y:0},data:{assetId:id,role:'参考图'}});edges.push({id:'edge-'+id,source:id,target:desk.id});
  }
  const doc={...record.document,assets,tugouCanvas:{version:1,nodes,edges,viewport:{x:0,y:0,zoom:1}}};
  const refs=await Promise.all([assets[1],assets[0]].map(async a=>({mimeType:'image/png',bytes:await fs.readFile(path.join(root,'resources',a.resource))})));
  const compile=()=>compileWorkflow(doc,desk.id);
  assert.deepEqual(compile().references.map(r=>r.assetId),['B','A']);
  Object.assign(desk.data,{firstFrameId:'A',lastFrameId:'B'});
  assert.deepEqual(compile().references.map(r=>r.assetId),['A','B']);
  const firstConnection=edges.shift();
  assert.throws(compile,/请选择首帧图片/);
  assert.equal(require('../core/workflow-nodes.cjs').connectedFrames(doc.tugouCanvas,assets,desk).last.nodeId,'B');
  edges.unshift(firstConnection);Object.assign(desk.data,{firstFrameId:'B',lastFrameId:'A'});
  const uris=refs.map(r=>'data:image/png;base64,'+r.bytes.toString('base64'));
  let payload=videoBody(compile(),'fixture',refs,'multipart');
  const {connectFrame}=require('../core/workflow-nodes.cjs');
  const empty={nodes,edges:[]},placed=connectFrame(empty,assets,'A',desk.id,'last');
  placed.edges.push({id:'tail',source:'A',target:desk.id});
  const replaced=connectFrame(placed,assets,'B',desk.id,'last');
  assert.equal(replaced.nodes.find(n=>n.id===desk.id).data.lastFrameId,'B');
  assert.equal(replaced.edges.length,0);
  assert.equal(connectFrame(empty,assets,desk.id,desk.id,'first'),null);
  const sora={prompt:'日出',videoMode:'text',seconds:8,size:'1280x720'};
  for(const protocol of ['json','multipart']){
    const body=videoBody({...sora,seconds:30},'fixture',[],protocol);
    assert.equal(protocol==='json'?body.seconds:body.get('seconds'),'30');
    assert.throws(()=>videoBody({...sora,seconds:31},'fixture',[],protocol),/1–30/);
  }
  const {validate}=require('../core/automation-commands.cjs');
  for(const command of ['canvas.create','canvas.update']){
    const args=command==='canvas.create'?{type:'video',position:{x:0,y:0}}:{id:'fixture'};
    validate(command,{...args,properties:{seconds:30}});
    assert.throws(()=>validate(command,{...args,properties:{seconds:31}}));
  }
  const originalSeconds=desk.data.seconds;
  desk.data.seconds=31;assert.throws(compile,/1–30/);desk.data.seconds=originalSeconds;
  assert.throws(()=>videoBody({...sora,seconds:5},'sora-2',[],'sora'),/时长/);
  assert.throws(()=>videoBody({...sora,size:'1920x1080'},'sora-2',[],'sora'),/尺寸/);
  assert.equal(videoBody({...sora,seconds:16,size:'1920x1080'},'sora-2-pro',[],'sora').get('seconds'),'16');
  assert.deepEqual(Buffer.from(await payload.get('first_frame_url').arrayBuffer()),refs[0].bytes);
  assert.deepEqual(Buffer.from(await payload.get('last_frame_url').arrayBuffer()),refs[1].bytes);
  desk.data.videoMode='auto';
  assert.equal(compile().videoMode,'references');
  assert.deepEqual(compile().references.map(r=>r.nodeId),['B','A']);
  assert.deepEqual(videoBody(compile(),'fixture',refs,'json')['input_reference[]'],uris);
  payload=videoBody(compile(),'fixture',refs,'multipart');
  assert.deepEqual(await Promise.all(payload.getAll('input_reference[]').map(async f=>Buffer.from(await f.arrayBuffer()))),refs.map(r=>r.bytes));
  assert.throws(()=>videoBody(compile(),'fixture',refs,'sora'),/只支持/);
  edges.pop();assert.equal(compile().videoMode,'first');
  assert.ok(videoBody(compile(),'fixture',[refs[1]],'sora').get('input_reference'));
  const removed=edges.pop();assert.equal(compile().videoMode,'text');
  assert.equal(compile().references.length,0);
  desk.data.videoMode='frames';assert.throws(compile,/首帧和尾帧/);
  edges.push(removed,{id:'edge-B',source:'B',target:desk.id});
  let started;const submitted=new Promise(r=>{started=r;}),bodies=[];
  const video=require('./workflow-fixtures.cjs').video;
  const server=http.createServer(async(req,res)=>{
    if(req.method==='POST'){const chunks=[];for await(const c of req)chunks.push(c);bodies.push(JSON.parse(Buffer.concat(chunks)));res.end(JSON.stringify({id:'job',status:'queued'}));started();}
    else if(req.url.endsWith('/content')){res.write(video.subarray(0,6));res.end(video.subarray(6));}
    else res.end(JSON.stringify({status:'completed'}));
  });await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
  const service=new WorkflowService(store,{readPrivate:async()=>({baseUrl:'http://127.0.0.1:'+server.address().port,apiKey:'fixture',videoModel:'test-video'})},tasks);
  const first=await service.start(record.id,doc,desk.id);await submitted;await tasks.cancel(first.id);await tasks.execution;
  assert.equal(tasks.list().find(x=>x.id===first.id).status,'cancelled');
  const next=await service.retry(first.id);await tasks.execution;
  assert.equal(tasks.list().find(x=>x.id===next.id).status,'completed');
  assert.deepEqual(bodies.map(b=>[b.first_frame_url,b.last_frame_url]),[uris,uris]);
  const result=JSON.parse(await fs.readFile(path.join(root,'results',next.id+'.json')));
  const final=require('../core/results.cjs').mergeResults(doc,[result]);
  const output=final.assets.find(a=>a.kind==='video');assert.ok(output);
  assert.deepEqual(await fs.readFile(path.join(root,'resources',output.resource)),video);
  assert.ok(final.tugouCanvas.nodes.some(n=>n.data.assetId===output.id));
  assert.ok(!final.assets.some(a=>a.generation?.taskId===first.id));
});
test('scene keyframes interpolate shortest rotation and reject corrupt output and animation',()=>{
  const n=workflowNode('director',{x:0,y:0}),scene=n.data.scene,object={id:'actor',kind:'character',position:[0,0,0],rotation:[0,3,0],scale:[1,1,1]};
  scene.objects=[object];scene.frames=[{time:0,objects:[object],camera:scene.cameras[0]},{time:2,objects:[{...object,position:[4,0,0],rotation:[0,-3,0]}],camera:{...scene.cameras[0],fov:65}}];
  const frame=sceneFrame(scene,1,2);assert.equal(frame.objects[0].position[0],2);assert.ok(Math.abs(frame.objects[0].rotation[1]-Math.PI)<.001);assert.equal(frame.camera.fov,55);
  const document={name:'测试',width:1024,height:1024,modules:[],recipes:[],assets:[],layers:[],jobs:[],tugouCanvas:{version:1,nodes:[n],edges:[],viewport:{x:0,y:0,zoom:1}}};
  validateDocument(document);scene.size='99999x99999';assert.throws(()=>validateDocument(document),/输出设置/);delete scene.size;scene.frames[0].camera={fov:NaN};assert.throws(()=>validateDocument(document),/关键帧/);
});
test('generated image replacement and angle tools preserve generation parameters and references',()=>{
  const n=workflowNode('image',{x:10,y:20});n.data.outputAssetId='old';n.data.outputAssetIds=['old'];n.data.prompt='保持我的提示词';
  const asset={id:'new',kind:'image',width:20,height:10},document={assets:[{id:'old',width:10,height:10},asset],tugouCanvas:{nodes:[n],edges:[{source:'ref',target:n.id}]}};
  const next=require('../core/canvas-media.cjs').replaceCanvasAsset(document,n.id,'old',asset);
  assert.equal(next.tugouCanvas.nodes[0].data.outputAssetId,'new');assert.deepEqual(next.tugouCanvas.nodes[0].data.outputAssetIds,['old','new']);assert.equal(next.tugouCanvas.nodes[0].data.prompt,n.data.prompt);assert.deepEqual(next.tugouCanvas.edges,document.tugouCanvas.edges);assert.equal(document.tugouCanvas.nodes[0].data.outputAssetId,'old');
  assert.ok(require('../core/canvas-view.cjs').angleRequest(next,n.id,'new',{}));
  assert.throws(()=>require('../core/canvas-media.cjs').replaceCanvasAsset(next,n.id,'old',asset),/已变化/);
});

test('native video model profiles produce supported request bodies and reject unavailable options',()=>{
  const {videoBody}=require('../core/video-generation.cjs');
  const {nativeModels,videoChoices}=require('../core/video-settings.cjs');
  const ref={mimeType:'image/png',bytes:Buffer.from('fixture')};
  const make=(protocol,model,seconds,mode='text',extra={})=>videoBody({prompt:'海面',videoMode:mode,seconds,...extra},model,
    mode==='text'?[]:mode==='first'?[ref]:[ref,ref],protocol);
  const ark=nativeModels.ark;
  for(const [model,max] of [[ark[0],30],[ark[1],15],[ark[2],15],[ark[3],12]]){
    assert.equal(make('ark',model,max).duration,max);
    assert.throws(()=>make('ark',model,max+1),/时长/);
  }
  assert.throws(()=>make('ark',ark[2],5,'text',{videoResolution:'1080p'}),/分辨率/);
  assert.throws(()=>make('ark',ark[3],5,'references'),/输入方式/);
  assert.equal(make('ark',ark[0],10,'frames').ratio,'adaptive');
  for(const model of nativeModels.minimax.filter(m=>m.startsWith('MiniMax-H3'))){
    const min=model.endsWith('Max')?5:4;
    const p=make('minimax',model,min,'references');
    assert.deepEqual(p.content.slice(1).map(i=>i.role),['reference_image','reference_image']);
    assert.equal(p.resolution,'768P');assert.equal(make('minimax',model,15,'first').ratio,'adaptive');
    assert.throws(()=>make('minimax',model,16),/时长/);assert.throws(()=>make('minimax',model,min-1),/时长/);
    if(model!=='MiniMax-H3')assert.throws(()=>make('minimax',model,8,'text',{videoResolution:'2K'}),/分辨率/);
    else assert.equal(make('minimax',model,8,'text',{videoResolution:'2K'}).resolution,'2K');
  }
  const fast='MiniMax-Hailuo-2.3-Fast',legacy='MiniMax-Hailuo-02';
  assert.throws(()=>make('minimax',fast,6,'text'),/输入方式/);
  assert.ok(make('minimax',fast,10,'first').first_frame_image);
  assert.throws(()=>make('minimax','MiniMax-Hailuo-2.3',6,'frames'),/输入方式/);
  assert.throws(()=>make('minimax',legacy,10,'frames',{videoResolution:'1080P'}),/分辨率/);
  assert.throws(()=>make('minimax',legacy,6,'text',{videoResolution:'512P'}),/分辨率/);
  assert.equal(make('minimax',legacy,6,'first',{videoResolution:'512P'}).resolution,'512P');
  assert.throws(()=>make('minimax','MiniMax-H3-Image',5),/模型 ID/);
  assert.deepEqual(videoChoices('', 'ark').models,ark);
});

test('third-party video models keep gateway IDs and path prefixes, and an uncertain creation is never repeated',async t=>{
  const {matchVideoModel,videoChoices}=require('../core/video-settings.cjs');
  const {videoBody}=require('../core/video-generation.cjs');
  const h3='team/MiniMax-H3-Highspeed',seedance='bytedance/seedance-2.0-fast';
  assert.equal(matchVideoModel(h3).model,'MiniMax-H3-Highspeed');
  assert.equal(matchVideoModel(seedance).model,'doubao-seedance-2-0-fast-260128');
  assert.equal(matchVideoModel('vendor/MiniMax-H3-Image'),undefined);
  assert.equal(matchVideoModel('vendor/hailuo-2.3-upscaler'),undefined);
  assert.deepEqual(videoChoices(h3,'minimax').resolutions,['768P','480P']);
  const still={mimeType:'image/png',bytes:Buffer.from('frame')};
  const legacy=videoBody({prompt:'镜头',seconds:6,videoMode:'first'},'relay/Hailuo-2.3-Fast',[still],'minimax');
  assert.ok(legacy.first_frame_image);assert.equal(legacy.model,'relay/Hailuo-2.3-Fast');

  const root=await fs.mkdtemp(path.join(await fs.realpath(require('node:os').tmpdir()),'tangram-relay-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const store=new ProjectStore(root);await store.init();
  const record=await store.create('第三方网关'),tasks=new TaskQueue(root);await tasks.init();
  const settings={baseUrl:'https://relay.invalid/custom/v1',apiKey:'fixture',videoModel:'other-default',videoProtocol:'auto'};
  const service=new WorkflowService(store,{readPrivate:async()=>settings},tasks),desk=workflowNode('video',{x:0,y:0});
  Object.assign(desk.data,{model:h3,prompt:'海岸',seconds:10,videoRatio:'9:16',videoResolution:'768P'});
  const doc={...record.document,tugouCanvas:{version:1,nodes:[desk],edges:[],viewport:{x:0,y:0,zoom:1}}};
  let scenario,posts;
  t.mock.method(global,'fetch',async(address,init={})=>{
    const url=new URL(address);
    if(url.hostname==='cdn.invalid'){
      assert.equal(new Headers(init.headers).has('Authorization'),false);
      return new Response(require('./workflow-fixtures.cjs').video);
    }
    assert.equal(url.origin,'https://relay.invalid');
    if(init.method==='POST'){
      const body=JSON.parse(init.body);posts.push(url.pathname);assert.equal(body.model,desk.data.model);
      if(url.pathname==='/custom/v1/videos'){
        assert.equal(body.seconds,'10');assert.equal(body.resolution,'720p');assert.equal(body.ratio,'9:16');assert.equal(body.size,'720x1280');
        return Response.json({status:'completed',video_url:'https://cdn.invalid/result.mp4'});
      }
      if(scenario==='missing')return new Response('404 page not found',{status:404});
      if(scenario==='timeout')throw new DOMException('simulated response timeout','TimeoutError');
      if(scenario==='throttled')return new Response('',{status:429});
      if(scenario==='bad-model')return Response.json({error:{code:'model_not_found'}},{status:404});
      if(scenario==='unknown-result')return new Response('?',{status:200});
      assert.equal(body.model,h3);assert.equal(body.duration,10);assert.equal(body.ratio,'9:16');return Response.json({task_id:'123'});
    }
    assert.equal(url.pathname,'/custom/v2/query/video_generation/123');
    if(scenario==='lost-task')return new Response('Not Found',{status:404});
    return Response.json({task:{status:'succeeded',content:{url:'https://cdn.invalid/result.mp4'}}});
  });
  for(scenario of ['native','missing','timeout','throttled','bad-model','unknown-result','lost-task']){
    posts=[];const ark=scenario==='missing';
    Object.assign(desk.data,{model:ark?seedance:h3,videoResolution:ark?'720p':'768P'});
    const task=await service.start(record.id,doc,desk.id);await tasks.execution;
    const entry=tasks.list().find(v=>v.id===task.id);
    assert.deepEqual(posts,ark?['/custom/api/v3/contents/generations/tasks','/custom/v1/videos']:['/custom/v2/video_generation'],scenario);
    assert.equal(entry.status,['native','missing'].includes(scenario)?'completed':'failed',scenario+' '+entry.message);
  }
});
