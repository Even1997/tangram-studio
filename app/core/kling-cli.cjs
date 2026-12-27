// @klingai/cli-cn and @klingai/cli-global emit {ok, status, body} envelopes.
function body(output){
  const result=JSON.parse(output);
  if(!result?.ok||!result.body)throw Error('kling');
  return result.body;
}
async function status(ctx){
  let missing=false;
  try{
    const account=body(await ctx.run(['who_am_i','--refresh'],{onStderrLine:line=>{
      if(/缺 ACCESS_TOKEN|missing ACCESS_TOKEN|not logged in|尚无登录态|please run.*kling login/i.test(line))missing=true;
    }}));
    ctx.catalog=account.availableModels||account.available_models;
    return {loggedIn:true};
  }catch{
    if(missing)return {loggedIn:false};
    throw ctx.fail('无法获取可灵账号信息，请检查网络或重新登录');
  }
}
async function login(ctx){
  try{await ctx.run(['login'],{timeout:315000});}
  catch{throw ctx.fail('可灵授权未完成，请检查浏览器登录结果后刷新');}
}
function command(ctx){
  const {mode,model,videoMode,prompt,ratio,resolution,seconds}=ctx.request;
  const image=mode==='image';
  const tool=image?(ctx.refs.length?'image_to_image':'text_to_image'):
    videoMode==='references'?'omni_ref_video':ctx.refs.length?'image_to_video':'text_to_video';
  const entry=ctx.catalog?.[tool],models=Array.isArray(entry)?entry:entry?.models;
  const selected=models?.find(item=>item.model===model);
  if(!selected)throw ctx.fail('当前可灵账号暂不支持所选模型或输入方式');
  const args=[tool,'--model',model,'--prompt='+prompt];
  function option(name,value){
    const key=name.replace(/[A-Z]/g,c=>'_'+c.toLowerCase());
    const field=selected.arguments?.find(a=>a.name===name||a.name===key);
    const list=field?.allowedValues||field?.allowed_values;
    if(!field||list?.length&&!(name==='duration'&&list.some(v=>!/^[0-9]+$/.test(v)))&&!list.map(String).includes(String(value)))
      throw ctx.fail('当前可灵账号不支持所选规格，请调整分辨率、时长或比例');
    args.push('--'+name,String(value));
  }
  if(image){option('imageCount',1);option('imgResolution',resolution);}
  else{option('duration',seconds);option('resolution',resolution);}
  if(ratio!=='adaptive')option('aspectRatio',ratio);
  ctx.refs.forEach((file,i)=>args.push(videoMode==='frames'&&i===1?'--tailImage':'--image',file));
  return args;
}
async function generate(ctx){
  let id=ctx.resume?.id;
  if(ctx.resume&&ctx.resume.region!==ctx.region)throw ctx.fail('请切换到原任务的可灵站点后重试');
  if(!ctx.resume){
    const args=command(ctx);
    try{body(await ctx.run(['account']));}
    catch{throw ctx.fail('可灵账号检查失败，请先确认积分与登录状态');}
    await ctx.submitting();
    // A nonzero exit can still include a generationId. Never submit again on a query failure.
    const output=await ctx.run(args,{timeout:300000}).catch(e=>e.output);
    let response;
    try{response=JSON.parse(output)?.body;}catch{}
    id=response?.generationId??response?.generation_id;
    if(typeof id!=='string'||!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,159}$/.test(id))throw ctx.fail('可灵提交结果不确定，请在官网核对，避免重复扣费');
    await ctx.receipt({id,...(ctx.region?{region:ctx.region}:{})});
  }
  if(typeof id!=='string'||!/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,159}$/.test(id))throw ctx.fail('可灵任务编号无效');
  try{
    const result=body(await ctx.run(['query_tasks',id,'--poll=1500','--output',ctx.output],{timeout:1620000}));
    if(result.timedOut||result.downloadError)throw Error('download');
  }catch{throw ctx.fail('可灵任务尚未取回，请核对官网记录，重试只会查询原任务');}
}
module.exports={status,login,generate};
