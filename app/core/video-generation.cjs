const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {mediaType,mime}=require('./media.cjs');
const {safePath}=require('./storage.cjs');
const {videoChoices,videoSettingsError,matchVideoModel}=require('./video-settings.cjs');
const fail=message=>Object.assign(Error(message),{safeMessage:message});

function videoBody(c,model,refs,protocol){
  const fields={model,prompt:c.prompt,size:c.size,seconds:String(c.seconds)};
  const keys=c.videoMode==='frames'?['first_frame_url','last_frame_url']:c.videoMode==='first'?['first_frame_url']:refs.map(()=>'input_reference[]');
  const error=videoSettingsError(model,protocol,c);
  if(error)throw fail(error);
  const imageUri=ref=>'data:'+ref.mimeType+';base64,'+ref.bytes.toString('base64');
  if(protocol==='ark'||protocol==='minimax'){
    const profile=videoChoices(model,protocol,c),resolution=c.videoResolution||profile.resolutions[0];
    const options={model,duration:c.seconds,resolution};
    const canonical=matchVideoModel(model)?.model||model;
    if(protocol==='minimax'&&canonical.startsWith('MiniMax-Hailuo')){
      return {...options,prompt:c.prompt,...(refs[0]&&{first_frame_image:imageUri(refs[0])}),...(refs[1]&&{last_frame_image:imageUri(refs[1])})};
    }
    const maxImages=canonical.startsWith('doubao-seedance-2-5-')?16:9;
    if(refs.length>maxImages)throw fail(`当前模型最多连接 ${maxImages} 张参考图片`);
    if(refs.some(ref=>ref.bytes.length>=30000000))throw fail('单张参考图须小于 30 MB');
    const encodedBytes=refs.reduce((sum,ref)=>sum+4*Math.ceil(ref.bytes.length/3)+128,Buffer.byteLength(JSON.stringify(c.prompt))+1024);
    if(encodedBytes>64000000)throw fail('参考图片编码后的请求最多 64 MB');
    const roles=c.videoMode==='frames'?['first_frame','last_frame']:c.videoMode==='first'?['first_frame']:refs.map(()=>'reference_image');
    return {...options,ratio:c.videoRatio||profile.ratios[0],content:[{type:'text',text:c.prompt},...refs.map((ref,i)=>({type:'image_url',role:roles[i],image_url:{url:imageUri(ref)}}))]};
  }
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

function compatibleVideoBody(compiled,model,refs,nativeBody){
  const body=videoBody(compiled,model,refs,'json');
  if(!nativeBody.resolution)return body;
  body.resolution=nativeBody.resolution;
  if(nativeBody.ratio)body.ratio=nativeBody.ratio;
  // Pixel dimensions are meaningful only with a fixed aspect and a numeric short-edge tier.
  const [w,h]=(nativeBody.ratio||'').split(':').map(Number);
  const edge=/^(\d+)p$/i.exec(nativeBody.resolution);
  body.size=w&&h&&edge?[w,h].map(axis=>2*Math.round(Number(edge[1])*axis/Math.min(w,h)/2)).join('x'):'auto';
  return body;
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

async function generateVideo(options){
  const {root,settings,body,call,json,signal,stage,journal,persist,compatibleBody}=options;
  const ark=settings.videoProtocol==='ark',mini=settings.videoProtocol==='minimax',h3=mini&&matchVideoModel(body.model)?.model.startsWith('MiniMax-H3');
  const version=ark?'/api/v3':mini?(h3?'/v2':'/v1'):options.compatibleRoute?'/v1':undefined;
  const create=ark?'/contents/generations/tasks':mini?'/video_generation':'/videos';
  const request=async(route,payload)=>{
    const result=await json(await call(settings,route,signal,payload,version));
    if(mini&&result.base_resp?.status_code)throw fail('MiniMax 请求失败（'+result.base_resp.status_code+'）');
    return result;
  };
  let job;
  try{job=await request(create,body);}
  catch(error){
    // A second creation is safe only on an explicit rejection of the initial route or media type.
    if(!compatibleBody||signal.aborted||!error.routeRejected||(!ark&&!mini&&error.httpStatus!==415))throw error;
    return generateVideo({...options,settings:{...settings,videoProtocol:'json'},body:compatibleBody(),compatibleBody:null,compatibleRoute:true});
  }
  const id=job.id||job.task_id;
  const query=mini?(h3?'/query/video_generation/':'/query/video_generation?task_id='):create+'/';
  const route=typeof id==='string'&&id.length<=256&&id!=='.'&&id!=='..'?query+encodeURIComponent(id):null;
  if(route){journal.remoteId=id;await persist();}
  while(true){
    const status=String(job.status||'').toLowerCase();
    if(['fail','failed','error','cancelled','canceled','expired'].includes(status))throw fail('供应商视频任务失败、过期或已取消');
    let url=ark?job.content?.video_url:h3?job.content?.url:job.video_url||job.url||job.output?.url;
    if(url||['completed','succeeded','success'].includes(status)){
      await stage('downloading');
      if(mini&&!h3&&job.file_id){
        const result=await request('/files/retrieve?file_id='+encodeURIComponent(job.file_id));
        url=result.file?.download_url;
      }
      if((mini||ark)&&!url)throw fail('视频任务已完成，但未收到下载地址');
      let response;
      if(url){
        const target=new URL(url),base=new URL(settings.baseUrl);
        if(target.username||target.password||(target.protocol!=='https:'&&!(target.protocol==='http:'&&target.origin===base.origin&&['localhost','127.0.0.1','[::1]'].includes(target.hostname))))throw fail('视频下载地址无效');
        response=await fetch(target,{signal,redirect:'error',headers:!mini&&!ark&&target.origin===base.origin?{Authorization:'Bearer '+settings.apiKey}:{}});
        if(!response.ok){await response.body?.cancel();throw fail('视频下载失败（HTTP '+response.status+'）');}
      }else{
        if(!route)throw fail('视频接口未返回结果地址或任务 ID');
        response=await call(settings,route+'/content',signal);
      }
      return storeVideo(root,response,signal);
    }
    if(!route)throw fail('视频接口未返回任务 ID');
    if(job.progress!=null&&Number.isFinite(Number(job.progress))){journal.progress=Math.min(100,Math.max(0,Number(job.progress)));await persist();}
    await delay(mini||ark?3000:1000,undefined,{signal});
    const updated=await request(route);
    job=h3?(updated.task||updated):updated;
  }
}
module.exports={videoBody,compatibleVideoBody,generateVideo,storeVideo};
