const {presets,formats,updateModel,toDirector}=require('./modeling.cjs');
function register(define,{object,string,enumeration}){
  const number={type:'number',minimum:-100000,maximum:100000},factor={type:'number',minimum:0,maximum:1};
  const param=object({key:string,label:string,value:number,min:number,max:number},['key','label','value','min','max']);
  const recipe=object({name:{...string,maxLength:64},source:{...string,maxLength:16000,description:'毫米制 Sculta-Pipe；{{key}} 为数值，{{material}} 为材质。每行一个命名部件，不允许加载文件或指定单位。'},
    params:{type:'array',maxItems:24,items:param},color:{type:'string',pattern:'^#[a-fA-F0-9]{6}$'},metallic:factor,roughness:factor},['name','source']);
  const step=object({
    op:enumeration('add','replace','append','duplicate','remove','move','rotate','scale','material','parameter'),
    part:string,expression:{...string,maxLength:4000},target:string,key:string,value:number,
    xyz:{type:'array',items:number,minItems:3,maxItems:3},color:{type:'string',pattern:'^#[a-fA-F0-9]{6}$'},metallic:factor,roughness:factor
  },['op']);
  define('modeling.inspect','查看部件 ID、表达式、毫米包围盒、三角面、参数与编辑器当前选中部件。Z 朝上。',{nodeId:string},['nodeId'],'read');
  define('modeling.edit','直接编辑部件，一次提交、一次撤销。part 为部件 ID。add/replace 传 expression 如 box(60,30,20)，append 传 cut(cyl(5,100)) 等操作；duplicate 传 target；move/rotate/scale 传 xyz（毫米/度/倍数）；material 传 color、metallic、roughness；parameter 传 key、value。空节点先 add。',{nodeId:string,steps:{type:'array',items:step,minItems:1,maxItems:40}},['nodeId','steps'],'resourceEdit');
  define('modeling.preview','直接预览最新保存的 3D 模型，返回 PNG，无需创建导演台',{nodeId:string},['nodeId'],'read');
  define('modeling.open','在七巧打开 3D 编辑器，随后可用 modeling.inspect 和 modeling.edit 实时编辑部件',{nodeId:string},['nodeId'],'resourceEdit');
  define('modeling.presets','读取 3D 建模参数示例；canvas.create(type=model3d) 后传完整 recipe 给 modeling.build',{},[],'read');
  define('modeling.build','在 3D 建模节点生成或重建模型并更新关联导演台及关键帧；首次下载校验 Sculta 组件。通过 get_object 获取现有 data.design.recipe',{nodeId:string,recipe},['nodeId','recipe'],'resourceEdit');
  define('modeling.send','将已保存模型关联到指定导演台；不填 directorId 则新建，返回物体 id 与 directorId',{nodeId:string,directorId:string},['nodeId'],'resourceEdit');
  define('modeling.export','导出模型至会话文件目录，不覆盖已有文件，扩展名须与 format 一致',{nodeId:string,path:string,format:enumeration(...formats)},['nodeId','path','format'],'file');
}
async function execute(name,input,{state,doc,root,commit,filePath,writeNew,ui}){
  if(name==='modeling.presets')return {presets};
  const {nodeId,directorId,format,path}=input;
  const nodes=doc.tugouCanvas?.nodes,node=nodes?.find(n=>n.id===nodeId&&n.type==='model3d');
  if(!node)throw Error('请选择 3D 建模节点');
  const saved=node.data.design;
  const editor=state.modelEditor?.nodeId===nodeId?state.modelEditor:null;
  if(name==='modeling.open')return editor||ui(name,{nodeId},state.revision);
  if(name==='modeling.inspect'){
    const lines=saved&&require('./model-parts.cjs').partsOf(saved.recipe.source);
    return {nodeId,editor,revision:state.revision,unit:'mm',up:'Z',params:saved?.recipe.params||[],parts:(saved?.parts||[]).map(p=>({...p,expression:lines?.get(p.id)}))};
  }
  if(name==='modeling.preview'){
    if(!saved)throw Error('请先创建部件');
    return ui(name,{nodeId},state.revision);
  }
  if(editor?.dirty||editor?.busy)throw Error('编辑器中有未保存的修改或正在生成，请先保存或撤销');
  const service=require('./modeling-service.cjs');
  if(name==='modeling.export'){
    if(!node.data.design)throw Error('请先生成模型');
    if(require('node:path').extname(path).toLowerCase()!=='.'+format)throw Error('导出扩展名必须与格式一致');
    await filePath(path);
    return writeNew(path,await service.build(root,node.data.design.recipe,format));
  }
  let recipe=input.recipe;
  if(name==='modeling.edit'){
    const steps=input.steps;
    if(!saved&&steps[0].op!=='add')throw Error('空模型请先用 add 新建部件');
    recipe=require('./model-parts.cjs').editParts(saved?.recipe,steps);
  }
  const design=recipe?await service.save(root,recipe):null;
  const {nodes:next,...result}=design?{nodes:updateModel(nodes,nodeId,design),resource:design.resource,parts:design.parts}:toDirector(nodes,nodeId,directorId);
  return {...await commit(state,{...doc,tugouCanvas:{...doc.tugouCanvas,nodes:next}}),...result};
}
module.exports={register,execute};
