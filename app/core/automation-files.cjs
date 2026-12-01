const path=require('node:path');
const {safePath}=require('./storage.cjs');
const filesDirectory=profile=>path.resolve(process.env.TUGOU_MCP_FILES||path.join(profile,'automation'));
function filePath(root,name){
  if(typeof name!=='string'||!name||path.isAbsolute(name)||name.split(/[\\/]/).some(v=>v==='..'||v.includes(':')))
    throw Object.assign(Error('请使用 MCP 文件目录内的相对路径'),{code:'PATH_DENIED'});
  return safePath(root,name);
}
const isTransfer=(method,command)=>method==='run_command'&&['directory.importFile','directory.exportFile','asset.import','asset.export'].includes(command);
const transferTimeout=60*60*1000;
module.exports={filesDirectory,filePath,isTransfer,transferTimeout};
