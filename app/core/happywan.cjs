const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createReadStream,constants}=require('node:fs');
const {runProcess}=require('./local-process.cjs');
const {imageExtension}=require('./image-api.cjs');
const {safePath}=require('./storage.cjs');
const {storeVideo}=require('./video-generation.cjs');
const {HAPPY_WAN_MODEL,videoSettingsError}=require('./video-settings.cjs');

const fail=message=>Object.assign(Error(message),{safeMessage:message});
const regions=['cn','global'];
const signIn='请在「模型连接」中登录 HappyWan CLI';
const uncertain='HappyWan 提交结果不确定，请到 HappyWan 官网任务中心核对，避免重复扣费';
const errors={
  AUTH_REQUIRED:signIn,TOKEN_REFRESH_FAILED:signIn,ACCOUNT_UNAVAILABLE:'HappyWan 账号不可用，请重新登录',
  AUTH_CODE_REJECTED:'HappyWan 授权失败，请重新登录',LOGIN_TIMEOUT:'HappyWan 登录超时，请重试',
  CREDENTIAL_FILE_ERROR:'HappyWan 无法读取本机登录信息，请检查 CLI 安装和目录权限',
  INSUFFICIENT_CREDITS:'HappyWan 积分不足',MEMBERSHIP_REQUIRED:'当前操作需要 HappyWan 会员权益',
  CAPABILITY_NOT_AVAILABLE:'当前 HappyWan 账号不支持所选模型或规格',QUEUE_FULL:'HappyWan 队列已满，请稍后再试',
  CONTENT_AUDIT_REJECTED:'HappyWan 内容审核未通过',UPLOAD_FAILED:'HappyWan 参考图上传失败',
  INVALID_ARGUMENT:'HappyWan 参数或参考图不符合要求，请检查提示词、图片尺寸和格式',
  POLL_TIMEOUT:'HappyWan 仍在处理，重试可继续取回原任务',TASK_FAILED:'HappyWan 视频任务失败，请检查官方网站的任务记录',
  DOWNLOAD_FAILED:'HappyWan 下载失败，重试可取回原任务',SUBMIT_OUTCOME_UNKNOWN:uncertain,
  NETWORK_ERROR:'HappyWan 网络连接失败',SERVICE_ERROR:'HappyWan 服务暂时不可用'
};

async function findCli(){
  const name=process.platform==='win32'?'happywan.exe':'happywan';
  const dirs=[process.env.HH_INSTALL_DIR,path.join(os.homedir(),'.happyhorse','bin'),...(process.env.PATH||'').split(path.delimiter)];
  for(const dir of new Set(dirs)){
    if(!dir||!path.isAbsolute(dir)||path.resolve(dir)===process.cwd())continue;
    const file=path.join(dir,name);
    try{await fs.access(file,constants.X_OK);if((await fs.stat(file)).isFile())return file;}catch{}
  }
}

function videoSpec(c){
  const message=videoSettingsError(HAPPY_WAN_MODEL,HAPPY_WAN_MODEL,c);
  if(message)throw fail(message);
  if(c.prompt.length>25000)throw fail('HappyWan 提示词最多 25000 个字符');
  const frames=['first','frames'].includes(c.videoMode);
  return {frames,ratio:frames?'adaptive':c.videoRatio||'16:9',resolution:c.videoResolution||'720p',seconds:c.seconds};
}

