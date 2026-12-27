const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {status,login,generate}=require('../core/dreamina-cli.cjs');
const projectId='49c627a0-844a-44f2-b993-195522e0aee0',nodeId='node_draft';
const fail=message=>Object.assign(Error(message),{safeMessage:message});
const value=(args,flag)=>args[args.indexOf(flag)+1];
const envelope=data=>JSON.stringify({schemaVersion:'2',ok:true,data});

function fixture(videoMode,refs=[]){
  const request=videoMode?{mode:'video',model:'seedance_2.5',videoMode,seconds:5,ratio:'16:9',resolution:'720p'}:
    {mode:'image',model:'seedream_5.5',ratio:'1:1',resolution:'2K'};
  const subject={kind:'personal',userId:'123'};
  const state={calls:[],events:[],notices:[],space:{...subject},
    quote:{items:[{nodeId,maxCredits:17}],totalMaxCredits:17,consumptionSubject:subject,confirmable:true,confirmationRequired:true}};
  const ctx={request:{...request,prompt:'--run {{uri:private}}'},refs,output:path.resolve('output'),fail,
    async approve(text){state.events.push('approve');state.notices.push(text);},
    async submitting(){state.events.push('submitting');},
    async receipt(data){state.events.push('receipt');state.saved=data;},
    async run(args){
      const name=args.slice(0,2).join(' ');
      state.calls.push(args);state.events.push(name);
      if(state.breakAt===name)throw Object.assign(Error('PRIVATE'),{output:'PRIVATE'});
      const id=value(args,'--submit-id');
      return envelope({
        'space current':state.space,'canvas create':{project:{projectId}},
        'resource upload':{nodeId:'node_'+refs.indexOf(value(args,'--file'))},
        'node create':{node:{nodeId}},'node quote':state.quote,
        'node confirm':{creditCeiling:17,creditConfirmationToken:'PRIVATE'},
        'node run':{items:[{submitId:id,nodeId,state:'ACCEPTED'}]},
        'operation wait':{operationRef:args[2],state:'succeeded',resources:[{state:state.outcome||'succeeded',resourceId:'resource_123-0'}]},
        'resource download':{resourceId:'resource_123-0',path:'PRIVATE'}
      }[name]);
    }};
  return {ctx,state};
}

test('即梦只公开登录状态和区域，非交互授权必须使用本次 deviceCode 等待完成',async()=>{
  const calls=[];
  const ctx={fail,run:async args=>{
    calls.push(args);
    if(args[1]==='status')return envelope({loggedIn:true,region:'cn',profile:'PRIVATE'});
    if(args[1]==='login')return envelope({status:'authorization_required',challenge:{deviceCode:'device',userCode:'user'}});
    return envelope({status:'logged_in',state:{loggedIn:true}});
  }};
  assert.deepEqual(await status(ctx),{loggedIn:true,region:'cn'});
  await login(ctx);
  assert.equal(calls[1].includes('--no-browser'),false);
  assert.deepEqual(calls[2].slice(0,6),['auth','wait','--device-code','device','--timeout','5m']);
  ctx.run=async()=>envelope({status:'authorization_required'});
  await assert.rejects(login(ctx),/授权未完成/);
  ctx.run=async()=>'PRIVATE';
  await assert.rejects(status(ctx),e=>e.safeMessage.includes('登录状态')&&!e.message.includes('PRIVATE'));
});

