const fs=require('node:fs/promises'),path=require('node:path');
const {safePath}=require('./storage.cjs');
const {importImages}=require('./import-images.cjs');
const {mime,importMedia}=require('./media.cjs');

const filter=(name,kind)=>({name,extensions:Object.keys(mime).filter(ext=>!kind||mime[ext].startsWith(kind+'/'))});
const audio=filter('音频','audio'),video=filter('视频','video'),image=filter('图片','image');
const filtersFor=kind=>kind==='audio'?[audio]:kind==='video'?[video]:[filter('图片、视频或音频'),image,video,audio];
const extension=file=>path.extname(file).slice(1).toLowerCase();

async function inspectAudio(root,asset){
  const {parseFile}=await import('music-metadata');
  const file=await safePath(root,'resources',asset.resource);
  const {format}=await parseFile(file,{skipCovers:true}).catch(()=>({}));
  if(!format?.hasAudio||format.hasVideo||!format.sampleRate||!format.numberOfChannels||format.duration===0||
     (format.container==='WAVE'&&!(format.numberOfSamples>=1)))
    throw Error(`无法读取音频「${asset.name}」，请检查文件是否完整或格式是否正确`);
  if(Number.isFinite(format.duration))asset.duration=format.duration;
}

async function importCanvasFiles(root,files,inspectImage,kind){
  if(!Array.isArray(files)||!files.length||files.some(f=>typeof f!=='string'||!path.isAbsolute(f)))throw Error('请选择本机文件');
  const [allowed]=filtersFor(kind);
  if(files.some(f=>!allowed.extensions.includes(extension(f))))throw Error(`请选择${allowed.name}文件（${allowed.extensions.join('、').toUpperCase()}）`);
  const isImage=file=>image.extensions.includes(extension(file));
  if(files.every(isImage))return importImages(root,files,inspectImage);
  if(files.length>32)throw Error('含音频或视频时一次最多导入 32 个文件');

  // Keep the batch private until every file has been checked, including audio tracks.
  const stage=await fs.mkdtemp(path.join(await safePath(root,'imports'),'canvas-'));
  try{
    await fs.mkdir(path.join(stage,'imports'));
    await fs.mkdir(path.join(stage,'resources'));
    const assets=[];
    for(const file of new Set(files)){
      const [asset]=await (isImage(file)?importImages(stage,[file],inspectImage):importMedia(stage,[file]));
      if(!isImage(file)&&!mime[extension(file)].startsWith(asset.kind+'/'))throw Error(`「${asset.name}」的内容与文件类型不符`);
      if(asset.kind==='audio')await inspectAudio(stage,asset);
      assets.push(asset);
    }
    for(const name of new Set(assets.map(a=>a.resource))){
      await fs.rename(await safePath(stage,'resources',name),await safePath(root,'resources',name));
    }
    return assets;
  }finally{await fs.rm(stage,{recursive:true,force:true});}
}
module.exports={filtersFor,importCanvasFiles};
