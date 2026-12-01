const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const {importMedia,mediaResponse}=require('../core/media.cjs');
const {copyVerifiedFile}=require('../core/stream-file.cjs');

async function fixture(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'tugou-stream-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const source=path.join(root,'video.mp4'), data=Buffer.alloc(5*1024*1024+17,31);
  data.write('ftyp',4);await fs.writeFile(source,data);
  return {root,source,data};
}
test('local import streams bounded chunks, reports progress and preserves the original bytes',async t=>{
  const {root,source,data}=await fixture(t),steps=[];
  const [asset]=await importMedia(root,[source],{onProgress:(done,total)=>{assert.equal(total,data.length);steps.push(done);}});
  assert.equal(steps[0],0);assert.equal(steps.at(-1),data.length);assert.ok(steps.length>=6);
  assert.ok(steps.slice(1).every((done,i)=>done>steps[i] && done-steps[i]<=1024*1024));
  assert.equal(asset.bytes,data.length);
  assert.equal(asset.resource,createHash('sha256').update(data).digest('hex')+'.mp4');
  await importMedia(root,[source]);
  assert.deepEqual(await fs.readdir(path.join(root,'resources')),[asset.resource]);
});
test('cancelled import and failed verification leave the destination unchanged',async t=>{
  const {root,source}=await fixture(t),controller=new AbortController();
  await assert.rejects(importMedia(root,[source],{signal:controller.signal,onProgress:done=>{if(done>0)controller.abort();}}),{name:'AbortError'});
  assert.deepEqual(await fs.readdir(path.join(root,'resources')),[]);
  const out=path.join(root,'copy.mp4');await fs.writeFile(out,'previous');
  await assert.rejects(copyVerifiedFile(source,root,()=>out,{expectedHash:'wrong'}),/校验/);
  assert.equal(await fs.readFile(out,'utf8'),'previous');assert.ok(!(await fs.readdir(root)).some(p=>p.endsWith('.tmp')));
});
test('streamed preview handles open ranges, suffix, HEAD, abort and early cancellation',async t=>{
  const {source,data}=await fixture(t);
  const head=await mediaResponse(source,'bytes=7-',{method:'HEAD'});assert.equal(head.status,206);assert.equal(head.body,null);assert.equal(Number(head.headers.get('content-length')),data.length-7);
  const open=await mediaResponse(source,'bytes=7-'), reader=open.body.getReader();
  const {value}=await reader.read();assert.deepEqual(Buffer.from(value),data.subarray(7,7+value.length));assert.ok(value.length<=256*1024);await reader.cancel();
  const last=await mediaResponse(source,'bytes=-17');assert.deepEqual(Buffer.from(await last.arrayBuffer()),data.subarray(-17));
  for (const range of ['bytes=-0','bytes=99999999999-','bytes=4-3','bytes=0-1,3-4'])assert.equal((await mediaResponse(source,range)).status,416);
  const controller=new AbortController(),full=await mediaResponse(source,null,{signal:controller.signal});
  const fullReader=full.body.getReader();await fullReader.read();controller.abort();
  await assert.rejects(async()=>{while(!(await fullReader.read()).done){}},{name:'AbortError'});
});