class HappyWan {
  constructor(confirm,{find=findCli,run=runProcess}={}){
    Object.assign(this,{confirm,find,run});
  }
  async invoke(file,args,options={}){
    let output,envelope;
    try{output=await this.run(file,[...args,'--json'],{timeout:15000,...options});}
    catch(error){options.signal?.throwIfAborted();output=error.output;}
    try{envelope=JSON.parse(output);}catch{}
    const code=typeof envelope?.error?.code==='string'?envelope.error.code:'';
    if(envelope?.schemaVersion!==1||envelope.command!==args[0]||envelope.ok!==true||!envelope.result){
      if(args.includes('--yes')&&(!Object.hasOwn(errors,code)||['NETWORK_ERROR','SERVICE_ERROR'].includes(code)))throw fail(uncertain);
      const error=fail(Object.hasOwn(errors,code)?errors[code]:'HappyWan CLI 未返回有效结果，请检查网络或更新官方 CLI');
      error.rejected=envelope?.schemaVersion===1&&envelope.command===args[0]&&envelope.ok===false&&
        ['AUTH_REQUIRED','INVALID_ARGUMENT','MEMBERSHIP_REQUIRED','INSUFFICIENT_CREDITS','QUEUE_FULL','CAPABILITY_NOT_AVAILABLE','UPLOAD_FAILED'].includes(code);
      throw error;
    }
    return envelope.result;
  }
  async status(file,signal){
    file??=await this.find();
    if(!file)return {installed:false,loggedIn:false,region:null};
    const state=await this.invoke(file,['whoami'],{signal});
    const region=regions.includes(state.activeRegion)?state.activeRegion:null;
    return {installed:true,loggedIn:!!region&&state.regions?.[region]?.loggedIn===true,region};
  }
  async login(region){
    if(!regions.includes(region))throw fail('请选择 HappyWan 站点');
    if(this.loggingIn)throw fail('请先在浏览器完成当前 HappyWan 登录');
    this.loggingIn=true;
    try{
      const file=await this.find();
      if(!file)throw fail('请先安装 HappyWan 官方 CLI');
      await this.invoke(file,['login','--region',region,'--timeout','300'],{timeout:315000});
      const state=await this.status(file);
      if(!state.loggedIn||state.region!==region)throw fail('未检测到所选站点的 HappyWan 登录，请刷新登录状态');
      return state;
    }finally{this.loggingIn=false;}
  }
  async submit({file,cwd,signal,region,spec,refs,prompt,journal,persist}){
    const {frames,seconds,resolution,ratio}=spec;
    const args=[frames?'frame2video':'omni2video','--model','happywan','--region',region,
      '--duration',String(seconds),'--resolution',resolution,'--count','1','--prompt-file','prompt.txt'];
    if(!frames)args.push('--aspect-ratio',ratio);
    await fs.writeFile(path.join(cwd,'prompt.txt'),prompt,{mode:0o600});
    for(const [index,{bytes}] of refs.entries()){
      const name='image-'+index+'.'+imageExtension(bytes);
      await fs.writeFile(path.join(cwd,name),bytes);
      args.push(frames?(index?'--last-frame':'--first-frame'):'--images',name);
    }
    const preview=await this.invoke(file,[...args,'--dry-run'],{cwd,signal,timeout:60000});
    if(!preview.dryRun||preview.model!=='happywan')throw fail('请更新 HappyWan 官方 CLI 后重试');
    signal.throwIfAborted();
    const approved=await this.confirm({region,spec,count:refs.length,prompt,notice:preview.creditNotice,signal});
    signal.throwIfAborted();
    if(!approved)throw Object.assign(fail('未确认生成，未提交 HappyWan 任务'),{userDeclined:true});
    // A persisted submission without an ID must never be replayed as a new paid request.
    journal.happywanRegion=region;
    journal.context.outputNodes=true;
    await persist();
    const result=await this.invoke(file,[...args,'--yes'],{cwd,signal,timeout:300000}).catch(async error=>{
      if(error.rejected){delete journal.happywanRegion;await persist();}
      throw error;
    });
    if(typeof result.taskId!=='string'||!/^\d{1,64}$/.test(result.taskId))throw fail(uncertain);
    journal.remoteId=result.taskId;
    await persist();
  }
  async generate({root,c,spec,refs,signal,stage,journal,persist,resume}){
    if(resume){
      journal.remoteId=resume.remoteId;journal.happywanRegion=resume.happywanRegion;
      await persist();
    }
    const file=await this.find();
    if(!file)throw fail('未检测到 HappyWan CLI，请从「模型连接」打开官方安装指南');
    const state=await this.status(file,signal);
    const region=journal.happywanRegion||state.region;
    if(!state.loggedIn||state.region!==region)throw fail(resume?'请在 HappyWan 登录原任务所属站点后重试':signIn);
    const cwd=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'tangram-happywan-'));
    try{
      if(!resume){
        const input=path.join(cwd,'input');
        await fs.mkdir(input);
        await this.submit({file,cwd:input,signal,region,spec,refs,prompt:c.prompt,journal,persist});
        await fs.rm(input,{recursive:true,force:true});
      }
      const id=journal.remoteId;
      if(typeof id!=='string'||!/^\d{1,64}$/.test(id))throw fail(uncertain);
      await this.invoke(file,['task',id,'--region',region,'--wait','--timeout','1650'],{cwd,signal,timeout:1680000});
      await stage('downloading');
      const out=path.join(cwd,'output');
      await fs.mkdir(out);
      await this.invoke(file,['download',id,'--region',region,'--output-dir',out,'--result-index','0'],{cwd,signal,timeout:300000});
      // Read only the newly created regular file, never a path or URL in the CLI response.
      const videos=(await fs.readdir(out,{withFileTypes:true})).filter(e=>e.isFile()&&/\.(mp4|webm)$/i.test(e.name));
      if(videos.length!==1)throw fail('HappyWan 未下载有效视频，重试可取回原任务');
      const video=await safePath(out,videos[0].name);
      return await storeVideo(root,{body:createReadStream(video,{signal})},signal);
    }finally{await fs.rm(cwd,{recursive:true,force:true});}
  }
}
module.exports={HappyWan,videoSpec,uncertain};
