const {execFile}=require('node:child_process');
const path=require('node:path');
const {safePath,hash,atomicWrite}=require('./storage.cjs');
const {verifiedDownload}=require('./runtime-files.cjs');
const fs=require('node:fs/promises');
const {engine,formats,program,recipeOf,views,topics}=require('./modeling.cjs');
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
const maxImport=32*1024*1024;
async function importMesh(root,file){
  const ext=path.extname(file).slice(1).toLowerCase();
  if(!['glb','obj','stl'].includes(ext))throw Error('请选择 GLB、OBJ 或 STL 文件');
  const stat=await fs.stat(file);
  if(!stat.isFile()||!stat.size||stat.size>maxImport)throw Error('模型文件为空或超过 32 MiB');
  const bytes=await fs.readFile(file),resource=hash(bytes)+'.'+ext;
  await atomicWrite(await safePath(root,'resources',resource),bytes);
  return resource;
}
async function build(root,recipe,format='glb',{bounds=false,thumbnail=false,view='quad',part='',size=1024,topic='pipe'}={}){
  if(![...formats,'check','spec'].includes(format)||!views.includes(view)||!topics.includes(topic)||
    typeof part!=='string'||part.length>128||!Number.isInteger(size)||size<128||size>2048)throw Error('建模输出参数无效');
  const code=format==='spec'?'':program(recipe);
  const wasm=await install(root);
  if(running>=3)throw Error('建模任务较多，请稍后重试');
  running++;
  try{
    const files=[];
    let total=0;
    for(const resource of recipe?.assets||[]){
      const file=await safePath(root,'resources',resource);
      total+=(await fs.stat(file)).size;
      if(total>maxImport)throw Error('导入模型总量超过 32 MiB');
      const bytes=await fs.readFile(file);
      if(!resource.startsWith(hash(bytes)+'.'))throw Error('模型资源与原文件不一致');
      files.push([resource,bytes.toString('base64')]);
    }
    const output=await new Promise((resolve,reject)=>{
      const child=execFile(process.execPath,['--wasm-max-mem-pages=8192',path.join(__dirname,'sculta-cli.cjs'),wasm,format==='blend'?'glb':format,...(bounds?['--bounds']:[])],
        {env:{ELECTRON_RUN_AS_NODE:'1'},encoding:'buffer',windowsHide:true,timeout:15000,maxBuffer:64*1024*1024},
        (err,bytes,stderr)=>{
          if(err||!bytes.length)return reject(Error('建模失败：'+(err?.killed?'运算超时，请简化模型':stderr.toString().trim().slice(0,600)||'组件异常退出')));
          if(!bounds)return resolve(bytes);
          try{
            const {size,parts,preview}=JSON.parse(stderr.toString());
            if(!size.every(n=>Number.isFinite(n)&&n>0&&n<=1e8))throw Error();
            resolve({bytes,size,parts,preview});
          }catch{reject(Error('模型尺寸读取失败'));}
        });
      child.stdin.on('error',()=>{}); // An early exit is reported by execFile.
      child.stdin.end(JSON.stringify({code,files,view,part,size,topic,thumbnail}));
    });
    return format==='blend'?await blend(output):output;
  }finally{running--;}
}
async function save(root,input,{thumbnail=false}={}){
  const recipe=recipeOf(input),{bytes,size,parts,preview}=await build(root,recipe,'glb',{bounds:true,thumbnail});
  const resource=hash(bytes)+'.glb';
  await atomicWrite(await safePath(root,'resources',resource),bytes);
  const design={engine,recipe,resource,size,parts};
  if(preview){
    const png=Buffer.from(preview,'base64');
    design.preview=hash(png)+'.png';
    await atomicWrite(await safePath(root,'resources',design.preview),png);
  }
  return design;
}
async function blend(glb){
  const dir=await fs.mkdtemp(path.join(await fs.realpath(require('node:os').tmpdir()),'tangram-blend-'));
  try{
    await fs.writeFile(path.join(dir,'mesh.glb'),glb);
    const binary=process.env.BLENDER_BIN||(process.platform==='darwin'?'/Applications/Blender.app/Contents/MacOS/Blender':'blender');
    const script='import bpy,os; bpy.ops.wm.read_factory_settings(use_empty=True); assert "FINISHED" in bpy.ops.import_scene.gltf(filepath=os.path.abspath("mesh.glb")); bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath("mesh.blend"))';
    await require('node:util').promisify(execFile)(binary,['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python-expr',script],{cwd:dir,windowsHide:true,timeout:60000});
    return await fs.readFile(path.join(dir,'mesh.blend'));
  }catch(e){throw Error(e.code==='ENOENT'?'导出 BLEND 需要安装 Blender，并配置 PATH 或 BLENDER_BIN':'Blender 转换失败，请检查模型或 Blender 版本');}
  finally{await fs.rm(dir,{recursive:true,force:true});}
}
module.exports={build,save,importMesh,component};
