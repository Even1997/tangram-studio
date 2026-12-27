const {MAX_VIDEO_SECONDS,videoProtocols,HAPPY_WAN_MODEL,videoDurationRange}=require('./video-settings.cjs');
const {providers}=require('./official-providers.cjs');
const officialIds=providers.map(p=>p.id);
const Ajv = require('ajv');
const {randomUUID} = require('node:crypto');
const layers = require('./layers.cjs');
const boards = require('./artboards.cjs');
const prompts = require('./prompts.cjs');
const {pinnedFrameNodes}=require('./workflow-nodes.cjs');
const {validateDocument} = require('./storage.cjs');

const string = {type:'string',minLength:1,maxLength:256};
const text = {type:'string',maxLength:100000};
const number = {type:'number',minimum:-1000000,maximum:1000000};
const size = {type:'integer',minimum:1,maximum:100000};
const boardSize={width:{type:'number',exclusiveMinimum:0},height:{type:'number',exclusiveMinimum:0},unit:{enum:['px','mm','cm','in']},ppi:{type:'number',minimum:1,maximum:2400}};
const {sizePatch}=require('./board-measure.cjs');
const bool = {type:'boolean'};
const enumeration = (...values) => ({enum:values});
const object = (properties,required=[]) => ({type:'object',properties,required,additionalProperties:false});
const ids = {type:'array',items:string,minItems:1,maxItems:500,uniqueItems:true};
const point = object({x:number,y:number},['x','y']);
const color = {type:'string',pattern:'^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|transparent)$',maxLength:20};
const transform = {name:string,x:number,y:number,width:size,height:size,rotation:number,opacity:{type:'number',minimum:0,maximum:1},visible:bool,locked:bool,flipX:bool,flipY:bool};
const vectorCoord={type:'number',minimum:-16,maximum:16},control={type:'array',items:vectorCoord,minItems:2,maxItems:2};
const anchor=object({x:vectorCoord,y:vectorCoord,in:control,out:control},['x','y']);
const paths={type:'array',minItems:1,maxItems:1024,description:'复合路径；锚点及绝对控制点按图层宽高归一化，孔洞按奇偶填充',items:object({closed:bool,nodes:{type:'array',minItems:2,maxItems:12000,items:anchor}},['closed','nodes'])};
const beautyCore=require('./beauty.cjs');
const beautyFields=Object.fromEntries(Object.entries(beautyCore.numericFields).map(([k,[,,minimum,maximum]])=>[k,{type:'number',minimum,maximum}]));
const beautyProps={enabled:bool,preset:enumeration(...Object.keys(beautyCore.presets)),applyPreset:bool,intensity:{type:'number',minimum:0,maximum:150},protectBackground:bool,inpaintBackground:bool,lipstickColor:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},blushColor:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},targets:{type:'array',maxItems:4,items:object({enabled:bool,intensity:{type:'number',minimum:0,maximum:150}},['enabled','intensity'])},...beautyFields};
const beautySchema=object(beautyProps);
const layerProps = {...transform,paths,linePoints:{type:'array',items:{type:'number',minimum:0,maximum:1},minItems:4,maxItems:4},text,color,fill:bool,stroke:color,strokeWidth:{type:'number',minimum:0,maximum:1000},fontSize:{type:'number',minimum:1,maximum:1000},fontFamily:string,fontSource:enumeration('system',null),fontWeight:{type:'integer',minimum:1,maximum:1000},fontResource:{anyOf:[{type:'null'},object({resource:{type:'string',pattern:'^[a-f0-9]{64}\\.ttf$'},projectId:string,jobId:string},['resource','projectId','jobId'])]},fontStyle:enumeration('normal','bold','italic','bold italic'),align:enumeration('left','center','right'),shape:enumeration('rect','rounded','ellipse','triangle','diamond','star','line','path'),radius:{type:'number',minimum:0,maximum:10000},blend:enumeration(...layers.nativeBlends),assetId:string,scaleX:number,scaleY:number,skewX:{type:'number',minimum:-89,maximum:89},warp:{anyOf:[{type:'null'},{type:'array',items:number,minItems:8,maxItems:8}]},clipping:bool,maskSourceId:{anyOf:[string,{type:'null'}]},beauty:{anyOf:[{type:'null'},beautySchema]}};
const nodeProps = {name:string,text,prompt:text,model:{type:'string',maxLength:512},size:string,count:{type:'integer',minimum:1,maximum:15},mode:enumeration('image','text'),videoMode:enumeration('auto','frames','text','first','references'),seconds:{type:'integer',minimum:1,maximum:videoDurationRange(HAPPY_WAN_MODEL).max},imageRatio:string,imageResolution:string,videoRatio:string,videoResolution:string,quality:string,negativePrompt:text,role:string,inputOrder:{type:'array',items:string,maxItems:500,uniqueItems:true}};
Object.assign(nodeProps,{camera:text,excludeUpstreamText:bool,resultText:text,inputRoles:{type:'object',maxProperties:500,propertyNames:{maxLength:256},additionalProperties:{type:'string',maxLength:1000}}});
nodeProps.parameters=object(Object.fromEntries(Object.entries(Object.assign({},...Object.entries(require('./canvas-tools.cjs').defaults).filter(([id])=>Object.hasOwn(require('./canvas-tools.cjs').names,id)).map(([,values])=>values))).map(([key,value])=>[key,key==='frameDelays'?{type:'object',maxProperties:240,additionalProperties:{type:'integer',minimum:20,maximum:60000,multipleOf:10}}:typeof value==='number'?number:typeof value==='boolean'?bool:{type:'string',maxLength:4000}])));
nodeProps.localEdit={anyOf:[{type:'null'},object({assetId:string,maskId:string},['assetId','maskId'])],description:'图片节点的局部生图区域，绑定原图与同尺寸 alpha 蒙版；null 清除区域。'};
const nodeProperties={...object(nodeProps),allOf:[
  {if:{required:['model'],properties:{model:{enum:officialIds}}},then:{properties:{count:{const:1},quality:{const:'auto'}}},
    else:{properties:{seconds:{type:'integer',maximum:MAX_VIDEO_SECONDS}}}},
  ...providers.map(({id,video,image})=>({if:{required:['model'],properties:{model:{const:id}}},
    then:{properties:{seconds:{type:'integer',minimum:video.min,maximum:video.max},
      ...(image?{imageRatio:{enum:image.ratios},imageResolution:{enum:image.resolutions}}:{imageRatio:false,imageResolution:false}),
      videoResolution:{enum:video.resolutions}}}}))
]};
const catalog = new Map(), ajv = new Ajv({allErrors:true});
function define(name,description,properties={},required=[],effect='document',apply) {
  const inputSchema=object(properties,required);
  catalog.set(name,{name,description,effect,inputSchema,validate:ajv.compile(inputSchema),apply});
}
function fail(code,message) {const e=new Error(message);e.code=code;throw e;}
function find(list,id) {const found=list.find(v=>v.id===id);if(!found)fail('NOT_FOUND',`对象不存在：${id}`);return found;}
function imageAsset(doc,id){const asset=find(doc.assets,id);if(asset.kind&&asset.kind!=='image')fail('INVALID_TARGET','合成图片图层仅接受图片素材');return asset;}
function editable(doc,ids) {
  for(const id of ids){const layer=find(doc.layers,id);if(layers.inherited(doc.layers,layer,'locked'))fail('LOCKED',`图层已锁定：${id}`);}
}
function maskSource(doc,layer,id){
  const source=find(doc.layers,id);
  if(source.artboard||boards.owner(doc,id)?.id!==boards.owner(doc,layer.id)?.id)fail('INVALID_TARGET','蒙版来源必须为同画板的内容图层');
  const seen=new Set(),visit=current=>{
    if(current.id===layer.id)fail('INVALID_TARGET','蒙版来源不可循环依赖');
    if(seen.has(current.id))return;seen.add(current.id);
    if(current.maskSourceId)visit(find(doc.layers,current.maskSourceId));
    for(const child of doc.layers.filter(l=>l.parentId===current.id))visit(child);
  };visit(source);
}
function contentLayers(doc,ids){editable(doc,ids);if(ids.some(id=>find(doc.layers,id).artboard))fail('INVALID_TARGET','画板请使用 artboard 命令');}
const layerArgs={ids};
define('project.rename','修改当前工程名称',{name:string},['name'],'document',(d,a)=>{d.name=a.name;});
const brandSwatch=object({hex:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},name:{type:'string',maxLength:32}},['hex']);
define('project.brandKit.get','读取当前工程视觉规范（主题色板与主/副字体）',{},[],'read');
define('project.brandKit.update','更新当前工程视觉规范（主题色板与主/副字体）；支持部分更新，可撤销',{colors:{type:'array',maxItems:24,items:brandSwatch},headingFont:{type:'string',maxLength:128},bodyFont:{type:'string',maxLength:128}},[],'document',(d,a)=>{
  const current=d.brandKit||{colors:[],headingFont:'',bodyFont:''};
  const next={
    colors:a.colors!==undefined?a.colors.map(c=>({hex:c.hex.toUpperCase(),name:c.name||''})):(current.colors||[]),
    headingFont:a.headingFont!==undefined?a.headingFont:(current.headingFont||''),
    bodyFont:a.bodyFont!==undefined?a.bodyFont:(current.bodyFont||''),
  };
  d.brandKit=next;
  return {brandKit:next};
});
define('prompt.create','新建提示词模块',{name:string,kind:string,text,global:bool},['name','text'],'document',(d,a)=>{const item={id:randomUUID(),kind:'custom',...a,revision:1};d.modules.push(item);return {id:item.id};});
define('prompt.update','编辑模块并保留引用版本语义',{id:string,patch:object({name:string,kind:string,text,global:bool})},['id','patch'],'document',(d,a)=>{find(d.modules,a.id);return {document:prompts.editModule(d,a.id,a.patch)};});
define('prompt.delete','删除模块；引用按现有应用规则保留快照',{id:string},['id'],'document',(d,a)=>{find(d.modules,a.id);return {document:prompts.removeModule(d,a.id)};});
define('prompt.sync','同步全局模块和配方引用',{},[],'document',d=>({document:prompts.syncAll(d)}));
define('recipe.create','创建配方',{name:string,moduleIds:{type:'array',items:string,maxItems:500},output:text,size:string,quality:string},['name'],'document',(d,a)=>{for(const id of a.moduleIds||[])find(d.modules,id);const r=prompts.pinRecipe(d,{...prompts.newRecipe(),...a});d.recipes.push(r);return {id:r.id};});
define('recipe.update','修改配方及模块绑定',{id:string,patch:object({name:string,moduleIds:{type:'array',items:string,maxItems:500},output:text,size:string,quality:string})},['id','patch'],'document',(d,a)=>{const r=find(d.recipes,a.id);for(const id of a.patch.moduleIds||[])find(d.modules,id);Object.assign(r,prompts.pinRecipe(d,{...r,...a.patch}));});
define('recipe.delete','删除配方，已有节点保留快照',{id:string},['id'],'document',(d,a)=>{find(d.recipes,a.id);d.recipes=d.recipes.filter(r=>r.id!==a.id);});
define('canvas.create','创建画布节点：3D 建模用 model3d，再调 modeling.build；视频生成台用 video，视频素材节点用 emptyVideo，图片生成台用 config。音频用 asset 和 sourceId 指定已导入的素材，或用 emptyAudio 创建空节点后调用 canvas.setAudioAsset。视频默认按图片数量自动选择文生视频、首帧或多图参考；指定首尾帧用 videoMode=frames。官方 CLI 可用 model=libtv-cli、dreamina-cli、kling-cli，HappyWan 仅视频用 happywan-cli，seconds 为 3–45 秒。生图用 imageRatio 与 imageResolution，单张，见 models.officialAccounts；通用协议 size 为宽x高，原生协议用 videoResolution 和 videoRatio，可用值见 models.videoCapabilities。imageTool 的 sourceId 支持当前图像工具及 gif；inputOrder 指定双图角色或 GIF 帧顺序',{type:enumeration('text','asset','module','recipe','config','textgen','image','video','emptyVideo','emptyAudio','director','model3d','imageTool'),sourceId:string,position:point,properties:nodeProperties},['type','position'],'document',(d,a)=>{d.tugouCanvas||=prompts.emptyCanvas();const n=prompts.createNode(d,a.type,a.sourceId,a.position);Object.assign(n.data,a.properties);d.tugouCanvas.nodes.push(n);return {id:n.id};});
define('canvas.update','修改画布节点位置或生成参数；官方 CLI 生图用 imageRatio、imageResolution 和 count=1；视频时长 seconds（超过 30 秒时同时传 model=happywan-cli）、通用尺寸 size 或原生 videoResolution/videoRatio、参考顺序 inputOrder 和首尾帧开关 videoMode',{id:string,position:point,properties:nodeProperties},['id'],'document',(d,a)=>{const n=find(d.tugouCanvas?.nodes||[],a.id);if(a.position)n.position=a.position;Object.assign(n.data,a.properties);if(a.properties?.videoMode==='frames')d.tugouCanvas.nodes=pinnedFrameNodes(d.tugouCanvas,d.assets);});
define('canvas.connect','连接两个节点。视频生成台首尾帧模式可用 frame 指定或替换首帧 first、尾帧 last',{source:string,target:string,frame:enumeration('first','last')},['source','target'],'document',(d,{source,target,frame})=>{
  const graph=d.tugouCanvas;
  if(frame){
    const next=require('./workflow-nodes.cjs').connectFrame(graph,d.assets,source,target,frame);
    if(!next)fail('INVALID_LINK','请选择独立图片节点和首尾帧视频生成台');
    Object.assign(graph,next);
  }else if(!prompts.canConnect(graph,source,target))fail('INVALID_LINK','不可连接这些节点');
  const edge={id:randomUUID(),source,target};
  graph.edges.push(edge);graph.nodes=pinnedFrameNodes(graph,d.assets);
  return {id:edge.id};
});
define('canvas.disconnect','删除指定连线',{id:string},['id'],'document',(d,a)=>{find(d.tugouCanvas?.edges||[],a.id);d.tugouCanvas.nodes=pinnedFrameNodes(d.tugouCanvas,d.assets);d.tugouCanvas.edges=d.tugouCanvas.edges.filter(e=>e.id!==a.id);});
define('canvas.delete','删除节点及相连连线；删除组同时删除其子节点',layerArgs,['ids'],'document',(d,a)=>{const g=d.tugouCanvas;for(const id of a.ids)find(g?.nodes||[],id);const removed=new Set(a.ids);let changed=true;while(changed){changed=false;for(const n of g.nodes)if(removed.has(n.parentId)&&!removed.has(n.id)){removed.add(n.id);changed=true;}}g.nodes=g.nodes.filter(n=>!removed.has(n.id));g.edges=g.edges.filter(e=>!removed.has(e.source)&&!removed.has(e.target));});
define('canvas.group','组合至少两个根节点',layerArgs,['ids'],'document',(d,a)=>{for(const id of a.ids)find(d.tugouCanvas?.nodes||[],id);const old=new Set(d.tugouCanvas.nodes.map(n=>n.id));d.tugouCanvas.nodes=require('./canvas-groups.cjs').groupNodes(d.tugouCanvas.nodes,a.ids);const added=d.tugouCanvas.nodes.find(n=>!old.has(n.id));if(!added)fail('INVALID_TARGET','请选择至少两个未分组节点');return {id:added.id};});
define('canvas.ungroup','解除节点组合',{id:string},['id'],'document',(d,a)=>{if(find(d.tugouCanvas?.nodes||[],a.id).type!=='group')fail('INVALID_TARGET','请选择节点组');d.tugouCanvas.nodes=require('./canvas-groups.cjs').ungroupNodes(d.tugouCanvas.nodes,a.id);});
define('canvas.arrange','排列选中的节点',{ids,mode:enumeration('flow','grid','left','top','horizontal','vertical')},['ids','mode'],'document',(d,a)=>{for(const id of a.ids)find(d.tugouCanvas?.nodes||[],id);d.tugouCanvas.nodes=require('./canvas-layout.cjs').arrangeNodes(d.tugouCanvas.nodes,a.ids,a.mode,d.tugouCanvas.edges);});
define('canvas.viewport','设置画布视口',{x:number,y:number,zoom:{type:'number',minimum:.05,maximum:4}},['x','y','zoom'],'document',(d,a)=>{d.tugouCanvas||=prompts.emptyCanvas();d.tugouCanvas.viewport=a;});
define('canvas.matrix','基于已有生成节点展开多变量/多模型矩阵对比节点（2–9 组），自动复用全部上游输入连线；仅创建节点不自动扣费',{nodeId:string,variants:{type:'array',maxItems:9,items:{type:'string',minLength:1,maxLength:500}},models:{type:'array',maxItems:9,items:{type:'string',minLength:1,maxLength:256}}},['nodeId'],'document',(d,a)=>{
  const g=d.tugouCanvas,sourceNode=find(g?.nodes||[],a.nodeId);
  if(!['image','config'].includes(sourceNode.type))fail('INVALID_TARGET','矩阵展开仅支持图片或配置生成节点');
  const vList=a.variants?.length?a.variants:[''],mList=a.models?.length?a.models:[''];
  const combos=[];for(const variant of vList)for(const model of mList)combos.push({variant,model});
  if(combos.length<2||combos.length>9)fail('INVALID_ARGUMENT','矩阵组合总数须在 2–9 组之间');
  const incoming=g.edges.filter(e=>e.target===sourceNode.id);
  const cols=Math.min(3,combos.length),wf=require('./workflow-nodes.cjs');
  const baseX=sourceNode.position.x+(sourceNode.width||wf.nodeWidth(sourceNode.type))+80,baseY=sourceNode.position.y;
  const basePrompt=String(sourceNode.data.prompt||'').trim(),baseName=wf.nodeName(sourceNode)||'生成';
  const createdIds=[];
  combos.forEach(({variant,model},idx)=>{
    const id=randomUUID(),nextData=structuredClone(sourceNode.data);
    delete nextData.outputAssetId;delete nextData.outputAssetIds;
    nextData.prompt=[basePrompt,variant].filter(Boolean).join('，');
    if(model)nextData.model=model;
    const tag=[variant,model].filter(Boolean).join(' · ').slice(0,28)||`变体 ${idx+1}`;
    nextData.name=`${baseName} · ${tag}`;
    g.nodes.push({...structuredClone(sourceNode),id,parentId:undefined,position:{x:baseX+(idx%cols)*360,y:baseY+Math.floor(idx/cols)*320},data:nextData});
    for(const edge of incoming)g.edges.push({id:randomUUID(),source:edge.source,target:id});
    createdIds.push(id);
  });
  return {ids:createdIds};
});
define('artboard.create','按 unit 单位创建画板，默认 px。物理单位默认 300 PPI，返回画板 ID',{name:string,...boardSize},['name','width','height'],'document',(d,a)=>boards.create(boards.normalize(d),sizePatch(d,a)));
define('artboard.update','修改画板名称、位置、尺寸、背景。width/height 默认按 px；指定 unit 按该单位，单改 ppi 保持物理尺寸',{id:string,patch:object({name:string,x:number,y:number,...boardSize,background:color,clipContent:bool}),scaleContent:bool},['id','patch'],'document',(d,a)=>({document:boards.update(boards.normalize(d),a.id,sizePatch(find(d.layers,a.id),a.patch),{scaleContent:a.scaleContent})}));
define('artboard.duplicate','复制整个画板',{id:string},['id'],'document',(d,a)=>boards.duplicate(d,a.id));
define('artboard.delete','删除画板及内容，至少保留一个',{id:string},['id'],'document',(d,a)=>{find(boards.boards(d),a.id);return {document:boards.remove(d,a.id)};});
define('artboard.dataMerge','以指定画板为模板批量套版生成新画板（1–40 条记录）；自动替换文字中的 {{字段名}} 占位符或同名文字图层，一次撤销可恢复',{artboardId:string,columns:{type:'integer',minimum:1,maximum:8},rows:{type:'array',minItems:1,maxItems:40,items:{type:'object',maxProperties:50,propertyNames:{minLength:1,maxLength:64},additionalProperties:{type:'string',maxLength:2000}}}},['artboardId','rows'],'document',(d,a)=>{
  let nextDoc=boards.normalize(d);
  const board=find(boards.boards(nextDoc),a.artboardId);
  editable(nextDoc,[board.id]);
  const cols=Math.min(a.columns||4,a.rows.length);
  const baseX=Math.max(...boards.boards(nextDoc).map(b=>b.x+b.width))+100,baseY=board.y;
  const createdIds=[];
  a.rows.forEach((row,i)=>{
    const dup=boards.duplicate(nextDoc,board.id),keys=Object.keys(row),firstVal=keys.length?row[keys[0]]:`#${i+1}`;
    nextDoc=boards.update(dup.document,dup.id,{name:`${board.name} · ${firstVal}`.slice(0,60),x:baseX+(i%cols)*(board.width+80),y:baseY+Math.floor(i/cols)*(board.height+80)});
    const own=layers.descendants(nextDoc.layers,[dup.id]);
    nextDoc={...nextDoc,layers:nextDoc.layers.map(l=>{
      if(!own.has(l.id)||l.id===dup.id||l.kind!=='text')return l;
      let nextText=String(l.text||''),changed=false;
      for(const k of keys){const token=`{{${k}}}`;if(nextText.includes(token)){nextText=nextText.split(token).join(row[k]);changed=true;}}
      if(!changed&&Object.hasOwn(row,l.name)){nextText=row[l.name];changed=true;}
      if(!changed)return l;
      const updated={...l,text:nextText};delete updated.runs;return updated;
    })};
    createdIds.push(dup.id);
  });
  return {document:nextDoc,ids:createdIds};
});
define('layer.create','在指定画板内创建文字、形状或图片，坐标相对画板',{artboardId:string,kind:enumeration('text','shape','image'),properties:object(layerProps)},['artboardId','kind'],'document',(d,a)=>{const n=boards.normalize(d),b=find(n.layers,a.artboardId);editable(n,[b.id]);if(!b.artboard)fail('INVALID_TARGET','必须指定画板');if(a.kind==='image')imageAsset(d,a.properties?.assetId);if(a.properties?.beauty&&a.kind!=='image')fail('INVALID_TARGET','人像美颜仅支持图片图层');const props={...a.properties};if(props.beauty===null)delete props.beauty;else if(props.beauty)props.beauty=beautyCore.normalizeBeauty({applyPreset:Boolean(props.beauty.preset),...props.beauty});const l=layers.createLayer(a.kind,{text:'文字',color:'#aebcf2',fill:true,shape:'rect',fontSize:48,radius:a.properties?.shape==='rounded'?24:0,...props,parentId:b.id});n.layers.push(l);if(l.maskSourceId)maskSource(n,l,l.maskSourceId);return {document:n,id:l.id};});
define('layer.update','修改图层属性；坐标相对于父级。锁定图层须先解锁',{id:string,patch:object(layerProps)},['id','patch'],'document',(d,a)=>{const l=find(d.layers,a.id);if(l.artboard)fail('INVALID_TARGET','画板请使用 artboard.update');if(Object.keys(a.patch).length===1&&a.patch.locked===false){if(l.parentId)editable(d,[l.parentId]);}else editable(d,[a.id]);if(a.patch.assetId)imageAsset(d,a.patch.assetId);if(a.patch.maskSourceId)maskSource(d,l,a.patch.maskSourceId);if(a.patch.beauty!==undefined&&a.patch.beauty!==null&&l.kind!=='image')fail('INVALID_TARGET','人像美颜仅支持图片图层');if(a.patch.fontFamily&&!Object.hasOwn(a.patch,'fontResource'))delete l.fontResource;const patch={...a.patch};if(patch.beauty===null){delete patch.beauty;delete l.beauty;}else if(patch.beauty){patch.beauty=beautyCore.normalizeBeauty({applyPreset:Boolean(patch.beauty.preset)&&patch.beauty.applyPreset!==false,...patch.beauty},l.beauty);}Object.assign(l,require('./rich-text.cjs').patchText(l,patch));});
define('layer.pathAnchor','修改路径的一个锚点或控制点，索引从 0 起，坐标按图层宽高归一化',{id:string,contour:{type:'integer',minimum:0},index:{type:'integer',minimum:0},handle:enumeration('anchor','in','out'),x:vectorCoord,y:vectorCoord},['id','contour','index','handle','x','y'],'document',(d,a)=>{editable(d,[a.id]);const l=find(d.layers,a.id);if(l.shape!=='path'||!l.paths[a.contour]?.nodes[a.index])fail('INVALID_TARGET','路径锚点不存在');l.paths=require('./vector-path.cjs').moveAnchor(l,a.contour,a.index,a.handle,a.x,a.y).paths;});
for(const [name,description,edit] of [
  ['layer.pathInsertAnchor','在指定锚点之后二等分曲段并返回新锚点索引，保持曲线外形',require('./vector-path.cjs').insertAnchor],
  ['layer.pathDeleteAnchor','删除一个路径锚点，每个轮廓至少保留两点',require('./vector-path.cjs').removeAnchor],
])define(name,description,{id:string,contour:{type:'integer',minimum:0},index:{type:'integer',minimum:0}},['id','contour','index'],'document',(d,a)=>{
  editable(d,[a.id]);const l=find(d.layers,a.id);
  l.paths=edit(l,a.contour,a.index).paths;
  return {index:name==='layer.pathInsertAnchor'?a.index+1:Math.min(a.index,l.paths[a.contour].nodes.length-1)};
});
define('layer.exportSvg','将矢量路径或仅含路径的分组导出为可编辑 SVG 文件',{id:string,path:string},['id','path'],'file');
define('layer.replaceImage','替换图片素材并清除旧像素编辑，保留尺寸、变换、蒙版、层级与特效',{id:string,assetId:string},['id','assetId'],'document',(d,a)=>{
  editable(d,[a.id]);const l=find(d.layers,a.id);if(l.kind!=='image')fail('INVALID_TARGET','请选择图片图层');imageAsset(d,a.assetId);l.assetId=a.assetId;delete l.bitmap;
});
for(const [name,description,handler] of [
  ['delete','删除图层及子层',(d,a)=>{if(a.ids.some(id=>find(d.layers,id).artboard))fail('INVALID_TARGET','画板请使用 artboard.delete');d.layers=layers.deleteLayers(d.layers,a.ids);} ],
  ['duplicate','复制图层',(d,a)=>{const r=layers.duplicateLayers(d.layers,a.ids);d.layers=r.layers;return {ids:r.ids};}],
  ['group','组合图层',(d,a)=>{const r=layers.groupLayers(d.layers,a.ids);d.layers=r.layers;return {ids:r.ids};}],
])define('layer.'+name,description,layerArgs,['ids'],'document',(d,a)=>{contentLayers(d,a.ids);return handler(d,a);});
define('layer.ungroup','解除图层组合',{id:string},['id'],'document',(d,a)=>{editable(d,[a.id]);if(find(d.layers,a.id).artboard)fail('INVALID_TARGET','不能解除画板');const result=layers.ungroupLayers(d.layers,a.id);d.layers=result.layers;return {ids:result.ids};});
define('layer.retouchCopy','原位创建图片修图副本并隐藏原层，保留当前外观和原像素；一次撤销恢复',{id:string},['id'],'document',(d,a)=>{editable(d,[a.id]);const result=require('./retouch-copy.cjs').retouchCopy(d.layers,a.id);d.layers=result.layers;return {id:result.id};});
define('layer.move','以世界坐标增量移动图层',{ids,dx:number,dy:number},['ids','dx','dy'],'document',(d,a)=>{contentLayers(d,a.ids);d.layers=layers.moveLayers(d.layers,a.ids,a.dx,a.dy);});

