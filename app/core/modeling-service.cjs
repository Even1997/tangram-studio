const {execFile}=require('node:child_process');
const path=require('node:path');
const {safePath,hash,atomicWrite}=require('./storage.cjs');
const {verifiedDownload}=require('./runtime-files.cjs');
const {engine,formats,program,recipeOf}=require('./modeling.cjs');
const component={url:'https://cdn.jsdelivr.net/npm/'+engine+'/wasm/sculta.wasm',
  sha256:'ecc2059dc9b40a2a5a0be4de0147a12227dbd45405714ecfccac6bb23f4513d3',bytes:1303392};
const installs=new Map();
async function install(root){
  const dir=await safePath(root,'components','sculta');
  if(!installs.has(dir))installs.set(dir,verifiedDownload(component,dir,AbortSignal.timeout(60000))
    .catch(()=>{throw Error('无法下载或校验 3D 建模组件，请检查网络后重试');}).finally(()=>installs.delete(dir)));
  return installs.get(dir);
}
let running=0;
async function build(root,recipe,format='glb',bounds=false){
  if(!formats.includes(format))throw Error('不支持的模型格式');
  const code=program(recipe),wasm=await install(root);
  if(running>=3)throw Error('建模任务较多，请稍后重试');
  running++;
  try{
    return await new Promise((resolve,reject)=>{
      const child=execFile(process.execPath,['--wasm-max-mem-pages=8192',path.join(__dirname,'sculta-cli.cjs'),wasm,format,...(bounds?['--bounds']:[])],
        {env:{ELECTRON_RUN_AS_NODE:'1'},encoding:'buffer',windowsHide:true,timeout:15000,maxBuffer:64*1024*1024},
        (err,bytes,stderr)=>{
          if(err||!bytes.length)return reject(Error('建模失败：'+(err?.killed?'运算超时，请简化模型':stderr.toString().trim().slice(0,600)||'组件异常退出')));
          if(!bounds)return resolve(bytes);
          try{
            const {size,parts}=JSON.parse(stderr.toString());
            if(!size.every(n=>Number.isFinite(n)&&n>0&&n<=1e8))throw Error();
            resolve({bytes,size,parts});
          }catch{reject(Error('模型尺寸读取失败'));}
        });
      child.stdin.on('error',()=>{}); // An early exit is reported by execFile.
      child.stdin.end(code);
    });
  }finally{running--;}
}
async function save(root,input){
  const recipe=recipeOf(input),{bytes,size,parts}=await build(root,recipe,'glb',true);
  const resource=hash(bytes)+'.glb';
  await atomicWrite(await safePath(root,'resources',resource),bytes);
  return {engine,recipe,resource,size,parts};
}
async function design(connections,prompt,recipe,selected){
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>3000)throw Error('请用 3000 字以内描述要做的模型');
  const settings=await connections.readPrivate('text');
  const model=settings.textModel||settings.analysisModel;
  if(!model||!settings.baseUrl||!settings.apiKey)throw Error('请在模型连接中配置文本模型');
  const text=[
    '你是七巧 3D 建模师。根据要求新建模型或修改当前模型，返回完整 JSON，不要 Markdown。name 和 label 用中文。',
    'source 为 Sculta-Pipe 0.4.6，毫米，Z 向上；不要写 units、load、外部引用、脚本或解释。每行一个英文命名部件，原点居中。可用 box(x,y,z)、cyl(radius,height)、sphere(r)、| move(x,y,z)、| cut(cyl(r,h))、| bevel(vertical, r)。避免相切、零厚度和过大倒角。',
    '用 {{key}} 绑定主要尺寸，params 为数组，每项 key 是英文标识符，min < max，value 在范围内。主材质使用 | {{material}}；color 是 #RRGGBB，metallic 和 roughness 在 0 到 1 之间。',
    '格式示例：'+JSON.stringify(require('./modeling.cjs').presets),
    '当前模型：'+JSON.stringify(recipeOf(recipe)),
    '局部编辑优先返回 {"steps":[...]}，只返回 JSON。每步示例：{"op":"move","part":"top","xyz":[0,0,10]}，rotate 为角度，scale 为倍数；{"op":"material","part":"top","color":"#4477aa","metallic":0.4,"roughness":0.3}；{"op":"parameter","key":"width","value":240}；{"op":"append","part":"top","expression":"cut(cyl(10,200))"}；add 或 replace 的 expression 为新部件表达式（无赋值）；remove 删除指定 part；duplicate 复制到 target。',
    selected?'仅允许编辑选中部件 '+selected+'，必须返回 steps，禁止整份替换。':'全新建模可以返回完整模型 JSON。每个部件一行，避免部件相互依赖。',
    '用户要求：'+prompt
  ].join('\n');
  const result=await require('./workflow-service.cjs').textCompletion({...settings,model},[{type:'text',text}],AbortSignal.timeout(120000));
  let next;
  try{next=JSON.parse(result.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));}catch{throw Error('文本模型没有返回建模数据，请简化要求重试');}
  if(selected||next?.steps)return require('./model-parts.cjs').editParts(recipe,next?.steps,selected);
  return recipeOf(next);
}
module.exports={build,save,design,component};
