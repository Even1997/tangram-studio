const net = require('node:net');
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomBytes,randomUUID,timingSafeEqual} = require('node:crypto');
const {safePath,atomicWrite,hash,resourcesIn} = require('./storage.cjs');
const commands = require('./automation-commands.cjs');
const {object,string,enumeration,fail,find} = commands;
const {sceneNode}=require('./automation-scene.cjs');
const Ajv = require('ajv');
const {setTimeout:delay}=require('node:timers/promises');
const MAX_BYTES=32*1024*1024;

const toolSchemas={
  get_state:object({}),
  list_commands:object({domain:string,search:{type:'string',maxLength:256},schemas:{type:'boolean'}}),
  query_objects:object({kind:enumeration('canvasNode','edge','layer','artboard','asset','prompt','recipe','sceneObject','camera','presentation','slide','slideElement'),presentationId:string,slideId:string,nodeId:string,search:{type:'string',maxLength:256},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}},['kind']),
  get_object:object({kind:enumeration('canvasNode','edge','layer','artboard','asset','prompt','recipe','sceneObject','camera','presentation','slide','slideElement'),presentationId:string,slideId:string,nodeId:string,id:string},['kind','id']),
  run_command:object({command:string,args:{type:'object'},expectedRevision:string},['command']),
  batch:object({expectedRevision:string,steps:{type:'array',minItems:1,maxItems:100,items:object({name:string,command:string,args:{type:'object'}},['name','command'])}},['expectedRevision','steps']),
  preview:object({artboardId:string,id:string,mode:enumeration('composite','mask','overlay','original'),maxSize:{type:'integer',minimum:64,maximum:2048}},['artboardId']),
};
const ajv=new Ajv(),checks=Object.fromEntries(Object.entries(toolSchemas).map(([n,s])=>[n,ajv.compile(s)]));
const compact = ({document,...state}) => ({...state,name:document?.name,pages:document?{canvas:require('./pages.cjs').list(document,'canvas'),layers:require('./pages.cjs').list(document,'layers')}:null,counts:document?{models3d:document.models3d?.length||0,nodes:document.tugouCanvas?.nodes.length||0,edges:document.tugouCanvas?.edges.length||0,layers:document.layers.length,artboards:document.layers.filter(l=>l.artboard).length,assets:document.assets.length,prompts:document.modules.length,recipes:document.recipes.length,presentations:document.presentations?.length||0,wordDocuments:document.wordDocuments?.length||0,workbooks:document.workbooks?.length||0}:null});
function collection(document,kind,args){
  if(kind==='presentation')return document.presentations||[];
  if(['slide','slideElement'].includes(kind)){if(!args.presentationId)fail('INVALID_ARGUMENT','请指定 presentationId');const p=find(document.presentations||[],args.presentationId);if(kind==='slide')return p.slides;if(!args.slideId)fail('INVALID_ARGUMENT','请指定 slideId');return find(p.slides,args.slideId).elements;}
  return ({canvasNode:document.tugouCanvas?.nodes||[],edge:document.tugouCanvas?.edges||[],layer:document.layers,artboard:document.layers.filter(l=>l.artboard),asset:document.assets,prompt:document.modules,recipe:document.recipes})[kind];}
function summary(item,kind,workspaces){
  if(kind==='presentation')return {...require('./presentation-summary.cjs').deckSummary(item),kind};
  if(kind==='slide')return {...require('./presentation-summary.cjs').slideSummary(item),kind};
  if(kind==='slideElement')return {id:item.id,kind,type:item.kind,text:item.text?.slice(0,120),assetId:item.assetId,x:item.x,y:item.y,w:item.w,h:item.h,rotation:item.rotation,visible:item.visible!==false,locked:!!item.locked};
  return {id:item.id,kind,type:item.type||item.kind,name:item.name||item.data?.design?.recipe?.name||item.data?.name||item.data?.binding?.snapshot?.name,parentId:item.parentId,position:item.position,...(kind==='asset'?{rating:item.rating||0,workspaces:workspaces?.get(item.id)||[],width:item.width,height:item.height}:{}),...(kind==='layer'||kind==='artboard'?{x:item.x,y:item.y,width:item.width,height:item.height,printSize:item.printSize,shape:item.shape,rotation:item.rotation,visible:item.visible,locked:item.locked,hasMask:!!item.mask,hasBeauty:Boolean(item.beauty?.enabled),coordinateSpace:'parent-local'}:{}),...(kind==='edge'?{source:item.source,target:item.target}:{})};}

