// Standalone filter: node sculta-cli.cjs <format> < request.json > output.glb
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {modelLimits}=require('./modeling.cjs');
async function main(){
  const file=require('node:path').join(__dirname,'../runtime/sculta/sculta.wasm');
  if(!fs.existsSync(file))throw Error('内置建模组件缺失，请重新安装七巧');
  const wasm=fs.readFileSync(file);
  if(createHash('sha256').update(wasm).digest('hex')!==require('./sculta-hashes.json')['sculta.wasm'])throw Error('内置建模组件校验失败，请重新安装七巧');
  const e=new WebAssembly.Instance(new WebAssembly.Module(wasm),{}).exports;
  const id=e.sculta_session_new();
  function call(fn,...args){
    const values=args.flatMap(input=>{
      if(typeof input==='number')return [input];
      const bytes=Buffer.from(input),ptr=e.sculta_alloc(bytes.length);
      new Uint8Array(e.memory.buffer,ptr,bytes.length).set(bytes);
      return [ptr,bytes.length];
    });
    fn(...values);
    const length=e.sculta_result_len();
    if(!length||length>64*1024*1024)throw Error('模型为空或超过 64 MiB');
    const result=Buffer.from(e.memory.buffer,e.sculta_result_ptr(),length);
    if(e.sculta_result_is_err())throw Error(result.subarray(0,600).toString());
    return result;
  }
  const {files,view,part,size,topic,thumbnail,fused=[],measure,code:source,unpack}=JSON.parse(fs.readFileSync(0,'utf8'));
  let code=source,handles;
  const format=process.argv[2];
  if(format==='spec'){
    process.stdout.write(['gbnf','pipe'].includes(topic)?call(e.sculta_spec,0,Number(topic==='gbnf')):call(e.sculta_spec_topic,topic));
    return;
  }
  if(code.includes('figure(')){
    const match=code.match(/^\s*body\s*=\s*figure\(([^()]*)\)/m);
    if(!match)throw Error('请使用人物模板的 body 定义');
    const data=await require('./model-figure.cjs').generate(JSON.parse('['+match[1]+']'));
    handles=data.handles;
    data.files.forEach((bytes,i)=>files.push(['figure'+i+'.glb',Buffer.from(bytes).toString('base64')]));
    code=code.replace(match[0],'body = detail(0)').replace(/\bdetail\((\d+)\)/g,'load("figure$1.glb")');
  }
  const assets=new Map(files.map(([key,data])=>[key,Buffer.from(data,'base64')]));
  // Sculta evicts the oldest input after 32 resources. Intermediates replace
  // one another, so only bind keys still used in this particular evaluation.
  function bind(session,source){
    const refs=[...assets.keys()].filter(key=>source.includes(key));
    if(refs.length>32)throw Error('此步骤需要超过 32 个网格资源，请减少外部文件或合并部件');
    for(const key of refs)call(e.sculta_session_insert_asset,session,key,assets.get(key));
  }
  if(unpack)code='units("mm")\nload_scene("'+files[0][0]+'")';
  // Resolve consecutive strokes once, using a transient mesh. No intermediate asset goes to disk.
  if(code.includes('sculpt(')||code.includes('mesh_edit(')){
    const rows=code.split('\n');
    let passes=0;
    for(let i=1;i<rows.length;i++){
      const name=rows[i].match(/^\s*(\w+)\s*=/)?.[1];
      if(!name)continue;
      const {meshGuard,splitTop}=require('./model-steps.cjs');
      const stages=splitTop(rows[i].slice(rows[i].indexOf('=')+1).split('#')[0],'|');
      for(const [index,stage] of stages.entries()){
        if(!stage.startsWith('mesh_edit('))continue;
        const {guard}=JSON.parse(stage.slice(10,-1));
        if(guard!=null&&guard!==meshGuard(stages.slice(0,index).join(' | '),source.split('\n').slice(0,i).join('\n')))
          throw Error('第 '+i+' 行 · '+name+'：上游旋转或形状已改变，请先停用网格步骤，再重新选择');
      }
      const strokes=/(?:\s*\|\s*sculpt\([^()]*\))+|\s*\|\s*mesh_edit\(([^()]*)\)/;
      let match;
      while((match=rows[i].match(strokes))&&match.index<rows[i].split('#')[0].length){
        if(++passes>12)throw Error('单次计算最多支持 12 组网格编辑');
        const surface=match[1]!==undefined;
        const args=Array.from(match[0].matchAll(/sculpt\(([^()]*)\)/g),m=>JSON.parse('['+m[1]+']'));
        if(args.length>128||args.some(a=>a.length<6||a.length>11))throw Error('每组最多 128 笔，每笔需要类型、中心三坐标、半径和力度，可追加笔迹、朝向、位移和镜像');
        const probe=e.sculta_session_new();
        try{
          const prefix=rows.slice(0,i).concat(rows[i].slice(0,match.index)).join('\n');
          bind(probe,prefix);
          call(e.sculta_session_eval,probe,prefix,0,1);
          const bytes=call(e.sculta_session_export,probe,'glb',name,size);
          const editor=require('./model-brush.cjs');
          const result=surface?await editor.face(bytes,JSON.parse(match[1])):await editor.brush(bytes,args);
          const key='stroke'+passes+'.glb';
          assets.set(key,result);
          const uv=require('./model-steps.cjs').splitTop(rows[i].slice(0,match.index),'|').findLast(s=>/^(?:uv|unwrap)\(/.test(s));
          rows[i]=name+' = load("'+key+'")'+(surface?'':' | smooth()')+(uv?' | '+uv:'')+rows[i].slice(match.index+match[0].length);
        }catch(err){throw Error('第 '+i+' 行 · '+name+'：'+err.message);}
        finally{e.sculta_session_free(probe);}
      }
    }
    code=rows.join('\n');
  }
  // WASM reports the definition line on a failed function call. Locate the
  // first failing complete statement, only on errors and within a small budget.
  function explain(error){
    const line=Number(error.message.match(/^line (\d+):/)?.[1]);
    if(!line)return error;
    const rows=code.split(/\r?\n/);
    const fn=rows[line-1]?.match(/^\s*def\s+(\w+)/)?.[1];
    let at=line-1;
    if(fn&&!files.length){
      const deadline=Date.now()+1200;
      const candidates=rows.flatMap((row,i)=>i>=line&&/^\s*\w+\s*=/.test(row)?[i]:[]);
      let lo=0,hi=candidates.length;
      while(lo<hi&&Date.now()<deadline){
        const mid=(lo+hi)>>1,probe=e.sculta_session_new();
        try{
          call(e.sculta_session_eval,probe,rows.slice(0,candidates[mid+1]??rows.length).join('\n'),0,1);
          lo=mid+1;
        }catch(failure){
          if(failure.message!==error.message)break;
          hi=mid;
        }finally{e.sculta_session_free(probe);}
      }
      if(lo===hi&&lo<candidates.length)at=candidates[lo];
    }
    while(at>1&&/^\s*\|/.test(rows[at]))at--;
    const name=rows[at]?.match(/^\s*(\w+)\s*=/)?.[1];
    const reason=error.message.replace(/^line \d+:\s*/,'');
    if(rows[at]?.includes('solidify(')&&reason.includes('empty result'))
      return Error('第 '+at+' 行 · '+name+'：未截出贴面，请把部件移到与目标外壳相交的位置，或增加贴面厚度');
    const hint=reason.includes('self-intersect')?'曲面自交，请减小截面或放缓弯折。':
      reason.includes('non-manifold')?'网格未闭合或有异常连接，请微调相交位置或厚度。':'';
    return Error('第 '+at+' 行'+(name?' · '+name:'')+(fn?'（函数 '+fn+'，定义于第 '+(line-1)+' 行）':'')+'：'+hint+reason);
  }
  bind(id,code);
  let obs;
  try{obs=JSON.parse(call(e.sculta_session_eval,id,code,0,1));}
  catch(error){throw explain(error);}
  if(!obs.ok)throw Error(obs.text);
  const parts=Object.values(obs.parts);
  for(const name of fused){
    if(obs.parts[name]?.components>1)throw Error(name+' 融合后仍有多个独立网格，请先让两件相交，或减小体素尺寸');
  }
  if(!parts.length)throw Error('请至少创建一个可见部件');
  const instances=Number(obs.text.match(/^instances: (\d+)/m)?.[1]||0);
  if(parts.length+instances>modelLimits.parts)throw Error('部件数超限：'+(parts.length+instances)+'/'+modelLimits.parts+'，请合并无需单独编辑的部件');
  let triangles=parts.reduce((n,p)=>n+p.tris,0);
  let sceneBytes,sceneSize;
  // The WASM observation only lists prototypes. Measure transformed instance nodes too.
  if(instances){
    const {NodeIO,getBounds}=require('@gltf-transform/core');
    sceneBytes=Buffer.from(call(e.sculta_session_export_scene_format,id,'glb'));
    const doc=await new NodeIO().readBinary(sceneBytes);
    triangles=0;
    const scene=doc.getRoot().listScenes()[0];
    scene.traverse(node=>{
      for(const prim of node.getMesh()?.listPrimitives()||[])triangles+=(prim.getIndices()?.getCount()||prim.getAttribute('POSITION').getCount())/3;
    });
    if(triangles>modelLimits.triangles)throw Error('含实例的三角面超限：'+triangles+'/'+modelLimits.triangles+'，请减少实例或简化原件');
    const {min,max}=getBounds(scene);
    sceneSize=[0,2,1].map(i=>Number(((max[i]-min[i])*1000).toFixed(5)));
  }
  if(triangles>modelLimits.triangles){
    const [name,largest]=Object.entries(obs.parts).sort((a,b)=>b[1].tris-a[1].tris)[0];
    throw Error('三角面超限：'+triangles+'/'+modelLimits.triangles+'，可先降低 '+name+'（'+largest.tris+' 面）的细分或分段数');
  }
  if(part&&!Object.hasOwn(obs.parts,part))throw Error('模型中没有这个部件');
  if(unpack){
    if(parts.length>32)throw Error('按部件导入最多 32 件，请拆分场景或使用导入网格');
    const {NodeIO}=require('@gltf-transform/core');
    const src=assets.get(files[0][0]);
    const io=new NodeIO().registerExtensions(require('@gltf-transform/extensions').ALL_EXTENSIONS);
    const original=(await io.readBinary(src)).getRoot().listNodes().filter(n=>n.getMesh());
    function sourceGroup(node){
      const labels=[];
      let parent=node.getParentNode();
      while(parent&&labels.length<12){
        const label=parent.getName().trim();
        if(!label||!/^[-\p{L}\p{N}_ .]+$/u.test(label))break;
        labels.unshift(label);
        parent=parent.getParentNode();
      }
      const group=labels.join('/');
      return group.length<=80?group:'';
    }
    const output=[],names=new Set();
    let total=0;
    for(const name of Object.keys(obs.parts)){
      const match=original.filter(n=>n.getName()===name);
      const node=match.length===1?match[0]:undefined;
      let bytes=call(e.sculta_session_export,id,'glb',name,size);
      if(node?.getMesh().listPrimitives().some(p=>p.getAttribute('TEXCOORD_0'))){
        const doc=await io.readBinary(Buffer.from(bytes));
        if(require('./model-brush.cjs').copyUV(doc,node.getMesh(),doc.getRoot().listMeshes()[0]))
          bytes=Buffer.from(await io.writeBinary(doc));
      }
      if((total+=bytes.length)>32*1024*1024)throw Error('场景拆分后超过 32 MiB，请简化网格');
      let key=/^[A-Za-z_]\w{0,47}$/.test(name)?name:'part'+(output.length+1);
      let serial=1;
      while(names.has(key))key='part'+serial++;
      names.add(key);output.push([key,bytes.toString('base64'),node?sourceGroup(node):'']);
    }
    process.stdout.write(JSON.stringify(output));return;
  }
  if(format==='check'){
    const lint=JSON.parse(call(e.sculta_session_lint,id,1));
    const facts=part?JSON.parse(call(e.sculta_session_features,id,part)):null;
    let measurement;
    if(measure){
      const summary=obs.text.split('\n').findLast(row=>row.startsWith('query: '))||'';
      const gap=summary.match(/clearance\(.+?\): (CLEAR|INTERSECTING|CONTACT).*?min_dist=([\d.]+)/);
      const slice=summary.match(/section\(.+?\): loops=(\d+) area=([\d.]+) perim=([\d.]+)/);
      if(measure.target&&gap){
        measurement={target:measure.target,status:gap[1],distance:+gap[2]};
        const points=summary.match(/closest_a=(\[[^\]]+\]) closest_b=(\[[^\]]+\])/);
        if(points)measurement.closest=[JSON.parse(points[1]),JSON.parse(points[2])];
      }
      else if(measure.z!==undefined&&slice)measurement={z:measure.z,loops:+slice[1],area:+slice[2],perimeter:+slice[3]};
      else throw Error('未能读取测量结果，请检查部件和测量位置');
    }
    process.stdout.write(JSON.stringify({parts:obs.parts,warnings:obs.warnings,report:obs.text,lint,facts,instances,sceneSize,triangles,measurement}));
    return;
  }
  // Copy before exporting again: all results share the same WASM memory.
  const preview=thumbnail?call(e.sculta_session_export_scene_png_view,id,'iso',384).toString('base64'):undefined;
  const output=format==='png'?(part?call(e.sculta_session_export_png_view,id,part,view,size):call(e.sculta_session_export_scene_png_view,id,view,size)):
    part?call(e.sculta_session_export,id,format,part,size):sceneBytes&&format==='glb'?sceneBytes:call(e.sculta_session_export_scene_format,id,format);
  if(process.argv[3]==='--bounds'){
    const size=sceneSize||[0,1,2].map(i=>Math.max(...parts.map(p=>p.bbox_max[i]))-Math.min(...parts.map(p=>p.bbox_min[i])));
    const info=Object.entries(obs.parts).map(([id,p])=>({id,size:p.size,min:p.bbox_min,max:p.bbox_max,triangles:p.tris,watertight:p.watertight}));
    process.stderr.write(JSON.stringify({size,parts:info,preview,instances,triangles,warnings:obs.warnings,handles}));
  }
  if(format==='glb'&&handles){
    const bytes=Buffer.from(output);
    const mesh=source.includes('load(')?await require('./model-brush.cjs').restoreUV(bytes,source,files,part):bytes;
    process.stdout.write(await require('./model-figure.cjs').dress(mesh));
  }else if(format==='glb'&&files.length&&source.includes('load(')){
    // Result buffers point into WASM memory; detach before asynchronous IO.
    process.stdout.write(await require('./model-brush.cjs').restoreUV(Buffer.from(output),source,files,part));
  }else process.stdout.write(output);
}
main().catch(error=>{
  console.error(error.message.slice(0,600));
  process.exitCode=1;
});
