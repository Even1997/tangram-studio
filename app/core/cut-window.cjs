const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { safePath } = require('./storage.cjs');
const { boundedBytes } = require('./image-api.cjs');
const { windowChrome } = require('./desktop-platform.cjs');

const origin = 'https://cut.tangram.invalid';
const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; connect-src 'self' blob: data:; font-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'";

async function workspaceDirectory(project) {
  const dir = await safePath(project.directory, '剪辑');
  await fs.mkdir(dir, {recursive:true});
  if ((await fs.readdir(dir)).length) {
    const marker = await safePath(dir, '.freecut-workspace.json');
    const stat = await fs.stat(marker).catch(error => { if (error.code !== 'ENOENT') throw error; });
    const info = stat?.isFile() && stat.size <= 4096 && await fs.readFile(marker, 'utf8').then(JSON.parse).catch(() => null);
    if (!info?.schemaVersion) throw Error('项目的「剪辑」文件夹已有其他内容。请将该文件夹改名后再打开工作室。');
  }
  return dir;
}

// Chromium provides an actual disk-backed directory handle on a native drop.
// Only deliver the verified workspace to the host-owned same-origin startup page.
async function mountHandle(contents, file, key = 'active') {
  await contents.loadURL(origin + '/tangram-mount');
  await contents.executeJavaScript(`
    window.addEventListener('dragenter', e => e.preventDefault());
    window.addEventListener('dragover', e => e.preventDefault());
    window.mounted = new Promise((resolve, reject) => {
      let step = '接收文件夹';
      window.mountTimeout = setTimeout(() => reject(Error('打开剪辑项目超时（' + step + '，' + document.visibilityState + '，' + innerWidth + ' × ' + innerHeight + '）')), 15000);
      window.addEventListener('drop', async event => {
        event.preventDefault();
        try {
          window.mountReceived = true;
          step = '取得目录访问权';
          const handle = await event.dataTransfer.items[0].getAsFileSystemHandle();
          if (handle?.kind !== ${JSON.stringify(key === 'active' ? 'directory' : 'file')}) throw Error('无法访问项目文件');
          step = '打开项目存储';
          const req = indexedDB.open('tangram-project-mount', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('workspace');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            step = '保存目录访问权';
            const db = req.result;
            const tx = db.transaction('workspace','readwrite');
            tx.objectStore('workspace').put(handle, ${JSON.stringify(key)});
            tx.oncomplete = () => { db.close(); resolve(true); };
            tx.onabort = () => { db.close(); reject(tx.error); };
          };
        } catch (error) { reject(error); }
      }, {once:true});
    }).finally(() => clearTimeout(window.mountTimeout));
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))
  `);
  const driver = contents.debugger;
  driver.attach('1.3');
  try {
    // A newly created frameless window may not receive its first compositor hit test.
    // Retry delivery only until the page receives the drop, never during the access grant.
    for (let attempt = 0; attempt < 5; attempt++) {
      for (const type of ['dragEnter','dragOver','drop']) {
        await driver.sendCommand('Input.dispatchDragEvent', {type,x:64,y:64,data:{items:[],files:[file],dragOperationsMask:1}});
      }
      if (await contents.executeJavaScript('!!window.mountReceived')) break;
      await new Promise(resolve => setTimeout(resolve,50));
    }
    const failure = await contents.executeJavaScript("window.mounted.then(() => null, error => error?.message || String(error))");
    if (failure) throw Error(failure);
  } finally { if (driver.isAttached()) driver.detach(); }
}

function bindWindowControls(editor) {
  const contents = editor.webContents;
  const checkSender = event => {
    const frame = event.senderFrame;
    if (!frame || frame !== contents.mainFrame || new URL(frame.url).origin !== origin) throw Error('无效的剪辑窗口');
  };
  contents.ipc.handle('cut:window-action', (event, action) => {
    checkSender(event);
    if (action === 'minimize') editor.minimize();
    else if (action === 'maximize') editor.isMaximized() ? editor.unmaximize() : editor.maximize();
    else if (action === 'close') editor.close();
    else throw Error('无效的窗口操作');
  });
  contents.ipc.handle('cut:window-maximized', event => {
    checkSender(event);
    return editor.isMaximized();
  });
  const reportSize = () => contents.send('cut:maximized', editor.isMaximized());
  editor.on('maximize', reportSize);
  editor.on('unmaximize', reportSize);

  let saving = false, saved = false;
  editor.on('close', async event => {
    if (saved || contents.isDestroyed() || contents.isCrashed()) return;
    event.preventDefault();
    if (saving) return;
    saving = true;
    let timer;
    try {
      const ready = await Promise.race([
        contents.executeJavaScript('window.tangramPrepareClose ? window.tangramPrepareClose() : true'),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error('保存超时，请稍后重试。')), 30000); }),
      ]);
      if (ready === true && !editor.isDestroyed()) {
        saved = true;
        editor.close();
      }
    } catch (error) {
      if (!editor.isDestroyed()) await require('electron').dialog.showMessageBox(editor, {
        type:'warning', message:'未能完成关闭前保存', detail:error.message, buttons:['返回剪辑'],
      });
    } finally { clearTimeout(timer); saving = false; saved = false; }
  });
}