test('即梦只保存一个草稿，确认报价和保存恢复凭据后才生成，拒绝从提示词注入引用',async()=>{
  const {ctx,state}=fixture();
  await generate(ctx);
  assert.deepEqual(state.events,['space current','canvas create','node create','node quote','approve','node confirm',
    'submitting','receipt','node run','operation wait','resource download']);
  const [,,draft,,confirm,run,wait,download]=state.calls;
  assert.equal(value(draft,'--mode'),'t2i');
  assert.ok(draft.includes('--prompt=--run \\{{uri:private}}'));
  assert.ok(!state.calls.flat().some(arg=>['--yes','--use','--run'].includes(arg)));
  for(const args of state.calls.slice(2))assert.equal(value(args,'--project-id'),projectId);
  assert.match(state.notices[0],/17 积分/);
  assert.equal(value(confirm,'--credit-ceiling'),'17');
  assert.equal(value(run,'--credit-token'),'PRIVATE');
  assert.deepEqual(state.saved,{id:value(run,'--submit-id'),projectId});
  assert.equal(wait[2],state.saved.id);
  assert.equal(download[2],'resource_123-0');
  assert.equal(value(download,'--output'),path.join(ctx.output,'result.bin'));
});

test('即梦图生图、文生视频、首帧、首尾帧、参考视频使用独立参数，上传顺序不变',async()=>{
  for(const [mode,n,type] of [[null,2,'i2i'],['text',0,'t2v'],['first',1,'first_last_frame'],['frames',2,'first_last_frame'],['references',2,'m2v']]){
    const refs=['a.png','b.png'].slice(0,n);
    const {ctx,state}=fixture(mode,refs);
    if(type==='first_last_frame')ctx.request.ratio='adaptive';
    await generate(ctx);
    const draft=state.calls.find(a=>a[0]==='node'&&a[1]==='create');
    assert.equal(value(draft,'--mode'),type);
    assert.equal(draft.includes('--ratio'),type!=='first_last_frame');
    assert.deepEqual(draft.filter(a=>a.startsWith('node:')),refs.map((_,i)=>'node:node_'+i));
    if(mode)assert.equal(value(draft,'--duration'),'5');
  }
});

test('即梦取消批准、无法报价或账号不匹配均不得扣费，团队上传前必须获准',async()=>{
  for(const reason of ['team','cancel','missing','mismatch']){
    const {ctx,state}=fixture('frames',['a.png','b.png']);
    if(reason==='team')Object.assign(state.space,{kind:'team',team:{teamId:'89',name:'团队'}});
    if(reason==='cancel'||reason==='team')ctx.approve=async()=>{throw fail('已取消');};
    if(reason==='missing')delete state.quote.items[0].maxCredits;
    if(reason==='mismatch')state.quote.consumptionSubject.userId='321';
    await assert.rejects(generate(ctx),/已取消|报价/);
    assert.ok(!state.events.includes('node confirm')&&!state.saved);
    if(reason==='team')assert.deepEqual(state.events,['space current']);
  }
});

test('即梦零积分免确认时不申请令牌，反斜杠和连续花括号不能引入额外素材',async()=>{
  const {ctx,state}=fixture();
  ctx.request.prompt='\\{{uri:private}} {{{res:resource_123}}';
  Object.assign(state.quote,{totalMaxCredits:0,items:[{nodeId,maxCredits:0}],confirmationRequired:false});
  await generate(ctx);
  assert.ok(state.calls[2].includes('--prompt='+'\\'.repeat(3)+'{{uri:private}} \\{\\{{res:resource_123}}'));
  assert.ok(!state.events.includes('node confirm')&&!state.events.includes('approve'));
  assert.ok(!state.calls.flat().includes('--credit-token'));
});

test('即梦提交回包丢失后重试仅查询和下载原任务，生成失败或非法回执不下载',async()=>{
  const {ctx,state}=fixture('text');
  state.breakAt='node run';
  await assert.rejects(generate(ctx),e=>e.safeMessage.includes('原任务')&&!e.message.includes('PRIVATE'));
  ctx.resume=state.saved;
  state.calls=[];
  await generate(ctx);
  assert.deepEqual(state.calls.map(a=>a.slice(0,2).join(' ')),['operation wait','resource download']);
  assert.equal(state.calls[0][2],state.saved.id);
  state.outcome='failed';
  await assert.rejects(generate(ctx),/生成失败/);
  assert.equal(state.calls.length,3);
  ctx.resume={id:'--help',projectId};
  await assert.rejects(generate(ctx),/编号无效/);
  assert.equal(state.calls.length,3);
});
