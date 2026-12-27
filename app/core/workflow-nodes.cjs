const {videoDurationRange,validVideoSeconds}=require('./video-settings.cjs');
const types=['textgen','image','video','audio','panorama','config','director','model3d'];
const retiredMode=node=>modeOf(node)==='audio';
const videoModes={text:'文生视频',first:'首帧生视频',references:'多图参考',frames:'首尾帧'};
const resolveVideoMode=(selection,imageCount)=>selection==='frames'?'frames':imageCount===0?'text':imageCount===1?'first':'references';
const nodeWidth=type=>type==='imageTool'?320:types.includes(type)&&!['director','model3d'].includes(type)?400:300;
const labels={textgen:'文本生成',image:'图片生成',video:'视频生成台',audio:'音频参考',panorama:'全景图',config:'图片生成台',director:'3D 导演台',model3d:'3D 建模'};
const nodeName=node=>node.type==='config'&&['生成台','配置节点','图片生成台'].includes(node.data.name)?(modeOf(node)==='text'?'文本生成台':modeOf(node)==='video'?'视频生成台':'图片生成台'):node.type==='video'&&node.data.name==='视频生成'?'视频生成台':node.data.name;
const modeOf=node=>node.type==='config'?(node.data.mode||'image'):node.type==='textgen'?'text':node.type==='panorama'?'image':node.type;
function workflowNode(type,position){
  if(!types.includes(type)||type==='audio')throw Error('节点类型无效：暂不支持音频生成');
  return {id:crypto.randomUUID(),type,position,data:{name:labels[type],prompt:'',model:'',...(type==='video'?{videoMode:'auto',seconds:4}:{}),size:type==='video'?'1280x720':type==='panorama'?'2048x1024':'1024x1536',count:1,mode:type==='video'?'video':'image',quality:'auto',inputOrder:[],scene:{objects:[],cameras:[{id:'camera',name:'主机位',position:[5,3,7],target:[0,1,0],fov:45}],activeCamera:'camera'}}};
}
function inputsOf(graph,node){
  const edges=graph.edges.filter(e=>e.target===node.id),order=node.data.inputOrder||[];
  return [...edges].sort((a,b)=>{const ai=order.indexOf(a.source),bi=order.indexOf(b.source);return (ai<0?order.length:ai)-(bi<0?order.length:bi);});
}
// Preserve a connected image's role when the opposite frame is empty.
function framePair(inputs,data){
  let first=inputs.find(r=>r.nodeId===data.firstFrameId);
  let last=inputs.find(r=>r.nodeId===data.lastFrameId&&r!==first);
  const available=inputs.filter(r=>r!==first&&r!==last);
  return {first:first||available.shift(),last:last||available.shift()};
}
function connectedImages(graph,assets,node){
  const inputs=[];
  for(const edge of inputsOf(graph,node)){
    const source=graph.nodes.find(n=>n.id===edge.source);
    const id=source?.type==='asset'?source.data.assetId:source?.data.outputAssetId;
    const asset=id&&assets.find(a=>a.id===id);
    if(asset&&(!asset.kind||asset.kind==='image'))inputs.push({nodeId:edge.source,asset});
  }
  return inputs;
}
function connectedFrames(graph,assets,node){
  return framePair(connectedImages(graph,assets,node),node.data);
}
function pinnedFrameNodes(graph,assets){
  return graph.nodes.map(node=>{
    if(modeOf(node)!=='video'||node.data.videoMode!=='frames')return node;
    const {first,last}=connectedFrames(graph,assets,node);
    const firstFrameId=first?.nodeId||'',lastFrameId=last?.nodeId||'';
    if(node.data.firstFrameId===firstFrameId&&node.data.lastFrameId===lastFrameId)return node;
    return {...node,data:{...node.data,firstFrameId,lastFrameId}};
  });
}
function connectFrame(graph,assets,source,target,slot){
  const desk=graph.nodes.find(n=>n.id===target),input=graph.nodes.find(n=>n.id===source);
  if(!desk||modeOf(desk)!=='video'||desk.data.videoMode!=='frames'||!['first','last'].includes(slot)||!input)return null;
  const asset=assets.find(a=>a.id===(input.type==='asset'?input.data.assetId:input.data.outputAssetId));
  if(!asset||(asset.kind&&asset.kind!=='image'))return null;
  const pair=connectedFrames(graph,assets,desk),other=slot==='first'?'last':'first';
  if(pair[other]?.nodeId===source||pair[slot]?.nodeId===source)return null;
  const edges=graph.edges.filter(e=>e.target!==target||(e.source!==pair[slot]?.nodeId&&e.source!==source));
  if(!canLink({...graph,edges},source,target))return null;
  const nodes=graph.nodes.map(n=>n===desk?{...n,data:{...n.data,[slot+'FrameId']:source,[other+'FrameId']:pair[other]?.nodeId||''}}:n);
  return {nodes,edges};
}
function canLink(graph,source,target){
  const a=graph.nodes.find(n=>n.id===source),b=graph.nodes.find(n=>n.id===target);
  if(!a||!b||source===target||graph.edges.some(e=>e.source===source&&e.target===target))return false;
  if(['video','audio'].includes(a.data?.mediaKind)||modeOf(a)==='video')return false;
  if(retiredMode(b)||a.type==='group'||b.type==='group'||(a.type==='config'&&b.type==='config'))return false;
  if(a.type==='model3d'||b.type==='model3d')return false;
  if(b.type==='director'&&!['asset','image','panorama'].includes(a.type))return false;
  if(!['recipe','imageTool',...types].includes(b.type))return false;
  if(b.type==='imageTool'&&(!['asset','image','panorama','director','imageTool','config'].includes(a.type)||a.type==='config'&&modeOf(a)!=='image'||graph.edges.filter(e=>e.target===target).length>=require('./canvas-tools.cjs').inputLimit(b.data.operation)))return false;
  const visited=new Set();
  const reaches=id=>{if(id===source)return true;if(visited.has(id))return false;visited.add(id);return graph.edges.filter(e=>e.source===id).some(e=>reaches(e.target));};
  return !reaches(target);
}
const localEditInstruction='局部修改：仅按修改要求编辑第一张参考图的蒙版区域，保留其他区域的内容与构图；其余图片仅作参考。';
function referenceMask(document,node,asset){
  const edit=node.data.localEdit;if(!edit)return {};
  const mask=document.assets.find(a=>a.id===edit.maskId);
  if(edit.assetId!==asset?.id)throw Error('局部区域对应的原图已变化，请重新涂画或清除区域');
  if(!mask||mask.kind&&mask.kind!=='image')throw Error('局部区域素材缺失，请重新涂画');
  if(mask.width!==asset.width||mask.height!==asset.height)throw Error('局部区域尺寸与原图不一致，请重新涂画');
  return {maskId:mask.id};
}
function prioritizeEditReference(refs){
  const masked=refs.filter(r=>r.maskId);
  if(masked.length>1)throw Error('一次局部生图只能连接一张带修改区域的图片，请清除其他区域');
  if(masked.length){refs.splice(refs.indexOf(masked[0]),1);refs.unshift(masked[0]);}
  return !!masked.length;
}
function compileWorkflow(document,id){
  const graph=document.tugouCanvas,node=graph.nodes.find(n=>n.id===id);
  if(!node||!types.includes(node.type)||['model3d','director'].includes(node.type))throw Error('请选择生成节点');
  if(retiredMode(node))throw Error('音频生成已移除，已有结果仍可查看');
  const active=new Set(),done=new Set();
  const checkCycle=id=>{if(active.has(id))throw Error('画布连线形成循环');if(done.has(id))return;active.add(id);for(const e of graph.edges.filter(e=>e.target===id))checkCycle(e.source);active.delete(id);done.add(id);};checkCycle(id);
  const assembling=node.type==='config';
  const promptNode=graph.edges.some(e=>e.target===id&&e.source===node.data.promptNodeId)&&graph.nodes.find(n=>n.id===node.data.promptNodeId&&n.type==='text');
  const sourcePrompt=promptNode?promptNode.data.text:node.data.prompt||'';
  const mentions=[...sourcePrompt.matchAll(/@\[node:([^\]]+)\]/g)].map(m=>m[1]);
  const visiting=new Set(),seen=new Set(),bindingsUsed=new Map(),recipeTexts=new Map(),texts=[],refs=[],configs=[],sources=[];
  const visit=(id,edge)=>{
    if(visiting.has(id))throw Error('画布连线形成循环');
    if(seen.has(id))return;
    const n=graph.nodes.find(x=>x.id===id);if(!n)throw Error('输入节点不存在');
    visiting.add(id);
    const generatedConfig=n.type==='config'&&!!n.data.outputAssetId;
    if((assembling||n.type==='recipe')&&!generatedConfig&&!['asset','imageTool'].includes(n.type))for(const e of inputsOf(graph,n))visit(e.source,e);
    const addText=(text,origin='prompt',details={})=>{
      const part={text,include:!assembling||!mentions.includes(id),source:{nodeId:id,name:n.data.binding?.snapshot.name||n.data.snapshot?.name||nodeName(n)||labels[n.type]||'文字节点',category:n.data.binding?.snapshot.kind||n.data.kind||'text',text,origin:mentions.includes(id)?'mention':origin,...details}};
      texts.push(part);return part;
    };
    const addBinding=(binding,text,details={})=>{
      const previous=bindingsUsed.get(binding.moduleId),direct=n.type==='module';
      if(previous?.direct&&!direct)return;
      const part=addText(text,'prompt',details);
      part.style=!direct&&binding.snapshot.kind==='style';
      if(previous)previous.part.text='';
      bindingsUsed.set(binding.moduleId,{part,direct});
    };
    const addAsset=(asset,role)=>{
      if(asset.kind==='text')addText(n.data.resultText??asset.text??'','result');
      else {
        const ref={assetId:asset.id,nodeId:n.id,kind:asset.kind||'image',role:node.data.inputRoles?.[n.id]||edge?.role||role||n.data.role||'参考内容'};
        if(modeOf(node)==='image')Object.assign(ref,referenceMask(document,n,asset));
        if(modeOf(node)!=='video'&&refs.some(r=>r.assetId===ref.assetId&&r.role===ref.role&&r.maskId===ref.maskId))return;
        refs.push(ref);
        if(assembling)sources.push({...ref,name:nodeName(n)||asset.name||'素材节点',assetName:asset.name,category:'reference',origin:'reference'});
      }
    };
    if(n.type==='config')configs.push(n.data);
    if(n.type==='imageTool')addAsset(require('./canvas-tools.cjs').toolOutput(document,n),n.data.name);
    else if(generatedConfig){
      const asset=document.assets.find(a=>a.id===n.data.outputAssetId);
      if(!asset)throw Error(`输入「${nodeName(n)}」尚无可用结果，请先添加素材或生成内容`);
      addAsset(asset);
    }else if(n.type==='config'){
      if(!assembling)for(const e of inputsOf(graph,n))visit(e.source,e);
      if(n.data.prompt)addText(n.data.prompt);
    }else if(n.type==='module')addBinding(n.data.binding,n.data.binding.overrideText??n.data.binding.snapshot.text);
    else if(n.type==='text'){if(n.id!==promptNode?.id)addText(n.data.text);}
    else if(n.type==='recipe'){
      const {compileParts}=require('./prompts.cjs'),snapshot=n.data.snapshot,bindings=snapshot.moduleBindings||[];
      recipeTexts.set(id,compileParts(bindings,[],[],snapshot.output));
      for(const binding of bindings)addBinding(binding,compileParts([binding],[],[],''),{moduleId:binding.moduleId,name:binding.snapshot.name,category:binding.snapshot.kind||'other'});
      addText(compileParts([],[],[],snapshot.output));
      for(const reference of snapshot.references||[]){
        const asset=document.assets.find(a=>a.id===reference.assetId);
        if(!asset)throw Error(`输入「${snapshot.name}」尚无可用结果，请先添加素材或生成内容`);
        addAsset(asset,reference.role);
      }
    }
    else if(n.type==='textgen'){
      if(!n.data.resultText&&!assembling)throw Error('请先生成上游文本');
      addText(n.data.resultText||n.data.prompt||'',n.data.resultText?'result':'prompt');
    }else{
      const asset=document.assets.find(a=>a.id===(n.type==='asset'?n.data.assetId:n.data.outputAssetId));
      if(!asset&&(!assembling||n.type==='asset'||n.data.outputAssetId))throw Error(`输入「${nodeName(n)||n.data.binding?.snapshot?.name||'图片'}」尚无可用结果，请先添加素材或生成内容`);
      if(!asset)addText(n.data.prompt||'');
      else addAsset(asset);
    }
    visiting.delete(id);seen.add(id);
  };
  for(const e of inputsOf(graph,node))visit(e.source,e);
  const data={...(modeOf(node)==='video'?{}:configs.at(-1)),...Object.fromEntries(Object.entries(node.data).filter(([k,v])=>!['scene','inputOrder'].includes(k)&&v!==''&&v!==undefined))};
  // A linked configuration owns generation parameters; node prompt and requested mode stay local.
  if(configs.length&&!assembling&&modeOf(node)!=='video')for(const key of ['model','size','quality','count','negativePrompt','camera','imageRatio','imageResolution'])if(configs.at(-1)[key]!==undefined)data[key]=configs.at(-1)[key];
  const mode=modeOf(node),count=Number(data.count??1);
  if(!['text','image','video'].includes(mode)||!Number.isInteger(count)||count<1||count>15)throw Error('生成模式或数量无效（1–15）');
  if(typeof data.size!=='string'||!(/^(auto|\d{1,5}x\d{1,5})$/.test(data.size)))throw Error('尺寸请填写宽x高或 auto');
  if(data.size!=='auto'){const [w,h]=data.size.split('x').map(Number);if(w<1||h<1||w*h>100000000)throw Error('图片尺寸需在一亿像素以内');}
  if(mode==='image')require('./image-settings.cjs').validateImageSettings(data.model||'',data);
  for(const id of mentions)if(!seen.has(id)){if(id===node.id||!done.has(id))throw Error('提示词引用了未连接的节点');visit(id);}
  const localPrompt=sourcePrompt.replace(/@\[node:([^\]]+)\]/g,(_,id)=>{const n=graph.nodes.find(n=>n.id===id),output=n.type==='config'&&document.assets.find(a=>a.id===n.data.outputAssetId);return n.type==='recipe'?recipeTexts.get(id):n.type==='text'?n.data.text:n.type==='textgen'?(n.data.resultText||n.data.prompt||''):n.type==='module'?(n.data.binding.overrideText??n.data.binding.snapshot.text):output?.kind==='text'?(n.data.resultText??output.text??''):`【参考：${nodeName(n)||document.assets.find(a=>a.id===n.data.assetId)?.name||n.type}】`;});
  if(assembling&&localPrompt)sources.push({nodeId:node.id,name:nodeName(node),category:'other',text:localPrompt,origin:'local'});
  const upstream=[...texts.filter(part=>!part.style),...texts.filter(part=>part.style)].filter(part=>part.include).map(part=>part.text);
  if(assembling)sources.unshift(...texts.filter(part=>part.text).map(part=>part.source));
  let prompt=(assembling?[...upstream,localPrompt]:[localPrompt,...(node.data.excludeUpstreamText||mentions.length?[]:upstream)]).filter(Boolean).join('\n\n').trim();
  for(const ref of refs)ref.role=node.data.inputRoles?.[ref.nodeId]||ref.role;
  if(prioritizeEditReference(refs))prompt+='\n\n'+localEditInstruction;
  if(mode==='image'&&refs.length)prompt+='\n\n参考图职责：\n'+refs.map((r,i)=>`${i+1}. ${r.role}`).join('\n');
  const globals=document.modules.filter(m=>(m.global??m.kind==='style')&&!bindingsUsed.has(m.id));
  if(globals.length)prompt+='\n\n'+globals.map(m=>`【${m.name}】\n${m.text}`).join('\n\n');
  if(assembling)for(const m of globals)sources.push({moduleId:m.id,name:m.name,category:m.kind||'other',text:m.text,origin:'global'});
  if(!prompt)throw Error('请填写提示词或连接文本输入');
  if(prompt.length>100000)throw Error('提示词过长');
  if(refs.length>16)throw Error('最多连接 16 个媒体输入');
  if(mode==='video'){
    if(refs.some(r=>r.kind!=='image'))throw Error('视频生成只接受图片参考');
    const method=resolveVideoMode(data.videoMode,refs.length);
    if(method==='frames'){
      if(refs.length>2)throw Error('首尾帧只使用两张图片，请移除额外的图片连线');
      const pair=connectedFrames(graph,document.assets,node);
      const first=refs.find(r=>r.nodeId===pair.first?.nodeId);
      const last=refs.find(r=>r.nodeId===pair.last?.nodeId);
      if(!first||!last)throw Error(!first&&!last?'请选择首帧和尾帧图片':!first?'请选择首帧图片':'请选择尾帧图片');
      refs.splice(0,refs.length,first,last);
    }
    data.videoMode=method;data.seconds=Number(data.seconds??4);
    const {min,max}=videoDurationRange(data.model);
    if(!validVideoSeconds(data.seconds,data.model))throw Error(`视频时长须为 ${min}–${max} 秒的整数`);
  }
  if(mode==='image'&&refs.some(r=>r.kind!=='image'))throw Error('图片模型只接受图片参考，请移除视频/音频输入');
  if(mode==='text'&&refs.some(r=>r.kind!=='image'))throw Error('当前文本接口支持文字和图片输入');
  if(node.type==='panorama'){data.size='2048x1024';prompt+='\n\n输出一张 2:1 等距柱状投影全景，水平360度、垂直180度，地平线居中，左右无缝衔接；保持参考场景，不拉伸参考图、不拼贴、不加文字和边框。';}
  if(data.negativePrompt)prompt+='\n避免：'+data.negativePrompt;
  if(data.camera)prompt+='\n镜头要求：'+data.camera;
  if(assembling)for(const [key,name] of [['negativePrompt','负面提示词'],['camera','镜头要求']])if(data[key])sources.push({nodeId:node.id,name,category:'other',text:data[key],origin:'local'});
  return {...data,mode,count:mode==='image'?count:1,prompt,references:refs,sources,parameterSourceId:!assembling&&mode!=='video'&&configs.length?graph.nodes.find(n=>n.type==='config'&&n.data===configs.at(-1))?.id:undefined,projection:node.type==='panorama'?'equirectangular':undefined};
}
module.exports={resolveVideoMode,connectedImages,connectFrame,connectedFrames,pinnedFrameNodes,videoModes,types,retiredMode,nodeWidth,labels,nodeName,modeOf,workflowNode,inputsOf,canLink,compileWorkflow,referenceMask,prioritizeEditReference,localEditInstruction};