function cutViewer() {
  let window, currentId;
  return {
    minimumVersion: '0.1.4',
    isOpen: () => !!window && !window.isDestroyed(),
    syncAppearance(value) {
      if(!window || window.isDestroyed())return;
      window.setBackgroundColor(value.theme==='light'?'#f2f4f7':'#0c0d10');
      window.webContents.send('cut:appearance',value);
    },
    async open(directory, project, activate = true, timeline = true, startPath, onProgress) {
      const {BrowserWindow, session, net} = require('electron');
      if (window && !window.isDestroyed()) {
        if (currentId !== project.id) throw Error('请先保存并关闭另一个项目的剪辑窗口');
        onProgress?.({ message: '正在切换到剪辑窗口…', percent: 80 });
        if (activate) {
          if (window.isMinimized()) window.restore();
          window.show(); window.focus();
        }
        return;
      }
      const entry = await fs.readFile(await safePath(directory, 'index.html'), 'utf8');
      const customChrome = /<meta\s+name=["']tangram-window-chrome["']\s+content=["']1["']\s*\/?>/i.test(entry);
      const workspace = await workspaceDirectory(project);
      const ses = session.fromPartition('persist:tangram-cut-' + project.id);
      const allowed = url => { try { return new URL(url).origin === origin; } catch { return false; } };
      let broker, granting, grants = Promise.resolve();
      const mountContents = () => {
        if (!broker) broker = new BrowserWindow({show:false,width:240,height:160,
          webPreferences:{session:ses,backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false}});
        return broker.webContents;
      };
      const grant = async id => {
        const file = await project.files.resolve(id);
        if (editor.isDestroyed()) throw Error('剪辑窗口已关闭');
        const key = 'media:' + id;
        granting = file;
        try { await mountHandle(mountContents(),file,key); return {key}; }
        finally { granting = null; }
      };
      const restricted = (event, details, callback) => {
        event.preventDefault();
        callback(granting && details.webContents === broker?.webContents && allowed(details.origin) &&
          !details.isDirectory && !path.relative(granting, details.path) ? 'allow' : 'deny');
      };
      ses.on('file-system-access-restricted', restricted);
      ses.protocol.handle('https', async request => {
        try {
          if (!allowed(request.url)) return new Response(null,{status:403});
          const url = new URL(request.url);
          if (url.pathname.startsWith('/tangram/')) {
            if (!project.files) throw Error('请重新打开当前七巧项目');
            if (url.pathname === '/tangram/media' && request.method === 'GET') return Response.json(await project.files.catalog());
            const sender = request.headers.get('origin') || request.referrer || request.headers.get('referer');
            if (request.method !== 'POST' || !allowed(sender)) return new Response(null,{status:403});
            if (url.pathname === '/tangram/import-file' && request.headers.get('content-type')?.startsWith('application/octet-stream')) {
              if (!project.ai) throw Error('当前宿主未启用素材归档服务');
              const name = decodeURIComponent(request.headers.get('x-tangram-filename') || '');
              const folder = decodeURIComponent(request.headers.get('x-tangram-folder') || '素材');
              return Response.json(await project.ai.importExternalFile(project, { name, folder, stream: request.body }));
            }
            if (!request.headers.get('content-type')?.startsWith('application/json')) return new Response(null,{status:403});
            const input = JSON.parse((await boundedBytes(request, 64 * 1024 * 1024)).toString('utf8'));
            if (url.pathname === '/tangram/handle') {
              const next = grants.then(() => grant(input.id));
              grants = next.catch(() => {});
              return Response.json(await next);
            }
            if (url.pathname === '/tangram/export') return Response.json(await project.files.publish(input.timelineId,input.fileName));
            if (url.pathname === '/tangram/import-file') {
              if (!project.ai) throw Error('当前宿主未启用素材归档服务');
              return Response.json(await project.ai.importExternalFile(project, input));
            }
            if (url.pathname === '/tangram/export-subtitle') {
              if (!project.ai) throw Error('当前宿主未启用字幕导出服务');
              return Response.json(await project.ai.exportSubtitle(project, input));
            }
            if (url.pathname === '/tangram/transcribe') {
              if (!project.ai) throw Error('当前宿主未启用剪辑 AI 服务');
              return Response.json(await project.ai.transcribe(project, input));
            }
            if (url.pathname === '/tangram/speech') {
              if (!project.ai) throw Error('当前宿主未启用剪辑配音服务');
              return Response.json(await project.ai.generateSpeech(project, input));
            }
            if (url.pathname === '/tangram/capture-frame') {
              if (!project.ai) throw Error('当前宿主未启用剪辑抽帧服务');
              return Response.json(await project.ai.captureFrame(project, input));
            }
            if (url.pathname === '/tangram/generate-video') {
              if (!project.ai) throw Error('当前宿主未启用剪辑视频生成服务');
              return Response.json(await project.ai.generateVideo(project, input));
            }
            if (url.pathname === '/tangram/video-status') {
              if (!project.ai) throw Error('当前宿主未启用剪辑视频生成服务');
              return Response.json(await project.ai.videoStatus(project, input));
            }
            return new Response(null,{status:404});
          }
          if (!['HEAD','GET'].includes(request.method)) return new Response(null,{status:405});
          if (url.pathname === '/tangram-mount') return new Response('<!doctype html><meta charset="utf-8"><style>body{margin:0;height:100vh;display:grid;place-items:center;background:#17191c;color:#ccd2da;font:14px system-ui}</style><body>正在打开项目剪辑…</body>',{headers:{'Content-Type':'text/html','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'",'Cache-Control':'no-store'}});
          if (url.pathname === '/tangram-project.json') return Response.json({id:project.id,name:project.name,autoMount:true,...project.appearance()},{headers:{'Cache-Control':'no-store'}});
          const relative = decodeURIComponent(url.pathname).slice(1);
          const route = relative==='tangram-start' || /^(?:projects|editor|docs)(?:\/|$)/.test(relative) || !relative;
          const file = await safePath(directory, route ? 'index.html' : relative);
          if (!(await fs.stat(file)).isFile()) return new Response(null,{status:404});
          const response = await net.fetch(pathToFileURL(file).href);
          const headers = new Headers(response.headers);
          headers.set('Cross-Origin-Opener-Policy','same-origin');
          headers.set('Cross-Origin-Embedder-Policy','require-corp');
          headers.set('Content-Security-Policy',policy);
          headers.set('Cache-Control','no-store');
          if(route && request.method==='GET'){
            headers.delete('Content-Length');
            const light=project.appearance().theme==='light';
            const html=entry.replace('<html ', '<html style="background:'+(light?'#f2f4f7':'#0c0d10')+'" ');
            return new Response(html,{headers});
          }
          return new Response(request.method === 'HEAD' ? null : response.body, {headers});
        } catch (error) {
          if (new URL(request.url).pathname.startsWith('/tangram/')) return Response.json({error:error.message},{status:400});
          return new Response(null,{status:404});
        }
      });
      ses.webRequest.onBeforeRequest((details, callback) => {
        const url = details.url;
        callback({cancel: !(allowed(url) || url.startsWith('blob:' + origin + '/') || url.startsWith('data:'))});
      });
      const permits = (contents, permission) => !!contents && (contents === window?.webContents || contents === broker?.webContents) &&
        allowed(contents.getURL()) && ['fileSystem','fullscreen','clipboard-sanitized-write','pointerLock','keyboardLock'].includes(permission);
      // Chromium checks existing file handles with a null WebContents.
      ses.setPermissionCheckHandler((contents, permission, requestingOrigin) =>
        permission === 'fileSystem' && !contents
          ? !!window && !window.isDestroyed() && allowed(requestingOrigin)
          : permits(contents, permission));
      ses.setPermissionRequestHandler((contents, permission, done) => done(permits(contents,permission)));
      window = new BrowserWindow({show:false,title:project.name+' · 剪辑工作室 · 七巧',width:1320,height:840,minWidth:860,minHeight:540,
        ...(customChrome ? windowChrome(process.platform) : {}),
        autoHideMenuBar:true, backgroundColor:project.appearance().theme==='light'?'#f2f4f7':'#0c0d10',webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,
          ...(customChrome ? {preload:path.join(__dirname,'cut-window-preload.cjs')} : {})}});
      currentId = project.id;
      const editor = window;
      if (customChrome) {
        if (process.platform !== 'darwin') editor.removeMenu();
        bindWindowControls(editor);
      }
      editor.webContents.setWindowOpenHandler(() => ({action:'deny'}));
      editor.webContents.on('will-navigate',(event,url) => { if (!allowed(url)) event.preventDefault(); });
      editor.on('page-title-updated',event => event.preventDefault());
      editor.once('closed',() => {
        if (broker && !broker.isDestroyed()) broker.destroy();
        ses.removeListener('file-system-access-restricted',restricted);
        ses.protocol.unhandle('https'); window = null; currentId = null;
      });
      try {
        onProgress?.({ message: '正在挂载项目目录…', percent: 62 });
        await mountHandle(mountContents(), workspace);
        onProgress?.({ message: '正在加载剪辑环境…', percent: 74 });
        const targetPath = startPath || (timeline ? '/tangram-start?openCut=1' : '/tangram-start');
        if (startPath !== '/tangram-start') {
          editor.webContents.once('dom-ready', () => { if (!editor.isDestroyed()) editor.show(); });
        }
        await editor.loadURL(origin + targetPath);
        if (startPath !== '/tangram-start') editor.show();
      }
      catch (error) { if (!editor.isDestroyed()) editor.destroy(); throw error; }
    },
    async manageTimeline(action,input,projectId,onProgress) {
      const editor=window;
      if(!editor || editor.isDestroyed() || projectId!==currentId)throw Error('当前剪辑窗口与项目不一致');
      const js=(script,gesture=false)=>editor.webContents.executeJavaScript(script,gesture);
      let id=input?.timelineId;
      if(action==='open' && editor.webContents.getURL()===origin+'/editor/'+id){
        onProgress?.({ message: '已打开时间线', percent: 100 });
        return {timelineId:id};
      }
      onProgress?.({ message: '正在初始化剪辑环境…', percent: 80 });
      const limit=Date.now()+45000;
      while(!await js("typeof window.tangramManageTimeline==='function' && (!location.pathname.startsWith('/editor/') || typeof window.tangramPrepareClose==='function')")){
        if(Date.now()>=limit)throw Error('剪辑器尚未就绪，请重试');
        await new Promise(resolve=>setTimeout(resolve,30));
      }
      if(!await js("window.tangramPrepareClose ? window.tangramPrepareClose() : true"))throw Error('当前时间线尚未保存');
      if(action!=='open'){
        const preparing=editor.webContents.getURL()===origin+'/tangram-start';
        if(preparing && action==='import')editor.show();
        onProgress?.({
          message: action==='create' ? '正在创建时间线…' : action==='duplicate' ? '正在克隆时间线…' : '正在准备时间线…',
          percent: 88,
        });
        try { id=await js('window.tangramManageTimeline('+JSON.stringify(action)+','+JSON.stringify(input || {})+')',true); }
        catch(error){if(preparing)editor.close();throw error;}
        if(!id){if(editor.webContents.getURL()===origin+'/tangram-start')editor.close();return null;}
      }
      if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(id))throw Error('无效的时间线 ID');
      onProgress?.({ message: '正在打开时间线…', percent: 94 });
      editor.webContents.once('dom-ready', () => { if (!editor.isDestroyed()) editor.show(); });
      await editor.loadURL(origin+'/editor/'+id);
      editor.show();
      onProgress?.({ message: '已打开剪辑窗口', percent: 100 });
      return {timelineId:id};
    },
    async append(id, projectId) {
      await this.invoke('tangramAppendMedia',[id],projectId);
      return true;
    },
    command(name,input,projectId) { return this.invoke('tangramCutCommand',[name,input],projectId); },
    async invoke(hook, args, projectId) {
      const editor = window;
      if (!editor || editor.isDestroyed() || projectId !== currentId) throw Error('当前剪辑窗口与项目不一致');
      const current = new URL(editor.webContents.getURL());
      if (/^\/projects\/?$/.test(current.pathname) && !current.searchParams.has('openCut')) {
        await editor.loadURL(origin + '/tangram-start?openCut=1');
      } else if (current.pathname.startsWith('/projects/')) {
        throw Error('请先完成剪辑项目设置，再将画布视频加入时间线');
      }
      const limit = Date.now() + 45000;
      while (!editor.isDestroyed() && Date.now() < limit) {
        const fn = 'window['+JSON.stringify(hook)+']';
        const ready = await editor.webContents.executeJavaScript("location.pathname.startsWith('/editor/') && typeof "+fn+" === 'function'");
        if (ready) {
          const reply = await editor.webContents.executeJavaScript('(async()=>{try{return {value:await '+fn+
            '(...'+JSON.stringify(args)+')}}catch(error){return {error:error?.message || String(error)}}})()');
          if (reply.error) throw Error(reply.error);
          return reply.value;
        }
        await new Promise(resolve => setTimeout(resolve,150));
      }
      throw Error('时间线尚未就绪，请打开时间线后重试');
    },
  };
}
module.exports = {cutViewer,workspaceDirectory};
