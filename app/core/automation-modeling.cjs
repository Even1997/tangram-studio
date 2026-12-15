const {presets,formats,views,topics,withMesh,toDirector,modelLimits,modelUsage}=require('./modeling.cjs');
const {partsOf,groupOf,editParts}=require('./model-parts.cjs');
const {characterOf,poses,reach,fitPortrait,fitPose}=require('./model-character.cjs');
const {stages,instancesOf}=require('./model-steps.cjs');
function register(define,{object,string,enumeration}){
  const number={type:'number',minimum:-100000,maximum:100000},factor={type:'number',minimum:0,maximum:1};
  const quadFaces={type:'integer',minimum:200,maximum:30000,description:'目标四边面数，实际数量取决于形状。需要本机 Blender 4.3 或更新版本。'};
  const param=object({key:string,label:string,value:number,min:number,max:number},['key','label','value','min','max']);
  const recipe=object({name:{...string,maxLength:64},source:{...string,maxLength:modelLimits.characters,description:'毫米制 Sculta-Pipe；{{key}} 为数值，{{material}} 为材质。支持单行 def 和命名部件，可用 | group("头部/花饰") 分组。容量见 get_state.limits.modeling。load 仅可引用导入的 assets，禁止指定单位。'},
    assets:{type:'array',maxItems:32,items:string,description:'复用 modeling.import 返回的工程资源名'},params:{type:'array',maxItems:80,items:param},color:{type:'string',pattern:'^#[a-fA-F0-9]{6}$'},metallic:factor,roughness:factor},['name','source']);
  const step=object({
    op:enumeration('add','replace','append','duplicate','remove','move','rotate','scale','material','parameter','union','subtract','intersect','mirror','linear','radial','group','fuse','conform','lattice','sculpt','densify','face','vertex','edge','instance','stage','copyEdit'),
    index:{type:'integer',minimum:0,description:'stage 用 inspect 返回的步骤序号，0 为原形；copyEdit 用从 0 开始的实例序号'},
    action:{...enumeration('replace','move','remove','toggle','detach'),description:'stage 修改单步表达式、移动到 to、删除、停用/启用；copyEdit 用 replace、remove 或 detach'},
    to:{type:'integer',minimum:1,description:'移动后的步骤序号'},
    rotation:{type:'array',items:number,minItems:3,maxItems:3,description:'copyEdit 的 XYZ 旋转角度'},
    size:{type:'array',items:{...number,exclusiveMinimum:0},minItems:3,maxItems:3,description:'copyEdit 的 XYZ 正缩放倍数'},
    positions:{type:'array',items:{type:'array',items:number,minItems:3,maxItems:3},minItems:1,maxItems:100,description:'instance：原件以外的实例位移，每组 XYZ 毫米，组名为 copies_ 加原件 ID'},
    rotations:{type:'array',items:{type:'array',items:number,minItems:3,maxItems:3},minItems:1,maxItems:100,description:'instance：旋转角度，一组公用或与 positions 对应'},
    scale:{type:'number',exclusiveMinimum:0,maximum:100000,description:'instance：统一缩放倍数，默认 1'},
    brush:{...enumeration('inflate','smooth','flatten','grab'),description:'sculpt 笔刷，以 xyz 为中心，radius 为半径（毫米）。grab 传 delta，长度乘以力度不超过半径的一半，不传 trail。'},
    mirrorX:{type:'boolean',description:'grab 对称抓取同一部件，按 X=0 镜像；内置人物头部按转头前的局部坐标对称'},
    pressure:{type:'array',minItems:1,maxItems:128,items:{type:'number',exclusiveMinimum:0,maximum:1},description:'非抓取笔刷，每个采样点的压感，含起点'},
    refine:{type:'boolean',description:'在整条笔迹穿过的区域细分一次，保留相邻面连接'},
    delta:{type:'array',items:number,minItems:3,maxItems:3,description:'vertex、edge、grab 的非零位移向量（毫米）'},
    end:{type:'array',items:number,minItems:3,maxItems:3,description:'edge 的另一个端点，起点用 xyz'},
    extra:{type:'array',maxItems:127,items:{type:'array',minItems:1,maxItems:2,items:{type:'array',minItems:3,maxItems:3,items:number}},description:'附加点或棱，每项为 [xyz] 或 [xyz,end]，共用同一位移或倒角。'},
    bevel:{type:'number',exclusiveMinimum:0,maximum:100000,description:'edge 单条凸棱的倒角宽度，不能同时传 delta'},
    segments:{type:'integer',minimum:1,maximum:32,description:'单边倒角分段数：1 为斜切，2–32 为圆角，bevel 是沿两面退让的宽度'},
    bounds:{type:'array',minItems:2,maxItems:2,items:{type:'array',items:number,minItems:3,maxItems:3},description:'选填：点、边、面拾取时原部件的 [min,max] 毫米包围盒，上游改尺寸时按比例定位；省略使用绝对坐标'},
    normal:{type:'array',items:number,minItems:3,maxItems:3,description:'face 平面外法线，xyz 取面内一点；modeling.check 指定 part 可查 facts.features.planes'},
    inset:{...number,minimum:0,description:'face 轮廓与孔洞的留边宽度，默认 0 为整面推拉。留边挖槽的深度绝对值须小于槽区沿法线的最小局部厚度，可先用 modeling.check 试算'},
    depth:{...number,description:'face 非零深度，正数凸出，负数凹入（毫米）'},
    trail:{type:'array',maxItems:127,items:{type:'array',items:number,minItems:3,maxItems:3},description:'sculpt 从 xyz 开始沿这些毫米坐标连续涂刷。整笔不叠加力度。'},
    facing:{type:'array',items:number,minItems:3,maxItems:3,description:'sculpt 非零视线朝向，限制为同一部件沿此方向可见的正面顶点。省略时双面。'},
    strength:{type:'number',minimum:-1,maximum:1,description:'笔刷力度，正数 0–1，inflate 负值内推，不能为 0'},
    voxel:{...number,minimum:0,description:'fuse 融合重网格体素尺寸（mm），0 自动，合并后移除 target'},
    thickness:{type:'number',exclusiveMinimum:0,maximum:100000,description:'conform 外壳厚度（mm），保留 target，part 必须与其外壳相交'},
    corners:{type:'array',minItems:8,maxItems:8,items:{type:'array',items:number,minItems:3,maxItems:3},description:'lattice 的绝对坐标（mm），按 XYZ 最小/最大值 000、100、010、110、001、101、011、111 排列'},
    group:{type:'string',maxLength:80,description:'分组路径，如 头部/花饰，空字符串取消分组'},
    axis:enumeration('x','y','z'),count:{type:'integer',minimum:2,maximum:100},radius:{type:'number',exclusiveMinimum:0,maximum:100000},
    part:string,expression:{...string,maxLength:4000},target:string,key:string,value:number,
    xyz:{type:'array',items:number,minItems:3,maxItems:3},color:{type:'string',pattern:'^#[a-fA-F0-9]{6}$'},metallic:factor,roughness:factor
  },['op']);
  const steps={type:'array',items:step,minItems:1,maxItems:40};
  const output={part:string,view:enumeration(...views),size:{type:'integer',minimum:128,maximum:2048}};
  define('modeling.list','查找已保存的独立建模文件（file）和当前画布模型（canvas）、选中部件和草稿状态。可按模型名或部件名搜索，返回用于 inspect / render / edit 的 nodeId 和 revision。',{search:string,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100}},[],'read');
  define('modeling.spec','查看 Sculta-Pipe 完整语法、曲线、变形、UV、重网格、实例或 GBNF',{topic:enumeration(...topics)},[],'read');
  define('modeling.import','从会话目录添加 GLB、OBJ、STL。GLB 可用 scene=true 按部件拆开，保留世界位置和可识别的命名父组；变换已烘焙，重名项展平。',{nodeId:string,path:string,scene:{type:'boolean'}},['nodeId','path'],'resourceEdit');
  define('modeling.check','只读检查。省略 recipe 和 steps 读取保存版；传完整 recipe 或 modeling.edit 的 steps 试算，不落盘。传 part 获取特征和壁厚，可加 measure: {target} 测两部件间隙或 {z} 测水平截面。measurement 返回距离、状态或截面轮廓数、面积及周长，单位 mm、mm²。',{nodeId:string,part:string,recipe,steps,measure:object({target:string,z:number})},['nodeId'],'read');
  define('modeling.render','原生渲染 3D 模型 PNG，默认四视图，可选部件、视角和尺寸。传 recipe 或 steps 试改出图，不写入；用返回的 revision 提交相同步骤。',{nodeId:string,recipe,steps,...output},['nodeId'],'read');
  define('modeling.tx','保存、恢复或删除命名检查点；list 列出名称。撤销重做使用项目历史。',{nodeId:string,action:enumeration('checkpoint','rollback','drop','list'),tag:string},['nodeId','action'],'resourceEdit');
  define('modeling.inspect','查看部件 ID、分组、表达式、可回改的 stages、实例 copies、毫米包围盒、三角面、参数、容量 usage 与选中部件。Z 朝上。',{nodeId:string},['nodeId'],'read');
  define('modeling.edit','直接编辑部件，一次提交、一次撤销。part 为部件 ID。按 inspect.stages 的 index 用 stage 回改步骤；action 为 replace（传 expression）、toggle、move（传 to）、remove。instance 传 positions，可选 rotations、scale；copyEdit 用原件 part 和 copies 序号 index，replace 传 xyz、rotation、size，detach 传独立部件 target，remove 移除。add/replace 传 expression 如 box(60,30,20)，append 传 cut(cyl(5,100)) 等操作；duplicate 传 target；union/subtract/intersect 传 target 为另一部件，运算后移除它；fuse 平滑融合相交部件，传 target、可选 voxel，融合后移除目标；conform 传 target、thickness，截取与目标外壳相交部分并保留目标；lattice 传 corners 八个绝对坐标；vertex 用 xyz 定点，edge 另传 end，传 delta 移动或 bevel 单边倒角（可传 segments 1–32，1 斜切，多段圆角）；face 用 xyz、normal 选中相连平面，depth 推拉、inset 同时为外轮廓和孔留边；雕刻前可用 densify 加密部件，sculpt 传 brush、xyz、radius、strength，可传 trail 笔迹、facing 朝向，grab 另传 delta、可选 mirrorX；group 传 group 路径；mirror 传 axis；linear 传 count 和间距 xyz；radial 传 count、radius、axis；move/rotate/scale 传 xyz（毫米/度/倍数）；material 传 color、metallic、roughness；parameter 传 key、value。空节点先 add。',{nodeId:string,steps},['nodeId','steps'],'resourceEdit');
  define('modeling.preview','保存版 PNG。soft 柔光、rim 轮廓光、even 均匀光、portrait 人像。reference 传会话目录里的 PNG/JPEG/WebP 生成左参考右模型对照图，供视觉模型比较后按参数迭代。',{nodeId:string,light:enumeration('soft','rim','even','portrait'),reference:string,size:{type:'integer',minimum:256,maximum:2048}},['nodeId'],'read');
  define('modeling.character','空节点指定 template 创建人物；已有角色省略 template。pose 见 presets.poses，values 调五官、头发、服装和关节；云杉用 ik0X/ik0Y/ik0Z 到 ik3X/Y/Z 指定左腕、右腕、左踝、右踝的毫米目标，三值全零解除。lock0X/Y/Z 到 lock12X/Y/Z 调整发梢局部偏移。花芽人偶 hand 指定右手 X、Z 毫米坐标自动求肩肘角。先 inspect 获取参数范围。',{
    nodeId:string,template:enumeration('florist','doll','figure'),pose:enumeration(...Object.values(poses).flatMap(Object.keys)),
    bodyMarks:{type:'array',minItems:8,maxItems:8,items:{type:'array',items:number,minItems:2,maxItems:2},description:'仅云杉。正面全身像，按画面左右依次给双肩、双髋、双腕、双踝的八个 [x,y] 像素坐标。'},
    landmarks:{type:'array',minItems:7,maxItems:7,items:{type:'array',items:number,minItems:2,maxItems:2},description:'按图像像素从左到右依次给出两眼中心、两侧脸颊、两嘴角、下巴共七个 [x,y]；以左上角为原点。可由 values 覆盖。'},
    values:object(Object.fromEntries(presets.filter(characterOf).flatMap(p=>p.params.map(v=>[v.key,number])))),hand:object({x:number,z:number},['x','z'])
  },['nodeId'],'resourceEdit');
  define('modeling.open','打开 3D 编辑器，可传 part 选中并聚焦已保存的部件，随后用 modeling.inspect / edit 编辑',{nodeId:string,part:string},['nodeId'],'resourceEdit');
  define('modeling.presets','读取建模配方和材质 finishes。材质的 metallic、roughness 与色值 color 一起传给 modeling.edit 的 material 步骤。用 modeling.list 获取 nodeId，再传完整 recipe 给 modeling.build',{},[],'read');
  define('modeling.build','在建模文件或节点中生成或重建模型，不改动已有场景；内置 Sculta 引擎，支持离线建模。通过 modeling.inspect 查看部件',{nodeId:string,recipe},['nodeId','recipe'],'resourceEdit');
  define('modeling.send','将已保存模型发送到指定导演台。再次发送到同一导演台时更新该物体及其关键帧，保留变换。后续编辑不会自动同步；不填 directorId 则新建，返回物体 id 与 directorId',{nodeId:string,directorId:string},['nodeId'],'resourceEdit');
  define('modeling.retopology','用本机 Blender 的 QuadriFlow 重新布线，替换单个封闭部件，可撤销。会烘焙步骤和参数，七巧内转为三角面。保留四边面请改用 modeling.export 的 BLEND。',{nodeId:string,part:string,quadFaces},['nodeId','part','quadFaces'],'resourceEdit');
  define('modeling.export','导出至会话目录，不覆盖文件。完整 GLB 或 BLEND 可传 rig:true：内置人物带骨骼、蒙皮与形态键；导入人物按直立 A 姿估算权重。BLEND 需要本机 Blender。单件可选 part 和 quadFaces 导出四边面 BLEND 或三角化 GLB。',{nodeId:string,path:string,format:enumeration(...formats),rig:{type:'boolean'},quadFaces,...output},['nodeId','path','format'],'file');
}
async function execute(name,input,{state,doc,root,commit,filePath,writeNew,ui}){
  const service=require('./modeling-service.cjs');
  if(name==='modeling.spec')return {spec:(await service.build(root,null,'spec',input)).toString()};
  if(name==='modeling.presets')return {presets,poses,finishes:require('./modeling.cjs').finishes};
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
      return [{nodeId:n.id,location:n.type==='model3d'?'canvas':'file',name:label,saved:!!d,size:d?.size,partCount:(d?.parts?.length||0)+(d?.instances||0),matches,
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
    const lines=saved&&partsOf(saved.recipe.source);
    const parts=(saved?.parts||[]).map(p=>{
      const expression=lines?.get(p.id);
      return {...p,expression,group:groupOf(expression),stages:expression&&stages(expression),copies:instancesOf(lines?.get('copies_'+p.id),p.id)};
    });
    return {nodeId,editor,name:saved?.recipe.name||node.name||node.data.name,size:saved?.size,handles:saved?.handles,canEditParts:!saved||!!lines&&parts.every(p=>p.expression),
      checkpoints:node.data.checkpoints?.map(p=>p.tag)||[],revision:state.revision,unit:'mm',up:'Z',params:saved?.recipe.params||[],parts,usage:modelUsage(saved?.recipe.source||'',parts,saved)};
  }
  if(name==='modeling.preview'){
    if(!saved)throw Error('请先创建部件');
    const shot=await ui(name,input,state.revision);
    if(input.reference===undefined)return shot;
    const file=await filePath(input.reference),sharp=require('sharp');
    if((await require('node:fs/promises').stat(file)).size>32*1024*1024)throw Error('参考图不能超过 32 MiB');
    const ref=sharp(file,{limitInputPixels:16000000});
    if(!['png','jpeg','webp'].includes((await ref.metadata()).format))throw Error('请选择 PNG、JPEG 或 WebP');
    const size=Math.min(1024,shot.height),bg='#22252e';
    const left=await ref.rotate().resize(size,size,{fit:'contain',background:bg}).png().toBuffer();
    const right=await sharp(Buffer.from(shot.data,'base64')).resize(size,size,{fit:'cover'}).png().toBuffer();
    const bytes=await sharp({create:{width:size*2,height:size,channels:3,background:bg}}).composite([{input:left,left:0,top:0},{input:right,left:size,top:0}]).png().toBuffer();
    return {...shot,width:2*size,height:size,data:bytes.toString('base64')};
  }
  if(name==='modeling.check'||name==='modeling.render'){
    if(input.steps&&input.recipe)throw Error('试算时请只传 steps 或 recipe 其中一项');
    const recipe=input.steps?editParts(saved?.recipe,input.steps):input.recipe||saved?.recipe;
    const meta={nodeId,revision:state.revision,trial:!!(input.steps||input.recipe),hasDraft:!!editor?.dirty};
    if(!recipe)throw Error('请先创建部件');
    if(name==='modeling.check'){
      const result=JSON.parse(await service.build(root,recipe,'check',input));
      return {...result,...meta,usage:modelUsage(recipe.source,Object.values(result.parts),result)};
    }
    const result=await service.build(root,recipe,'png',{...input,bounds:true});
    const {bytes,size,parts}=result;
    const usage=modelUsage(recipe.source,parts,result);
    return {...meta,modelSizeMm:size,partCount:usage.parts,triangles:usage.triangles,usage,mimeType:'image/png',data:bytes.toString('base64')};
  }
  if(editor?.dirty||editor?.busy)throw Error('编辑器中有未保存的修改或正在生成，请先保存或撤销');
  if(name==='modeling.export'){
    if(!node.data.design)throw Error('请先生成模型');
    if(require('node:path').extname(path).toLowerCase()!=='.'+format)throw Error('导出扩展名必须与格式一致');
    await filePath(path);
    return writeNew(path,await service.build(root,node.data.design.recipe,format,input));
  }
  let recipe=input.recipe;
  if(name==='modeling.retopology'){
    if(!saved)throw Error('请先生成模型');
    recipe=await service.retopology(root,saved.recipe,input.part,input.quadFaces);
  }
  if(name==='modeling.character'){
    if(saved&&input.template)throw Error('模板仅可用于空节点；修改人物请省略 template');
    const base=saved?.recipe||presets.find(p=>characterOf(p)===input.template);
    const type=characterOf(base);
    if(!type)throw Error('请在空节点选择人物模板，或选择已有角色');
    if(input.pose&&!poses[type][input.pose]||input.hand&&type!=='doll')throw Error('此角色不支持该姿势或手部目标');
    const values={...poses[type][input.pose],...(input.landmarks?fitPortrait(base,input.landmarks):{}),
      ...(input.bodyMarks?fitPose(base,input.bodyMarks):{}),...input.values,...(input.hand?reach(input.hand.x,input.hand.z):{})};
    const changes=Object.entries(values).map(([key,value])=>({op:'parameter',key,value}));
    if(saved&&!changes.length)throw Error('请指定要调整的姿势或参数');
    recipe=changes.length?editParts(base,changes):base;
  }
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
  if(name==='modeling.import'){
    const load=input.scene?service.importScene:service.importMesh;
    recipe=withMesh(saved?.recipe,await load(root,await filePath(path)));
  }
  if(name==='modeling.edit'){
    const steps=input.steps;
    recipe=editParts(saved?.recipe,steps);
  }
  if(!recipe&&name!=='modeling.send')throw Error('请提供有效建模配方');
  const design=recipe?await service.save(root,recipe,{thumbnail:true,steps:input.steps}):null;
  if(design)return {...await commit(state,update({...node.data,design})),nodeId,resource:design.resource,size:design.size,parts:design.parts,usage:modelUsage(recipe.source,design.parts,design),...(name==='modeling.import'?{recipe}:{})};
  const {nodes:next,...result}=toDirector(nodes,nodeId,directorId,file);
  return {...await commit(state,{...doc,tugouCanvas:{...doc.tugouCanvas,nodes:next}}),...result};
}
module.exports={register,execute};