// The journal records intent BEFORE a paid operation. An ambiguous crash is never retried automatically.
class RequestJournal {
  constructor(file){this.file=file;this.entries={};}
  async init(){try{this.entries=JSON.parse(await fs.readFile(this.file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}}
  async execute(key,payload,operation){
    const digest=hash(JSON.stringify(payload)),previous=this.entries[key];
    if(previous){if(previous.digest!==digest)fail('IDEMPOTENCY_CONFLICT','requestId 已用于不同请求');if(previous.result)return {...previous.result,replayed:true};fail('AMBIGUOUS_REQUEST','上次提交结果不确定；请检查任务列表与供应商记录，不要自动重发');}
    if(Object.keys(this.entries).length>=5000)fail('RESOURCE_LIMIT','请求记录已达上限，请归档会话后继续');
    this.entries[key]={digest,status:'submitting'};await atomicWrite(this.file,JSON.stringify(this.entries));
    const result=await operation();this.entries[key]={digest,status:'submitted',result};await atomicWrite(this.file,JSON.stringify(this.entries));return result;
  }
}

async function createDispatcher({ui,capture,projects,studios,connections,tasks,workflow,generation,analysis,localAI,imageTools,cloud,semantic,root,filesRoot,fonts=new (require('./font-service.cjs').FontService)(root,tasks)}){
  const journal=new RequestJournal(await safePath(root,'mcp-requests.json'));await journal.init();
  const rendererJobs=new Map();
  const snapshot=()=>ui('snapshot');
  const guard=(state,expected)=>{if(state.busy)fail('BUSY','界面正在处理操作');if(expected!==state.revision)fail('CONFLICT','请使用 get_state 返回的实时 revision');};
  const project=state=>{if(!state.document)fail('NO_PROJECT','请先打开工程');return state.document;};
  const commit=async(state,document)=>{
    const pages=require('./pages.cjs'),removed=pages.list(state.document,'canvas').filter(p=>!pages.list(document,'canvas').some(n=>n.id===p.id));
    if(removed.some(p=>tasks.list().some(t=>t.context?.projectId===state.projectId&&['queued','running'].includes(t.status)&&pages.nodePage(state.document,t.context?.nodeId)===p.id)))fail('BUSY','此画布仍有运行任务，请先完成或取消任务');
    const previous=resourcesIn(state.document),added=[...resourcesIn(document)].filter(name=>!previous.has(name));
    if(added.length)await projects.verifyResources(added.map(resource=>({resource})));
    return compact(await ui('commit',{document},state.revision));
  };
  const filePath=name=>require('./automation-files.cjs').filePath(filesRoot,name);
  // Keep quick imports synchronous. A slow disk can outlast the MCP client's
  // request timeout; track the same operation instead of starting another copy.
  async function importResult(projectId,name,pending){
    let timer;
    try{
      const result=await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(resolve,10000);})]);
      if(result!==undefined)return result;
    }finally{clearTimeout(timer);}
    const task=await tasks.start(name==='cut.clip.append'?'MCP · 追加剪辑素材':'MCP · 导入文件',async(_,id)=>{
      try{
        const result=await pending;
        await atomicWrite(await safePath(root,'mcp-results',id+'.json'),JSON.stringify(result));
        return id;
      }catch(error){error.safeMessage=error.message;throw error;}
    },{kind:'local-tool',engine:'mcp-import',projectId,operation:name},{canCancel:()=>false});
    return {taskId:task.id,message:'文件正在导入，请用 task.wait 等待完成，再用 task.result 获取导入结果。不要重复导入。'};
  }
  const editBatch=async(state,steps,registry)=>{
    const pages=require('./pages.cjs'),doc=project(state),targets={};
    for(const kind of pages.kinds){
      const deferred=pages.group(doc,kind).items.filter(p=>p.ref);
      if(!deferred.length)continue;
      const ids=new Set();
      for(const step of steps){
        const {command,args}=step||{};
        const pageEdit=command==='page.delete'||command==='page.duplicate';
        if(command==='asset.delete'||kind==='canvas'&&command==='prompt.sync'||
          pageEdit&&typeof args?.kind!=='string'||command==='page.delete'&&args.kind===kind){targets[kind]=true;break;}
        if(command==='page.duplicate'&&args?.kind===kind){
          if(typeof args.id!=='string'){targets[kind]=true;break;}
          if(deferred.some(p=>p.id===args.id))ids.add(args.id);
        }
      }
      if(!targets[kind]&&ids.size)targets[kind]=[...ids];
    }
    if(Object.keys(targets).length)state=await ui('pages.load',targets,state.revision);
    const result=await registry.batch(project(state),steps,args=>ui('layout.measure',args,state.revision));
    const unchanged=steps.every(s=>['layer.align','layer.distribute','layer.scaleSelection'].includes(s.command)&&result.results[s.name].changed===false);
    if(unchanged){
      const latest=await snapshot();guard(latest,state.revision);
      return {...compact(latest),results:result.results};
    }
    return {...await commit(state,result.document),results:result.results};
  };
  const writeNew=async(filename,bytes)=>{const file=await filePath(filename);await fs.mkdir(path.dirname(file),{recursive:true});await filePath(filename);await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});return {path:file,bytes:bytes.length};};
  return async(method,args,options={})=>{
    if(!checks[method]?.(args))fail('INVALID_ARGUMENT',`不支持的请求或参数：${method}`);
    if (studios?.size && (method === 'get_state' || method === 'list_commands' ||
      method === 'run_command' && studios.ownsCommand(args.command) || method === 'batch' && args.steps.some(s=>studios.ownsCommand(s.command)))) {
      return studios.withMcp(snapshots=>dispatch(method,args,options,snapshots));
    }
    return dispatch(method,args,options);
  };
  async function dispatch(method,args,{signal,onProgress},snapshots=[]) {
    const registry = snapshots.length ? commands.withStudios(snapshots) : commands;
    if (method === 'get_state' || method === 'list_commands') {
      const components = snapshots.map(s=>({id:s.id,installedVersion:s.version,mcpCommands:s.commands?.declared.length || 0}));
      if (method === 'get_state') {
        const catalog = registry.listCommands(undefined, false);
        const state = await snapshot();
        return {...compact(state),appVersion:require('../package.json').version,filesRoot,limits:{batchSteps:100,queryPage:100,previewEdge:2048,rasterPixels:16000000,sceneRenderObjects:200,sceneModelVertices:1000000,modelFileBytes:67108864,modeling:require('./modeling.cjs').modelLimits},
          capabilities:{commands:catalog.length,domains:[...new Set(catalog.map(c => c.name.split('.')[0]))],studios:components}};
      }
      const schemas=args.schemas??!!args.domain,terms=(args.search||'').toLowerCase().split(/\s+/).filter(Boolean);
      const found=registry.listCommands(args.domain,schemas).filter(c=>terms.every(term=>(c.name.replaceAll('.',' ')+' '+c.name+' '+c.description).toLowerCase().includes(term)));
      return {commands:found,total:found.length,schemaMode:schemas?'full':'summary',studios:components};
    }
    const state=await snapshot();
    if(method==='query_objects'||method==='get_object'){
      const doc=project(state),isScene=['sceneObject','camera'].includes(args.kind);
      if(isScene&&!args.nodeId)fail('INVALID_ARGUMENT','查询 3D 物体或机位必须指定 nodeId');
      const list=isScene?sceneNode(doc,args.nodeId).data.scene[args.kind==='camera'?'cameras':'objects']:collection(doc,args.kind,args);
      if(method==='get_object'){const item=find(list,args.id);return {revision:state.revision,kind:args.kind,object:args.kind==='presentation'?{...require('./presentation-summary.cjs').deckSummary(item),slides:item.slides.map(require('./presentation-summary.cjs').slideSummary)}:args.kind==='slide'?{...item,content:require('./presentation-content.cjs').contentOf(item),contentStatus:require('./presentation-content.cjs').contentStatus(item)}:item};}
      const matched=list.filter(v=>!args.search||[v.id,v.name,v.text,v.data?.design?.recipe?.name,v.data?.name,v.data?.text].some(s=>String(s||'').toLowerCase().includes(args.search.toLowerCase()))),offset=args.offset||0,limit=args.limit||50;
      const workspaces=args.kind==='asset'?require('./materials.cjs').materialWorkspaces(doc):null;
      return {revision:state.revision,total:matched.length,offset,nextOffset:offset+limit<matched.length?offset+limit:null,objects:matched.slice(offset,offset+limit).map(v=>({...summary(v,args.kind,workspaces),...(['slide','slideElement'].includes(args.kind)?{index:list.indexOf(v)}:{})}))};
    }
    if(method==='preview'){project(state);return ui('preview',args);}
    if(method==='batch'){
      guard(state,args.expectedRevision);return editBatch(state,args.steps,registry);
    }
    const name=args.command,input=args.args||{},command=registry.validate(name,input);
    if(!['read','task'].includes(command.effect))guard(state,args.expectedRevision);
    if(name==='ui.capture'){if(!capture)fail('UNAVAILABLE','当前会话不支持界面截图');return capture(input);}
    if(name.startsWith('ui.'))return ui(name,input,state.revision);
    if(name.startsWith('directory.')||name==='asset.addFromDirectory'){
      const result=require('./automation-directory.cjs').execute(name,input,{projects,state,ui});
      return name==='directory.importFile'?importResult(state.projectId,name,result):result;
    }
    if ((['ppt','word','excel'].includes(name.split('.')[0]) || snapshots.some(s=>name.startsWith(s.id+'.'))) && command.effect !== 'document') {
      return command.apply({state,project,ui,capture,compact,filePath,writeNew,commit,importResult,exportPresentation:(deck,assets)=>require('./presentation-export.cjs').exportPresentation(deck,assets,root),
        checkRevision:async()=>{signal?.throwIfAborted();guard(await snapshot(),state.revision);}},input);
    }
    if(name==='page.list')return {pages:require('./pages.cjs').list(project(state),input.kind),revision:state.revision};
    if(name==='page.activate')return ui(name,input,state.revision);
    if(command.effect==='document'){
      const {results,...updated}=await editBatch(state,[{name:'result',command:name,args:input}],registry);
      return {...updated,...results.result};
    }
    if(command.effect==='session')return compact(await ui(name,input,state.revision));
    if(name.startsWith('font.'))return fonts.execute(name,input,{filePath,writeNew,journal});
    if(command.effect==='pixels'){
      const doc=project(state);
      commands.editable(doc,input.ids||[input.id||input.artboardId]);
      const result=await ui(name,input,state.revision);return {...compact(result),...(result.id?{id:result.id}:{})};
    }
    if(name==='project.list')return projects.list();
    if(name==='models.status')return connections.listSuppliers();
    if(name==='models.happywanStatus')return workflow.official.status('happywan-cli');
    if(name==='models.officialAccounts'){
      const {providers}=require('./official-providers.cjs');
      const selected=providers.filter(p=>!input.provider||input.provider===p.id);
      const accounts=await Promise.all(selected.map(async({id,label,image,video})=>{
        const state=await workflow.official.status(id).catch(()=>({installed:true,loggedIn:false,error:'无法读取登录状态'}));
        return {id,label,image:image||null,video,...state};
      }));
      return {accounts,login:'请用户在七巧「模型连接 → 官方 CLI」授权，上传和计费须用户确认'};
    }
    if(name==='models.videoCapabilities'){
      const {resolveVideoProtocol,matchVideoModel,videoChoices,validVideoSeconds}=require('./video-settings.cjs');
      const {providerOf}=require('./official-providers.cjs');
      const cli=providerOf(input.model)||providerOf(input.protocol);
      if(cli&&((input.model&&input.model!==cli.id)||(input.protocol&&!['auto',cli.id].includes(input.protocol))))fail('INVALID_ARGUMENT','官方 CLI 和模型不匹配');
      if(input.seconds!=null&&!validVideoSeconds(input.seconds,cli?.id))fail('INVALID_ARGUMENT',cli?cli.label+' 视频时长为 '+cli.video.min+'–'+cli.video.max+' 秒':'通用视频时长为 1–30 秒');
      if(cli)return {model:cli.id,protocol:cli.id,profileModel:cli.video.model,...videoChoices(cli.id,cli.id,input)};
      const settings=await connections.publicSettings(),model=input.model||settings.videoModel||'';
      const protocol=input.protocol==='gateway-json'?'json':input.protocol&&input.protocol!=='auto'?input.protocol:resolveVideoProtocol(settings.videoBaseUrl,input.protocol||settings.videoProtocolSetting,model);
      return {model,protocol,profileModel:matchVideoModel(model)?.model||model,...videoChoices(model,protocol,input)};
    }
    if(name==='models.imageCapabilities'){
      const cli=require('./official-providers.cjs').providerOf(input.model);
      if(cli&&!cli.image)fail('INVALID_ARGUMENT',cli.label+' 仅支持视频生成');
      if(cli)return {...cli.image,model:cli.id,protocol:cli.id,profileModel:cli.image.model,known:true,qualityValues:['auto']};
      return require('./image-settings.cjs').imageCapabilities(input.model||(await connections.publicSettings()).model||'');
    }
    if(name.startsWith('models.')){
      const result=await require('./automation-models.cjs').execute(connections,name,input,commands);
      if(command.effect==='configuration'){
        try{await ui('models.changed');result.uiNotified=true;}catch{result.uiNotified=false;}
      }
      return result;
    }
    if(name==='tools.status')return localAI.status();
    if(name==='image.metadata')return localAI.cleanup.inspect(find(project(state).assets,input.id),signal);
    if(name==='task.list')return tasks.list();
    if(name==='task.get')return find(tasks.list(),input.id);
    if(name==='task.cancel'){find(tasks.list(),input.id);return {cancelled:await tasks.cancel(input.id)};}
    if(name==='task.wait'){
      const started=Date.now(),end=started+(input.timeoutMs??1000);let task,last='',notified=-1000;
      do{
        if(signal?.aborted)fail('CANCELLED','已取消等待；生成任务仍按原状态运行');
        task=find(tasks.list(),input.id);const elapsedMs=Date.now()-started,key=JSON.stringify([task.status,task.stage,task.message,task.progress]);
        if(key!==last||elapsedMs-notified>=1000){await onProgress?.({elapsedMs,status:task.status,stage:task.stage,message:task.message,progress:task.progress});last=key;notified=elapsedMs;}
        if(!['queued','running'].includes(task.status)||Date.now()>=end)break;
        try{await delay(Math.min(200,Math.max(1,end-Date.now())),undefined,{signal});}catch(error){if(error.name==='AbortError')fail('CANCELLED','已取消等待；生成任务仍按原状态运行');throw error;}
      }while(true);
      return {task,timedOut:['queued','running'].includes(task.status)};
    }
    const doc=project(state);
    if(name.startsWith('modeling.'))return require('./automation-modeling.cjs').execute(name,input,{state,doc,root,commit,filePath,writeNew,ui});
    if(name==='project.brandKit.get'){
      const kit=doc.brandKit||{};
      return {revision:state.revision,brandKit:{colors:Array.isArray(kit.colors)?kit.colors:[],headingFont:kit.headingFont||'',bodyFont:kit.bodyFont||''}};
    }
    if(name==='asset.search'){
      const materials=require('./materials.cjs'),workspaces=materials.materialWorkspaces(doc);
      const list=materials.filterMaterials(doc.assets,{...input,workspaces}),offset=input.offset||0,limit=input.limit||50;
      return {revision:state.revision,total:list.length,offset,nextOffset:offset+limit<list.length?offset+limit:null,objects:list.slice(offset,offset+limit).map(a=>({...a,workspaces:workspaces.get(a.id)||[]}))};
    }
    if(name==='artboard.timeline'){
      const b=require('./artboards.cjs');find(b.boards(doc),input.artboardId);
      return {revision:state.revision,frames:require('./gif-timeline.cjs').timeline(b.extract(doc,input.artboardId)).map((f,i)=>({...f,frame:i+1}))};
    }
    if(name==='project.importLegacy'||name==='project.migrateCanvas'){
      const file=await filePath(input.path);if((await fs.stat(file)).size>32*1024*1024)fail('RESOURCE_LIMIT','工程快照不能超过 32 MiB');
      const records=name==='project.importLegacy'?[await projects.importLegacy(file)]:await require('./legacy-canvas.cjs').migrateCanvases(projects,JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,'')),bytes=>require('electron').nativeImage.createFromBuffer(bytes).getSize());
      return {projects:records.map(r=>r.document?{id:r.id,name:r.document.name,revision:r.revision}:r)};
    }
    if(name==='task.result'){
      const task=find(tasks.list(),input.id),workflow=task.context?.kind==='workflow';
      if(task.context?.projectId!==state.projectId||!workflow&&!['mcp-renderer','mcp-import'].includes(task.context?.engine))fail('INVALID_TARGET','任务不属于当前工程或不支持读取结果');
      if(task.status!=='completed')return {status:task.status,message:task.message};
      if(workflow){
        const result=JSON.parse(await fs.readFile(await safePath(root,'results',task.id+'.json'),'utf8'));
        return {status:task.status,result:{nodeId:result.nodeId,mode:result.mode,assets:result.assets.map(({id,kind,name})=>({id,kind,name}))}};
      }
      return {status:task.status,result:JSON.parse(await fs.readFile(await safePath(root,'mcp-results',task.id+'.json'),'utf8'))};
    }
    if(command.effect==='rendererTask'){
      if(input.id||input.artboardId)commands.editable(doc,[input.id||input.artboardId]);
      if(input.artboardId&&!find(doc.layers,input.artboardId).artboard)fail('INVALID_TARGET','请选择画板');
      if(input.nodeId)sceneNode(doc,input.nodeId);
      if(input.path){await filePath(input.path);if(path.extname(input.path).toLowerCase()!=='.'+input.format)fail('INVALID_ARGUMENT','导出扩展名必须与格式一致');}
      return journal.execute(`${state.projectId}:${input.requestId}`,{projectId:state.projectId,command:name,args:input},async()=>{
        const task=await tasks.start('MCP · '+require('./automation-editing.cjs').taskLabels[name],async(signal,taskId)=>{
          const cancel=()=>{ui('job.cancel',{taskId}).catch(()=>{});};signal.addEventListener('abort',cancel,{once:true});
          let polling=false;
          const timer=setInterval(async()=>{if(polling||signal.aborted)return;polling=true;try{const progress=await ui('job.status',{taskId});if(progress)await tasks.report(taskId,{...progress,progress:progress.progress*100});}catch{}finally{polling=false;}},1000);
          try{
            signal.throwIfAborted();rendererJobs.set(taskId,'running');const result=await ui('job.run',{taskId,command:name,input},state.revision);signal.throwIfAborted();rendererJobs.set(taskId,'finalizing');
            if(input.path){const bytes=await require('./generation.cjs').referenceBytes(root,result);signal.throwIfAborted();Object.assign(result,await writeNew(input.path,bytes));}
            await atomicWrite(await safePath(root,'mcp-results',taskId+'.json'),JSON.stringify(result));await tasks.report(taskId,{progress:100,message:'处理完成'});return taskId;
          }catch(error){cancel();error.safeMessage=error.message;throw error;}
          finally{clearInterval(timer);signal.removeEventListener('abort',cancel);}
        },{kind:'local-tool',engine:'mcp-renderer',projectId:state.projectId,operation:name},{canCancel:async taskId=>{
          // Shared by the desktop task panel and MCP: never relabel a committed result as cancelled.
          const phase=rendererJobs.get(taskId);
          return phase==='finalizing'?false:phase==='running'?(await ui('job.cancel',{taskId})).cancelled:true;
        }});
        task.completion.then(()=>rendererJobs.delete(task.id),()=>rendererJobs.delete(task.id));
        return {taskId:task.id};
      });
    }
    if(name==='asset.details'){find(doc.assets,input.id);return generation.assetDetails(state.projectId,doc,input.id,input.nodeId);}
    if(name==='semantic.read')return semantic.read(state.projectId,input.id);
    if(name==='cloud.cancelBatch'){
      const batch=tasks.list().filter(t=>t.context?.batchId===input.id);
      if(!batch.length||batch.some(t=>t.context.projectId!==state.projectId))fail('INVALID_TARGET','批次不属于当前工程');
      return {cancelled:await cloud.cancelBatch(input.id)};
    }
    if(name==='task.retry'){
      const task=find(tasks.list(),input.id);if(task.context?.projectId!==state.projectId)fail('INVALID_TARGET','任务不属于当前工程');
      const service=task.context.kind==='workflow'?workflow:task.context.kind==='cloud-tool'?cloud:['raster','local-ai'].includes(task.context.engine)?imageTools:null;
      if(!service||!['failed','cancelled','interrupted',...(task.context.kind==='cloud-tool'?['review']:[])].includes(task.status))fail('INVALID_TARGET','此任务不支持按快照重试');
      return journal.execute(`${state.projectId}:${input.requestId}`,{projectId:state.projectId,command:name,args:input},async()=>({taskId:(await service.retry(input.id)).id}));
    }
    if(['cloud.batch','semantic.analyze','semantic.generate'].includes(name)){
      for(const id of input.ids||[input.assetId]){const a=find(doc.assets,id);if(a.kind&&a.kind!=='image')fail('INVALID_TARGET','请选择图片素材');}
      if(name==='semantic.generate')require('./semantic-plan.cjs').semanticItems(input.plan);
      await projects.verifyResources(doc);
      return journal.execute(`${state.projectId}:${input.requestId}`,{projectId:state.projectId,command:name,args:input},async()=>{
        if(name==='cloud.batch')return cloud.startBatch(state.projectId,doc,input.ids,input.settings);
        if(name==='semantic.generate')return semantic.generate(state.projectId,doc,input.assetId,input.plan);
        return {taskId:(await semantic.analyze(state.projectId,doc,input.assetId)).id};
      });
    }
    if(name==='scene.preview'||name==='scene.capture'){
      sceneNode(doc,input.nodeId);const result=await ui(name,input,state.revision);
      return name==='scene.preview'?result:{...compact(result),nodeId:result.nodeId,assetId:result.assetId};
    }
    if(name==='scene.model.import'){
      sceneNode(doc,input.nodeId);const model=await require('./import-model.cjs').importModel(root,await filePath(input.path));
      const result=commands.batch(doc,[{name:'model',command:'scene.object.create',args:{nodeId:input.nodeId,kind:'model',properties:{name:model.name,...input.properties,resource:model.resource}}}]);
      return {...await commit(state,result.document),id:result.results.model.id,resource:model.resource};
    }
    if(name==='analysis.results')return {drafts:await analysis.results(state.projectId)};
    if(name==='analysis.review')return analysis.saveReview(state.projectId,input.id,input.review);
    if(name==='analysis.apply'){
      const draft=find(await analysis.results(state.projectId),input.id);
      if(input.useReview){
        if(!draft.review)fail('INVALID_TARGET','请先保存审阅内容');
        if(['moduleIndices','createRecipe','recipeName','reference'].some(k=>Object.hasOwn(input,k)))fail('INVALID_ARGUMENT','useReview 不与临时选择参数混用');
        return commit(state,require('./analysis-draft.cjs').applyAnalysis(doc,draft,draft.review));
      }
      if(input.moduleIndices?.some(i=>i>=draft.modules.length))fail('INVALID_ARGUMENT','模块索引超出分析结果范围');
      const review={modules:draft.modules.map((m,i)=>({...m,enabled:!input.moduleIndices||input.moduleIndices.includes(i),global:false})),createRecipe:input.createRecipe===true,recipeName:input.recipeName||'分析配方',reference:input.reference===true};
      const document=require('./analysis-draft.cjs').applyAnalysis(doc,draft,review);return commit(state,document);
    }
    if(name==='cloud.review'||name==='cloud.resolve'){
      const task=find(tasks.list(),input.id);if(task.context?.projectId!==state.projectId)fail('INVALID_TARGET','任务不属于当前工程');
      if(name==='cloud.review')return cloud.review(input.id);
      const result=input.action==='keepRaw'?await cloud.keepRaw(input.id):await cloud.resume(input.id,input.fit===true);return {taskId:result.id};
    }
    if(name==='cloud.process')return journal.execute(`${state.projectId}:${input.requestId}`,{projectId:state.projectId,command:name,args:input},async()=>{
      const result=await cloud.start(state.projectId,doc,input.assetId,input.settings);return {taskId:result.id};
    });
    if(name==='canvas.compile'){
      const node=find(doc.tugouCanvas?.nodes||[],input.id);
      return node.type==='imageTool'?require('./canvas-tools.cjs').compileTool(doc,input.id):node.type==='recipe'?require('./prompts.cjs').compileNode(doc,input.id):require('./workflow-nodes.cjs').compileWorkflow(doc,input.id);
    }
    if(name==='asset.preview'){
      const asset=find(doc.assets,input.id);if(asset.kind&&asset.kind!=='image')fail('INVALID_TARGET','缩略图仅支持图片素材');
      const bytes=await require('./generation.cjs').referenceBytes(root,asset),max=input.maxSize||1024;
      const {data,info}=await require('sharp')(bytes).resize({width:max,height:max,fit:'inside',withoutEnlargement:true}).png().toBuffer({resolveWithObject:true});
      return {mimeType:'image/png',data:data.toString('base64'),width:info.width,height:info.height,revision:state.revision};
    }
    if(name==='image.process'||name==='image.processNode')return journal.execute(`${state.projectId}:${input.requestId}`,{projectId:state.projectId,command:name,args:input},async()=>{
      const result=name==='image.processNode'?await imageTools.startNode(state.projectId,doc,input.nodeId):await imageTools.start(state.projectId,doc,input.ids,input.settings);return {taskId:result.id};
    });
    if(name==='selection.subject'){
      const normalized=require('./artboards.cjs').normalize(doc),layer=find(normalized.layers,input.id);commands.editable(normalized,[layer.id]);
      if(layer.kind!=='image')fail('INVALID_TARGET','请选择图片图层');
      const reference=layer.bitmap||find(doc.assets,layer.assetId),board=require('./artboards.cjs').owner(normalized,layer.id);
      if(!board||board.width*board.height>16000000)fail('RESOURCE_LIMIT','主体选区需在 1600 万像素以内的画板上');
      const ready=require('./subject-readiness.cjs').subjectReadiness(await localAI.status(),reference,require('node:os').freemem());if(!ready.ready)fail('NOT_READY',ready.reason);
      return journal.execute(`${state.projectId}:${input.requestId}`,{projectId:state.projectId,command:name,args:input},async()=>{
        const task=await tasks.start('MCP 主体选区',async signal=>{
          const inspect=bytes=>require('electron').nativeImage.createFromBuffer(bytes).getSize();
          const result=await require('./subject-selection.cjs').selectSubject(localAI,reference,inspect,signal);
          signal.throwIfAborted();
          await ui('selection.subjectResult',{id:layer.id,result},state.revision);
          return undefined;
        },{kind:'local-tool',projectId:state.projectId,operation:'mcp-subject-selection'});
        return {taskId:task.id};
      });
    }
    if(name==='generation.start'||name==='generation.angle'||name==='analysis.start'){
      await projects.verifyResources(doc);
      const key=`${state.projectId}:${input.requestId}`;
      return journal.execute(key,{projectId:state.projectId,command:name,args:input},async()=>{
        const result=name==='analysis.start'?await analysis.start(state.projectId,doc,input.assetId,input.instruction):name==='generation.angle'?await generation.angle(state.projectId,doc,input.nodeId,input.assetId,input.params):find(doc.tugouCanvas?.nodes||[],input.nodeId).type==='recipe'?await generation.start(state.projectId,doc,input.nodeId):await workflow.start(state.projectId,doc,input.nodeId);
        return {taskId:result.id};
      });
    }
    if(name==='asset.import')return importResult(state.projectId,name,(async()=>{
      const file=await filePath(input.path);
      const inspect=bytes=>require('electron').nativeImage.createFromBuffer(bytes).getSize();
      const assets=await require('./import-canvas-files.cjs').importCanvasFiles(root,[file],inspect);
      return {...await commit(state,{...doc,assets:[...doc.assets,...assets]}),ids:assets.map(a=>a.id)};
    })());
    if(name==='asset.export'){
      const asset=find(doc.assets,input.id);
      if(['video','audio'].includes(asset.kind)){
        const file=await filePath(input.path),source=await safePath(root,'resources',asset.resource);
        await fs.mkdir(path.dirname(file),{recursive:true});
        const stat=await require('./disk-directory.cjs').publish(file,temp=>require('./stream-file.cjs').copyVerifiedFile(source,path.dirname(temp),()=>temp,{expectedHash:asset.resource.split('.')[0],signal}));
        return {path:file,bytes:Number(stat.size)};
      }
      const bytes=asset.kind==='text'?Buffer.from(asset.text||''):await require('./generation.cjs').referenceBytes(root,asset);
      return writeNew(input.path,bytes);
    }
    if(name==='layer.exportSvg'){
      if(path.extname(input.path).toLowerCase()!=='.svg')fail('INVALID_ARGUMENT','请选择 .svg 文件');
      return writeNew(input.path,Buffer.from(require('./path-svg.cjs').pathSvg(doc.layers,input.id)));
    }
    if(name==='artboard.export'){
      const result=await ui(name,input,state.revision);return writeNew(input.path,Buffer.from(result.data,'base64'));
    }
    if(name==='artboard.exportSheet'||name==='asset.exportSheet'){
      await filePath(input.path);
      if(path.extname(input.path).toLowerCase()!=='.png')fail('INVALID_ARGUMENT','审稿拼图导出文件必须为 .png');
      if(name==='artboard.exportSheet'){
        const b=require('./artboards.cjs'),allBoards=b.boards(b.normalize(doc));
        for(const id of input.artboardIds)find(allBoards,id);
      }else{
        for(const id of input.assetIds){const a=find(doc.assets,id);if(a.kind&&a.kind!=='image')fail('INVALID_TARGET','审稿拼图仅支持图片素材');}
      }
      const result=await ui(name,input,state.revision);
      return writeNew(input.path,Buffer.from(result.data,'base64'));
    }
    fail('UNKNOWN_COMMAND','命令尚未接入');
  };
}

