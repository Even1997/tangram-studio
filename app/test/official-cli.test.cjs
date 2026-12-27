const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {OfficialCli,officialSpec,findCli}=require('../core/official-cli.cjs');
const {providers}=require('../core/official-providers.cjs');
const {ProjectStore}=require('../core/storage.cjs');
const {TaskQueue}=require('../core/tasks.cjs');
const {WorkflowService}=require('../core/workflow-service.cjs');
const {workflowNode}=require('../core/workflow-nodes.cjs');
const {validate}=require('../core/automation-commands.cjs');
const {fixture}=require('./official-cli-fixture.cjs');
const newProviders=providers.filter(p=>p.image);

test('Kling discovery follows only a known npm package and never executes a command shim',async t=>{
  const bin=path.join(os.tmpdir(),'mock-npm'),win=process.platform==='win32';
  const original=process.env.PATH;
  process.env.PATH=bin;t.after(()=>{process.env.PATH=original;});
  t.mock.method(fs,'access',async()=>{});
  t.mock.method(fs,'stat',async()=>({isFile:()=>true}));
  for(const region of ['cn','global']){
    const script=path.join(bin,'node_modules','@klingai','cli-'+region,'dist','cli.js');
    const reader=win?t.mock.method(fs,'readFile',async file=>{
      assert.equal(file,path.join(bin,'kling.cmd'));
      return '"%dp0%\\node_modules\\@klingai\\cli-'+region+'\\dist\\cli.js" %*';
    }):t.mock.method(fs,'realpath',async()=>script);
    assert.deepEqual(await findCli('kling-cli'),{file:process.execPath,script,region});
    reader.mock.restore();
  }
  t.mock.method(fs,win?'readFile':'realpath',async()=>'/unknown/bin/kling');
  assert.equal(await findCli('kling-cli'),undefined);
});

