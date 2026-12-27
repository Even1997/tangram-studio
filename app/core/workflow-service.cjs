const fs=require('node:fs/promises');
const {compileWorkflow,nodeName}=require('./workflow-nodes.cjs');
const {safePath,atomicWrite,validateDocument}=require('./storage.cjs');
const {saveImage,referenceBytes}=require('./generation.cjs');
const {boundedBytes,requestImages,imageProgress}=require('./image-api.cjs');
const {validateImageSettings,imageResultWarning}=require('./image-settings.cjs');
const {resolveVideoProtocol,officialVideoProtocol}=require('./video-settings.cjs');
const {providerOf,HAPPY_WAN_MODEL}=require('./official-providers.cjs');
const {officialSpec,uncertain}=require('./official-cli.cjs');
const {videoBody,compatibleVideoBody,generateVideo}=require('./video-generation.cjs');
const fail=s=>Object.assign(Error(s),{safeMessage:s});
function endpoint(settings,route,version){
  const base=settings.baseUrl.replace(/\/$/,'');
  if(version&&['minimax','ark'].includes(resolveVideoProtocol(base)))return new URL(version+route,base).href;
  if(version)return base.replace(/\/(?:api\/v3|v[12])$/,'')+version+route;
  return base+(base.endsWith('/v1')?'':'/v1')+route;
}
async function rejectedVideoRoute(response){
  const bytes=await boundedBytes(response,8192).catch(()=>null);
  if(!bytes){await response.body?.cancel().catch(()=>{});return false;}
  const message=bytes.toString().trim();
  let data;
  try{data=JSON.parse(message);}catch{/* A missing route is often reported as plain text. */}
  if(data?.id||data?.task_id||data?.task||data?.data?.id||data?.data?.task_id)return false;
  if(response.status===405||response.status===415)return true;
  const code=data?.error?.code||data?.code;
  if(code)return ['route_not_found','endpoint_not_found','unknown_endpoint'].includes(code);
  const detail=data?.detail??data?.error?.message??message;
  return !message||/^(?:404(?: page)? )?not found[.!]?$/i.test(detail)||/^cannot POST \/\S+$/i.test(detail);
}
async function call(settings,route,signal,body,version){
  const form=body instanceof FormData;
  const response=await fetch(endpoint(settings,route,version),{method:body?'POST':'GET',headers:{Authorization:`Bearer ${settings.apiKey}`,...(body&&!form?{'Content-Type':'application/json'}:{})},...(body?{body:form?body:JSON.stringify(body)}:{}),signal,redirect:'error'});
  if(!response.ok){
    const status=response.status;
    let routeRejected=false;
    if(body&&['/video_generation','/contents/generations/tasks','/videos'].includes(route)&&[404,405,415].includes(status)){
      routeRejected=await rejectedVideoRoute(response);
    }else await response.body?.cancel();
    throw Object.assign(fail(`模型请求失败（HTTP ${status}），请检查模型和参数`),{httpStatus:status,routeRejected});
  }
  return response;
}
async function json(response){try{return JSON.parse((await boundedBytes(response,32*1024*1024)).toString());}catch{throw fail('模型响应不是有效 JSON');}}
async function textCompletion(settings,content,signal){
  const {model}=settings,responses=settings.textApiMode==='responses';
  const body=responses?{model,input:[{role:'user',content:content.map(c=>c.type==='text'?{type:'input_text',text:c.text}:{type:'input_image',image_url:c.image_url.url})}],stream:false}:{model,messages:[{role:'user',content}],stream:false};
  const payload=await json(await call(settings,responses?'/responses':'/chat/completions',signal,body));
  const text=responses?(payload.output_text||payload.output?.flatMap(o=>o.content||[]).filter(c=>c.type==='output_text').map(c=>c.text).join('\n')):payload.choices?.[0]?.message?.content;
  if(typeof text!=='string'||!text.trim())throw fail('文本模型未返回文本');
  return text;
}
class WorkflowService{
  constructor(projects,connections,tasks,inspectImage,official){Object.assign(this,{projects,connections,tasks,inspectImage,official});this.root=projects.root;}
  async start(projectId,document,nodeId){
    await this.projects.read(projectId,{metadataOnly:true});validateDocument(document,true);
    return this.submit({projectId,nodeId,compiled:compileWorkflow(document,nodeId),assets:document.assets,label:nodeName(document.tugouCanvas.nodes.find(n=>n.id===nodeId))});
  }
  async retry(id){
    const task=this.tasks.list().find(t=>t.id===id&&t.context?.kind==='workflow'&&['failed','cancelled','interrupted'].includes(t.status));
    if(!task)throw fail('该任务不能重试');
    const request=JSON.parse(await fs.readFile(await safePath(this.root,'requests',`${id}.json`),'utf8'));
    if(task.cliProvider){
      if(!task.cliReceipt?.id||request.compiled.model!==task.cliProvider)throw fail(uncertain);
      request.resume=task.cliReceipt;
    }else if(task.happywanRegion){
      if(!task.remoteId||request.compiled.model!==HAPPY_WAN_MODEL)throw fail(require('./happywan.cjs').uncertain);
      request.resume={remoteId:task.remoteId,happywanRegion:task.happywanRegion};
    }
    return this.submit(request);
  }
  async submit(snapshot){
    const {projectId,nodeId,compiled:c,label}=snapshot;
    if(!['image','text','video'].includes(c.mode))throw fail('音频生成已移除，已有结果仍可查看');
    const busy=()=>this.tasks.list().some(t=>t.context?.projectId===projectId&&t.context.nodeId===nodeId&&['queued','running'].includes(t.status));
    if(busy())throw fail('该节点已有任务');
    const cli=providerOf(c.model),spec=cli&&officialSpec(c);
    const saved=cli?{}:await this.connections.readPrivate(c.mode),model=c.model||saved[`${c.mode}Model`]||(c.mode==='image'?saved.model:c.mode==='text'?saved.analysisModel:'');
    if(!cli&&providerOf(model))throw fail(model+' 是专用模型，请在生成台直接选择官方 CLI');
    if(!cli&&(!saved.baseUrl||!saved.apiKey||!model))throw fail('请在模型连接或节点参数中填写对应模型');
    const settings={...saved,model},refs=[];
    if(c.mode==='video')settings.videoProtocol=resolveVideoProtocol(saved.baseUrl,saved.videoProtocol,model);
    if(!cli&&c.mode==='image')validateImageSettings(model,c);
    let referenceTotal=0;
    for(const ref of cli&&snapshot.resume?[]:c.references){
      const asset=snapshot.assets.find(a=>a.id===ref.assetId);
      if(!asset)throw fail('参考素材缺失');
      if(cli||c.mode==='video'){
        const name=asset.resource||asset.dataUrl?.split('/api/studio/resource/')[1];
        referenceTotal+=name?(await fs.stat(await safePath(this.root,'resources',name))).size:Math.ceil((asset.dataUrl?.length||0)*0.75);
        if(referenceTotal>64*1024*1024)throw fail('参考图片合计须在 64 MiB 以内');
      }
      const bytes=await referenceBytes(this.root,asset);
      if(bytes.length>64*1024*1024)throw fail('单个模型参考不超过 64 MiB');
      refs.push({...ref,bytes,mimeType:asset.mimeType||`image/${asset.resource?.endsWith('.jpg')?'jpeg':asset.resource?.split('.').at(-1)||'png'}`});
    }
    const videoRequest=spec||(c.mode==='video'?videoBody(c,model,refs,settings.videoProtocol):null);
    const autoGateway=!cli&&videoRequest&&settings.videoProtocol!=='json'&&!officialVideoProtocol(saved.baseUrl)&&
      (!saved.videoProtocol||['auto','json'].includes(saved.videoProtocol));
    const requestedSize=videoRequest?.resolution?[videoRequest.resolution,videoRequest.ratio].filter(Boolean).join(' · '):c.size;
    let mask;
    if(c.mode==='image'&&refs.some(r=>r.maskId)){
      if(!refs[0]?.maskId||refs.filter(r=>r.maskId).length!==1)throw fail('局部生图区域绑定无效，请重新涂画');
      const maskAsset=snapshot.assets.find(a=>a.id===refs[0].maskId);
      if(!maskAsset)throw fail('局部区域素材缺失，请重新涂画');
      const prepared=await require('./cloud-pixels.cjs').prepare(refs[0].bytes,{operation:'cloudEdit',instruction:'修改涂画区域',maskMode:'asset',maskId:maskAsset.id,maskChannel:'alpha'},await referenceBytes(this.root,maskAsset));
      refs[0].bytes=prepared.image;mask=prepared.mask;
    }
    if(busy())throw fail('该节点已有任务');
    // Persist only parameters and referenced assets; credentials are read anew on an explicit retry.
    const request={...snapshot,compiled:{...c,model},assets:snapshot.assets.filter(a=>c.references.some(r=>r.assetId===a.id||r.maskId===a.id))};
    let ready,failed;const savedRequest=new Promise((resolve,reject)=>{ready=resolve;failed=reject;});savedRequest.catch(()=>{});
    const task=await this.tasks.start(label||'节点生成',async(cancelSignal,id)=>{
      await savedRequest;cancelSignal.throwIfAborted();
      const signal=cli?.id==='libtv-cli'?cancelSignal:AbortSignal.any([cancelSignal,AbortSignal.timeout(cli||c.mode==='video'?1800000:600000)]),assets=[];
      const journal=this.tasks.tasks.find(t=>t.id===id);
      // A provider deadline must not discard other images already saved; user cancellation still stops publishing.
      const stage=async value=>{cancelSignal.throwIfAborted();journal.stage=value;await this.tasks.persist();};
      await stage('generating');
      const uri=r=>`data:${r.mimeType};base64,${r.bytes.toString('base64')}`;
      if(c.mode==='text'){
        const content=[{type:'text',text:c.prompt},...refs.map(r=>({type:'image_url',image_url:{url:uri(r)}}))];
        const text=await textCompletion(settings,content,signal);
        assets.push({kind:'text',text,name:(label||'文本')+' · 结果'});
      }else if(cli){
        assets.push(await this.official.generate({root:this.root,c,spec,refs,signal,stage,journal,persist:()=>this.tasks.persist(),resume:snapshot.resume,inspectImage:this.inspectImage}));
      }else if(c.mode==='video'){
        assets.push(await generateVideo({root:this.root,settings,body:videoRequest,call,json,signal,stage,journal,persist:()=>this.tasks.persist(),
          compatibleBody:autoGateway?()=>compatibleVideoBody(c,model,refs,videoRequest):null}));
      }else if(c.mode==='image'){
        const outcomes=await Promise.allSettled(Array.from({length:c.count},async(_,index)=>{
          const progress=imageProgress(this.tasks,journal,index);
          const images=await requestImages(settings,{prompt:c.prompt,size:c.size,quality:c.quality,count:1,images:refs.map(r=>r.bytes),...(mask?{mask}:{})},signal,progress),saved=[];
          for(const bytes of images){signal.throwIfAborted();saved.push({...await saveImage(this.root,bytes,this.inspectImage),kind:'image',projection:c.projection});}
          progress('saved');
          return saved;
        }));
        cancelSignal.throwIfAborted();
        const failures=outcomes.filter(r=>r.status==='rejected');
        if(failures.length===outcomes.length)throw failures[0].reason;
        assets.push(...outcomes.filter(r=>r.status==='fulfilled').flatMap(r=>r.value));
        if(failures.length)journal.message=`已生成 ${outcomes.length-failures.length}/${c.count} 张，${failures.length} 张失败；成功结果已保留，未自动重试`;
        await stage('saving');
      }
      cancelSignal.throwIfAborted();
      await stage('saving');
      assets.forEach((a,i)=>Object.assign(a,{id:`${id}-${i}`,name:`${label||'生成'} · ${i+1}`,generation:{taskId:id,nodeId,model,requestedSize,quality:c.quality||'auto',prompt:c.prompt}}));
      if(c.mode==='image'){
        journal.actualSizes=assets.map(a=>`${a.width}x${a.height}`);
        const warnings=cli?[]:[...new Set(assets.map(a=>imageResultWarning(c.size,a.width,a.height)).filter(Boolean))];
        if(warnings.length)journal.message=[journal.message,...warnings].filter(Boolean).join('；');
      }
      const result={id,kind:'workflow',projectId,nodeId,mode:c.mode,createdAt:new Date().toISOString(),prompt:c.prompt,references:c.references,assets};
      await atomicWrite(await safePath(this.root,'results',id+'.json'),JSON.stringify(result));return id;
    },{kind:'workflow',projectId,nodeId,model,mode:c.mode,requestedSize,quality:c.quality||'auto',count:c.count,outputNodes:!cli||!!snapshot.resume},
    cli?.id==='libtv-cli'?{canCancel:id=>{
      if(this.tasks.tasks.find(t=>t.id===id)?.stage==='libtvRunning')throw fail('LibTV 正在生成并写回云画布，完成前请勿中断');
      return true;
    }}:undefined);
    try{await atomicWrite(await safePath(this.root,'requests',task.id+'.json'),JSON.stringify(request));ready();}
    catch(error){failed(error);await this.tasks.cancel(task.id);throw error;}
    return {id:task.id};
  }
}
module.exports={WorkflowService,textCompletion};

