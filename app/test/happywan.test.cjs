const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {HappyWan,videoSpec}=require('../core/happywan.cjs');
const {WorkflowService}=require('../core/workflow-service.cjs');
const {TaskQueue}=require('../core/tasks.cjs');
const {ProjectStore}=require('../core/storage.cjs');
const {workflowNode}=require('../core/workflow-nodes.cjs');
const {validate}=require('../core/automation-commands.cjs');
const {HAPPY_WAN_MODEL:model,resolveVideoProtocol,videoChoices}=require('../core/video-settings.cjs');
const id='90071992547409931234',movie=Buffer.from('000000186674797069736f6d00000000','hex');
const response=(command,result)=>JSON.stringify({ok:true,schemaVersion:1,command,result});
const reject=(code,command)=>{throw Object.assign(Error('PRIVATE'),{output:JSON.stringify({ok:false,schemaVersion:1,command,error:{code,message:'PRIVATE'}})});};

function fixture(){
  const state={calls:[],region:'cn',approved:true,confirmations:[]};
  const cli=new HappyWan(async info=>{state.confirmations.push(info);return state.approved;},{
    find:async()=>state.missing?undefined:'happywan',
    async run(file,args,{cwd,signal}){
      const [cmd]=args;
      state.calls.push(args);
      if(cmd==='login')state.region=args[args.indexOf('--region')+1];
      if(cmd==='whoami')return response(cmd,{activeRegion:state.region,regions:{[state.region]:{loggedIn:true,token:'PRIVATE'}}});
      if(args.includes('--dry-run')){
        state.prompt=await fs.readFile(path.join(cwd,'prompt.txt'),'utf8');state.dir=cwd;
        return response(cmd,{model:'happywan',dryRun:true,creditNotice:'按积分计费'});
      }
      if(args.includes('--yes')){
        if(state.unknown)reject('SUBMIT_OUTCOME_UNKNOWN',cmd);
        if(state.full)reject('QUEUE_FULL',cmd);
        return response(cmd,{taskId:id});
      }
      if(cmd==='task'&&state.wait)return new Promise((resolve,reject)=>{
        state.wait();signal.addEventListener('abort',()=>setTimeout(()=>reject(signal.reason),40),{once:true});
      });
      if(cmd==='download'){
        if(state.downloadError)reject('DOWNLOAD_FAILED',cmd);
        const dir=args[args.indexOf('--output-dir')+1];
        if(!state.remotePath)await fs.writeFile(path.join(dir,'video.mp4'),state.badVideo?Buffer.from('not a video file'):movie);
        return response(cmd,{downloads:[{path:state.remotePath||'video.mp4'}]});
      }
      return response(cmd,{});
    }
  });
  return {cli,state};
}

async function setup(t){
  const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'happywan-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const projects=new ProjectStore(root);await projects.init();
  const project=await projects.create('HappyWan'),tasks=new TaskQueue(root);await tasks.init();
  const {cli,state}=fixture(),desk=workflowNode('video',{x:0,y:0});
  Object.assign(desk.data,{model,prompt:'云海 & --region global',seconds:45});
  const document={...project.document,tugouCanvas:{version:1,nodes:[desk],edges:[],viewport:{x:0,y:0,zoom:1}}};
  const service=new WorkflowService(projects,{readPrivate:()=>assert.fail('must not read API keys')},tasks,null,cli);
  const start=()=>service.start(project.id,document,desk.id);
  const complete=async promise=>{const {id}=await promise;await tasks.execution;return tasks.list().find(x=>x.id===id);};
  return {root,cli,state,desk,tasks,service,start,complete};
}

test('HappyWan login accepts only official regions and returns no credential fields',async()=>{
  const {cli,state}=fixture();
  state.missing=true;assert.equal((await cli.status()).installed,false);assert.equal(state.calls.length,0);
  await assert.rejects(cli.login('--help'),/站点/);
  state.missing=false;state.region=null;assert.equal((await cli.status()).loggedIn,false);
  assert.deepEqual(await cli.login('global'),{installed:true,loggedIn:true,region:'global'});
  assert.deepEqual(state.calls[1],['login','--region','global','--timeout','300','--json']);
  cli.run=()=>reject('LOGIN_TIMEOUT','login');await assert.rejects(cli.login('cn'),e=>/登录超时/.test(e.message)&&!e.message.includes('PRIVATE'));
  cli.run=async()=>'PRIVATE';await assert.rejects(cli.status(),/未返回有效结果/);
});

test('HappyWan uses explicit model selection and duration limits without claiming ordinary API IDs',async t=>{
  assert.equal(resolveVideoProtocol('','json','happywan'),'json');
  assert.equal(resolveVideoProtocol('','ark',model),model);
  assert.deepEqual(videoChoices(model,model,{videoMode:'frames'}).ratios,['adaptive']);
  for(const seconds of [3,45])validate('canvas.update',{id:'n',properties:{model,seconds}});
  for(const seconds of [2,46])assert.throws(()=>validate('canvas.update',{id:'n',properties:{model,seconds}}));
  assert.throws(()=>videoSpec({prompt:'x',seconds:5,videoResolution:'4k'}),/分辨率/);
  const {service,desk,start}=await setup(t);
  desk.data.model='';desk.data.seconds=5;
  service.connections.readPrivate=async()=>({baseUrl:'https://unused.invalid',apiKey:'PRIVATE',videoModel:model});
  await assert.rejects(start(),/专用模型/);
});