define('layer.scaleSelection','同一画板内多选图层整体等比缩放，间距同比例变化。factor 为倍率，anchor 为固定角（nw/ne/se/sw）或中心（默认）',{ids:{...ids,minItems:2},factor:{type:'number',minimum:0.01,maximum:100},anchor:enumeration('center','nw','ne','se','sw')},['ids','factor'],'document',(d,a)=>{
  contentLayers(d,a.ids);
  const board=boards.owner(d,a.ids[0]);
  if(!board||a.ids.some(id=>boards.owner(d,id)?.id!==board.id))fail('INVALID_TARGET','请选择同一画板内的图层');
  const plan=layers.selectionScale(d.layers,a.ids);
  if(!plan)fail('INVALID_TARGET','请选择至少两个可缩放且已解锁的独立图层');
  d.layers=plan.from(a.anchor||'center')(a.factor);
  return {changed:a.factor!==1};
});
define('layer.reorder','调整图层顺序',{ids,action:enumeration('top','bottom','up','down')},['ids','action'],'document',(d,a)=>{editable(d,a.ids);d.layers=layers.reorder(d.layers,a.ids,a.action);});
define('layer.reparent','将图层移动到画板或分组',{ids,targetId:string},['ids','targetId'],'document',(d,a)=>{editable(d,[...a.ids,a.targetId]);return {document:boards.relocate(d,a.ids,a.targetId)};});
const arrangementArgs={ids,axis:enumeration('x','y'),target:enumeration('objects','selection','board')};
function arrange(d,a,measureLayout){
  const distribute=!a.mode;
  if(distribute&&!a.target){
    // Historic calls without a target distribute in workspace coordinates, including across boards.
    editable(d,a.ids);
    if(layers.roots(d.layers,a.ids).length<3)fail('INVALID_TARGET','等距分布至少需要三个独立图层');
    const next=layers.distributeLayers(d.layers,a.ids,a.axis),changed=next!==d.layers;
    d.layers=next;return {changed};
  }
  contentLayers(d,a.ids);
  const board=boards.owner(d,a.ids[0]);
  if(!board||a.ids.some(id=>boards.owner(d,id)?.id!==board.id))fail('INVALID_TARGET','请选择同一画板内的内容图层');
  const local=boards.extract(d,board.id),chosen=layers.roots(local.layers,a.ids);
  if(distribute&&chosen.length<3)fail('INVALID_TARGET','等距分布至少需要三个独立图层');
  if(a.target==='objects'&&chosen.length<2)fail('INVALID_TARGET','对齐到所选对象至少需要两个独立图层');
  if(a.target==='selection'&&!local.selection)fail('INVALID_TARGET','当前画板没有选区');
  const apply=({selectionBox,boxes=[]}={})=>{
    if(a.target==='selection'&&!selectionBox)fail('INVALID_TARGET','选区为空');
    const extent=a.target==='selection'?selectionBox:a.target==='board'?{x:0,y:0,width:local.width,height:local.height}:a.target==='objects'?null:undefined;
    const rects=new Map(boxes);
    const next=distribute?layers.distributeLayers(local.layers,a.ids,a.axis,extent,rects):layers.alignLayers(local,a.ids,a.axis,a.mode,extent,rects);
    return next===local.layers?{changed:false}:{changed:true,document:boards.replace(d,board.id,{...local,layers:next})};
  };
  const text=a.target?chosen.filter(l=>l.kind==='text'&&!l.textAutoFit).map(layer=>({layer,matrix:layers.worldMatrix(local.layers,layer)})):[];
  if(!text.length&&a.target!=='selection')return apply();
  if(!measureLayout)fail('UNAVAILABLE','当前命令需要桌面端测量选区或文字边界');
  return measureLayout({text,width:local.width,height:local.height,selection:a.target==='selection'?local.selection:undefined}).then(apply);
}
define('layer.align','沿 x/y 对齐到 objects（所选对象）、selection（所属画板的有效选区）或 board（所属画布）。选区和画布整体平移，保留间距。省略 target 时单选对齐画板，多选各自对齐',{...arrangementArgs,mode:enumeration('start','center','end')},['ids','axis','mode'],'document',arrange);
define('layer.distribute','沿 x/y 等距分布至少三个独立图层。target 可选 objects、selection、board，范围两端贴边，对象间留相等净距。省略时沿用原有分布范围',arrangementArgs,['ids','axis'],'document',arrange);
define('selection.polygon','创建自由多边形选区；坐标相对画板，可加减或相交',{artboardId:string,points:{type:'array',items:number,minItems:6,maxItems:20000},operation:enumeration('replace','add','subtract','intersect')},['artboardId','points'],'document',(d,a)=>{if(a.points.length%2)fail('INVALID_ARGUMENT','坐标必须为 x,y 配对');const b=find(d.layers,a.artboardId);if(!b.artboard)fail('INVALID_TARGET','必须指定画板');editable(d,[b.id]);if(b.selection?.inverted&&a.operation&&a.operation!=='replace')fail('INVALID_TARGET','反选后请先用 selection.rasterize 固化选区');const s=a.operation&&a.operation!=='replace'?b.selection||{}:{};b.selection={...s,paths:[...(s.paths||[]),{points:a.points,operation:a.operation||'add'}]};});
define('selection.rectangle','创建矩形选区',{artboardId:string,x:number,y:number,width:size,height:size,operation:enumeration('replace','add','subtract','intersect')},['artboardId','x','y','width','height'],'document',(d,a)=>{const {x,y,width:w,height:h}=a;return catalog.get('selection.polygon').apply(d,{artboardId:a.artboardId,operation:a.operation,points:[x,y,x+w,y,x+w,y+h,x,y+h]});});
for(const name of ['clear','invert'])define('selection.'+name,name==='clear'?'取消选区':'反向选择',{artboardId:string},['artboardId'],'document',(d,a)=>{const b=find(d.layers,a.artboardId);if(!b.artboard)fail('INVALID_TARGET','必须指定画板');editable(d,[b.id]);if(name==='clear')delete b.selection;else{if(!b.selection)fail('INVALID_TARGET','没有选区');b.selection={...b.selection,inverted:!b.selection.inverted};}});
define('mask.create','添加全白可见蒙版，不覆盖已有蒙版',{id:string},['id'],'document',(d,a)=>{contentLayers(d,[a.id]);const l=find(d.layers,a.id);if(l.mask)fail('INVALID_TARGET','已存在蒙版');l.mask={x:0,y:0,width:1,height:1};});
define('mask.update','设置蒙版启停、反相、浓度、羽化',{id:string,patch:object({disabled:bool,inverted:bool,density:{type:'number',minimum:0,maximum:100},feather:{type:'number',minimum:0,maximum:1000}})},['id','patch'],'document',(d,a)=>{editable(d,[a.id]);const l=find(d.layers,a.id);if(!l.mask)fail('INVALID_TARGET','没有蒙版');Object.assign(l.mask,a.patch);});
define('mask.delete','移除蒙版并保留原始图像',{id:string},['id'],'document',(d,a)=>{editable(d,[a.id]);delete find(d.layers,a.id).mask;});
define('asset.rename','修改素材名称',{id:string,name:string},['id','name'],'document',(d,a)=>{find(d.assets,a.id).name=a.name;});
define('asset.rate','批量设置素材星级评分（0–5 星，0 为清除评分）',{ids,rating:{type:'integer',minimum:0,maximum:5}},['ids','rating'],'document',(d,a)=>{for(const id of a.ids){const asset=find(d.assets,id);if(a.rating)asset.rating=a.rating;else delete asset.rating;}});
define('asset.delete','移除未被引用的素材；保留磁盘原文件，可撤销',{ids},['ids'],'document',(d,a)=>{
  if(Object.values(d.pages||{}).some(group=>group.items.some(p=>p.ref)))fail('UI_NOT_READY','请先读取各页的素材引用');
  a.ids.forEach(id=>find(d.assets,id));const {assets,...content}=d,source=JSON.stringify(content);
  if(a.ids.some(id=>source.includes(JSON.stringify(id))))fail('IN_USE','素材仍被图层、画布或配方引用，请先解除引用');
  d.assets=assets.filter(asset=>!a.ids.includes(asset.id));
});
define('layer.lock','锁定或解锁图层、分组或画板',{id:string,locked:bool},['id','locked'],'document',(d,a)=>{const l=find(d.layers,a.id);if(l.parentId)editable(d,[l.parentId]);l.locked=a.locked;});

