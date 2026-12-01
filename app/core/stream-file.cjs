const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');

// Stage beside the destination so publishing a verified copy is one atomic rename.
async function copyVerifiedFile(source, directory, destination, {inspect, expectedHash, onProgress, signal} = {}) {
  await fs.mkdir(directory, {recursive:true});
  const temporary = path.join(directory, '.tugou-copy-'+randomUUID()+'.tmp');
  const input = await fs.open(source,'r');
  let output, ownsTemporary=false;
  try {
    const before = await input.stat();
    if (!before.isFile()) throw Error('请选择普通文件');
    const buffer = Buffer.allocUnsafe(1024*1024), hash=createHash('sha256');
    let bytes=0, format;
    do {
      signal?.throwIfAborted();
      const read=await input.read(buffer,0,buffer.length,null);
      const chunk=buffer.subarray(0,read.bytesRead);
      if (!output) {
        format=inspect?.(chunk);
        output=await fs.open(temporary,'wx');
        ownsTemporary=true;
        onProgress?.(0,before.size);
      }
      if (!chunk.length) break;
      hash.update(chunk);
      await output.writeFile(chunk);
      bytes+=chunk.length;
      onProgress?.(bytes,before.size);
    } while (bytes<=before.size);
    const after=await input.stat();
    if (bytes!==before.size || before.size!==after.size || before.mtimeMs!==after.mtimeMs || before.ctimeMs!==after.ctimeMs)
      throw Error('源文件在读取时发生变化，请重新选择');
    const digest=hash.digest('hex');
    if(expectedHash && expectedHash!==digest)throw Error('素材校验失败，请重新导入原文件');
    await output.close();
    output=null;
    const target=await destination(digest,format);
    signal?.throwIfAborted();
    await fs.rename(temporary,target);
    ownsTemporary=false;
    return {digest,format,bytes};
  } catch(error) {
    if(error.code==='ENOSPC')throw Error('目标磁盘空间不足，请腾出空间后重试',{cause:error});
    throw error;
  } finally {
    try { await output?.close(); }
    finally { try {await input.close();} finally {if(ownsTemporary)await fs.rm(temporary,{force:true});} }
  }
}
module.exports={copyVerifiedFile};