test('frame and reference inputs use generated filenames and preserve image order',async t=>{
  const {cli,state,root}=await setup(t),signal=new AbortController().signal;
  const bytes=Buffer.from('89504e470d0a1a0a','hex');
  for(const [mode,count,tail] of [['first',1,['--first-frame','image-0.png']],['frames',2,['--first-frame','image-0.png','--last-frame','image-1.png']],['references',2,['--images','image-0.png','--images','image-1.png']]]){
    const cwd=await fs.mkdtemp(path.join(root,'stage-'));
    const spec=videoSpec({prompt:'图',videoMode:mode,seconds:5,videoRatio:'9:16'});
    await cli.submit({file:'happywan',cwd,signal,region:'cn',spec,refs:Array(count).fill({bytes}),prompt:'图',journal:{context:{}},persist:async()=>{}});
    const args=state.calls.at(-1);
    assert.equal(args[args.indexOf('--count')+1],'1');
    assert.deepEqual(args.slice(-tail.length-2,-2),tail);
    assert.equal(args[0],mode==='references'?'omni2video':'frame2video');
    assert.equal(args.includes('--aspect-ratio'),mode==='references');
  }
});

test('no CLI, signed out or declined never submits a paid request',async t=>{
  const {start,complete,state}=await setup(t);
  state.missing=true;assert.match((await complete(start())).message,/未检测到/);
  state.missing=false;state.region=null;assert.match((await complete(start())).message,/登录/);
  state.region='cn';state.approved=false;
  const declined=await complete(start());
  assert.match(declined.message,/未确认/);assert.equal(declined.status,'cancelled');assert.equal(declined.context.outputNodes,false);
  assert.equal(state.confirmations[0].notice,'按积分计费');
  assert.equal(state.calls.filter(args=>args.includes('--yes')).length,0);
  await assert.rejects(fs.stat(state.dir),{code:'ENOENT'});
});

test('retry resumes the same opaque remote task and downloads one validated file',async t=>{
  const {root,state,start,complete,service,tasks}=await setup(t);
  state.downloadError=true;
  const failed=await complete(start());
  assert.equal(failed.remoteId,id);assert.match(failed.message,/下载失败/);
  state.region='global';
  const wrongSite=await complete(service.retry(failed.id));assert.match(wrongSite.message,/站点/);
  state.region='cn';state.downloadError=false;
  const done=await complete(service.retry(wrongSite.id));
  assert.equal(done.status,'completed');assert.equal(state.confirmations.length,1);
  const result=JSON.parse(await fs.readFile(path.join(root,'results',done.id+'.json')));
  assert.deepEqual(await fs.readFile(path.join(root,'resources',result.assets[0].resource)),movie);
  assert.equal(state.calls.filter(args=>args.includes('--yes')).length,1);
  assert.equal(state.prompt,'云海 & --region global');assert.ok(!JSON.stringify(state.calls).includes('云海'));
  assert.ok(state.calls.filter(a=>a[0]==='task'||a[0]==='download').every(a=>a[1]===id));
  assert.ok(!JSON.stringify(tasks.list()).includes('PRIVATE'));
  await assert.rejects(fs.stat(state.dir),{code:'ENOENT'});
});

test('unknown submission is never retried or sent to an HTTP gateway',async t=>{
  const {state,start,complete,service}=await setup(t);state.unknown=true;
  const task=await complete(start());assert.match(task.message,/不确定/);
  await assert.rejects(service.retry(task.id),/避免重复扣费/);
  assert.equal(state.calls.filter(args=>args.includes('--yes')).length,1);
});

test('explicit rejection allows another user-approved attempt',async t=>{
  const {state,start,complete,service}=await setup(t);state.full=true;
  const task=await complete(start());assert.match(task.message,/队列已满/);
  state.full=false;
  assert.equal((await complete(service.retry(task.id))).status,'completed');
  assert.equal(state.confirmations.length,2);
});

test('shutdown cleans inputs, and a new process can resume without another submission',async t=>{
  const {state,start,tasks,root,service,cli}=await setup(t);
  const polling=new Promise(resolve=>{state.wait=resolve;});
  const task=await start();await polling;
  await assert.rejects(fs.stat(state.dir),{code:'ENOENT'});
  await tasks.shutdown();
  await assert.rejects(fs.stat(path.dirname(state.dir)),{code:'ENOENT'});
  const restarted=new TaskQueue(root);await restarted.init();state.wait=null;
  const recovered=new WorkflowService(service.projects,service.connections,restarted,null,cli);
  const next=await recovered.retry(task.id);await restarted.execution;
  assert.equal(restarted.list().find(t=>t.id===next.id).status,'completed');
  assert.equal(state.calls.filter(args=>args.includes('--yes')).length,1);
});

test('cancelling local wait preserves the remote task for recovery',async t=>{
  const {state,start,complete,service,tasks}=await setup(t);
  const polling=new Promise(resolve=>{state.wait=resolve;});
  const task=await start();await polling;
  await tasks.cancel(task.id);await tasks.execution;state.wait=null;
  assert.equal((await complete(service.retry(task.id))).status,'completed');
  assert.equal(state.calls.filter(args=>args.includes('--yes')).length,1);
});

test('reject external download paths and invalid video payloads',async t=>{
  const {state,root,start,complete,service}=await setup(t);
  state.remotePath=path.join(root,'tasks.json');
  const task=await complete(start());assert.match(task.message,/未下载有效视频/);
  state.remotePath=null;state.badVideo=true;
  assert.match((await complete(service.retry(task.id))).message,/MP4/);
  assert.deepEqual(await fs.readdir(path.join(root,'resources')),[]);
});