const adjustments=require('./adjustments.cjs'),effects=require('./effects.cjs');
const ranges=fields=>Object.fromEntries(Object.entries(fields).map(([key,[,,minimum,maximum]])=>[key,{type:'number',minimum,maximum}]));
const adjustmentSchema={oneOf:Object.entries(adjustments.fields).map(([type,spec])=>object({type:{const:type},...ranges(spec.values),
  ...(type==='curves'?{channels:object(Object.fromEntries(['rgb','red','green','blue'].map(k=>[k,{type:'array',minItems:2,maxItems:32,items:{type:'array',items:{type:'number',minimum:0,maximum:255},minItems:2,maxItems:2}}])),['rgb','red','green','blue'])}:{}),
  ...(type==='gradientMap'?{dark:color,light:color}:{}),...(type==='colorBalance'?{range:enumeration('shadows','midtones','highlights'),preserveLightness:bool}:{}),
  ...(['noise','grain'].includes(type)?{monochrome:bool,seed:{type:'integer',minimum:0,maximum:1000000}}:{})},['type']))};
define('layer.adjustment','新建或更新调整图层；未填参数使用该类型默认值',{artboardId:string,id:string,name:string,adjustment:adjustmentSchema},['artboardId','adjustment'],'document',(d,a)=>{
  const normalized=boards.normalize(d),board=find(normalized.layers,a.artboardId);editable(normalized,[board.id]);if(!board.artboard)fail('INVALID_TARGET','必须指定画板');
  const adjustment={...adjustments.defaults(a.adjustment.type),...a.adjustment};adjustments.validateAdjustment(adjustment);
  if(a.id){editable(normalized,[a.id]);const l=find(normalized.layers,a.id);if(l.kind!=='adjustment'||boards.owner(normalized,l.id)?.id!==board.id)fail('INVALID_TARGET','调整图层不属于指定画板');Object.assign(l,{adjustment,...(a.name?{name:a.name}:{})});return {document:normalized,id:l.id};}
  const l=layers.createLayer('adjustment',{name:a.name||adjustments.fields[adjustment.type].label,x:0,y:0,width:board.width,height:board.height,parentId:board.id,adjustment});normalized.layers.push(l);return {document:normalized,id:l.id};
});
define('layer.effects','设置图层完整特效列表；空列表清除特效',{id:string,effects:{type:'array',maxItems:12,items:{oneOf:Object.entries(effects.types).map(([type,spec])=>object({type:{const:type},enabled:bool,color,opacity:{type:'number',minimum:0,maximum:100},blend:enumeration(...effects.blends),...ranges(spec.values),...(type==='stroke'?{position:enumeration('inside','center','outside')}:{})},['type']))}}},['id','effects'],'document',(d,a)=>{
  editable(d,[a.id]);const l=find(d.layers,a.id);l.effects=a.effects.map(e=>({...effects.defaults(e.type),...e}));l.effects.forEach(effects.validateEffect);
});
define('layer.beauty','设置、套用预设或清除图片图层的非破坏式人像美颜、面部美型、全身美体与轻妆参数；reset 为 true 时清除美颜',{id:string,reset:bool,...beautyProps},['id'],'document',(d,a)=>{
  editable(d,[a.id]);const l=find(d.layers,a.id);if(l.kind!=='image')fail('INVALID_TARGET','人像美颜仅支持图片图层');
  if(a.reset){delete l.beauty;return {id:l.id,beauty:null};}
  const {id:ignored,reset:ignoredReset,...patch}=a;
  const applyPreset=Boolean(patch.preset)&&patch.applyPreset!==false;
  const defaultEnabled=applyPreset&&patch.preset==='none'?false:true;
  l.beauty=beautyCore.normalizeBeauty({enabled:defaultEnabled,applyPreset,...patch},l.beauty);
  return {id:l.id,beauty:l.beauty};
});

