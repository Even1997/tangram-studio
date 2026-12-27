const test=require('node:test'),assert=require('node:assert/strict');
const {status,login,generate}=require('../core/libtv-cli.cjs');
const fail=message=>Object.assign(Error(message),{safeMessage:message});
const project='cc0e4e6c-6b3a-40aa-a6d1-88de2ed060b8',node='node_2',id='90071992547409931234';
const request={mode:'image',model:'nebula-ultra',prompt:'--verbose & 画一朵花',ratio:'1:1',resolution:'2K'};
const video={...request,mode:'video',model:'star-video2',resolution:'720p',ratio:'16:9',seconds:5};
const privateError=()=>{throw Object.assign(Error('PRIVATE'),{output:'PRIVATE'});};

function fixture(){
  const calls=[],receipts=[];
  return {calls,receipts,fail,request,refs:[],output:'output',
    async submitting(){calls.push(['submitting']);},
    async receipt(value){receipts.push(value);calls.push(['receipt']);},
    async run(args,options){
      calls.push(args);
      const [cmd]=args;
      if(cmd==='project')return JSON.stringify({projectMeta:{uuid:project}});
      if(cmd==='upload')return JSON.stringify({nodeKey:'ref'+args[1].at(-1)});
      if(cmd==='node'&&args.includes('create'))return JSON.stringify({nodeKey:node});
      if(cmd==='node'&&args.includes('--run')){
        assert.deepEqual(receipts,[{id:node,project,node}]);
        if(this.interrupted)privateError();
        return JSON.stringify({ok:true,status:this.status??2,taskId:id,url:['PRIVATE']});
      }
      if(cmd==='download'){
        if(this.member&&args.at(-1)==='true'){options.onStderrLine('会员请传 --watermark false');privateError();}
        if(this.downloadFailed)privateError();
        return 'PRIVATE';
      }
      assert.fail('Unexpected LibTV command');
    }
  };
}

test('LibTV status reveals only local login state and login uses the official browser flow',async()=>{
  const calls=[],ctx={fail,async run(args){
    calls.push(args);
    return JSON.stringify({auth:{loggedIn:true,token:'PRIVATE',userUuid:'PRIVATE'}});
  }};
  assert.deepEqual(await status(ctx),{loggedIn:true});
  assert.equal(await login(ctx),undefined);
  assert.deepEqual(calls,[['status'],['login','web','--open']]);
  ctx.run=async()=>'{"auth":{"loggedIn":false}}';
  assert.deepEqual(await status(ctx),{loggedIn:false});
  ctx.run=async()=>'PRIVATE';
  await assert.rejects(status(ctx),e=>e.safeMessage&&!e.message.includes('PRIVATE'));
  ctx.run=privateError;
  await assert.rejects(login(ctx),e=>e.safeMessage&&!e.message.includes('PRIVATE'));
});

test('LibTV submits exactly once after journaling a new project and node',async()=>{
  const ctx=fixture();
  await generate(ctx);
  assert.deepEqual(ctx.calls,[
    ['project','create','七巧 · 图片','-w','0','--team-id','0'],
    ['node','--x','600','create','图片','-p',project,'-t','image','--prompt='+request.prompt,
      '-s','model=LibNano Pro','-s','count=1','-s','ratio=1:1','-s','quality=2K'],
    ['submitting'],['receipt'],['node',node,'-p',project,'--run'],['receipt'],
    ['download','-p',project,'-n',node,'-o',ctx.output,'--watermark','true']
  ]);
  assert.deepEqual(ctx.receipts,[{id:node,project,node},{id,project,node}]);
});

test('LibTV passes ordered reference nodes and exact generation parameters',async()=>{
  for(const [mode,count,kind] of [['text',0,'text2video'],['first',1,'frames2video'],['frames',2,'frames2video'],['references',2,'mixed2video'],['image',1]]){
    const ctx=fixture();
    ctx.refs=['A & B.png','末帧.png'].slice(0,count);
    if(kind)ctx.request={...video,videoMode:mode,ratio:kind==='frames2video'?'adaptive':'16:9'};
    await generate(ctx);
    const create=ctx.calls.find(a=>a[0]==='node'&&a.includes('create'));
    assert.deepEqual(ctx.calls.filter(a=>a[0]==='upload').map(a=>a[a.indexOf('-f')+1]),ctx.refs);
    assert.deepEqual(create.flatMap((v,i)=>v==='--left'?[create[i+1]]:[]),['ref1','ref2'].slice(0,count));
    if(kind)for(const value of ['model=Seedance 2.0','modeType='+kind,'ratio='+ctx.request.ratio,'resolution=720p','duration=5'])
      assert.ok(create.includes(value),value);
  }
});

test('LibTV interrupted runs and failed downloads resume only the existing node',async()=>{
  for(const reason of ['interrupted','downloadFailed']){
    const ctx=fixture();
    ctx[reason]=true;
    await assert.rejects(generate(ctx),e=>e.safeMessage&&!e.message.includes('PRIVATE'));
    const retry=fixture();
    retry.resume=ctx.receipts.at(-1);
    retry.member=true;
    await generate(retry);
    assert.deepEqual(retry.calls,['true','false'].map(w=>['download','-p',project,'-n',node,'-o',retry.output,'--watermark',w]));
    assert.equal(ctx.calls.filter(a=>a[0]==='download').length,reason==='downloadFailed'?1:0);
  }
});

test('LibTV rejects malformed inputs, failed journaling and non-success status without resubmission',async()=>{
  const ctx=fixture();
  await assert.rejects(generate({...ctx,request:{...video,videoMode:'frames'}}),/参考图/);
  await assert.rejects(generate({...ctx,resume:{id,project,node:'--run'}}),/节点编号/);
  assert.equal(ctx.calls.length,0);
  await assert.rejects(generate({...ctx,receipt:async()=>{throw Error('journal');}}),/journal/);
  assert.equal(ctx.calls.some(a=>a.includes('--run')),false);
  ctx.status=3;
  await assert.rejects(generate(ctx),/未确认生成成功/);
  assert.equal(ctx.calls.some(a=>a[0]==='download'),false);
});
