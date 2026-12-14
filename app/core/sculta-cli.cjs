// Standalone filter: node sculta-cli.cjs <wasm> <format> < input.pipe > output.glb
const fs=require('node:fs');
const {createHash}=require('node:crypto');
try {
  const wasm=fs.readFileSync(process.argv[2]);
  if(createHash('sha256').update(wasm).digest('hex')!=='ecc2059dc9b40a2a5a0be4de0147a12227dbd45405714ecfccac6bb23f4513d3')throw Error('建模组件校验失败');
  const e=new WebAssembly.Instance(new WebAssembly.Module(wasm),{}).exports;
  const id=e.sculta_session_new();
  function call(fn,input,...args){
    const ptr=e.sculta_alloc(input.length);
    new Uint8Array(e.memory.buffer,ptr,input.length).set(input);
    fn(id,ptr,input.length,...args);
    const length=e.sculta_result_len();
    if(!length||length>64*1024*1024)throw Error('模型为空或超过 64 MiB');
    const result=Buffer.from(e.memory.buffer,e.sculta_result_ptr(),length);
    if(e.sculta_result_is_err())throw Error(result.subarray(0,600).toString());
    return result;
  }
  const obs=JSON.parse(call(e.sculta_session_eval,fs.readFileSync(0),0,1));
  if(!obs.ok)throw Error(obs.text);
  const parts=Object.values(obs.parts);
  if(!parts.length||parts.length>200||parts.reduce((t,p)=>t+p.tris,0)>330000)throw Error('请将模型控制在 1–200 个部件、33 万个三角面以内');
  const output=call(e.sculta_session_export_scene_format,Buffer.from(process.argv[3]));
  if(process.argv[4]==='--bounds'){
    const size=[0,1,2].map(i=>Math.max(...parts.map(p=>p.bbox_max[i]))-Math.min(...parts.map(p=>p.bbox_min[i])));
    const info=Object.entries(obs.parts).map(([id,p])=>({id,size:p.size,min:p.bbox_min,max:p.bbox_max,triangles:p.tris,watertight:p.watertight}));
    process.stderr.write(JSON.stringify({size,parts:info}));
  }
  process.stdout.write(output);
} catch(error){
  console.error(error.message.slice(0,600));
  process.exitCode=1;
}