async function setup(t,model,mode='image'){
  const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'official-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const projects=new ProjectStore(root);await projects.init();
  const project=await projects.create('官方 CLI'),tasks=new TaskQueue(root);await tasks.init();
  const runtime=fixture(),state=runtime.state;
  state.approvals=[];
  const cli=new OfficialCli(async data=>{state.approvals.push(data);return state.decline!==state.approvals.length;},runtime);
  const desk=workflowNode(mode==='video'?'video':'config',{x:0,y:0});
  Object.assign(desk.data,{model,prompt:'--output=other & \n镜头移动',size:'auto'});
  const doc={...project.document,tugouCanvas:{version:1,nodes:[desk],edges:[],viewport:{x:0,y:0,zoom:1}}};
  const service=new WorkflowService(projects,{readPrivate:()=>assert.fail('must not read shared credentials')},tasks,()=>({width:8,height:8}),cli);
  const start=()=>service.start(project.id,doc,desk.id);
  const complete=async job=>{const {id}=await job;await tasks.execution;return tasks.list().find(t=>t.id===id);};
  return {runtime,cli,root,projects,tasks,service,desk,state,start,complete};
}
test('official account discovery and login expose only status and fixed site codes',async()=>{
  const runtime=fixture(),{state}=runtime,cli=new OfficialCli(()=>false,runtime);
  for(const {id} of newProviders){
    state.available=false;state.loggedIn=false;
    assert.deepEqual(await cli.status(id),{installed:false,loggedIn:false});
    state.available=true;
    assert.equal((await cli.status(id)).loggedIn,false);
    const success=await cli.login(id,'--flag');
    assert.equal(success.loggedIn,true);assert.doesNotMatch(JSON.stringify(success),/PRIVATE/);
  }
  assert.ok(!state.calls.some(c=>c.args.includes('--flag')));
  await assert.rejects(cli.login('__proto__'),/官方 CLI/);
});
test('official profiles validate mode, reference limits, masks, tiers, duration, and strict MCP inputs',()=>{
  const config={mode:'image',count:1,prompt:'test',references:[],model:'libtv-cli'};
  assert.throws(()=>officialSpec({...config,count:2}),/1 张/);
  assert.throws(()=>officialSpec({...config,model:'happywan-cli'}),/不支持/);
  assert.throws(()=>officialSpec({...config,mode:'text'}),/不支持/);
  assert.throws(()=>officialSpec({...config,references:[{maskId:'mask'}]}),/局部生图/);
  assert.throws(()=>officialSpec({...config,references:[{},{},{}]}),/2 张/);
  assert.throws(()=>officialSpec({...config,imageResolution:'8K'}),/分辨率/);
  for(const {id,video} of providers){
    validate('canvas.update',{id:'node',properties:{model:id,seconds:video.max}});
    for(const seconds of [video.min-1,video.max+1])assert.throws(()=>validate('canvas.update',{id:'node',properties:{model:id,seconds}}));
  }
});
for(const {id,label} of newProviders){
  test(label+' both generation modes round trip through the queue without sending credentials or retaining temporary files',async t=>{
    for(const mode of ['image','video']){
      const {state,root,start,complete}=await setup(t,id,mode);
      const task=await complete(start());
      assert.equal(task.status,'completed',task.message);assert.equal(task.cliProvider,id);
      assert.equal(state.approvals.length,id==='dreamina-cli'?2:1);
      assert.deepEqual(state.submissions,[id]);
      const result=await fs.readFile(path.join(root,'results',task.id+'.json'),'utf8');
      assert.equal(JSON.parse(result).assets[0].kind,mode);
      const request=await fs.readFile(path.join(root,'requests',task.id+'.json'),'utf8');
      assert.doesNotMatch(JSON.stringify(task)+result+request,/PRIVATE/);
      assert.ok(state.calls.some(c=>c.args.some(s=>s.startsWith('--prompt=--output=other &'))));
      await assert.rejects(fs.stat(state.calls.at(-1).cwd),{code:'ENOENT'});
    }
  });
  test(label+' resumes the same remote work from disk after failed download even on a second retry',async t=>{
    const {state,root,projects,service,cli,start,complete}=await setup(t,id,'video');
    state.downloadError=true;
    const first=await complete(start()),second=await complete(service.retry(first.id));
    assert.equal(first.status,'failed');assert.equal(second.status,'failed');
    assert.ok(first.cliReceipt.id);assert.deepEqual(first.cliReceipt,second.cliReceipt);
    assert.doesNotMatch(first.message,/PRIVATE/);
    const restarted=new TaskQueue(root);await restarted.init();
    const saved=new WorkflowService(projects,service.connections,restarted,null,cli);
    state.downloadError=false;
    const third=await saved.retry(second.id);await restarted.execution;
    assert.equal(restarted.list().find(t=>t.id===third.id).status,'completed');
    assert.deepEqual(state.submissions,[id]);assert.equal(state.approvals.length,id==='dreamina-cli'?2:1);
  });
}
test('declining upload or a Dreamina quote cancels with no billable command and no output placeholder',async t=>{
  for(const step of [1,2]){
    const {state,start,complete}=await setup(t,'dreamina-cli');
    state.decline=step;
    const task=await complete(start());
    assert.equal(task.status,'cancelled');assert.equal(task.context.outputNodes,false);
    assert.equal(state.submissions.length,0);assert.equal(state.approvals.length,step);
    if(step===1)assert.deepEqual(state.calls.map(c=>c.args[0]),['auth']);
    else assert.match(state.approvals[1].notice,/10 积分/);
  }
});
test('Kling checks the catalog and never repeats ambiguous submissions or crosses regional packages',async t=>{
  const {state,service,start,complete}=await setup(t,'kling-cli');
  state.noModels=true;
  assert.match((await complete(start())).message,/暂不支持/);
  assert.equal(state.submissions.length,0);
  state.noModels=false;state.unknown=true;
  const ambiguous=await complete(start());
  await assert.rejects(service.retry(ambiguous.id),/不确定/);
  state.unknown=false;state.lost=true;state.downloadError=true;
  const task=await complete(start());
  assert.equal(task.cliReceipt.id,'9223372036854775900');
  state.downloadError=false;state.region='global';
  const wrong=await complete(service.retry(task.id));assert.match(wrong.message,/站点/);
  state.region='cn';assert.equal((await complete(service.retry(wrong.id))).status,'completed');
  assert.equal(state.submissions.length,2);
});
test('Kling first and last frames, multi-image references, and adaptive ratios are distinct',async()=>{
  const client=require('../core/kling-cli.cjs');
  for(const [videoMode,refs,tool] of [['first',['a'],'image_to_video'],['frames',['a','b'],'image_to_video'],['references',['a','b'],'omni_ref_video']]){
    const {run,state}=fixture(),ctx={run:(args,opts={})=>args[0]==='query_tasks'?JSON.stringify({ok:true,body:{}}):run('kling-cli',args,opts),
      request:{mode:'video',model:'kling-video-v4_0',videoMode,prompt:'test',seconds:5,resolution:'720p',ratio:videoMode==='references'?'16:9':'adaptive'},
      refs,fail:Error,submitting:async()=>{},receipt:async()=>{},output:'out'};
    await client.status(ctx);await client.generate(ctx);
    const args=state.calls.at(-1).args;
    assert.equal(args[0],tool);assert.equal(args.includes('--tailImage'),videoMode==='frames');
    assert.equal(args.includes('--aspectRatio'),videoMode==='references');
    assert.equal(args.filter(a=>a==='--image').length,videoMode==='references'?2:1);
  }
});
test('LibTV blocks cancellation and local deadlines only while the official process writes the cloud result',async t=>{
  const {state,tasks,start,complete}=await setup(t,'libtv-cli','video');
  let notify,finish;
  const running=new Promise(r=>{notify=r;});
  state.waitWrite=()=>new Promise(r=>{finish=r;notify();});
  const task=await start();await running;
  try{
    assert.equal(state.calls.at(-1).timeout,0);
    await assert.rejects(tasks.cancel(task.id),/写回/);
  }finally{finish();}
  assert.equal((await complete(task)).status,'completed');
});
test('cancellation after submission leaves a retryable receipt and corrupt files are never published',async t=>{
  const {state,tasks,start,service,complete}=await setup(t,'kling-cli');
  let notify;
  const running=new Promise(r=>{notify=r;});
  state.hold=signal=>new Promise((_,reject)=>{notify();signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
  const task=await start();await running;await tasks.cancel(task.id);
  assert.equal((await complete(task)).status,'cancelled');
  state.hold=null;state.corrupt=true;
  const invalid=await complete(service.retry(task.id));assert.equal(invalid.status,'failed');assert.ok(!invalid.resultId);
  state.corrupt=false;
  assert.equal((await complete(service.retry(invalid.id))).status,'completed');assert.equal(state.submissions.length,1);
});