// Non-transactional commands have explicit effects; a batch cannot hide file or network writes.
define('project.list','列出已保存工程',{},[],'read');
define('project.create','创建并打开工程；有未保存修改时拒绝',{name:string},['name'],'session');
define('project.open','打开已保存工程；有未保存修改时拒绝',{id:string},['id'],'session');
define('project.save','保存当前实时文档，使用磁盘版本检查',{},[],'session');
define('history.undo','撤销一次编辑或整个批次',{},[],'session');
define('history.redo','重做一次编辑或整个批次',{},[],'session');
define('workspace.show','切换工作区',{workspace:enumeration('home','directory','canvas','layers','prompts','assets','tools','fonts','ppt','word','excel'),layerIds:ids},['workspace'],'session');
define('models.status','读取供应商及模型可用状态；不返回 Key',{},[],'read');
for(const [command,kind,label] of [['canvas.setVideoAsset','video','视频'],['canvas.setAudioAsset','audio','音频']]){
  define(command,`将已导入的${label}素材绑定到空白${label}节点，或替换该节点的${label}`,{id:string,assetId:string},['id','assetId'],'document',(doc,{id,assetId})=>{
    const node=find(doc.tugouCanvas?.nodes||[],id),asset=find(doc.assets,assetId);
    if(node.type!=='asset'||node.data.mediaKind!==kind||asset.kind!==kind)fail('INVALID_TARGET',`请选择${label}节点和${label}素材`);
    node.data.assetId=assetId;return {id,assetId};
  });
}
define('asset.favorite','设置或取消素材收藏，可用 asset.search 的 favoritesOnly 筛选',{id:string,favorite:{type:'boolean'}},['id','favorite'],'document',(doc,{id,favorite})=>{
  find(doc.assets,id).favorite=favorite;return {id,favorite};
});
define('models.imageCapabilities','读取生图模型的合法比例、分辨率、尺寸与质量；官方 CLI 生图用 libtv-cli、dreamina-cli 或 kling-cli。省略 model 时使用共享生图模型。规则不代表供应商已验证',{model:string},[],'read');
define('models.officialAccounts','查询本机 LibTV、即梦、可灵、HappyWan 官方 CLI 的安装、登录状态和画布支持的模型与规格。按 id 作为节点 model。授权只能由用户在模型连接完成，不能读取凭据或执行任意命令',{provider:enumeration(...officialIds)},[],'read');
define('models.happywanStatus','只读检查本机 HappyWan CLI 安装、登录状态和站点。请用户在七巧「模型连接」登录，凭据由官方 CLI 管理',{},[],'read');
define('models.videoCapabilities','查询视频生成台的时长（官方 CLI 使用 models.officialAccounts 返回的 id，HappyWan 仅支持视频）、尺寸和输入模式；原生模型返回可选模型、比例和分辨率，可按输入方式与时长查询',{model:string,protocol:enumeration(...videoProtocols,...officialIds),videoMode:enumeration('text','first','frames','references'),seconds:{type:'integer',minimum:1,maximum:videoDurationRange(HAPPY_WAN_MODEL).max}},[],'read');
define('tools.status','读取本地图像工具与主体识别组件状态',{},[],'read');
define('canvas.compile','预览生成节点提示词，或工具台实际参数与有序图片输入',{id:string},['id'],'read');
define('generation.start','提交图片或视频生成台任务；同 requestId 不会重复提交。可能产生费用。官方 CLI（LibTV、即梦、可灵、HappyWan）需用户在七巧确认上传和积分消耗，任务中断请优先 task.retry 取回原任务',{nodeId:string,requestId:string},['nodeId','requestId'],'network');
define('analysis.start','对素材执行视觉分析。可能产生费用',{assetId:string,instruction:text,requestId:string},['assetId','instruction','requestId'],'network');
define('analysis.results','读取当前工程的视觉分析草稿、模块及不确定项',{},[],'read');
define('analysis.apply','把分析草稿加入提示词模块，可选创建配方；一次撤销。useReview 显式应用已保存的审阅内容',{id:string,useReview:bool,moduleIndices:{type:'array',minItems:1,maxItems:40,uniqueItems:true,items:{type:'integer',minimum:0,maximum:39}},createRecipe:bool,recipeName:string,reference:bool},['id'],'resourceEdit');
const cloudDefaults=require('./cloud-settings.cjs').cloudDefaults;
define('cloud.process','提交云端增强、放大、局部编辑、扩图或单类别拆分；可能产生费用',{assetId:string,requestId:string,settings:{oneOf:Object.entries(cloudDefaults).map(([operation,defaults])=>object({operation:{const:operation},...Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,typeof v==='number'?number:typeof v==='boolean'?bool:k==='instruction'?text:{type:'string',maxLength:512}]))},['operation']))}},['assetId','requestId','settings'],'network');
define('cloud.review','读取云端原始结果和待确认原因',{id:string},['id'],'read');
define('cloud.resolve','处理待确认的云端结果；复用已返回图，不再次请求模型',{id:string,action:enumeration('keepRaw','compose'),fit:bool},['id','action'],'task');
define('task.list','列出任务及执行阶段',{},[],'read');
define('task.get','读取单个任务',{id:string},['id'],'read');
define('task.cancel','取消任务；已提交供应商的请求可能仍计费',{id:string},['id'],'task');
define('task.wait','有界等待任务结束，最多 30 秒',{id:string,timeoutMs:{type:'integer',minimum:0,maximum:30000}},['id'],'read');
define('asset.import','从会话文件根目录导入图片、视频或音频。音频支持 MP3、WAV、M4A、FLAC、OGG 和 WEBA。若返回 taskId，用 task.wait 等待后从 task.result 读取 result.ids，勿重复导入',{path:string},['path'],'file');
define('asset.export','导出原始素材到会话文件根目录；不覆盖文件',{id:string,path:string},['id','path'],'file');
define('artboard.export','导出指定画板 PNG 到会话文件根目录；不覆盖文件',{artboardId:string,path:string},['artboardId','path'],'file');
define('artboard.exportSheet','将多张画板排版输出为带编号与尺寸标注的审稿拼图 PNG（Contact Sheet）；不覆盖文件',{artboardIds:{...ids,maxItems:24},path:string,title:{type:'string',maxLength:120},columns:{type:'integer',minimum:1,maximum:4},theme:enumeration('light','dark')},['artboardIds','path'],'file');
define('asset.exportSheet','将多张图片素材排版输出为带编号与尺寸标注的审稿拼图 PNG（Contact Sheet）；不覆盖文件',{assetIds:{...ids,maxItems:24},path:string,title:{type:'string',maxLength:120},columns:{type:'integer',minimum:1,maximum:4},theme:enumeration('light','dark')},['assetIds','path'],'file');
define('mask.fill','只修改指定图层蒙版，在当前画板选区内填黑或白',{id:string,mode:enumeration('hide','reveal')},['id','mode'],'pixels');
define('image.fillSelection','在所属画板当前选区内填色或清除图片像素；保留蒙版，产生一次撤销',{id:string,mode:enumeration('fill','clear'),color},['id','mode'],'pixels');
define('layer.merge','合并同画板内相邻顶层图层或分组，单层可栅格化；保留外观，一次撤销。不支持跨组/外部混合依赖',{ids},['ids'],'pixels');
define('mask.loadSelection','把指定蒙版载入所属画板选区',{id:string},['id'],'pixels');
define('selection.rasterize','固化画板当前选区，之后可继续加减自由选区',{artboardId:string},['artboardId'],'pixels');
define('selection.ellipse','创建椭圆选区；坐标相对画板',{artboardId:string,x:number,y:number,width:size,height:size,operation:enumeration('replace','add','subtract','intersect')},['artboardId','x','y','width','height'],'document',(d,a)=>{
  const points=Array.from({length:128},(_,i)=>{const t=i/128*Math.PI*2;return [a.x+a.width/2+Math.cos(t)*a.width/2,a.y+a.height/2+Math.sin(t)*a.height/2];}).flat();
  return catalog.get('selection.polygon').apply(d,{artboardId:a.artboardId,operation:a.operation,points});
});
define('selection.subject','异步本地 AI 主体选区；返回任务 ID。完成时若文档已变化则拒绝覆盖',{id:string,requestId:string},['id','requestId'],'localTask');
define('asset.preview','查看图片素材缩略图',{id:string,maxSize:{type:'integer',minimum:64,maximum:2048}},['id'],'read');
define('paint.stroke','绘制一次笔画并产生一次撤销；必须指定 image 或 mask 目标，点坐标相对画板',{id:string,target:enumeration('image','mask'),maskMode:enumeration('hide','reveal'),color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},erase:bool,points:{type:'array',items:object({x:number,y:number,pressure:{type:'number',minimum:0,maximum:1}},['x','y']),minItems:1,maxItems:256},pressure:bool,smoothing:{type:'number',minimum:0,maximum:100},size:{type:'number',minimum:2,maximum:1000},opacity:{type:'number',minimum:1,maximum:100},hardness:{type:'number',minimum:0,maximum:100}},['id','target','points','size'],'pixels');
const imageDefaults={...require('./image-tools.cjs').defaults,...require('./image-composition.cjs').compositionDefaults,...require('./cleanup-settings.cjs').cleanupDefaults,mirror:{},rotate:{},upscale:{model:'general',scale:4},cutout:{model:'birefnet',edgeShrink:0,edgeFeather:0}};
define('image.metadata','查看素材中的可清理元数据；保留色彩配置和显示方向。需手动下载元数据工具',{id:string},['id'],'read');
define('image.processNode','运行画布工具台；结果在右侧生成并保留原图。cloudExtend 调用已配置的模型，可能收费；GIF 按 inputOrder 合并；本地 AI 工具需先安装组件',{nodeId:string,requestId:string},['nodeId','requestId'],'network');
define('image.process','异步执行本地图像处理；返回任务 ID，结果进入素材库。抠图/超分需已安装模型；cutout.model 可选 u2netp（轻量 CPU）或 birefnet（精细，默认）。watermark 支持 auto/region/mask 本地可见水印修复；metadata 清理元数据并保留显示信息，均需手动下载组件。先查 tools.status',{ids,requestId:string,settings:{oneOf:Object.entries(imageDefaults).map(([operation,defaults])=>object({operation:{const:operation},...Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,operation==='watermark'&&k==='mode'?enumeration('auto','region','mask'):operation==='watermark'&&k==='radius'?{type:'integer',minimum:1,maximum:20}:operation==='metadata'&&k==='preserveDisplay'?{const:true}:operation==='cutout'&&k==='model'?enumeration('birefnet','u2netp'):operation==='cutout'&&k==='edgeShrink'?{type:'integer',minimum:0,maximum:4,description:'按原图像素收缩边缘，默认 0；可能损失细发丝'}:operation==='cutout'&&k==='edgeFeather'?{type:'number',minimum:0,maximum:4,description:'按原图像素向内羽化，默认 0；不会扩大透明区域的可见范围'}:typeof v==='number'?number:typeof v==='boolean'?bool:{type:'string',maxLength:512}])),...(operation==='resize'?{scale:{type:'number',minimum:.01,maximum:16}}:{}),...(operation==='extend'?{padding:{type:'number',minimum:0,maximum:10000}}:{})},['operation']))}},['ids','settings','requestId'],'localTask');

