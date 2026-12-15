const {execFile}=require('node:child_process');
const path=require('node:path');
const {safePath,hash,atomicWrite}=require('./storage.cjs');
const fs=require('node:fs/promises');
const {engine,formats,program,recipeOf,views,topics}=require('./modeling.cjs');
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
async function importScene(root,file){
  if(path.extname(file).toLowerCase()!=='.glb')throw Error('场景导入需要 GLB 文件');
  const asset=await importMesh(root,file);
  const recipe=require('./modeling.cjs').withMesh(null,asset);
  const pieces=JSON.parse(await build(root,recipe,'check',{unpack:true}));
  const source=[],assets=[];
  for(const [name,data,group] of pieces){
    const bytes=Buffer.from(data,'base64'),key=hash(bytes)+'.glb';
    await atomicWrite(await safePath(root,'resources',key),bytes);
    assets.push(key);
    source.push(name+' = load("'+key+'")'+(group?' | group("'+group+'")':''));
  }
  return recipeOf({name:'导入场景',source:source.join('\n'),assets:[...new Set(assets)]});
}
async function build(root,recipe,format='glb',{bounds=false,thumbnail=false,view='quad',part='',size=1024,topic='pipe',steps=[],rig=false,measure,unpack=false,quadFaces}={}){
  if(quadFaces!==undefined&&(!['blend','glb'].includes(format)||!Number.isInteger(quadFaces)||quadFaces<200||quadFaces>30000||bounds||rig||!part))
    throw Error('四边面重拓扑需要单个封闭部件和 200–30000 个目标面，仅支持不带骨骼的 BLEND 或 GLB');
  if(rig&&(!['glb','blend'].includes(format)||part||bounds))throw Error('骨骼仅支持完整 GLB 或 BLEND 导出');
  if(![...formats,'check','spec'].includes(format)||!views.includes(view)||!topics.includes(topic)||
    typeof part!=='string'||part.length>128||!Number.isInteger(size)||size<128||size>2048)throw Error('建模输出参数无效');
  let code=format==='spec'?'':program(recipe);
  if(measure!==undefined){
    const id=v=>typeof v==='string'&&/^[A-Za-z_]\w{0,47}$/.test(v);
    const {target,z}=measure||{};
    if(format!=='check'||!id(part)||(target===undefined)===(z===undefined)||
      (target!==undefined?(!id(target)||target===part):!Number.isFinite(z)||Math.abs(z)>100000))
      throw Error('请选择另一部件测间隙，或指定截面高度');
    code+='\n'+(target?'clearance('+part+','+target+')':'section('+part+','+z+')');
  }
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
      const child=execFile(process.execPath,['--wasm-max-mem-pages=8192',path.join(__dirname,'sculta-cli.cjs'),format==='blend'?'glb':format,...(bounds?['--bounds']:[])],
        {env:{ELECTRON_RUN_AS_NODE:'1'},encoding:'buffer',windowsHide:true,timeout:15000,maxBuffer:64*1024*1024},
        (err,bytes,stderr)=>{
          if(err||!bytes.length)return reject(Error('建模失败：'+(err?.killed?'运算超时，请简化模型':stderr.toString().trim().slice(0,600)||'组件异常退出')));
          if(!bounds)return resolve(bytes);
          try{
            const {size,parts,preview,instances,triangles,warnings,handles}=JSON.parse(stderr.toString());
            if(!size.every(n=>Number.isFinite(n)&&n>0&&n<=1e8))throw Error();
            resolve({bytes,size,parts,preview,instances,triangles,warnings,handles});
          }catch{reject(Error('模型尺寸读取失败'));}
        });
      child.stdin.on('error',()=>{}); // An early exit is reported by execFile.
      const fused=steps.filter(s=>s.op==='fuse').map(s=>s.part);
      child.stdin.end(JSON.stringify({code,files,view,part,size,topic,thumbnail,fused,measure,unpack}));
    });
    const result=rig?await require('./model-rig.cjs').rigModel(output,recipe):output;
    return format==='blend'||quadFaces?await blend(result,quadFaces,format==='glb',code.includes('figure(')):result;
  }finally{running--;}
}
async function save(root,input,{thumbnail=false,steps}={}){
  const recipe=recipeOf(input),{bytes,size,parts,preview,instances,triangles,handles}=await build(root,recipe,'glb',{bounds:true,thumbnail,steps});
  const resource=hash(bytes)+'.glb';
  await atomicWrite(await safePath(root,'resources',resource),bytes);
  const design={engine,recipe,resource,size,parts,instances,triangles};
  if(handles)design.handles=handles;
  if(preview){
    const png=Buffer.from(preview,'base64');
    design.preview=hash(png)+'.png';
    await atomicWrite(await safePath(root,'resources',design.preview),png);
  }
  return design;
}
async function retopology(root,recipe,part,quadFaces){
  if(!quadFaces)throw Error('请指定目标面数');
  const {partsOf,groupOf,editParts}=require('./model-parts.cjs');
  const expr=partsOf(recipe.source)?.get(part);
  if(!expr||expr.includes('figure('))throw Error('请在导入的独立网格上重拓扑，人物模板可单独导出四边面 BLEND');
  const bytes=await build(root,recipe,'glb',{part,quadFaces});
  const key=hash(bytes)+'.glb';
  const group=groupOf(expr);
  const expression='load("'+key+'") | smooth()'+(group?' | group("'+group+'")':'');
  const remaining=recipe.source.replace(expr,'');
  const assets=new Set((recipe.assets||[]).filter(id=>remaining.includes(id)));
  assets.add(key);
  const result=editParts({...recipe,assets:[...assets]},[{op:'replace',part,expression}]);
  await atomicWrite(await safePath(root,'resources',key),bytes);
  return result;
}
async function blend(glb,quadFaces=0,asGLB=false,figure=false){
  const dir=await fs.mkdtemp(path.join(await fs.realpath(require('node:os').tmpdir()),'tangram-blend-'));
  try{
    await fs.writeFile(path.join(dir,'mesh.glb'),glb);
    const binary=process.env.BLENDER_BIN||(process.platform==='darwin'?'/Applications/Blender.app/Contents/MacOS/Blender':'blender');
    const script=await fs.readFile(path.join(__dirname,'model-blend.py'),'utf8');
    const env={...process.env,TANGRAM_QUAD_FACES:String(quadFaces),TANGRAM_QUAD_GLB:asGLB?'1':'0',TANGRAM_FIGURE:figure?'1':'0'};
    await require('node:util').promisify(execFile)(binary,['--background','--factory-startup','--disable-autoexec','--python-exit-code','1','--python-expr',script],{cwd:dir,env,windowsHide:true,timeout:60000});
    return await fs.readFile(path.join(dir,asGLB?'result.glb':'mesh.blend'));
  }catch(e){throw Error(e.code==='ENOENT'?'此操作需要本机 Blender，请配置 PATH 或 BLENDER_BIN':e.killed?'计算超时，请减少目标面数':quadFaces?'重拓扑失败，请选取一个封闭网格并检查目标面数':'Blender 转换失败，请检查模型或 Blender 版本');}
  finally{await fs.rm(dir,{recursive:true,force:true});}
}
module.exports={build,save,importMesh,importScene,retopology};
