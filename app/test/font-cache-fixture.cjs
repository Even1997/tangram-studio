// Offline rendering tests seed downloaded bytes; download behavior has its own HTTP tests.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {release,assetName}=require('../core/font-downloads.cjs');
const fetchScript=`(async()=>{const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),[url,dest,sha,bytes]=process.argv.slice(1);const res=await fetch(url);if(!res.ok)throw Error('HTTP '+res.status+' '+url);const buf=Buffer.from(await res.arrayBuffer());if(buf.length!==Number(bytes)||createHash('sha256').update(buf).digest('hex')!==sha)throw Error('字体校验失败: '+url);fs.mkdirSync(path.dirname(dest),{recursive:true});const tmp=dest+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,buf);fs.renameSync(tmp,dest);})().catch(e=>{console.error(e);process.exit(1);});`;
function fontPath(face){
  for(const dir of [process.env.TUGOU_FONT_SOURCE_DIR,path.join(__dirname,'../assets/fonts')]){
    if(!dir)continue;const local=path.resolve(dir,face.file);if(fs.existsSync(local))return local;
  }
  const cached=path.join(__dirname,'../test-results/.font-cache',face.sha256);
  if(fs.existsSync(cached)&&fs.statSync(cached).size===face.bytes)return cached;
  execFileSync(process.execPath,['-e',fetchScript,'--',release+assetName(face),cached,face.sha256,String(face.bytes)],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:'inherit'});
  return cached;
}
function seed(profile,fonts){
  const cache=path.join(profile,'workspace/font-cache');fs.mkdirSync(cache,{recursive:true});
  for(const font of fonts)for(const face of require('../core/font-weights.cjs').fontFaces(font))fs.copyFileSync(fontPath(face),path.join(cache,face.sha256));
}
seed.fontPath=fontPath;seed.readFont=face=>fs.readFileSync(fontPath(face));
module.exports=seed;
