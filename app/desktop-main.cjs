const { app, BrowserWindow, ipcMain, dialog, safeStorage, protocol, nativeTheme, nativeImage, clipboard, Menu, autoUpdater, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { ProjectStore, safePath, resourcePattern, atomicWrite, hash } = require('./core/storage.cjs');
const { AnalysisService } = require('./core/analysis.cjs');
const { ConnectionStore } = require('./core/connection.cjs');
const { TaskQueue } = require('./core/tasks.cjs');
const { GenerationService, saveImage } = require('./core/generation.cjs');
const { importImages } = require('./core/import-images.cjs');
const { LocalAIService } = require('./core/local-ai.cjs');
const { RuntimeInstaller } = require('./core/runtime-install.cjs');
const { ImageTaskService } = require('./core/image-tasks.cjs');
const { createRasterRunner } = require('./core/raster-runner.cjs');
const { CloudTaskService } = require('./core/cloud-tasks.cjs');
const { SemanticService } = require('./core/semantic.cjs');
const { cloudRunner } = require('./core/cloud-runner.cjs');
const { readLegacyCanvas } = require('./core/legacy-canvas-source.cjs');
const { migrateCanvases } = require('./core/legacy-canvas.cjs');
const {WorkflowService}=require('./core/workflow-service.cjs');
const {saveMedia,mediaResponse}=require('./core/media.cjs');
const {filtersFor,importCanvasFiles}=require('./core/import-canvas-files.cjs');
const {pngName,exportDefaultPath,rememberExportDirectory}=require('./core/image-export.cjs');

app.setName('七巧·Tangram Studio');
if(process.platform==='win32')app.setAppUserModelId('app.tugou.studio');
app.setPath('userData', path.resolve(process.env.TUGOU_DATA_DIR || require('./core/desktop-platform.cjs').userDataDirectory(app.getPath('appData'))));
protocol.registerSchemesAsPrivileged([{ scheme: 'tugou-media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
let window, dirty = false, closing = false, confirmingClose = false, tasks, quitting = false;
let mcpRequested=process.argv.includes('--mcp-enable'),enableAutomation;
function startMain() {
  app.on('second-instance', (_event, argv, _workingDirectory, additionalData) => {
    if (closing || quitting || (window && window.isDestroyed())) {
      app.releaseSingleInstanceLock();
      app.exit(0);
      return;
    }
    if (additionalData?.retry) return;
    if(argv.includes('--mcp-enable')){mcpRequested=true;enableAutomation?.().catch(error=>dialog.showErrorBox('MCP 启用失败',error.message));}
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      if (process.platform === 'win32') { window.setAlwaysOnTop(true); window.setAlwaysOnTop(false); }
      window.focus();
      if(argv.includes('--reload')) window.webContents.send('tugou:reload-request');
    }
  });
  app.on('before-quit',()=>{quitting=true;});
  // Squirrel closes Mac windows before app.before-quit during an update.
  autoUpdater.on('before-quit-for-update',()=>{quitting=true;closing=true;app.releaseSingleInstanceLock();});
  app.on('activate',()=>{if(window&&!window.isDestroyed()){if(window.isMinimized())window.restore();window.show();window.focus();}});
  app.whenReady().then(boot).catch((error) => { dialog.showErrorBox('七巧启动失败', error.message); app.quit(); });
}
if (app.requestSingleInstanceLock()) {
  startMain();
} else {
  setTimeout(() => {
    if (app.requestSingleInstanceLock({ retry: true })) startMain();
    else app.quit();
  }, 350);
}

async function boot() {
  // Electron also forwards its user agent to local protocol handlers, whose headers require ASCII.
  app.userAgentFallback=app.userAgentFallback.replace(/[^\x20-\x7e]/g,'');
  const preferences=new (require('./core/preferences.cjs').Preferences)(app.getPath('userData'));await preferences.init();
  app.setAboutPanelOptions({applicationName:'七巧·Tangram Studio',iconPath:path.join(__dirname,'assets/brand/icon.png')});
  const root = path.join(app.getPath('userData'), 'workspace');
  const projects = new ProjectStore(root,require('./core/desktop-platform.cjs').defaultProjectParents({
    packaged:app.isPackaged,platform:process.platform,executable:process.execPath,source:__dirname,documents:app.getPath('documents'),
  }));
  projects.editorHasChanges=()=>dirty;
  const cutAppearance=()=>({
    theme:preferences.value.theme==='system'?(nativeTheme.shouldUseDarkColors?'dark':'light'):preferences.value.theme,
    language:require('./core/preference-values.cjs').languageFor(preferences.value,app.getLocale())
  });
  let cutAi = null;
  async function cutContext(projectId) {
    if (!projectId) throw Error('请先打开七巧项目');
    await projects.folders.ensureDefault(projectId);
    return projects.serialize(async () => {
      const state = await projects.folders.state(projectId);
      const directory = await projects.folders.writableRoot(state,projectId);
      const {record} = await projects.readSnapshot(projectId,'index');
      const files = require('./core/cut-project.cjs').cutProjectFiles(projects,projectId,directory);
      return {id:projectId,name:record.document.name,directory,files,projects,ai:cutAi,
        appearance:cutAppearance};
    });
  }
  const cut = new (require('./core/cut-studio.cjs').CutStudio)({
    bundleDir:app.isPackaged ? path.join(process.resourcesPath,'cut') : undefined,
    devDir:!app.isPackaged && process.env.TUGOU_CUT_DEV_DIR ? process.env.TUGOU_CUT_DEV_DIR : undefined,
    profile:app.getPath('userData'), channel:path.join(app.getPath('appData'),'TangramStudioChannels','cut'),
    onPrepare:message=>{if(window && !window.isDestroyed())window.webContents.send('tugou:cut-prepare',message);},
    viewer:require('./core/cut-window.cjs').cutViewer(),projectContext:cutContext,
  });
  const beautyRuntime = new (require('./core/beauty-runtime.cjs').BeautyRuntime)({
    workspaceRoot: root,
    userData: app.getPath('userData'),
    bundleDir: app.isPackaged ? path.join(process.resourcesPath, 'cut') : undefined,
  });
  const syncCutAppearance=()=>cut.viewer.syncAppearance(cutAppearance());
  nativeTheme.on('updated',syncCutAppearance);
  app.once('will-quit',()=>nativeTheme.removeListener('updated',syncCutAppearance));
  const studios = new (require('./core/studio-market.cjs').StudioMarket)({cut});
  const connections = new ConnectionStore(root, safeStorage);
  tasks = new TaskQueue(root);
  await projects.init();
  await tasks.init();
  const inspectImage = (bytes) => nativeImage.createFromBuffer(bytes).getSize();
  const generation = new GenerationService(projects, connections, tasks, inspectImage);
  const official=new (require('./core/official-cli.cjs').OfficialCli)(async({provider,mode='video',region,spec,count,prompt,notice,upload,signal})=>{
    const label=provider?.label||'HappyWan',kind=mode==='video'?'视频':'图片';
    const libtv=provider?.id==='libtv-cli';
    const detail=[[region&&(region==='global'?'国际站':'国内站'),spec.model,spec.seconds&&spec.seconds+' 秒',spec.resolution,
      spec.ratio==='adaptive'?'跟随首帧':spec.ratio,count+' 张参考图'].filter(Boolean).join(' · '),
      typeof notice==='string'?notice:'',
      !provider||!notice?`将向 ${label} 上传提示词和所选参考图。`:'',
      libtv?'将在个人空间新建独立工作区和画布。生成期间需保持应用运行，写回完成前无法取消。':'',
      upload?'将新建云画布并获取报价。取消积分确认后，云端草稿仍可能保留。':'',
      upload?'获取报价后再确认积分上限。':'生成 1 '+(mode==='video'?'条视频':'张图片')+'，提交后取消本地等待仍可能扣除积分。',
      prompt.slice(0,240)+(prompt.length>240?'…':'')].filter(Boolean).join('\n\n');
    const {response}=await dialog.showMessageBox(window,{type:'question',message:upload?'将素材上传到即梦并获取报价？':`使用 ${label} 积分生成${kind}？`,detail,
      buttons:['取消',upload?'上传并报价':'确认生成'],defaultId:0,cancelId:0,noLink:true,signal});
    return response===1;
  });
  const workflow=new WorkflowService(projects,connections,tasks,inspectImage,official);
  cutAi = require('./core/cut-ai.cjs').createCutAiService({projects,connections,tasks,workflow,inspectImage});
  const localAI = new LocalAIService(projects);
  const installer = new RuntimeInstaller(localAI,tasks);
  const exports = new Map();
  const psdJobs=new Map();
  const psdJob=async(id,action)=>{
    if(typeof id!=='string'||id.length>64||psdJobs.size)throw Error('请先完成或取消当前 PSD 处理');
    const control=new AbortController();psdJobs.set(id,control);
    try{return await action(control.signal);}finally{psdJobs.delete(id);}
  };
  const imageDestination=name=>{
    let fallback;
    try{fallback=app.getPath('pictures');}catch{fallback=app.getPath('home');}
    return exportDefaultPath(app.getPath('userData'),fallback,name);
  };
  await generation.recover();
  const cloud = new CloudTaskService(projects, connections, tasks, inspectImage, cloudRunner(root));
  await cloud.recover();
  const semantic = new SemanticService(projects,connections,tasks,cloud);
  await semantic.recover();
  const analysis = new AnalysisService(projects, connections, tasks);
  await analysis.recover();
  const rawEntry = path.join(process.env.TUGOU_DATA_DIR && process.env.TUGOU_BUILD_DIR ? path.resolve(process.env.TUGOU_BUILD_DIR) : path.join(__dirname, 'dist'), 'index.html');
  const entry = process.platform === 'win32' ? rawEntry.replace(/^[a-z](?=:)/, c => c.toUpperCase()) : rawEntry;
  const entryUrl = pathToFileURL(entry).href;
  const imageTools = new ImageTaskService(projects, tasks, inspectImage, createRasterRunner(path.dirname(entry)), localAI, cloud);
  protocol.handle('tugou-media', async (request) => {
    try {
      const url = new URL(request.url);
      const name = url.pathname.slice(1);
      if(url.hostname==='project-file')return await require('./core/disk-directory-desktop.cjs').projectFileResponse(projects,url,request);
      if(url.hostname==='beauty')return await beautyRuntime.response(url,request.method);
      if(url.hostname==='builtin-font'){
        const font=require('./core/builtin-fonts.cjs').builtinFonts.flatMap(require('./core/font-weights.cjs').fontFaces).find(f=>f.id===name);
        if(!font)return new Response(null,{status:404});
        const file=await require('./core/font-downloads.cjs').fontDownloads(root).file(font.id);
        if(!file)return new Response(null,{status:404});
        const bytes=await fs.readFile(file);
        if(bytes.length!==font.bytes||hash(bytes)!==font.sha256)throw Error('内置字体校验失败');
        return new Response(bytes,{headers:{'Access-Control-Allow-Origin':'*','Content-Type':font.file.endsWith('.otf')?'font/otf':font.file.endsWith('.ttc')?'font/collection':'font/ttf','Cache-Control':'private, max-age=31536000'}});
      }
      if (!['resource', 'original'].includes(url.hostname) || !resourcePattern.test(name)) return new Response(null, { status: 404 });
      const file = await safePath(root, 'resources', name);
      if(name.endsWith('.ttf')){
        if((await fs.stat(file)).size>32*1024*1024)return new Response(null,{status:413});
        const bytes=await fs.readFile(file);if(hash(bytes)!==name.split('.')[0])throw Error('字体校验失败');
        return new Response(bytes,{headers:{'Access-Control-Allow-Origin':'*','Content-Type':'font/ttf','Cache-Control':'private, max-age=31536000'}});
      }
      if(!/\.(png|jpe?g|webp|gif)$/.test(name))return mediaResponse(file,request.headers.get('range'),{method:request.method,signal:request.signal});
      const still=url.hostname==='resource'&&url.searchParams.get('still')==='1';
      const previewSize=Number(url.searchParams.get('preview'));
      const viewport=url.hostname==='resource'&&[96,192,384].includes(previewSize);
      if (url.hostname === 'original' || name.endsWith('.gif')&&!still) {
        const bytes = await fs.readFile(file);
        if (hash(bytes) !== name.split('.')[0]) throw new Error('素材校验失败');
        return new Response(bytes, { headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': `image/${name.endsWith('.gif') ? 'gif' : name.endsWith('.png') ? 'png' : name.endsWith('.webp') ? 'webp' : 'jpeg'}`, 'Cache-Control': 'private, max-age=31536000' } });
      }
      if(still||viewport){
        const side=viewport?previewSize:384;
        const thumbnail=await require('sharp')(file).autoOrient().resize(side,side,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
        return new Response(thumbnail,{headers:{'Access-Control-Allow-Origin':'*','Content-Type':'image/png','Cache-Control':'private, max-age=31536000'}});
      }
      const thumbnail = await nativeImage.createThumbnailFromPath(file, { width: 384, height: 384 });
      if(thumbnail.isEmpty())return new Response(null,{status:404});
      return new Response(thumbnail.toPNG(), { headers: { 'Access-Control-Allow-Origin':'*', 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=31536000' } });
    } catch { return new Response(null, { status: 404 }); }
  });
  window = new BrowserWindow({
    title: '七巧·Tangram Studio', ...require('./core/desktop-platform.cjs').initialWindowBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea), ...require('./core/desktop-platform.cjs').windowChrome(process.platform),
    backgroundColor: '#15171c', show: false, icon: path.join(__dirname, 'assets/brand/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const notifyTasks = () => { if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('tugou:tasks-changed'); };
  tasks.on('changed', notifyTasks);
  window.once('closed', () => tasks.off('changed', notifyTasks));
  window.webContents.once('destroyed',()=>{for(const control of psdJobs.values())control.abort();});
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  const allowFullscreen = (contents, permission, details) => !window.isDestroyed() && contents === window.webContents && permission === 'fullscreen' && details.isMainFrame && details.requestingUrl === entryUrl;
  window.webContents.session.setPermissionRequestHandler((contents, permission, callback, details) => callback(allowFullscreen(contents, permission, details)));
  window.webContents.session.setPermissionCheckHandler((contents, permission, _origin, details) => allowFullscreen(contents, permission, details));
  let activeOperations=0,settings;
  const handle = (name, action) => ipcMain.handle(`tugou:${name}`, async (event, ...args) => {
    if (window.isDestroyed() || event.sender.isDestroyed() || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== entryUrl) {
      return { ok: false, error: '请求来源无效' };
    }
    if(settings?.updates.state.status==='installing')return {ok:false,error:'UPDATE_INSTALLING'};
    activeOperations++;
    try { return { ok: true, value: await action(...args) }; }
    catch (error) { return { ok: false, error: error.message }; }
    finally { activeOperations--; }
  });
  handle('listStudios',async refresh => {
    try { return await studios.list(refresh === true); } catch (error) {
      if (error.retryAt) return {message:error.message,retryAt:error.retryAt};
      throw error;
    }
  });
  handle('studioAction',async (id,action,projectId,assetId,input)=>{
    if (id === 'cut' && ['open','append','browse','list','create','select','import'].includes(action)) {
      return await cut.change(id, action, {...await cutContext(projectId),assetId,input}) ?? null;
    }
    return studios.change(id,action);
  });
  let development;
  if(!app.isPackaged&&process.env.TUGOU_DEV_PREVIEW==='1'&&process.env.TUGOU_BUILD_DIR){
    const {DevPreview,buildPreview}=require('./core/dev-preview.cjs');
    development=new DevPreview({root:__dirname,output:path.dirname(entry),build:output=>buildPreview(__dirname,output),emit:state=>{
      if(!window.isDestroyed())window.webContents.send('tugou:dev-update',state);
      // A failed replacement cannot acknowledge restoration. Keep its checkpoint and
      // retry from it when a corrected build arrives, without reading from disk.
      if(development?.restoring&&state.status==='pending'){
        development.pending.css=false;
        setImmediate(()=>development.apply(state.version,development.snapshot).then(result=>{if(result.applied&&!window.isDestroyed())window.webContents.reload();}).catch(()=>{}));
      }
    }});
    development.start();window.once('closed',()=>development.close());
    const marker=path.join(app.getPath('userData'),'dev-preview-running.json');
    await fs.writeFile(marker,JSON.stringify({pid:process.pid,mode:'development'}));
    window.once('closed',()=>fs.unlink(marker).catch(()=>{}));
  }
  handle('devPreview',async(action,payload)=>{
    if(action==='restore')return {enabled:!!development,snapshot:development?.snapshot||null};
    if(action==='status')return development?.status()||{enabled:false};
    if(!development)throw Error('仅开发预览可用');
    if(action==='ready'){development.restoring=false;return true;}
    if(action==='apply'){
      if(activeOperations>1||tasks.list().some(t=>['running','queued'].includes(t.status))||!!subjectController||!!(automation&&(await automation).isBusy()))return {applied:false};
      const result=await development.apply(payload.version,payload.snapshot);
      if(result.applied&&!result.css){development.restoring=true;dirty=!!payload.snapshot.dirty;setImmediate(()=>window.webContents.reload());}
      return result;
    }
    throw Error('未知开发预览操作');
  });
  handle('list', () => projects.list());
  handle('deleteProject', (id, revision) => projects.remove(id, revision, tasks));
  const fonts=await require('./core/font-desktop.cjs').registerFonts({root,tasks,handle,dialog,window});
  handle('create', (name) => projects.create(name));
  handle('open', async(id) => {const record=await projects.readEditor(id);await settings?.remember(record);return record;});
  handle('readPage', (id,digest) => projects.readPage(id,digest));
  handle('save', async(id, document, revision, metadataOnly) => {
    // A failed recent-project update must not hide a successfully committed revision.
    await projects.projectPath(id);await settings?.remember({id});
    const saved=await projects.save(id,document,revision,{detached:true});
    if(metadataOnly!==true)return saved;
    const {document:snapshot,...metadata}=saved;
    return {...metadata,name:snapshot.name};
  });
  handle('import', async () => {
    const choice = await dialog.showOpenDialog(window, { title: '只读导入旧版工程', properties: ['openFile'], filters: [{ name: '七巧工程', extensions: ['json'] }] });
    return choice.canceled ? null : projects.importLegacy(choice.filePaths[0]);
  });
  handle('connection', () => connections.publicSettings());
  handle('listConnections', () => connections.list());
  handle('listSuppliers', () => connections.listSuppliers());
  handle('saveConnections', settings => connections.saveManager(settings));
  handle('saveConnection', (settings) => connections.save(settings));
  handle('testConnection', settings => connections.probe(settings));
  handle('fetchModels', settings => connections.probe(settings, true));
  handle('tasks', () => tasks.list());
  handle('generateWorkflow',(id,document,nodeId)=>workflow.start(id,document,nodeId));
  handle('retryWorkflow',id=>workflow.retry(id));
  const directoryImports=new Map();
  require('./core/disk-directory-desktop.cjs').registerDiskDirectory({projects,window,handle,dialog,imports:directoryImports,shell:require('electron').shell});
  const officeSpec = kind => {
    const {specs} = require('./core/office.cjs');
    if (!Object.hasOwn(specs,kind)) throw Error('未知文档类型');
    return specs[kind];
  };
  handle('importOffice',async kind => {
    const {label,ext} = officeSpec(kind);
    const pick = await dialog.showOpenDialog(window,{title:'导入'+label,properties:['openFile'],filters:[{name:label,extensions:[ext]}]});
    return pick.canceled ? null : require('./core/office-files.cjs').importOffice(kind,pick.filePaths[0]);
  });
  handle('exportOffice',async (kind,item) => {
    const {label,ext} = officeSpec(kind);
    require('./core/office.cjs').validateItem(kind,item);
    const name = item.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_');
    const pick = await dialog.showSaveDialog(window,{title:'导出'+label,defaultPath:name+'.'+ext,filters:[{name:label,extensions:[ext]}]});
    if (pick.canceled) return false;
    if (path.extname(pick.filePath).toLowerCase() !== '.'+ext) throw Error('请使用 .'+ext+' 扩展名');
    await atomicWrite(pick.filePath,await require('./core/office-files.cjs').exportOffice(kind,item));
    return true;
  });
  handle('cancelDirectoryImport',id=>{directoryImports.get(id)?.abort();});
  handle('importDirectoryFiles',async(id)=>{
    const {extensions,importDirectoryFiles}=require('./core/directory-import.cjs');
    const choice=await dialog.showOpenDialog(window,{title:'导入工程文件',properties:['openFile','multiSelections'],filters:[{name:'支持的工程文件',extensions}]});
    if(choice.canceled)return [];
    const controller=new AbortController();
    if(id)directoryImports.set(id,controller);
    let last=0;
    try {
      return await importDirectoryFiles(root,choice.filePaths,inspectImage,{signal:controller.signal,onProgress:p=>{
        const now=Date.now();
        if(id && !window.isDestroyed() && (!p.bytes || p.bytes===p.total || now-last>=180)){
          last=now;window.webContents.send('tugou:directory-import-progress',{...p,id});
        }
      }});
    } catch(error) {
      if(controller.signal.aborted)return [];
      throw error;
    } finally {directoryImports.delete(id);}

  });
  handle('importMedia',async kind=>{
    const filters=filtersFor(kind);
    const choice=await dialog.showOpenDialog(window,{title:'导入'+filters[0].name,properties:['openFile','multiSelections'],filters});
    return choice.canceled?[]:importCanvasFiles(root,choice.filePaths,inspectImage,kind);
  });
  handle('importMediaPaths',(files,kind)=>importCanvasFiles(root,files,inspectImage,kind));
  handle('storeMedia',async(bytes,name)=>saveMedia(root,Buffer.from(bytes),name));
  const modeling=require('./core/modeling-service.cjs');
  handle('matchCharacter',(recipe,reference,preview)=>require('./core/model-reference.cjs').matchCharacter(recipe,reference,preview,connections));
  handle('previewModel',async (recipe,steps)=>{
    const {bytes,parts,instances,triangles,warnings,handles}=await modeling.build(root,recipe,'glb',{bounds:true,steps});
    return {bytes:new Uint8Array(bytes),parts,instances,triangles,warnings,handles};
  });
  handle('saveModel',recipe=>modeling.save(root,recipe));
  handle('importMesh',async(scene=false)=>{
    const choice=await dialog.showOpenDialog(window,{title:scene?'按部件导入场景':'导入建模部件',properties:['openFile'],filters:[{name:'3D 网格',extensions:scene?['glb']:['obj','glb','stl']}]});
    return choice.canceled?null:(scene?modeling.importScene:modeling.importMesh)(root,choice.filePaths[0]);
  });
  handle('modelReport',async(recipe,part,measure)=>JSON.parse(await modeling.build(root,recipe,'check',{part,measure})));
  handle('modelDrawing',async(recipe,view)=>'data:image/png;base64,'+(await modeling.build(root,recipe,'png',{view})).toString('base64'));
  handle('modelSpec',async topic=>(await modeling.build(root,null,'spec',{topic})).toString());
  handle('remeshModel',(recipe,part,quadFaces)=>modeling.retopology(root,recipe,part,quadFaces));
  handle('exportModel',async(recipe,format,view,part,rig,quadFaces)=>{
    if(!require('./core/modeling.cjs').formats.includes(format))throw Error('模型导出格式无效');
    const name=require('./core/modeling.cjs').recipeOf(recipe).name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_');
    const pick=await dialog.showSaveDialog(window,{title:'导出 3D 模型',defaultPath:name+'.'+format,filters:[{name:format.toUpperCase(),extensions:[format]}]});
    if(pick.canceled)return false;
    if(path.extname(pick.filePath).toLowerCase()!=='.'+format)throw Error('文件扩展名与模型格式不一致');
    await atomicWrite(pick.filePath,await modeling.build(root,recipe,format,{view,part,rig,quadFaces}));
    return true;
  });
  handle('importModel',async()=>{
    const choice=await dialog.showOpenDialog(window,{title:'导入本地模型',properties:['openFile'],filters:[{name:'3D 模型',extensions:['obj','fbx']}]});if(choice.canceled)return null;
    return require('./core/import-model.cjs').importModel(root,choice.filePaths[0]);
  });
  handle('exportAsset',async(projectId,document,assetId)=>{
    await projects.read(projectId,{metadataOnly:true});require('./core/storage.cjs').validateDocument(document,true);
    const asset=document.assets.find(a=>a.id===assetId);if(!asset)throw Error('素材不存在');
    const image=!asset.kind||asset.kind==='image';
    const extension=asset.kind==='text'?(['md','csv','json','srt','vtt'].includes(asset.textExtension)?asset.textExtension:'txt'):(asset.resource||asset.dataUrl?.split('/api/studio/resource/')[1])?.split('.').at(-1)||asset.dataUrl?.match(/^data:image\/(png|jpe?g|webp|gif);/)?.[1];
    if(!extension||!(/^[a-z0-9]+$/i.test(extension)))throw Error('素材格式不可导出');
    const filename=pngName(asset.name||'素材').replace(image?/\.(png|jpe?g|webp|gif)$/i:new RegExp('\\.'+extension+'$','i'),'')+'.'+extension;
    const choice=await dialog.showSaveDialog(window,{title:image?'保存图片':'导出素材',defaultPath:await imageDestination(filename),filters:[{name:image?'原始图片':'素材',extensions:[extension]}]});
    if(choice.canceled||!choice.filePath)return false;
    const target=await safePath(path.dirname(choice.filePath),path.basename(choice.filePath));
    const resource=asset.resource || asset.dataUrl?.split('/api/studio/resource/')[1];
    if(resource && resourcePattern.test(resource)) {
      const source=await safePath(root,'resources',resource);
      await require('./core/stream-file.cjs').copyVerifiedFile(source,path.dirname(target),()=>target,{expectedHash:resource.split('.')[0]});
    } else {
      const bytes=asset.kind==='text'?Buffer.from(asset.text||''):await require('./core/generation.cjs').referenceBytes(root,asset);
      await atomicWrite(target,bytes);
    }
    if(image)await rememberExportDirectory(app.getPath('userData'),choice.filePath);return true;
  });
  handle('localToolsStatus', () => localAI.status());
  handle('inspectMetadata', async (projectId,document,assetId) => {
    await projects.read(projectId,{metadataOnly:true});
    require('./core/storage.cjs').validateDocument(document,true);
    const asset=document.assets.find(a=>a.id===assetId);
    if(!asset)throw Error('素材不存在');
    return localAI.cleanup.inspect(asset);
  });
  handle('subjectStatus',async size=>require('./core/subject-readiness.cjs').subjectReadiness(await localAI.status(),size,require('node:os').freemem()));
  let subjectController;
  handle('selectSubject', async reference => {
    if(subjectController)throw Error('主体识别正在进行');
    const controller=new AbortController();subjectController=controller;
    try {return await require('./core/subject-selection.cjs').selectSubject(localAI,reference,inspectImage,AbortSignal.any([controller.signal,AbortSignal.timeout(600000)]),stage=>{if(!controller.signal.aborted&&!window.isDestroyed())window.webContents.send('tugou:subject-progress',stage)});}
    finally {subjectController=null;}
  });
  handle('cancelSubject',()=>subjectController?.abort());
  app.on('before-quit',()=>subjectController?.abort());
  handle('installLocalTools', async options => {
    if (options?.destination === 'default') {
      const parent=path.join(app.getPath('userData'),'components');
      await fs.mkdir(parent,{recursive:true});
      return installer.start(parent,options);
    }
    const choice = await dialog.showOpenDialog(window, { title: '选择组件安装位置', properties: ['openDirectory','createDirectory'] });
    return choice.canceled ? null : installer.start(choice.filePaths[0],options);
  });
  handle('retryRuntimeInstall', id => installer.retry(id));
  handle('configureLocalTools', async (provider) => {
    const choice = await dialog.showOpenDialog(window, { title: '选择本地 AI 组件目录', properties: ['openDirectory'] });
    return choice.canceled ? null : localAI.configure(choice.filePaths[0], provider);
  });
  handle('startLocalTool', (id, document, sourceIds, settings) => imageTools.start(id, document, Array.isArray(sourceIds) ? sourceIds : [sourceIds], settings));
  handle('startCanvasTool', (id, document, nodeId) => imageTools.startNode(id, document, nodeId));
  handle('startRasterTool', (id, document, sourceIds, settings) => imageTools.start(id, document, sourceIds, settings));
  handle('retryImageTool', id => imageTools.retry(id));
  handle('startCloudTool', (id, document, sourceId, settings) => cloud.start(id, document, sourceId, settings));
  handle('startCloudBatch', (id, document, sourceIds, settings) => cloud.startBatch(id, document, sourceIds, settings));
  handle('cancelCloudBatch', (id) => cloud.cancelBatch(id));
  handle('cloudReview', id => cloud.review(id));
  handle('resumeCloudTool', (id, fit) => cloud.resume(id, fit));
  handle('keepCloudRaw', id => cloud.keepRaw(id));
  handle('retryCloudTool', id => cloud.retry(id));
  handle('analyzeCategories', (id,document,sourceId)=>semantic.analyze(id,document,sourceId));
  handle('readCategories', (id,taskId)=>semantic.read(id,taskId));
  handle('splitCategories', (id,document,sourceId,plan)=>semantic.generate(id,document,sourceId,plan));
  handle('analyze', (id, document, assetId, instruction) => analysis.start(id, document, assetId, instruction));
  handle('analyses', id => analysis.results(id));
  handle('saveAnalysisReview', (id, taskId, review) => analysis.saveReview(id, taskId, review));
  handle('importImage', async (single=false) => {
    const choice = await dialog.showOpenDialog(window, { title: '导入素材', properties: single===true ? ['openFile'] : ['openFile', 'multiSelections'], filters: [{ name: '图片', extensions: ['png','jpg','jpeg','webp','gif'] }] });
    if (choice.canceled) return [];
    return importImages(root,single===true ? choice.filePaths.slice(0,1) : choice.filePaths,inspectImage);
  });
  handle('importImagePaths', filenames => importImages(root,filenames,inspectImage));
  handle('storeRaster', async (bytes, name) => ({ id:randomUUID(),name:String(name||'合并图层'),...await saveImage(root,Buffer.from(bytes),inspectImage) }));
  let encodingGif=false;
  handle('encodeGif', async (frames,settings) => {
    if(encodingGif)throw Error('已有 GIF 正在编码，请稍后重试');
    if(!Array.isArray(frames)||frames.length<1||frames.length>240)throw Error('请选择 1–240 帧');
    require('./core/gif.cjs').limits(settings?.width,settings?.height,frames.length);
    encodingGif=true;
    try{
      const inputs=[];let total=0;
      for(const frame of frames){
        let bytes;
        if(typeof frame==='string'){
          if(!resourcePattern.test(frame)||!/\.(png|jpe?g|webp|gif)$/.test(frame))throw Error('帧素材无效');
          const file=await safePath(root,'resources',frame),stat=await fs.stat(file);
          if(stat.size>64*1024*1024)throw Error('单帧文件过大');
          bytes=await fs.readFile(file);if(hash(bytes)!==frame.split('.')[0])throw Error('帧素材校验失败');
        }else bytes=Buffer.from(frame);
        total+=bytes.length;if(total>128*1024*1024)throw Error('帧文件合计不能超过 128 MiB');inputs.push(bytes);
      }
      return await require('./core/gif.cjs').encodeGif(inputs,settings);
    }finally{encodingGif=false;}
  });
  handle('psdCancel',id=>{psdJobs.get(id)?.abort();return true;});
  handle('psdRead',(id,merged=false)=>psdJob(id,async signal=>{
    if(typeof merged!=='boolean')throw Error('PSD 导入模式无效');
    const choice=await dialog.showOpenDialog(window,{title:'导入 PSD 为新画板',properties:['openFile'],filters:[{name:'Photoshop 文档',extensions:['psd']}]});
    if(choice.canceled)return null;signal.throwIfAborted();
    return require('./core/psd-service.cjs').importPsd(root,choice.filePaths[0],merged,signal,inspectImage);
  }));
  handle('psdWrite',(id,token,input)=>psdJob(id,async signal=>{
    const choice=exports.get(token);if(choice?.format!=='psd')throw Error('PSD 保存位置已失效，请重新选择');
    const bytes=Buffer.from(await require('./core/psd-service.cjs').runPsd({action:'encode',input},signal));
    signal.throwIfAborted();
    await safePath(path.dirname(choice.target),path.basename(choice.target));
    signal.throwIfAborted();await atomicWrite(choice.target,bytes);
    exports.delete(token);await rememberExportDirectory(app.getPath('userData'),choice.target);
    return {name:path.basename(choice.target),bytes:bytes.length};
  }));
  handle('chooseExport', async (name, format='png') => {
    if(!['png','gif','psd','pptx','svg'].includes(format)||(['psd','pptx','svg'].includes(format)&&Array.isArray(name)))throw Error('导出格式无效');
    if(Array.isArray(name)){
      if(!name.length||name.length>500||name.some(n=>typeof n!=='string'||n.length>256))throw Error('请选择 1–500 个画板');
      const choice=await dialog.showOpenDialog(window,{title:'选择画板图片保存文件夹',defaultPath:await imageDestination(),properties:['openDirectory','createDirectory']});
      if(choice.canceled)return null;
      const targets=await require('./core/image-export.cjs').batchTargets(choice.filePaths[0],name,format);
      return {files:targets.map(target=>{const token=randomUUID();exports.set(token,{target,exclusive:true,format});return {token,name:path.basename(target)};})};
    }
    const choice=await dialog.showSaveDialog(window,{title:`保存 ${format.toUpperCase()}`,defaultPath:await imageDestination(pngName(name||'七巧').replace(/\.(png|gif|psd|pptx)$/i,'')+'.'+format),filters:[{name:format==='pptx'?'PowerPoint 演示文稿':format==='psd'?'Photoshop 文档':format==='svg'?'矢量路径':format==='gif'?'GIF 动图':'PNG 图片',extensions:[format]}]});
    if(choice.canceled||!choice.filePath)return null;
    const target=await safePath(path.dirname(choice.filePath),path.basename(choice.filePath));
    const token=randomUUID();exports.set(token,{target,format});return {token};
  });
  handle('cancelExport', token => exports.delete(token));
  handle('presentationExport',async(token,deck,assets)=>{
    const choice=exports.get(token);if(choice?.format!=='pptx')throw Error('PPT 保存位置已失效，请重新选择');
    exports.delete(token);
    const bytes=await require('./core/presentation-export.cjs').exportPresentation(deck,assets,root);
    await safePath(path.dirname(choice.target),path.basename(choice.target));await atomicWrite(choice.target,bytes);
    await rememberExportDirectory(app.getPath('userData'),choice.target);return {name:path.basename(choice.target),bytes:bytes.length};
  });
  handle('exportPathSvg',async(token,layers,id)=>{
    const choice=exports.get(token);if(choice?.format!=='svg')throw Error('SVG 保存位置已失效');
    require('./core/layers.cjs').validateLayers(layers);
    const bytes=Buffer.from(require('./core/path-svg.cjs').pathSvg(layers,id));
    await safePath(path.dirname(choice.target),path.basename(choice.target));await atomicWrite(choice.target,bytes);
    exports.delete(token);await rememberExportDirectory(app.getPath('userData'),choice.target);return {bytes:bytes.length};
  });
  handle('writeExport', async (token, bytes) => {
    const choice=exports.get(token);if(!choice)throw new Error('导出目标已失效，请重新选择');
    if(['psd','pptx','svg'].includes(choice.format))throw Error('请使用对应文档编码保存');
    const target=typeof choice==='string'?choice:choice.target;
    const buffer=Buffer.from(bytes);
    if(choice.format==='gif'){
      if(buffer.length>64*1024*1024)throw Error('GIF 文件不能超过 64 MiB');
      await require('./core/gif.cjs').inspectGif(buffer);
    }else if(buffer.length<24||buffer.length>512*1024*1024||!buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||buffer.readUInt32BE(16)*buffer.readUInt32BE(20)>100000000)throw new Error('导出内容不是有效尺寸的 PNG');
    await safePath(path.dirname(target),path.basename(target));
    if(choice.exclusive)await require('./core/image-export.cjs').writeExclusive(target,buffer);else await atomicWrite(target,buffer);
    await rememberExportDirectory(app.getPath('userData'),target);
    exports.delete(token);return {name:path.basename(target),bytes:buffer.length};
  });
  handle('generate', (id, document, nodeId) => generation.start(id, document, nodeId));
  handle('generateAngle', (id, document, nodeId, assetId, params) => generation.angle(id, document, nodeId, assetId, params));
  handle('results', (id) => generation.results(id));
  handle('assetDetails', (id, document, assetId, nodeId) => generation.assetDetails(id,document,assetId,nodeId));
  handle('migrateCanvases', async () => {
    if (dirty) throw new Error('请先保存当前工程，再迁移旧画布');
    return migrateCanvases(projects, await readLegacyCanvas(path.join(app.getPath('appData'), 'CanvasStudio')), inspectImage);
  });
  handle('editCommand',action=>{if(['undo','redo','cut','copy','paste','selectAll'].includes(action))window.webContents[action]();});
  handle('copyText', (text) => { if (typeof text !== 'string') throw new Error('复制内容无效'); clipboard.writeText(text); });
  handle('copyImage', (bytes) => {
    const buffer = bytes instanceof Uint8Array || Array.isArray(bytes) ? Buffer.from(bytes) : null;
    if (!buffer || !buffer.length || buffer.length > 64 * 1024 * 1024) throw new Error('图片数据无效');
    const image = nativeImage.createFromBuffer(buffer);
    if (image.isEmpty()) throw new Error('无法识别图片格式');
    clipboard.writeImage(image);
  });
  handle('cancelTask', (id) => tasks.cancel(id));
  handle('dirty', (value) => { dirty = value === true; });
  let closeSave=null;
  handle('closeReady',(id,error)=>{
    if(!closeSave||id!==closeSave.id)return;
    if(error)closeSave.reject(new Error(error));else closeSave.resolve();
  });
  const saveBeforeClose=()=>new Promise((resolve,reject)=>{
    const id=randomUUID(),timer=setTimeout(()=>reject(new Error('保存仍未完成，已取消关闭。请稍后重试。')),30000);
    closeSave={id,resolve,reject,timer};
    window.webContents.send('tugou:before-close',id);
  }).finally(()=>{clearTimeout(closeSave.timer);closeSave=null;});
  handle('window', (action) => {
    if (action === 'reload') { if(dirty) throw new Error('请先保存工程再刷新'); setImmediate(()=>window.webContents.reload()); }
    if (action === 'minimize') window.minimize();
    else if (action === 'maximize') window.isMaximized() ? window.unmaximize() : window.maximize();
    else if (action === 'close') window.close();
    return { maximized: window.isMaximized() };
  });
  window.on('close', async (event) => {
    if (closing || settings?.updates.state.status === 'installing') {
      closing = true;
      app.releaseSingleInstanceLock();
      return;
    }
    event.preventDefault();
    if (confirmingClose) return;
    confirmingClose = true;
    try{
      // Updates already require a saved, idle session; their IPC is intentionally disabled.
      if(settings?.updates.state.status!=='installing')await saveBeforeClose();
      if(dirty)throw new Error('仍有未保存修改，请返回编辑器重试保存');
      if(process.platform==='darwin'&&!quitting){window.hide();window.webContents.send('tugou:close-cancelled');confirmingClose=false;return;}
      if(tasks.list().some(t=>t.status==='running'&&t.stage==='libtvRunning')){
        const {response}=await dialog.showMessageBox(window,{type:'warning',message:'LibTV 正在生成并写回云画布',
          detail:'现在退出可能导致云端结果无法写回，已经提交的任务仍可能扣费。',buttons:['继续等待','仍然退出'],defaultId:0,cancelId:0,noLink:true});
        if(response!==1){confirmingClose=false;quitting=false;window.webContents.send('tugou:close-cancelled');return;}
      }
      await tasks.shutdown();
    }catch(error){
      confirmingClose=false;quitting=false;
      if(!window.isDestroyed())window.webContents.send('tugou:close-cancelled');
      dialog.showErrorBox('未能保存并关闭',error.message);return;
    }
    closing = true;
    window.close();
  });
  const refreshShortcuts=()=>{if(process.platform==='darwin')Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'七巧',submenu:[{role:'about'},{type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'unhide'},{type:'separator'},{role:'quit'}]},
    {label:'编辑',submenu:require('./core/mac-menu.cjs').editMenu(preferences.value.shortcuts,command=>window.webContents.send('tugou:command',command))},
    {label:'窗口',submenu:[{label:'关闭窗口',accelerator:'Cmd+W',click:()=>window.close()},{role:'minimize'},{role:'zoom'},{role:'front'}]}
  ]));};
  refreshShortcuts();
  window.once('ready-to-show', () => window.show());
  let automation;
  enableAutomation=()=>automation||=(async()=>{
    await require('./core/automation-startup.cjs').automationEnabled(app.getPath('userData'),true);
    return require('./core/automation-host.cjs').startAutomationHost({window,ipcMain,app,entryUrl,projects,studios,connections,tasks,workflow,generation,analysis,localAI,imageTools,cloud,semantic,root,fonts});
  })().catch(error=>{automation=null;throw error;});
  try{if(await require('./core/automation-startup.cjs').automationEnabled(app.getPath('userData'),mcpRequested))await enableAutomation();}
  catch(error){dialog.showErrorBox('MCP 启用失败',error.message);}
  settings=await require('./core/settings-desktop.cjs').registerSettings({app,window,handle,preferences,onPreferences:syncCutAppearance,projects,fonts,tasks,refreshShortcuts,official,
    isDirty:()=>dirty,isBusy:async()=>activeOperations>1||!!subjectController||!!(automation&&(await automation).isBusy()),
    enableMcp:enableAutomation,
    prepareMcpUpdate:async()=>{
      if(automation){await (await automation).prepareUpdate();automation=null;await require('node:timers/promises').setTimeout(1500);}
      await tasks.shutdown();
      closing=true;quitting=true;
      app.releaseSingleInstanceLock();
    },
    disableMcp:async()=>{if(automation){(await automation).close();automation=null;}await atomicWrite(path.join(app.getPath('userData'),'mcp-enabled.json'),JSON.stringify({enabled:false}));},
    mcpStatus:()=>({enabled:!!automation}),updater:require('electron-updater').autoUpdater});
  await window.loadFile(entry);
}
app.on('window-all-closed', () => { app.releaseSingleInstanceLock(); app.quit(); });
