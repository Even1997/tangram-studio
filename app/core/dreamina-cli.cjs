const path=require('node:path');
const {randomUUID}=require('node:crypto');
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const nodeIdPattern=/^node_[a-z0-9_-]{1,160}$/i;
const loginError='即梦授权未完成，请在浏览器中登录并确认授权后刷新';
const pending='即梦任务尚未取回，请核对即梦画布，重试只会查询原任务';
const quoteError='即梦报价或扣费账号无法确认，请核对当前空间、模型和积分';

async function call(ctx,args,message,timeout=30000){
  let result;
  try{result=JSON.parse(await ctx.run([...args,'--format','json','--non-interactive'],{timeout}));}
  catch{ctx.signal?.throwIfAborted();}
  if(result?.schemaVersion!=='2'||result.ok!==true||!result.data||typeof result.data!=='object')throw ctx.fail(message);
  return result.data;
}

async function status(ctx){
  const state=await call(ctx,['auth','status'],'无法读取即梦登录状态，请检查即梦画布 CLI');
  return {loggedIn:state.loggedIn===true,region:state.region==='cn'?'cn':undefined};
}

async function login(ctx){
  // The CLI opens the system browser. A device challenge is not a completed login.
  let auth=await call(ctx,['auth','login'],loginError);
  if(auth.status==='authorization_required'){
    const code=auth.challenge?.deviceCode;
    if(typeof code!=='string'||!code)throw ctx.fail(loginError);
    auth=await call(ctx,['auth','wait','--device-code',code,'--timeout','5m'],loginError,315000);
  }
  if(!['reused','logged_in'].includes(auth.status)||auth.state?.loggedIn===false)throw ctx.fail(loginError);
}

async function draft(ctx,projectId){
  const {mode,videoMode,model,prompt,resolution,ratio,seconds}=ctx.request;
  const type=mode==='image'?(ctx.refs.length?'i2i':'t2i'):
    videoMode==='references'?'m2v':ctx.refs.length?'first_last_frame':'t2v';
  // Escape every potential opening pair, including overlapping braces and existing escape characters.
  const text=prompt.replace(/(\\*)\{(?=\{)/g,'$1$1\\{');
  const args=['node','create',mode,'--project-id',projectId,'--title',mode==='image'?'生图':'视频','--mode',type,'--model',model,
    '--prompt='+text,'--resolution',resolution,'--count','1'];
  if(ratio!=='adaptive')args.push('--ratio',ratio);
  if(mode==='video')args.push('--duration',String(seconds));
  for(const file of ctx.refs){
    const error='即梦参考图上传失败，请核对图片格式和尺寸';
    const ref=await call(ctx,['resource','upload','--project-id',projectId,'--file',file,'--type','image','--as-node'],error,120000);
    if(!nodeIdPattern.test(ref.nodeId))throw ctx.fail(error);
    args.push('--ref','node:'+ref.nodeId);
  }
  const error='即梦未保存生成设置，请检查模型、提示词和参考图';
  const saved=await call(ctx,args,error,60000);
  if(!nodeIdPattern.test(saved.node?.nodeId))throw ctx.fail(error);
  return saved.node.nodeId;
}

async function submit(ctx){
  const space=await call(ctx,['space','current'],'请在即梦画布 CLI 中确认当前空间');
  const team=space.team;
  if(!space.userId||(space.kind==='team'&&!team))throw ctx.fail(quoteError);
  let target='个人空间';
  if(team){
    if(!/^\d{1,32}$/.test(team.teamId))throw ctx.fail(quoteError);
    target='团队「'+String(team.name||'').replace(/[\p{C}「」]/gu,'').slice(0,40)+'」('+team.teamId+')';
    await ctx.approve('将在即梦'+target+'新建画布并上传提示词和所选参考图，确认继续吗？',true);
  }
  const image=ctx.request.mode==='image';
  const canvas=await call(ctx,['canvas','create',image?'七巧生图':'七巧视频'],'即梦云画布创建失败，请检查当前空间权限');
  const projectId=canvas.project?.projectId;
  if(!uuid.test(projectId))throw ctx.fail('即梦画布编号无效');
  const nodeId=await draft(ctx,projectId);
  const args=['--project-id',projectId,'--node-id',nodeId];
  const quote=await call(ctx,['node','quote',...args],quoteError);
  const {totalMaxCredits:credits,consumptionSubject:subject,items}=quote;
  const sameAccount=s=>s?.userId===space.userId&&s.teamId===team?.teamId;
  if(!sameAccount(subject)||
    items?.length!==1||items[0]?.nodeId!==nodeId||items[0].error||items[0].maxCredits!==credits||
    !Number.isSafeInteger(credits)||credits<0||quote.confirmable===false)throw ctx.fail(quoteError);
  if(credits>0||quote.confirmationRequired!==false){
    await ctx.approve('即梦'+target+'生成 1 '+(image?'张图片':'段视频')+'，本次报价和授权上限为 '+credits+' 积分。确认生成吗？');
    const auth=await call(ctx,['node','confirm',...args,'--credit-ceiling',String(credits)],quoteError);
    if(auth.creditCeiling!==credits||typeof auth.creditConfirmationToken!=='string'||!auth.creditConfirmationToken||
      (auth.consumptionSubject&&!sameAccount(auth.consumptionSubject)))
      throw ctx.fail(quoteError);
    args.push('--credit-token',auth.creditConfirmationToken);
  }
  // Persist the official client-assigned submit ID before dispatch, including for lost responses.
  const receipt={id:randomUUID(),projectId};
  await ctx.submitting();
  await ctx.receipt(receipt);
  const result=await call(ctx,['node','run',...args,'--submit-id',receipt.id],pending,120000);
  const item=result.items?.[0];
  if(item?.submitId!==receipt.id||item.nodeId!==nodeId||!/^accepted$/i.test(item.state))throw ctx.fail(pending);
  return receipt;
}

async function generate(ctx){
  const {id,projectId}=ctx.resume||await submit(ctx);
  if(!uuid.test(id)||!uuid.test(projectId))throw ctx.fail('即梦任务编号无效，请核对原画布');
  const result=await call(ctx,['operation','wait',id,'--project-id',projectId,'--timeout','20m'],pending,1215000);
  const resource=result.resources?.[0];
  if(/^failed$/i.test(result.state)||/^failed$/i.test(resource?.state))
    throw ctx.fail('即梦生成失败，请查看原画布中的任务详情');
  if(result.operationRef!==id||!/^succeeded$/i.test(result.state)||result.resources?.length!==1||
    !/^succeeded$/i.test(resource?.state)||(!uuid.test(resource.resourceId)&&!/^resource_\d+(-\d+)?$/.test(resource.resourceId)))
    throw ctx.fail(pending);
  const file=path.join(ctx.output,'result.bin');
  await ctx.downloadStage?.();
  await call(ctx,['resource','download',resource.resourceId,'--project-id',projectId,'--output',file],
    '即梦下载失败，重试可取回原任务',300000);
}
module.exports={status,login,generate};