function validate(name,args, entries=catalog) {
  const c=entries.get(name);if(!c)fail('UNKNOWN_COMMAND',`未知命令：${name}`);
  if(!c.validate(args))fail('INVALID_ARGUMENT',`${name}: ${ajv.errorsText(c.validate.errors)}`);
  if(name==='paint.retouch'&&args.liquifyMode&&args.tool!=='liquify')fail('INVALID_ARGUMENT','liquifyMode 仅用于液化工具');
  return c;
}
function listCommands(domain,schemas=true, entries=catalog){return [...entries.values()].filter(c=>!domain||c.name.startsWith(domain+'.')).map(({validate,apply,inputSchema,...c})=>schemas?{...c,inputSchema}:{...c,required:inputSchema.required});}
function resolveRefs(value,results) {
  if(Array.isArray(value))return value.map(v=>resolveRefs(v,results));
  if(value&&typeof value==='object'){
    if(Object.keys(value).length===1&&typeof value.$ref==='string'){
      const [step,...keys]=value.$ref.split('.');let found=results[step];
      for(const key of keys){if(!found||!Object.hasOwn(found,key)||['__proto__','constructor','prototype'].includes(key))fail('INVALID_REFERENCE','批次引用不存在');found=found[key];}
      if(found===undefined)fail('INVALID_REFERENCE','只能引用已执行步骤');return structuredClone(found);
    }
    return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,resolveRefs(v,results)]));
  }
  return value;
}
function batch(document,steps,measureLayout, entries=catalog) {
  if(!Array.isArray(steps)||!steps.length||steps.length>100)fail('INVALID_ARGUMENT','批次需要 1–100 步');
  let draft=structuredClone(document);const results=Object.create(null);
  function runStep(i){
    const step=steps[i];
    if(!step||Object.keys(step).some(k=>!['name','command','args'].includes(k))||!/^[a-zA-Z][\w-]{0,63}$/.test(step.name)||Object.hasOwn(results,step.name))fail('INVALID_ARGUMENT','步骤名称无效或重复');
    const stepError=e=>{e.message=`步骤 ${i+1} (${step.name}): ${e.message}`;throw e;};
    try {
      const args=resolveRefs(step.args||{},results),c=validate(step.command,args,entries);
      if(c.effect!=='document')fail('NON_TRANSACTIONAL','批次仅允许可撤销文档编辑');
      const record=(result={})=>{
        draft=result.document||draft;
        const {document:ignored,...output}=result;results[step.name]=output;
        validateDocument(draft,true);layers.validateLayers(draft.layers);
      };
      const result=c.apply(draft,args,measureLayout);
      if(result instanceof Promise)return result.then(record).catch(stepError);
      record(result);
    }catch(e){stepError(e);}
  }
  if(measureLayout)return (async()=>{
    for(let i=0;i<steps.length;i++)await runStep(i);
    return {document:draft,results};
  })();
  for(let i=0;i<steps.length;i++)runStep(i);
  return {document:draft,results};
}
require('./automation-modeling.cjs').register(define,{string,object,enumeration});
require('./automation-scene.cjs').register(define,{string,object,enumeration,find,fail});
require('./automation-models.cjs').register(define,{string,object,enumeration});
require('./automation-font.cjs').register(define,{string,object,enumeration});
define('asset.details','读取素材生成提示词、来源及参数记录',{id:string,nodeId:string},['id'],'read');
define('task.retry','按原快照重试失败、取消或中断任务。官方 CLI 有任务或节点编号时只取回原结果，提交结果不确定时请先到官网核对。其他云任务可能再次收费。相同 requestId 去重',{id:string,requestId:string},['id','requestId'],'network');
define('cloud.batch','批量提交 1–64 张图片的云处理；可能收费，返回批次及任务 ID',{ids:{...ids,maxItems:64},requestId:string,settings:catalog.get('cloud.process').inputSchema.properties.settings},['ids','settings','requestId'],'network');
define('cloud.cancelBatch','取消当前工程云处理批次中的运行任务',{id:string},['id'],'task');
define('semantic.analyze','识别图片中可独立提取的对象类别；可能收费',{assetId:string,requestId:string},['assetId','requestId'],'network');
define('semantic.read','读取当前工程已完成的类别识别方案',{id:string},['id'],'read');
define('semantic.generate','按已审阅的类别方案逐项生成蒙版并提取原图；可能收费',{assetId:string,plan:{type:'string',minLength:1,maxLength:6000},requestId:string},['assetId','plan','requestId'],'network');
define('generation.angle','从图片节点生成新视角，保留来源关系；可能收费',{nodeId:string,assetId:string,requestId:string,params:object({horizontalAngle:{type:'integer',minimum:-60,maximum:60},pitchAngle:{type:'integer',minimum:-45,maximum:45},cameraDistance:{type:'number',minimum:1,maximum:10},wideAngle:bool})},['nodeId','assetId','requestId'],'network');
define('analysis.review','保存分析草稿的人工审阅文本、选用和全局设置；之后用 analysis.apply 的 useReview 应用',{id:string,review:object({modules:{type:'array',minItems:1,maxItems:40,items:object({name:{type:'string',minLength:1,maxLength:120},kind:{type:'string',minLength:1,maxLength:40},text:{type:'string',minLength:1,maxLength:4000},enabled:bool,global:bool},['name','kind','text'])},createRecipe:bool,recipeName:{type:'string',maxLength:120},reference:bool},['modules'])},['id','review'],'file');
require('./automation-editing.cjs').register(define,{string,object,enumeration,ids,find,fail,editable,adjustmentSchema});
require('./automation-ui.cjs').register({define,object,string,enumeration});
require('./automation-pages.cjs').register({define,string,enumeration});
require('./automation-office.cjs').register({define,string,object,find,fail});
require('./automation-directory.cjs').register({define,string,ids,enumeration});
// Each installed version has its own immutable command set. Core definitions are never mutated.
function studioCommands(id, register) {
  const entries = new Map(catalog);
  const compiler = new Ajv({allErrors:true});
  const declared = [];
  function define(name, description, properties, required, effect, apply) {
    if (!name.startsWith(id + '.') || !/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*)+$/.test(name) ||
        entries.has(name) || typeof description !== 'string' || !description ||
        !['read','document','view','file'].includes(effect) || typeof apply !== 'function') throw Error('组件 MCP 命令声明无效：' + name);
    const inputSchema = object(properties, required);
    entries.set(name, {name,description,effect,inputSchema,validate:compiler.compile(inputSchema),apply});
    declared.push({name,description,effect});
  }
  register({define,string,object,enumeration,find,fail});
  return {declared, definitions:declared.map(({name})=>entries.get(name)), editable, validate:(name,args)=>validate(name,args,entries),
    listCommands:(domain,schemas)=>listCommands(domain,schemas,entries),
    batch:(document,steps,measure)=>batch(document,steps,measure,entries)};
}
const builtin = studioCommands('ppt', require('./automation-presentations.cjs').register);
function withStudios(snapshots) {
  const entries=new Map(catalog);
  for(const definition of builtin.definitions)entries.set(definition.name,definition);
  for(const {id,commands} of snapshots)for(const def of commands?.definitions || []) {
    if(!def.name.startsWith(id+'.') || entries.has(def.name))throw Error('组件命令与内置能力冲突');
    entries.set(def.name,def);
  }
  return {validate:(name,args)=>validate(name,args,entries),listCommands:(domain,schemas)=>listCommands(domain,schemas,entries),
    batch:(document,steps,measure)=>batch(document,steps,measure,entries)};
}
module.exports={...builtin,studioCommands,withStudios,fail,find,editable,object,string,ids,enumeration};
