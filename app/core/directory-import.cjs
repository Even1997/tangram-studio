const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {safePath} = require('./storage.cjs');
const {importImages} = require('./import-images.cjs');
const {importMedia} = require('./media.cjs');
const {importModel} = require('./import-model.cjs');
const extensions = ['png','jpg','jpeg','webp','gif','mp4','webm','weba','mp3','wav','ogg','m4a','flac','txt','md','csv','json','srt','vtt','obj','fbx','docx','xlsx'];
async function importDirectoryFiles(root, paths, inspectImage, {onProgress,signal}={}) {
  if (!Array.isArray(paths) || paths.length>32) throw Error('一次最多可导入 32 个文件');
  const assets=[];
  const selectedPaths=[...new Set(paths)];
  for (const [i,selected] of selectedPaths.entries()) {
    signal?.throwIfAborted();
    const name=path.basename(selected), ext=path.extname(name).slice(1).toLowerCase();
    if (!extensions.includes(ext)) throw Error('暂不支持此文件格式：'+name);
    const file=await safePath(path.dirname(selected),name);
    let asset;
    if (ext === 'docx' || ext === 'xlsx') {
      const kind = ext === 'docx' ? 'word' : 'excel';
      const item = await require('./office-files.cjs').importOffice(kind,file);
      signal?.throwIfAborted();
      assets.push({...item,kind,createdAt:new Date().toISOString()});
      continue;
    }
    if (['txt','md','csv','json','srt','vtt'].includes(ext)) {
      const stat=await fs.stat(file);
      if (!stat.isFile() || stat.size>4*1024*1024) throw Error('文本文件须在 4 MiB 以内');
      const data=await fs.readFile(file);
      if(data.length>4*1024*1024)throw Error('文本文件须在 4 MiB 以内');
      let text;
      try { text = new TextDecoder('utf-8',{fatal:true}).decode(data); }
      catch { throw Error(name+' 需要使用 UTF-8 编码'); }
      asset={id:randomUUID(),kind:'text',text,bytes:Buffer.byteLength(text),textExtension:ext};
    } else if (['obj','fbx'].includes(ext)) asset={...await importModel(root,file),id:randomUUID(),kind:'model'};
    else if (['png','jpg','jpeg','webp','gif'].includes(ext)) [asset]=await importImages(root,[file],inspectImage);
    else [asset]=await importMedia(root,[file],{signal,onProgress:(bytes,total)=>onProgress?.({name,index:i+1,count:selectedPaths.length,bytes,total})});
    signal?.throwIfAborted();
    assets.push({...asset,name,createdAt:new Date().toISOString()});
  }
  return assets;
}
module.exports={importDirectoryFiles,extensions};
