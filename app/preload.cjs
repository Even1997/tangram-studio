const { contextBridge, ipcRenderer, webUtils } = require('electron');
const invoke = async (name, ...args) => {
  const response = await ipcRenderer.invoke(`tugou:${name}`, ...args);
  if (!response.ok) throw new Error(response.error);
  return response.value;
};
const onBeforeClose=(prepare,resume)=>{
  const request=async(_event,id)=>{
    let error='';
    try{await prepare();}catch(failure){error=failure.message||'自动保存失败';}
    invoke('closeReady',id,error).catch(()=>resume());
  };
  const cancelled=()=>resume();
  ipcRenderer.on('tugou:before-close',request);ipcRenderer.on('tugou:close-cancelled',cancelled);
  return()=>{ipcRenderer.removeListener('tugou:before-close',request);ipcRenderer.removeListener('tugou:close-cancelled',cancelled);};
};
contextBridge.exposeInMainWorld('tugou', {onDirectoryImportProgress:callback=>{const listener=(_event,data)=>callback(data);ipcRenderer.on('tugou:directory-import-progress',listener);return()=>ipcRenderer.removeListener('tugou:directory-import-progress',listener);},onTasksChanged:callback=>{const handler=()=>callback();ipcRenderer.on('tugou:tasks-changed',handler);return()=>ipcRenderer.removeListener('tugou:tasks-changed',handler);},onAutomation:callback=>{const handler=async(_event,request)=>{try{ipcRenderer.send('tugou:automation-reply',request.id,await callback(request));}catch{ipcRenderer.send('tugou:automation-reply',request.id,{ok:false,error:{code:'UI_ERROR',message:'界面命令失败'}});}};ipcRenderer.on('tugou:automation',handler);return()=>ipcRenderer.removeListener('tugou:automation',handler);},platform:process.platform,onSubjectProgress:callback=>{const handler=(_event,stage)=>callback(stage);ipcRenderer.on('tugou:subject-progress',handler);return()=>ipcRenderer.removeListener('tugou:subject-progress',handler);},importDroppedMedia:files=>invoke('importMediaPaths',files.map(file=>webUtils.getPathForFile(file))),importDroppedImages:files=>invoke('importImagePaths',files.map(file=>webUtils.getPathForFile(file))),onCommand:callback=>{const handler=(_event,command)=>callback(command);ipcRenderer.on('tugou:command',handler);return()=>ipcRenderer.removeListener('tugou:command',handler);},onReload: callback => {const handler=()=>callback();ipcRenderer.on('tugou:reload-request',handler);return()=>ipcRenderer.removeListener('tugou:reload-request',handler);}, ...Object.fromEntries(
  ['encodeGif', 'inspectMetadata', 'subjectStatus', 'selectSubject', 'cancelSubject', 'startCloudBatch', 'cancelCloudBatch', 'assetDetails', 'installLocalTools', 'retryRuntimeInstall', 'analyzeCategories', 'readCategories', 'splitCategories', 'retryCloudTool', 'startCloudTool', 'cloudReview', 'resumeCloudTool', 'keepCloudRaw', 'startRasterTool', 'retryImageTool', 'localToolsStatus', 'configureLocalTools', 'startLocalTool', 'analyze', 'analyses', 'saveAnalysisReview', 'editCommand', 'list', 'create', 'open', 'save', 'import', 'connection', 'saveConnection', 'testConnection', 'fetchModels', 'listConnections', 'listSuppliers', 'saveConnections', 'tasks', 'cancelTask', 'generate', 'results', 'migrateCanvases', 'importImage', 'storeRaster', 'chooseExport', 'exportPathSvg', 'cancelExport', 'writeExport', 'copyText', 'copyImage', 'dirty', 'window']
    .concat('importOffice','exportOffice','cancelDirectoryImport','importDirectoryFiles','listStudios','studioAction','readPage','presentationExport','psdRead','psdWrite','psdCancel','startCanvasTool','deleteProject','devPreview','settings','update','fontCommand','fontImport','fontExport','fontConfigure','generateAngle','generateWorkflow','retryWorkflow','importMedia','storeMedia','exportAsset','importModel').map((name) => [name, (...args) => invoke(name, ...args)]),
),onBeforeClose,onFontDownload:callback=>{const listener=(_event,state)=>callback(state);ipcRenderer.on('tugou:font-download',listener);return()=>ipcRenderer.removeListener('tugou:font-download',listener);},onDevUpdate:callback=>{const listener=(_event,state)=>callback(state);ipcRenderer.on('tugou:dev-update',listener);return()=>ipcRenderer.removeListener('tugou:dev-update',listener);},onUpdate:callback=>{const listener=(_event,state)=>callback(state);ipcRenderer.on('tugou:update-state',listener);return()=>ipcRenderer.removeListener('tugou:update-state',listener);}});


