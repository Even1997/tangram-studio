// Standalone filter: node sculta-cli.cjs <format> < request.json > output.glb
const fs=require('node:fs');
const {createHash}=require('node:crypto');
try {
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
  const {code,files,view,part,size,topic,thumbnail}=JSON.parse(fs.readFileSync(0,'utf8'));
  const format=process.argv[2];
  if(format==='spec'){
    process.stdout.write(['gbnf','pipe'].includes(topic)?call(e.sculta_spec,0,Number(topic==='gbnf')):call(e.sculta_spec_topic,topic));
    return;
  }
  for(const [key,data] of files)call(e.sculta_session_insert_asset,id,key,Buffer.from(data,'base64'));
  const obs=JSON.parse(call(e.sculta_session_eval,id,code,0,1));
  if(!obs.ok)throw Error(obs.text);
  const parts=Object.values(obs.parts);
  if(!parts.length||parts.length>200||parts.reduce((t,p)=>t+p.tris,0)>330000)throw Error('请将模型控制在 1–200 个部件、33 万个三角面以内');
  if(part&&!Object.hasOwn(obs.parts,part))throw Error('模型中没有这个部件');
  if(format==='check'){
    const lint=JSON.parse(call(e.sculta_session_lint,id,1));
    const facts=part?JSON.parse(call(e.sculta_session_features,id,part)):null;
    process.stdout.write(JSON.stringify({parts:obs.parts,warnings:obs.warnings,report:obs.text,lint,facts}));
    return;
  }
  // Copy before exporting again: all results share the same WASM memory.
  const preview=thumbnail?call(e.sculta_session_export_scene_png_view,id,'iso',384).toString('base64'):undefined;
  const output=format==='png'?(part?call(e.sculta_session_export_png_view,id,part,view,size):call(e.sculta_session_export_scene_png_view,id,view,size)):
    part?call(e.sculta_session_export,id,format,part,size):call(e.sculta_session_export_scene_format,id,format);
  if(process.argv[3]==='--bounds'){
    const size=[0,1,2].map(i=>Math.max(...parts.map(p=>p.bbox_max[i]))-Math.min(...parts.map(p=>p.bbox_min[i])));
    const info=Object.entries(obs.parts).map(([id,p])=>({id,size:p.size,min:p.bbox_min,max:p.bbox_max,triangles:p.tris,watertight:p.watertight}));
    process.stderr.write(JSON.stringify({size,parts:info,preview}));
  }
  process.stdout.write(output);
} catch(error){
  console.error(error.message.slice(0,600));
  process.exitCode=1;
}
