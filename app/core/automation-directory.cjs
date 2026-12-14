const disk=require('./disk-directory.cjs');
const limit={type:'integer',minimum:1,maximum:100},offset={type:'integer',minimum:0,maximum:1000000};
const text={type:'string',maxLength:1000000};
function register({define,string,ids,enumeration}){
  const entryId={type:'string',minLength:1,maxLength:32767};
  const parentId={...entryId,description:'directory.list 返回的文件夹 ID；根目录为 root，工程回收站为 trash'};
  define('directory.list','列出真实工程目录、文件夹或回收站内的文件。省略 parentId 并提供 search 时搜索整个工程',{parentId,search:string,offset,limit},[],'read');
  define('directory.readText','读取项目目录内的文本文件和版本标记 stamp',{id:entryId},['id'],'read');
  define('directory.createFolder','创建目录（新建文件夹），可指定父文件夹以建立多级目录',{parentId,name:string},['name'],'file');
  define('directory.importFile','从 MCP 文件目录流式导入文件到项目文件夹，支持大型音视频。若返回 taskId，用 task.wait 等待后从 task.result 读取 result.id、bytes 和 sha256，勿重复导入',{parentId,path:entryId},['path'],'file');
  define('directory.exportFile','把项目文件流式复制到 MCP 文件目录，不覆盖已有文件',{id:entryId,path:entryId},['id','path'],'file');
  define('directory.createFile','在真实项目文件夹内创建画布、图层、3D 建模（model3d）、PPT、Word、Excel 或文本；根目录按类型归档',{parentId,name:string,type:enumeration('canvas','layers','ppt','model3d','word','excel','text'),text},['name','type'],'file');
  define('directory.writeText','保存文本，stamp 使用最近一次 directory.readText 的值',{id:entryId,stamp:string,text},['id','stamp','text'],'file');
  define('directory.rename','重命名项目目录里的文件或文件夹',{id:entryId,name:string},['id','name'],'file');
  for(const [action,label] of [['copy','复制'],['move','移动']])
    define('directory.'+action,label+'文件或文件夹到目标目录',{id:entryId,parentId},['id','parentId'],'file');
  define('directory.trash','移入工程回收站，可用 directory.restore 恢复',{id:entryId},['id'],'file');
  define('directory.restore','还原工程回收站中的文件或文件夹',{id:string},['id'],'file');
  define('directory.emptyTrash','将指定的工程回收站项目移到系统回收站；仅在用户要求清空时使用',{ids},['ids'],'file');
  define('asset.addFromDirectory','将项目目录中的图片加入素材库，重复加入返回同一素材 ID',{id:entryId},['id'],'file');
}
const diskActions={createFolder:'mkdir',writeText:'editText'};
async function execute(name,input,{projects,state,ui}){
  const projectId=state.projectId,action=name.split('.')[1];
  if(!projectId)throw Error('请先打开工程');
  if(action==='list'){
    const {entries}=await projects.folders.list(projectId),term=(input.search||'').toLocaleLowerCase();
    const parent=input.parentId??(term?null:'root');
    if(parent&&parent!=='root'&&parent!=='trash'&&!entries.some(e=>e.id===parent&&e.type==='folder'&&!e.trashed))throw Error('文件夹不存在');
    const rows=entries.filter(e=>(parent?e.parentId===parent:!e.trashed)&&e.name.toLocaleLowerCase().includes(term));
    rows.sort((a,b)=>Number(b.type==='folder')-Number(a.type==='folder')||a.id.localeCompare(b.id,'zh-CN')||(a.id<b.id?-1:a.id>b.id?1:0));
    const start=input.offset||0,end=start+(input.limit||50);
    return {revision:state.revision,total:rows.length,nextOffset:end<rows.length?end:null,entries:rows.slice(start,end).map(({src,thumbnail,identity,...entry})=>entry)};
  }
  if(action==='readText')return {...await disk.readText(await projects.folders.file(projectId,input.id)),revision:state.revision};
  if(action==='importFile'||action==='exportFile')return ui('directory.operation',{action,payload:input},state.revision);
  if(name==='asset.addFromDirectory'&&disk.typeOf(disk.fromId(input.id))!=='image')throw Error('请选择项目目录中的图片');
  return ui('directory.operation',{action:name==='asset.addFromDirectory'?'open':'manage',payload:name==='asset.addFromDirectory'?{id:input.id}:{action:diskActions[action]||action,payload:{parentId:'root',...(action==='createFile'?{text:''}:{}),...input}}},state.revision);
}
module.exports={register,execute};
