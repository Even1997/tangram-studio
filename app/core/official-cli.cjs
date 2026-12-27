const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createReadStream,constants}=require('node:fs');
const {runProcess}=require('./local-process.cjs');
const {imageExtension,saveImage}=require('./generation.cjs');
const {safePath}=require('./storage.cjs');
const {storeVideo}=require('./video-generation.cjs');
const {videoChoices,videoSettingsError}=require('./video-settings.cjs');
const {providerOf,HAPPY_WAN_MODEL}=require('./official-providers.cjs');
const {HappyWan,videoSpec}=require('./happywan.cjs');
const fail=message=>Object.assign(Error(message),{safeMessage:message});
const adapters={
  'libtv-cli':require('./libtv-cli.cjs'),
  'dreamina-cli':require('./dreamina-cli.cjs'),
  'kling-cli':require('./kling-cli.cjs')
};
const uncertain='提交结果不确定，请先在对应官网核对，避免重复扣费';
function provider(id){
  const p=providerOf(id);
  if(!p)throw fail('请选择官方 CLI');
  return p;
}
function officialSpec(c){
  const p=provider(c.model);
  if(!['image','video'].includes(c.mode)||!p[c.mode])throw fail(p.label+' 不支持该生成方式');
  const spec=p[c.mode];
  if(c.references.length>spec.maxRefs)throw fail(p.label+' 当前最多支持 '+spec.maxRefs+' 张参考图');
  if(c.model===HAPPY_WAN_MODEL)return videoSpec(c);
  if(c.prompt.length>12000||c.prompt.includes('\0'))throw fail('请将提示词控制在 12000 个字符以内，并移除空字符');
  if(c.mode==='image'){
    if(c.projection||c.references.some(r=>r.maskId))throw fail('官方 CLI 暂不支持全景或局部生图');
    if(c.count!==1||c.quality&&c.quality!=='auto')throw fail('官方 CLI 每次生成 1 张图，请使用自动质量');
    const ratio=c.imageRatio||spec.ratios[0],resolution=c.imageResolution||spec.resolutions[0];
    if(!spec.ratios.includes(ratio)||!spec.resolutions.includes(resolution))throw fail('请重新选择该官方模型支持的比例和分辨率');
    return {model:spec.model,ratio,resolution};
  }
  const error=videoSettingsError(c.model,c.model,c);
  if(error)throw fail(error);
  const choices=videoChoices(c.model,c.model,c);
  return {model:spec.model,seconds:c.seconds,resolution:c.videoResolution||spec.resolutions[0],
    ratio:choices.ratios[0]==='adaptive'?'adaptive':c.videoRatio||spec.ratios[0]};
}
async function executable(file){
  try{await fs.access(file,constants.X_OK);return (await fs.stat(file)).isFile();}catch{return false;}
}
async function findCli(id){
  const home=os.homedir(),win=process.platform==='win32';
  const dirs=(process.env.PATH||'').split(path.delimiter);
  if(id==='dreamina-cli')dirs.unshift(process.env.DREAMINA_CANVAS_INSTALL_DIR,path.join(home,'bin'));
  if(id==='libtv-cli')dirs.unshift(path.join(home,'.libtv'));
  if(win&&process.env.APPDATA)dirs.push(path.join(process.env.APPDATA,'npm'));
  if(!win)dirs.push(path.join(home,'.local','bin'),'/opt/homebrew/bin','/usr/local/bin');
  for(const dir of new Set(dirs)){
    if(!dir||!path.isAbsolute(dir)||path.resolve(dir)===process.cwd())continue;
    if(id==='kling-cli'){
      // Never invoke an npm .cmd shim with user-supplied arguments through a shell.
      let script;
      if(win){
        const shim=await fs.readFile(path.join(dir,'kling.cmd'),'utf8').catch(()=>'');
        const pkg=shim.match(/node_modules[\\/]@klingai[\\/](cli-cn|cli-global)[\\/]dist[\\/]cli\.js/i)?.[1];
        if(pkg)script=path.join(dir,'node_modules','@klingai',pkg,'dist','cli.js');
      }else script=await fs.realpath(path.join(dir,'kling')).catch(()=>null);
      if(script&&/[\\/]@klingai[\\/]cli-(?:cn|global)[\\/]dist[\\/]cli\.js$/i.test(script)&&await executable(script))
        return {file:process.execPath,script,region:script.includes('cli-global')?'global':'cn'};
    }else{
      const file=path.join(dir,(id==='libtv-cli'?'libtv':'dreamina-canvas')+(win?'.exe':''));
      if(await executable(file))return {file};
    }
  }
}
function checkedReceipt(receipt){
  if(!receipt?.id||!Object.entries(receipt).every(([key,value])=>['id','projectId','project','node','region'].includes(key)&&
    typeof value==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,199}$/.test(value)))throw fail(uncertain);
  return {...receipt};
}
class OfficialCli{
  constructor(confirm,{find=findCli,run=runProcess,clients=adapters}={}){
    Object.assign(this,{find,run,confirm,clients});
    this.happywan=new HappyWan(confirm);
    this.logins=new Set();
  }
  context(bin,signal){
    const {file,script,region}=bin;
    const ctx={signal,region,fail};
    ctx.run=(args,{timeout=30000,onLine,onStderrLine}={})=>this.run(file,script?[script,...args]:args,{
      cwd:ctx.cwd||os.homedir(),signal,timeout,onLine,onStderrLine,maxOutput:4*1024*1024,
      ...(script?{env:{...process.env,ELECTRON_RUN_AS_NODE:'1',KLING_NONINTERACTIVE:'1'}}:{})
    });
    return ctx;
  }
  async status(id){
    const p=provider(id);
    if(id===HAPPY_WAN_MODEL)return this.happywan.status();
    const bin=await this.find(id);
    if(!bin)return {installed:false,loggedIn:false};
    try{
      const state=await this.clients[id].status(this.context(bin));
      return {installed:true,loggedIn:state.loggedIn===true,...(bin.region?{region:bin.region}:{})};
    }catch(e){return {installed:true,loggedIn:false,error:e.safeMessage||p.label+' 状态检查失败，请刷新'};}
  }
  async login(id,region){
    const p=provider(id);
    if(id===HAPPY_WAN_MODEL)return this.happywan.login(region);
    if(this.logins.has(id))throw fail('请先完成当前浏览器授权');
    this.logins.add(id);
    try{
      const bin=await this.find(id);
      if(!bin)throw fail('请先安装 '+p.label+' 官方 CLI');
      await this.clients[id].login(this.context(bin,AbortSignal.timeout(330000)));
      const state=await this.status(id);
      if(!state.loggedIn)throw fail(state.error||'授权尚未完成，请在浏览器中登录后刷新');
      return state;
    }catch(e){throw e.safeMessage?e:fail(p.label+' 登录失败，请重试');}
    finally{this.logins.delete(id);}
  }
  async generate(options){
    const {root,c,spec,refs,signal,stage,journal,persist,resume,inspectImage}=options;
    if(c.model===HAPPY_WAN_MODEL)return this.happywan.generate(options);
    const p=provider(c.model),client=this.clients[p.id];
    if(resume){
      journal.cliProvider=p.id;journal.cliReceipt=checkedReceipt(resume);
      await persist();
    }
    const bin=await this.find(p.id);
    if(!bin)throw fail('请在「模型连接」查看 '+p.label+' 官方 CLI 安装指南');
    const ctx=this.context(bin,signal);
    if(!(await client.status(ctx)).loggedIn)throw fail('请在「模型连接」登录 '+p.label);
    const image=c.mode==='image';
    ctx.request={...spec,mode:c.mode,prompt:c.prompt,videoMode:c.mode==='video'?c.videoMode:undefined};
    ctx.resume=resume;
    ctx.approve=async (notice,upload=false)=>{
      signal.throwIfAborted();
      const approved=await this.confirm({provider:p,mode:c.mode,spec,count:refs.length,prompt:c.prompt,notice,upload,signal,region:bin.region});
      signal.throwIfAborted();
      if(!approved)throw Object.assign(fail('未确认生成，未提交计费任务'),{userDeclined:true});
    };
    if(!resume)await ctx.approve(undefined,p.id==='dreamina-cli');
    ctx.submitting=async()=>{
      signal.throwIfAborted();
      if(resume||journal.cliProvider)throw fail(uncertain);
      journal.cliProvider=p.id;journal.context.outputNodes=true;
      if(p.id==='libtv-cli')journal.stage='libtvRunning';
      await persist();
    };
    ctx.downloadStage=()=>stage('downloading');
    ctx.receipt=async receipt=>{journal.cliReceipt=checkedReceipt(receipt);await persist();};
    ctx.cwd=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'tangram-cli-'));
    try{
      ctx.output=path.join(ctx.cwd,'output');
      await fs.mkdir(ctx.output);
      ctx.refs=[];
      for(const {bytes} of refs){
        const file=path.join(ctx.cwd,'image-'+ctx.refs.length+'.'+imageExtension(bytes));
        await fs.writeFile(file,bytes,{signal,mode:0o600});
        ctx.refs.push(file);
      }
      await client.generate(ctx);
      signal.throwIfAborted();
      const files=(await fs.readdir(ctx.output,{withFileTypes:true})).filter(e=>e.isFile()&&
        (e.name==='result.bin'||/\.(png|webp|jpe?g|mp4|webm)$/i.test(e.name)));
      if(files.length!==1)throw fail('未取回唯一生成结果，请核对官网任务后重试');
      const file=await safePath(ctx.output,files[0].name);
      if((await fs.stat(file)).size>(image?64:2048)*1024*1024)throw fail('生成文件过大');
      if(image)return {...await saveImage(root,await fs.readFile(file,{signal}),inspectImage),kind:'image'};
      return await storeVideo(root,{body:createReadStream(file,{signal})},signal);
    }catch(e){
      signal.throwIfAborted();
      throw e.safeMessage?e:fail(journal.cliProvider&&!journal.cliReceipt?uncertain:p.label+' 处理失败，请检查登录和网络状态');
    }finally{await fs.rm(ctx.cwd,{recursive:true,force:true});}
  }
}
module.exports={OfficialCli,officialSpec,uncertain,findCli};
