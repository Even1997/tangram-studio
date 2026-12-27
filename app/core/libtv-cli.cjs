const validId=value=>typeof value==='string'&&/^[\w][\w-]{0,127}$/.test(value);

async function read(ctx,args,message,timeout=30000){
  try{
    const result=JSON.parse(await ctx.run(args,{timeout}));
    if(result&&result.ok!==false)return result;
  }catch{ctx.signal?.throwIfAborted();}
  throw ctx.fail(message);
}

async function status(ctx){
  const message='无法读取 LibTV 登录状态，请更新官方 CLI 后重试';
  const {auth}=await read(ctx,['status'],message);
  if(typeof auth?.loggedIn!=='boolean')throw ctx.fail(message);
  return {loggedIn:auth.loggedIn};
}

async function login(ctx){
  try{await ctx.run(['login','web','--open'],{timeout:300000});}
  catch{ctx.signal?.throwIfAborted();throw ctx.fail('LibTV 登录未完成，请在浏览器中完成授权后重试');}
}

async function createNode(ctx){
  const {request:r,refs}=ctx,video=r.mode==='video';
  const modes={text:'text2video',first:'frames2video',frames:'frames2video',references:'mixed2video'};
  if(r.model!==(video?'star-video2':'nebula-ultra')||!['image','video'].includes(r.mode))
    throw ctx.fail('请选择支持的 LibTV 模型');
  if(refs.length>2||video&&({text:0,first:1,frames:2,references:refs.length||1})[r.videoMode]!==refs.length)
    throw ctx.fail('请按所选 LibTV 生成方式提供参考图');

  const name=video?'视频':'图片';
  const created=await read(ctx,['project','create','七巧 · '+name,'-w','0','--team-id','0'],'LibTV 无法新建画布，请检查登录状态及工作区权限');
  const project=created.projectMeta?.uuid;
  if(!validId(project))throw ctx.fail('LibTV 未返回有效的画布编号');
  const args=['node','--x','600','create',name,'-p',project,'-t',r.mode,'--prompt='+r.prompt,
    '-s',video?'model=Seedance 2.0':'model=LibNano Pro','-s','count=1','-s','ratio='+r.ratio];
  if(video)args.push('-s','modeType='+modes[r.videoMode],'-s','resolution='+r.resolution,'-s','duration='+r.seconds);
  else args.push('-s','quality='+r.resolution);
  for(const [index,file] of refs.entries()){
    const uploaded=await read(ctx,['upload','参考图'+(index+1),'-p',project,'-t','image','-f',file,'--y',String(index*600)],
      'LibTV 参考图上传失败，请检查图片及网络',180000);
    if(!validId(uploaded.nodeKey))throw ctx.fail('LibTV 未返回有效的参考图节点');
    args.push('--left',uploaded.nodeKey);
  }
  const result=await read(ctx,args,'LibTV 无法创建生成节点，请检查模型、参数及参考图');
  const node=result.nodeKey??result.newNodeKey;
  if(!validId(node))throw ctx.fail('LibTV 未返回有效的生成节点');
  return {project,node};
}

async function download(ctx,project,node){
  if(!validId(project)||!validId(node))throw ctx.fail('缺少有效的 LibTV 画布或节点编号，请在官网查看原任务');
  await ctx.downloadStage?.();
  const args=['download','-p',project,'-n',node,'-o',ctx.output,'--watermark'];
  // The server determines membership. Retry only when the CLI requests the other watermark setting.
  let member=false;
  try{
    await ctx.run([...args,'true'],{timeout:180000,onStderrLine:line=>{if(/--watermark(?:=|\s+)false\b/.test(line))member=true;}});
    return;
  }catch{ctx.signal?.throwIfAborted();}
  if(member){
    try{await ctx.run([...args,'false'],{timeout:180000});return;}
    catch{ctx.signal?.throwIfAborted();}
  }
  throw ctx.fail('未能下载 LibTV 原节点结果，请在官网确认生成状态后重试取回');
}

async function generate(ctx){
  if(ctx.resume)return download(ctx,ctx.resume.project,ctx.resume.node);
  const {project,node}=await createNode(ctx);
  // Only --run submits a paid task. Record the recoverable node before the blocking call starts.
  await ctx.submitting();
  await ctx.receipt({id:node,project,node});
  // The official client polls and writes the result to the cloud canvas itself. Do not time it out.
  const result=await read(ctx,['node',node,'-p',project,'--run'],
    'LibTV 生成未完成，请在官网查看原画布，重试仅取回原节点结果',0);
  const id=Number.isSafeInteger(result.taskId)?String(result.taskId):result.taskId;
  if(validId(id))await ctx.receipt({id,project,node});
  if(result.status!==2)throw ctx.fail('LibTV 未确认生成成功，请查看原画布');
  await download(ctx,project,node);
}

module.exports={status,login,generate};
