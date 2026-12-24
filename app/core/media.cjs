const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createReadStream}=require('node:fs');
const {Readable}=require('node:stream');
const {copyVerifiedFile}=require('./stream-file.cjs');
const {safePath,atomicWrite,hash}=require('./storage.cjs');
const mime={mp4:'video/mp4',webm:'video/webm',weba:'audio/webm',mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',m4a:'audio/mp4',flac:'audio/flac',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif'};
function mediaType(bytes,name=''){
  if(bytes.length<12)throw Error('媒体文件不完整');
  if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WAVE')return 'wav';
  if(bytes.toString('ascii',0,4)==='OggS')return 'ogg';
  if(bytes.toString('ascii',0,4)==='fLaC')return 'flac';
  if(bytes.toString('ascii',0,3)==='ID3'||(bytes[0]===255&&(bytes[1]&0xe0)===0xe0))return 'mp3';
  if(bytes.toString('ascii',4,8)==='ftyp')return /\.m4a$/i.test(name)?'m4a':'mp4';
  if(bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))return /\.weba$/i.test(name)?'weba':'webm';
  throw Error('不支持的媒体格式，请使用 MP4/WebM 或 MP3/WAV/OGG/M4A/FLAC/WEBA');
}
async function saveMedia(root,bytes,name){
  // Generated media enters over IPC as bytes. Local file imports use importMedia below.
  if(!bytes.length||bytes.length>256*1024*1024)throw Error('内存生成的媒体大小须在 256 MiB 以内');
  const ext=mediaType(bytes,name),resource=hash(bytes)+'.'+ext;
  await atomicWrite(await safePath(root,'resources',resource),bytes);
  return {id:randomUUID(),name:String(name||'媒体'),resource,bytes:bytes.length,kind:mime[ext].split('/')[0],mimeType:mime[ext]};
}
async function importMedia(root,files,{onProgress,signal}={}){
  if(!Array.isArray(files)||!files.length||files.length>32)throw Error('请选择 1–32 个媒体文件');
  const assets=[], directory=await safePath(root,'resources');
  for(const filename of new Set(files)){
    const name=path.basename(filename), file=await safePath(path.dirname(path.resolve(filename)),name);
    const {digest,format,bytes}=await copyVerifiedFile(file,directory,
      (hash,ext)=>safePath(directory,hash+'.'+ext),
      {inspect:chunk=>mediaType(chunk,name),onProgress,signal});
    assets.push({id:randomUUID(),name,resource:digest+'.'+format,bytes,kind:mime[format].split('/')[0],mimeType:mime[format]});
  }
  return assets;
}

async function mediaResponse(file,range,{method='GET',signal}={}){
  const ext=path.extname(file).slice(1).toLowerCase();
  const size=(await fs.stat(file)).size,type=mime[ext]||({mov:'video/quicktime',m4v:'video/mp4',mkv:'video/x-matroska',avi:'video/x-msvideo',aac:'audio/aac',bmp:'image/bmp',avif:'image/avif'})[ext]||'application/octet-stream';
  const headers={'Content-Type':type,'Accept-Ranges':'bytes','Access-Control-Allow-Origin':'*'};
  const invalid=()=>new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+size}});
  let start=0,end=size-1;
  if(range){
    const m=/^bytes=(\d*)-(\d*)$/.exec(range);
    if(!m||(!m[1]&&!m[2])||!size)return invalid();
    if(!m[1])start=Math.max(0,size-Number(m[2]));
    else{start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}
    if(!Number.isSafeInteger(start)||start>end)return invalid();
    headers['Content-Range']=`bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length']=String(end-start+1);
  const options={status:range?206:200,headers};
  if(method==='HEAD'||!size)return new Response(null,options);
  const highWaterMark=256*1024;
  const stream=createReadStream(file,{start,end,highWaterMark,signal});
  // Count queued bytes, not chunks. Both seeking and cancelling release the disk reader.
  const body=Readable.toWeb(stream,{strategy:{highWaterMark,size:chunk=>chunk.byteLength}});
  return new Response(body,options);
}
module.exports={mime,mediaType,saveMedia,importMedia,mediaResponse};
