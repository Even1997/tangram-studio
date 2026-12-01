const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {mediaType,mime}=require('./media.cjs');
const {safePath}=require('./storage.cjs');
const {videoSettingsError}=require('./video-settings.cjs');
const fail=message=>Object.assign(Error(message),{safeMessage:message});

function videoBody(c,model,refs,protocol){
  const fields={model,prompt:c.prompt,size:c.size,seconds:String(c.seconds)};
  const keys=c.videoMode==='frames'?['first_frame_url','last_frame_url']:c.videoMode==='first'?['first_frame_url']:refs.map(()=>'input_reference[]');
  const error=videoSettingsError(model,protocol,c);
  if(error)throw fail(error);
  if(protocol==='multipart'||protocol==='sora'){
    const form=new FormData();
    for(const [k,v] of Object.entries(fields))form.set(k,v);
    refs.forEach((ref,i)=>form.append(protocol==='sora'?'input_reference':keys[i],new Blob([ref.bytes],{type:ref.mimeType}),'frame-'+(i+1)+'.'+ref.mimeType.split('/')[1]));
    return form;
  }
  const images=refs.map(ref=>'data:'+ref.mimeType+';base64,'+ref.bytes.toString('base64'));
  if(c.videoMode==='references')fields['input_reference[]']=images;
  else images.forEach((image,i)=>{fields[keys[i]]=image;});
  return fields;
}

async function storeVideo(root,response,signal){
  const directory=await safePath(root,'resources'),temporary=path.join(directory,'.video-'+randomUUID()+'.tmp');
  const handle=await fs.open(temporary,'wx'),hash=createHash('sha256');
  let head=Buffer.alloc(0),bytes=0,ext;
  try{
    try{
      for await(const chunk of response.body){
        signal.throwIfAborted();
        if(!ext){
          head=Buffer.concat([head,chunk.subarray(0,12-head.length)]);
          if(head.length===12){
            try{ext=mediaType(head);}catch{throw fail('视频接口未返回 MP4 或 WebM');}
            if(!['mp4','webm'].includes(ext))throw fail('视频接口未返回 MP4 或 WebM');
          }
        }
        hash.update(chunk);await handle.writeFile(chunk);bytes+=chunk.length;
      }
    }finally{await handle.close();}
    if(!ext)throw fail('视频下载不完整');
    const resource=hash.digest('hex')+'.'+ext;
    signal.throwIfAborted();
    await fs.rename(temporary,await safePath(directory,resource));
    return {resource,bytes,kind:'video',mimeType:mime[ext]};
  }finally{await fs.rm(temporary,{force:true});}
}

async function generateVideo({root,settings,body,call,json,signal,stage,journal,persist}){
  let job=await json(await call(settings,'/videos',signal,body));
  const id=job.id||job.task_id;
  const route=typeof id==='string'&&id.length<=256&&id!=='.'&&id!=='..'?'/videos/'+encodeURIComponent(id):null;
  if(route){journal.remoteId=id;await persist();}
  while(true){
    if(['failed','error','cancelled','canceled'].includes(job.status))throw fail('供应商视频任务失败或已取消');
    const url=job.video_url||job.url||job.output?.url;
    if(url||['completed','succeeded','success'].includes(job.status)){
      await stage('downloading');
      let response;
      if(url){
        const target=new URL(url),base=new URL(settings.baseUrl);
        if(target.username||target.password||(target.protocol!=='https:'&&!(target.protocol==='http:'&&target.origin===base.origin&&['localhost','127.0.0.1','[::1]'].includes(target.hostname))))throw fail('视频下载地址无效');
        response=await fetch(target,{signal,redirect:'error',headers:target.origin===base.origin?{Authorization:'Bearer '+settings.apiKey}:{}});
        if(!response.ok){await response.body?.cancel();throw fail('视频下载失败（HTTP '+response.status+'）');}
      }else{
        if(!route)throw fail('视频接口未返回结果地址或任务 ID');
        response=await call(settings,route+'/content',signal);
      }
      return storeVideo(root,response,signal);
    }
    if(!route)throw fail('视频接口未返回任务 ID');
    if(job.progress!=null&&Number.isFinite(Number(job.progress))){journal.progress=Math.min(100,Math.max(0,Number(job.progress)));await persist();}
    await delay(1000,undefined,{signal});job=await json(await call(settings,route,signal));
  }
}
module.exports={videoBody,generateVideo};
