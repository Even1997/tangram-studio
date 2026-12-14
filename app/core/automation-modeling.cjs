const {presets,formats,views,topics,withMesh,toDirector}=require('./modeling.cjs');
function register(define,{object,string,enumeration}){
  const number={type:'number',minimum:-100000,maximum:100000},factor={type:'number',minimum:0,maximum:1};
  const param=object({key:string,label:string,value:number,min:number,max:number},['key','label','value','min','max']);
  const recipe=object({name:{...string,maxLength:64},source:{...string,maxLength:16000,description:'毫米制 Sculta-Pipe；{{key}} 为数值，{{material}} 为材质。每行一个命名部件可局部编辑；load 仅可引用导入的 assets，禁止指定单位。'},
    assets:{type:'array',maxItems:16,items:string,description:'复用 modeling.import 返回的工程资源名'},params:{type:'array',maxItems:24,items:param},color:{type:'string',pattern:'^#[a-fA-F0-9]{6}$'},metallic:factor,roughness:factor},['name','source']);
  const step=object({
    op:enumeration('add','replace','append','duplicate','remove','move','rotate','scale','material','parameter','union','subtract','intersect','mirror','linear','radial'),
    axis:enumeration('x','y','z'),count:{type:'integer',minimum:2,maximum:100},radius:{type:'number',exclusiveMinimum:0,maximum:100000},
    part:string,expression:{...string,maxLength:4000},target:string,key:string,value:number,
    xyz:{type:'array',items:number,minItems:3,maxItems:3},color:{type:'string',pattern:'^#[a-fA-F0-9]{6}$'},metallic:factor,roughness:factor
  },['op']);
  const steps={type:'array',items:step,minItems:1,maxItems:40};
  const output={part:string,view:enumeration(...views),size:{type:'integer',minimum:128,maximum:2048}};
  define('modeling.list','查找已保存的独立建模文件（file）和当前画布模型（canvas）、选中部件和草稿状态。可按模型名或部件名搜索，返回用于 inspect / render / edit 的 nodeId 和 revision。',{search:string,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}},[],'read');
  define('modeling.spec','查看 Sculta-Pipe 完整语法、曲线、变形、UV、重网格、实例或 GBNF',{topic:enumeration(...topics)},[],'read');
  define('modeling.import','从会话目录向模型添加 GLB、OBJ、STL 网格。用返回的 recipe 继续编辑。',{nodeId:string,path:string},['nodeId','path'],'resourceEdit');
  define('modeling.check','只读检查。省略 recipe 和 steps 读取保存版；传完整 recipe 或 modeling.edit 的 steps 试算，不落盘。返回拓扑、接触、质量与查询报告；传 part 获取特征和壁厚。',{nodeId:string,part:string,recipe,steps},['nodeId'],'read');
  define('modeling.render','原生渲染 3D 模型 PNG，默认四视图，可选部件、视角和尺寸。传 recipe 或 steps 试改出图，不写入；用返回的 revision 提交相同步骤。',{nodeId:string,recipe,steps,...output},['nodeId'],'read');
  define('modeling.tx','保存、恢复或删除命名检查点；list 列出名称。撤销重做使用项目历史。',{nodeId:string,action:enumeration('checkpoint','rollback','drop','list'),tag:string},['nodeId','action'],'resourceEdit');
  define('modeling.inspect','查看部件 ID、表达式、毫米包围盒、三角面、参数与编辑器当前选中部件。Z 朝上。',{nodeId:string},['nodeId'],'read');
  define('modeling.edit','直接编辑部件，一次提交、一次撤销。part 为部件 ID。add/replace 传 expression 如 box(60,30,20)，append 传 cut(cyl(5,100)) 等操作；duplicate 传 target；union/subtract/intersect 传 target 为另一部件，运算后移除它；mirror 传 axis；linear 传 count 和间距 xyz；radial 传 count、radius、axis；move/rotate/scale 传 xyz（毫米/度/倍数）；material 传 color、metallic、roughness；parameter 传 key、value。空节点先 add。',{nodeId:string,steps},['nodeId','steps'],'resourceEdit');
  define('modeling.preview','直接预览最新保存的 3D 模型，返回 PNG',{nodeId:string},['nodeId'],'read');
  define('modeling.open','打开 3D 编辑器，可传 part 选中并聚焦已保存的部件，随后用 modeling.inspect / edit 编辑',{nodeId:string,part:string},['nodeId'],'resourceEdit');
  define('modeling.presets','读取 3D 建模参数示例；directory.createFile(type=model3d) 后用 modeling.list 获取 nodeId，再传完整 recipe 给 modeling.build',{},[],'read');
  define('modeling.build','在建模文件或节点中生成或重建模型，不改动已有场景；内置 Sculta 引擎，支持离线建模。通过 modeling.inspect 查看部件',{nodeId:string,recipe},['nodeId','recipe'],'resourceEdit');
  define('modeling.send','将已保存模型发送到指定导演台。再次发送到同一导演台时更新该物体及其关键帧，保留变换。后续编辑不会自动同步；不填 directorId 则新建，返回物体 id 与 directorId',{nodeId:string,directorId:string},['nodeId'],'resourceEdit');
  define('modeling.export','导出模型至会话文件目录，不覆盖已有文件，扩展名须与 format 一致',{nodeId:string,path:string,format:enumeration(...formats),...output},['nodeId','path','format'],'file');
}
async function execute(name,input,{state,doc,root,commit,filePath,writeNew,ui}){
  const service=require('./modeling-service.cjs');
  if(name==='modeling.spec')return {spec:(await service.build(root,null,'spec',input)).toString()};
  if(name==='modeling.presets')return {presets};
  const {nodeId,directorId,format,path}=input;
  const nodes=doc.tugouCanvas?.nodes||[],files=doc.models3d||[];
  const file=files.find(f=>f.id===nodeId),node=file||nodes.find(n=>n.id===nodeId&&n.type==='model3d');
  const update=data=>file?{...doc,models3d:files.map(f=>f===file?{...f,data}:f)}:
    {...doc,tugouCanvas:{...doc.tugouCanvas,nodes:nodes.map(n=>n===node?{...n,data}:n)}};
  const editorOf=id=>state.modelEditor?.nodeId===id?state.modelEditor:state.modelDrafts?.find(e=>e.nodeId===id)||null;
  if(name==='modeling.list'){
    const {search='',offset=0,limit=30}=input;
    const term=search.trim().toLowerCase();
    const models=[...files,...nodes.filter(n=>n.type==='model3d')].flatMap(n=>{
      const d=n.data.design,label=n.name||d?.recipe.name||n.data.name;
      const matches=d?.parts?.filter(p=>term&&p.id.toLowerCase().includes(term)).map(p=>p.id)||[];
      if(!matches.length&&![n.id,label,n.data.name,d?.recipe.name].some(s=>s?.toLowerCase().includes(term)))return [];
      return [{nodeId:n.id,location:n.type==='model3d'?'canvas':'file',name:label,saved:!!d,size:d?.size,partCount:d?.parts?.length||0,matches,
        editor:editorOf(n.id)}];
    });
    return {revision:state.revision,unit:'mm',total:models.length,nextOffset:offset+limit<models.length?offset+limit:null,models:models.slice(offset,offset+limit)};
  }
  if(!node)throw Error('当前工程没有这个模型，请用 modeling.list 查找 nodeId');
  const saved=node.data.design;
  const editor=editorOf(nodeId);
  if(name==='modeling.open'){
    if(!input.part&&editor&&editor===state.modelEditor)return editor;
    if(input.part&&!saved?.parts?.some(p=>p.id===input.part))throw Error('请选择已保存的部件');
    return ui(name,input,state.revision);
  }
  if(name==='modeling.inspect'){
    const lines=saved&&require('./model-parts.cjs').partsOf(saved.recipe.source);
    return {nodeId,editor,name:saved?.recipe.name||node.name||node.data.name,size:saved?.size,canEditParts:!saved||!!lines,checkpoints:node.data.checkpoints?.map(p=>p.tag)||[],revision:state.revision,unit:'mm',up:'Z',params:saved?.recipe.params||[],parts:(saved?.parts||[]).map(p=>({...p,expression:lines?.get(p.id)}))};
  }
  if(name==='modeling.preview'){
    if(!saved)throw Error('请先创建部件');
    return ui(name,{nodeId},state.revision);
  }
  if(name==='modeling.check'||name==='modeling.render'){
    if(input.steps&&input.recipe)throw Error('试算时请只传 steps 或 recipe 其中一项');
    const recipe=input.steps?require('./model-parts.cjs').editParts(saved?.recipe,input.steps):input.recipe||saved?.recipe;
    const meta={nodeId,revision:state.revision,trial:!!(input.steps||input.recipe),hasDraft:!!editor?.dirty};
    if(!recipe)throw Error('请先创建部件');
    if(name==='modeling.check')return {...JSON.parse(await service.build(root,recipe,'check',input)),...meta};
    const {bytes,size,parts}=await service.build(root,recipe,'png',{...input,bounds:true});
    return {...meta,modelSizeMm:size,partCount:parts.length,triangles:parts.reduce((n,p)=>n+p.triangles,0),mimeType:'image/png',data:bytes.toString('base64')};
  }
  if(editor?.dirty||editor?.busy)throw Error('编辑器中有未保存的修改或正在生成，请先保存或撤销');
  if(name==='modeling.export'){
    if(!node.data.design)throw Error('请先生成模型');
    if(require('node:path').extname(path).toLowerCase()!=='.'+format)throw Error('导出扩展名必须与格式一致');
    await filePath(path);
    return writeNew(path,await service.build(root,node.data.design.recipe,format,input));
  }
  let recipe=input.recipe;
  if(name==='modeling.tx'){
    const {action,tag}=input;
    const points=node.data.checkpoints||[];
    if(action==='list')return {tags:points.map(p=>p.tag)};
    if(!tag?.trim()||tag.length>64||!saved)throw Error('请提供已保存模型和 1–64 字检查点名称');
    const match=points.find(p=>p.tag===tag);
    if(action!=='checkpoint'&&!match)throw Error('检查点不存在');
    if(action==='rollback')recipe=match.recipe;
    else{
      const checkpoints=points.filter(p=>p!==match);
      if(action==='checkpoint')checkpoints.push({tag,recipe:saved.recipe});
      if(checkpoints.length>12)throw Error('请先删除不用的检查点，最多保留 12 个');
      return commit(state,update({...node.data,checkpoints}));
    }
  }
  if(name==='modeling.import')recipe=withMesh(saved?.recipe,await service.importMesh(root,await filePath(path)));
  if(name==='modeling.edit'){
    const steps=input.steps;
    recipe=require('./model-parts.cjs').editParts(saved?.recipe,steps);
  }
  if(!recipe&&name!=='modeling.send')throw Error('请提供有效建模配方');
  const design=recipe?await service.save(root,recipe,{thumbnail:true}):null;
  if(design)return {...await commit(state,update({...node.data,design})),nodeId,resource:design.resource,size:design.size,parts:design.parts,...(name==='modeling.import'?{recipe}:{})};
  const {nodes:next,...result}=toDirector(nodes,nodeId,directorId,file);
  return {...await commit(state,{...doc,tugouCanvas:{...doc.tugouCanvas,nodes:next}}),...result};
}
module.exports={register,execute};