async function startAutomationHost({window,ipcMain,app,entryUrl,...services}){
  const pending=new Map();let disposed=false,queue=Promise.resolve(),queued=0;
  const reply=(event,id,result)=>{
    if(window.isDestroyed()||event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||event.senderFrame.url!==entryUrl)return;
    const request=pending.get(id);if(!request)return;pending.delete(id);clearTimeout(request.timer);
    if(result?.ok)request.resolve(result.value);else{const e=new Error(result?.error?.message||'界面操作失败');e.code=result?.error?.code||'UI_ERROR';request.reject(e);}
  };
  const ui=(action,args={},expectedRevision)=>{
    const active=action==='job.run'&&!window.isDestroyed(),throttled=active?window.webContents.getBackgroundThrottling():null;
    if(active)window.webContents.setBackgroundThrottling(false);
    return new Promise((resolve,reject)=>{
    if(disposed||window.isDestroyed()){reject(Error('会话已关闭'));return;}
    const transfer=action==='directory.operation'&&['importFile','exportFile'].includes(args.action);
    const timeout=transfer?require('./automation-files.cjs').transferTimeout:action==='job.run'?300000:45000;
    const id=randomUUID(),timer=setTimeout(()=>{pending.delete(id);const e=Error('界面响应超时，请读取状态确认结果后再决定是否重试');e.code='UI_TIMEOUT';reject(e);},timeout);
    pending.set(id,{resolve,reject,timer});window.webContents.send('tugou:automation',{id,action,args,expectedRevision});
    }).finally(()=>{if(active&&!window.isDestroyed())window.webContents.setBackgroundThrottling(throttled);});
  };
  const profile=app.getPath('userData'),filesRoot=require('./automation-files.cjs').filesDirectory(profile);
  await fs.mkdir(filesRoot,{recursive:true});await safePath(filesRoot,'.');
  const dispatch=await createDispatcher({...services,ui,filesRoot,capture:args=>require('./ui-capture.cjs').captureUi(window,ui,args)});
  const token=randomBytes(32).toString('hex'),sockets=new Set();
  const server=net.createServer(socket=>{
    if(sockets.size>=8){socket.destroy();return;}sockets.add(socket);const cancelled=new AbortController();socket.on('close',()=>{sockets.delete(socket);cancelled.abort();});socket.on('error',()=>{});
    socket.setTimeout(65000,()=>socket.destroy());let buffer='',bytes=0,received=false;
    socket.setEncoding('utf8');socket.on('data',chunk=>{
      if(received)return;bytes+=Buffer.byteLength(chunk);if(bytes>MAX_BYTES){socket.destroy();return;}buffer+=chunk;
      const end=buffer.indexOf('\n');if(end<0)return;received=true;
      const execute=async()=>{
        try{
          const request=JSON.parse(buffer.slice(0,end)),provided=Buffer.from(String(request.token||''));
          if(provided.length!==64||!timingSafeEqual(provided,Buffer.from(token)))fail('UNAUTHORIZED','会话凭证无效');
          if(queued>=32)fail('BUSY','请求队列已满');
          const files=require('./automation-files.cjs');
          if(files.isTransfer(request.method,request.args?.command))socket.setTimeout(files.transferTimeout);
          const operation=()=>{
            cancelled.signal.throwIfAborted();
            return dispatch(request.method,request.args||{},{signal:cancelled.signal,onProgress:request.progress===true?progress=>{if(!socket.destroyed)socket.write(JSON.stringify({progress})+'\n');}:undefined});
          };
          // Wait does not hold the edit queue, so another client can cancel the same task.
          let result;
          if(request.method==='run_command'&&request.args?.command==='task.wait')result=await operation();
          else{queued++;const next=queue.then(operation);queue=next.catch(()=>{});try{result=await next;}finally{queued--;}}
          const response=JSON.stringify({ok:true,value:result});if(Buffer.byteLength(response)>MAX_BYTES)fail('RESOURCE_LIMIT','响应过大，请缩小查询或预览');socket.end(response+'\n');
        }catch(e){socket.end(JSON.stringify({ok:false,error:{code:e.code||'OPERATION_FAILED',message:e.message}})+'\n');}
      };execute();
    });
  });
  const descriptor=path.join(profile,'mcp-session.json');
  ipcMain.on('tugou:automation-reply',reply);
  try{
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    await atomicWrite(descriptor,JSON.stringify({version:1,port:server.address().port,token,pid:process.pid,filesRoot}));
  }catch(error){ipcMain.removeListener('tugou:automation-reply',reply);for(const socket of sockets)socket.destroy();server.close();throw error;}
  const close=()=>{if(disposed)return;disposed=true;ipcMain.removeListener('tugou:automation-reply',reply);for(const r of pending.values()){clearTimeout(r.timer);r.reject(Error('会话已关闭'));}pending.clear();for(const s of sockets)s.destroy();server.close();};
  app.once('before-quit',close);window.once('closed',close);
  return {descriptor,close,isBusy:()=>queued>0||pending.size>0,prepareUpdate:async()=>{await atomicWrite(descriptor,JSON.stringify({version:1,port:server.address().port,token,pid:process.pid,filesRoot,updating:true}));close();}};
}
module.exports={startAutomationHost,createDispatcher,RequestJournal,toolSchemas,MAX_BYTES};
