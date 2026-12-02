const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {app, BrowserWindow} = require('electron');

async function until(read, message) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Error(message);
}

const testRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'tangram-cut-market-'));
process.env.TUGOU_DATA_DIR = path.join(testRoot, 'profile');
if(process.env.CUT_QA_THEME){
  fs.mkdirSync(process.env.TUGOU_DATA_DIR,{recursive:true});
  fs.writeFileSync(path.join(process.env.TUGOU_DATA_DIR,'preferences.json'),JSON.stringify({
    ...require('../core/preference-values.cjs').defaults,theme:process.env.CUT_QA_THEME
  }));
}
const appData = path.join(testRoot,'appData');
fs.mkdirSync(appData);
app.setPath('appData',appData);
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
require('../core/desktop-platform.cjs').defaultProjectParents = () => [testRoot];

const cutNavigations=[];
app.on('web-contents-created',(_,contents)=>contents.on('did-start-navigation',(_event,details)=>{
  const url=typeof details==='string'?details:details.url;
  if(url?.startsWith('https://cut.tangram.invalid/'))cutNavigations.push(new URL(url).pathname);
}));
app.once('browser-window-created', (_, window) => {
  window.webContents.once('did-finish-load', async () => {
    const run = async script => {try{return await window.webContents.executeJavaScript(script);}catch(error){throw Error(script.slice(0,240)+' / '+error.message);}};
    async function editorReady() {
      const editor = await until(() => BrowserWindow.getAllWindows().find(w => w !== window && w.webContents.getURL().startsWith('https://cut.tangram.invalid/editor/')), '剪辑窗口未打开');
      await until(() => editor.webContents.executeJavaScript("location.pathname.startsWith('/editor/') && typeof window.tangramCutCommand==='function' && !!document.querySelector('[role=toolbar]')"), '未自动进入可编辑时间线');
      return editor;
    }
    const rows = () => run("Array.from(document.querySelectorAll('[data-timeline-id]'),el=>({id:el.dataset.timelineId,text:el.textContent}))");
    async function clickButton(label) {
      await until(()=>run(`(()=>{const b=[...document.querySelectorAll('button,[role=menuitem]')].find(el=>el.textContent.trim()===${JSON.stringify(label)} && !el.disabled);if(b)b.click();return !!b})()`),'未找到 '+label);
    }
    async function create(name,resolution,orientation,fps,expectedSize) {
      await clickButton('新建时间线');
      await until(()=>run("!!document.querySelector('.cut-directory-form input[name=name]')"),'新建表单缺失');
      const field=key=>`document.querySelector('.cut-directory-form').elements[${JSON.stringify(key)}]`;
      assert.equal(await run("document.querySelector('.cut-size-readout').textContent"),'1920 × 1080 px');
      assert.deepEqual(await run(`Array.from(${field('orientation')},r=>r.value)`),['横屏','竖屏']);
      for(const [key,value] of Object.entries({orientation,resolution,fps})){
        await run(`Array.from(${field(key)}).find(r=>r.value===${JSON.stringify(String(value))}).click()`);
      }
      if(resolution==='自定义'){
        const input=(key,value)=>run(`(()=>{const el=${field(key)};Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(String(value))});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await input('width',8193);
        assert.equal(await run(`${field('width')}.validity.rangeOverflow`),true);
        await input('height',15);
        assert.equal(await run(`${field('height')}.validity.rangeUnderflow`),true);
        await input('width',expectedSize[0]);await input('height',expectedSize[1]);
      }else{
        assert.equal(await run("document.querySelector('.cut-size-readout').textContent"),expectedSize.join(' × ')+' px');
      }
      if(process.env.CUT_QA_HOME_IMAGE){
        if(window.isMinimized())window.restore();
        window.show();window.focus();
        await run("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
        const rect=await run("document.querySelector('[role=dialog]').getBoundingClientRect().toJSON()");
        const clip={x:Math.floor(rect.x),y:Math.floor(rect.y),width:Math.ceil(rect.width),height:Math.ceil(rect.height)};
        fs.writeFileSync(path.join(path.dirname(process.env.CUT_QA_HOME_IMAGE),resolution+'.png'),(await window.webContents.capturePage(clip)).toPNG());
      }
      await run(`${field('name')}.value=${JSON.stringify(name)};document.querySelector('.cut-directory-form').requestSubmit()`);
      const row=await until(async()=>(await rows()).find(r=>r.text.includes(name)),'目录没有显示 '+name);
      assert.ok(row.text.includes(expectedSize.join(' × ')));
      const win=await editorReady();
      await until(()=>win.webContents.getURL().endsWith('/'+row.id),'未打开 '+name);
      return win;
    }
    async function select(id) {
      await run(`document.querySelector('[data-timeline-id="${id}"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
      const win=await editorReady();
      await until(()=>win.webContents.getURL().endsWith('/'+id),'双击后时间线不匹配');
      return win;
    }
    async function close(editor) {
      const closed = once(editor, 'closed');
      editor.close();
      await closed;
    }
    try {
      await run("sessionStorage.setItem('tugou-reload-view', JSON.stringify({workspace:'home'}))");
      const loaded = once(window.webContents, 'did-finish-load');
      window.webContents.reload();
      await loaded;
      const homeCut=()=>until(()=>run(`(()=>{const b=document.querySelector('[data-module="cut"]');if(!b||b.disabled)return false;b.click();return true})()`),'首页剪辑入口不可用');
      await until(()=>run("document.querySelector('[data-module=cut] strong')?.textContent==='剪辑'"),'缺少内置剪辑入口');
      assert.equal(await run("document.querySelector('.home-workspace').textContent.includes('安装并打开')"),false);
      assert.equal(await run("document.querySelector('.home-workspace').textContent.includes('管理工作室')"),false);
      assert.ok(!fs.existsSync(path.join(process.env.TUGOU_DATA_DIR,'studio-components','cut','builtin')));
      assert.ok(await run("document.querySelector('[data-module=cut]').getBoundingClientRect().bottom < innerHeight"));
      if(process.env.CUT_QA_HOME_IMAGE)fs.writeFileSync(process.env.CUT_QA_HOME_IMAGE,(await window.webContents.capturePage()).toPNG());
      const bounds=window.getBounds();
      window.setSize(960,720);
      await until(()=>run("innerWidth<=960&&document.querySelector('.home-workspace').scrollWidth<=document.querySelector('.home-workspace').clientWidth+1"),'窄窗口的首页溢出');
      assert.ok(await run("document.querySelector('[data-module=cut]').getBoundingClientRect().bottom<innerHeight"));
      window.setBounds(bounds);
      await homeCut();
      await until(()=>run("!!document.querySelector('.cut-directory-empty')"),'首页没有进入剪辑目录');
      assert.equal(BrowserWindow.getAllWindows().length,1);
      await run("document.querySelector('[role=treeitem]').click()");
      await run("document.querySelector('[title=查看当前项目的剪辑目录]').click()");
      await until(()=>run("!!document.querySelector('.cut-directory-empty')"),'顶栏没有进入剪辑目录');
      let editor=await create('剪辑项目','4K','横屏',30,[3840,2160]);
      assert.equal(await editor.webContents.executeJavaScript('crossOriginIsolated'),true);
      const choose = "document.querySelector('[data-tangram-choose-media]')";
      await until(()=>editor.webContents.executeJavaScript(choose+"?.textContent==='导入视频'"),'空项目没有直接导入入口');
      assert.ok(await editor.webContents.executeJavaScript("!document.body.textContent.includes('时间线上还没有内容')"));
      await editor.webContents.executeJavaScript("window.showOpenFilePicker=async()=>{window.cutPickerCalled=true;throw new DOMException('cancel','AbortError')};"+choose+".click()");
      await until(()=>editor.webContents.executeJavaScript("window.cutPickerCalled===true"),'导入按钮未打开文件选择器');
      const [project] = await run('window.tugou.list()');
      assert.equal(project.name, '剪辑项目');
      const firstUrl = editor.webContents.getURL();
      const record = await run(`window.tugou.open(${JSON.stringify(project.id)})`);
      const timelines = path.join(record.diskFolder, '剪辑', 'projects');
      const firstId = firstUrl.split('/').pop();
      const projectFile = path.join(timelines, firstId, 'project.json');
      const saved = JSON.parse(fs.readFileSync(projectFile,'utf8'));
      assert.equal(saved.name, project.name);
      await assert.rejects(run("window.tugou.studioAction('cut','uninstall')"));
      await close(editor);
      editor = await select(firstId);
      assert.equal(editor.webContents.getURL(), firstUrl);
      assert.deepEqual(fs.readdirSync(timelines), [firstId]);
      assert.equal((await run('window.tugou.list()')).length, 1);
      await close(editor);
      const clipName='目录镜头.mp4';
      require('node:child_process').execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=size=160x90:rate=24','-t','1','-c:v','libx264',path.join(record.diskFolder,clipName)]);
      editor=await select(firstId);
      await until(()=>editor.webContents.executeJavaScript(choose+"?.textContent==='选择项目素材'"),'已有项目素材时仍提示导入');
      await editor.webContents.executeJavaScript(choose+'.click()');
      await until(()=>editor.webContents.executeJavaScript("document.activeElement?.placeholder?.includes('搜索素材') && document.activeElement.getBoundingClientRect().width>0"),'未定位到项目素材面板');
      await close(editor);
      editor=await create('竖屏版','2K','竖屏',25,[1440,2560]);
      const vertical=(await rows()).find(row=>row.text.includes('竖屏版'));
      assert.match(vertical.text,/1440 × 2560.*25 fps/);
      assert.equal((await rows()).length,2);
      if(process.env.CUT_QA_HOME_IMAGE)fs.writeFileSync(path.join(path.dirname(process.env.CUT_QA_HOME_IMAGE),'剪辑目录.png'),(await window.webContents.capturePage()).toPNG());
      await select(firstId);
      await run("document.querySelector('[role=treeitem]').click()");
      await until(()=>run(`(()=>{const row=document.querySelector('[data-entry-id="disk:目录镜头.mp4"]');if(row)row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:390,clientY:240}));return !!row})()`),'目录中没有视频');
      await clickButton('加入剪辑');
      await until(()=>run("!!document.querySelector('select[name=timeline]')"),'未提供目标选择');
      await run(`(()=>{const field=document.querySelector('select[name=timeline]');field.value=${JSON.stringify(vertical.id)};field.form.requestSubmit()})()`);
      await until(()=>editor.webContents.getURL().endsWith('/'+vertical.id),'视频加入错误的时间线');
      await until(()=>editor.webContents.executeJavaScript("window.tangramCutCommand?.('cut.timeline.get',{}).then(t=>t.clips.some(c=>c.type==='video')).catch(()=>false)").catch(()=>false),'视频没有进入竖屏版');
      await until(()=>run("!document.querySelector('.cut-directory-form')"),'追加未完成');
      await run("[...document.querySelectorAll('[role=treeitem]')].find(el=>el.textContent.trim().startsWith('剪辑')).click()");
      await select(firstId);
      await until(()=>editor.webContents.executeJavaScript("window.tangramCutCommand?.('cut.timeline.get',{}).then(t=>t.clips.length===0).catch(()=>false)").catch(()=>false),'第一条时间线内容被改动');
      const zip=new (require('jszip'))();
      const manifest={version:'1.0',media:[],checksum:''};
      manifest.checksum=require('node:crypto').createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
      zip.file('manifest.json',JSON.stringify(manifest));
      zip.file('project.json',JSON.stringify({name:'导入样片',duration:0,metadata:{width:1280,height:720,fps:24}}));
      const data=await zip.generateAsync({type:'base64'});
      await editor.webContents.executeJavaScript(`window.showOpenFilePicker=async()=>[{getFile:async()=>new File([Uint8Array.from(atob(${JSON.stringify(data)}),c=>c.charCodeAt(0))],'样片.freecut.zip',{type:'application/zip'})}];true`);
      await clickButton('导入剪辑工程');
      const imported=await until(async()=>(await rows()).find(row=>row.text.includes('导入样片')),'导入的时间线未显示');
      assert.match(imported.text,/1280 × 720.*24 fps/);
      await until(()=>editor.webContents.getURL().endsWith('/'+imported.id),'导入后未打开对应时间线');
      await close(editor);
      const second = await run("window.tugou.create('另一项目')");
      const openSecond = () => run(`window.tugou.studioAction('cut','open',${JSON.stringify(second.id)})`);
      const colliding = path.join(second.diskFolder, '剪辑');
      fs.mkdirSync(colliding);
      fs.writeFileSync(path.join(colliding,'个人文件.txt'), '保留');
      await assert.rejects(openSecond(), /已有其他内容/);
      fs.renameSync(colliding, path.join(second.diskFolder,'原文件夹'));
      await run(`sessionStorage.setItem('tugou-reload-view', JSON.stringify({workspace:'home',id:${JSON.stringify(project.id)}}))`);
      const homeLoaded=once(window.webContents,'did-finish-load');
      window.webContents.reload();await homeLoaded;
      await until(()=>run(`(()=>{const s=document.querySelector('#home-project-picker');if(!s?.querySelector('option[value="${second.id}"]'))return false;s.value=${JSON.stringify(second.id)};s.dispatchEvent(new Event('change',{bubbles:true}));return true})()`),'无法在首页选择第二个项目');
      await until(()=>run(`document.querySelector('.studio-project-tab')?.textContent.includes('另一项目')`),'项目切换未生效');
      await homeCut();
      editor = await create('另一条时间线','自定义','横屏',24,[2048,858]);
      assert.notEqual(editor.webContents.getURL(), firstUrl);
      assert.ok(fs.existsSync(path.join(colliding, 'projects', editor.webContents.getURL().split('/').pop(), 'project.json')));
      fs.mkdirSync(path.join(second.diskFolder,'拍摄','空目录'),{recursive:true});
      await editor.webContents.executeJavaScript("window.dispatchEvent(new Event('focus'))");
      const editorJS = script=>editor.webContents.executeJavaScript(script);
      await until(()=>editorJS(`(()=>{const b=document.querySelector('[aria-label="进入文件夹 拍摄"]');if(b)b.click();return !!b})()`),'剪辑中没有真实项目目录');
      await until(()=>editorJS(`!!document.querySelector('[aria-label="进入文件夹 拍摄/空目录"]')`),'缺少嵌套空目录');
      if(process.env.CUT_QA_HOME_IMAGE)fs.writeFileSync(path.join(path.dirname(process.env.CUT_QA_HOME_IMAGE),'剪辑项目目录.png'),(await editor.webContents.capturePage()).toPNG());
      const listing=await run(`window.tugou.projectFolder('list',${JSON.stringify(second.id)})`);
      assert.ok(listing.entries.some(e=>e.cutWorkspace&&e.relative==='剪辑'));
      assert.ok(!listing.entries.some(e=>e.relative?.startsWith('剪辑/projects/')));
      await close(editor);
      await assert.rejects(run("window.tugou.studioAction('cut','uninstall')"));
      assert.ok(fs.existsSync(projectFile));
      assert.equal(fs.readFileSync(path.join(second.diskFolder,'原文件夹','个人文件.txt'),'utf8'), '保留');
      const otherTimeline=(await rows())[0].id;
      const active=await select(otherTimeline);
      const inspect=script=>active.webContents.executeJavaScript(script);
      const start=await inspect("performance.timeOrigin");
      const url=active.webContents.getURL();
      const snapshot=await inspect("window.tangramCutCommand('cut.timeline.get',{})");
      for(const [language,locale,player,theme] of [
        ['en','en','Player','light'],['zh-TW','zh-TW','播放器','dark'],
        ['ja','ja','プレーヤー','light'],['ko','ko','플레이어','dark'],['zh-CN','zh','播放器','light']
      ]){
        await run(`window.tugou.settings('save',${JSON.stringify({followSystemLanguage:false,language,theme})})`);
        await until(()=>inspect(`document.documentElement.lang===${JSON.stringify(locale)} && document.documentElement.dataset.theme===${JSON.stringify(theme)} && document.body.innerText.includes(${JSON.stringify(player)})`),'主题或界面文字未同步 '+language);
        if(locale==='en')assert.ok(await inspect("Array.from(document.querySelectorAll('[role=tab]')).some(el=>el.innerText.trim()==='Edit')"));
        const bg=await inspect("getComputedStyle(document.documentElement).getPropertyValue('--panel-bg').trim()");
        assert.equal(bg,theme==='light'?'#fff':'#17181d');
        assert.equal(await inspect('performance.timeOrigin'),start);
        assert.equal(active.webContents.getURL(),url);
        if(process.env.CUT_QA_CAPTURE && ['en','zh-TW'].includes(locale)){
          active.show();active.focus();
          await inspect("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
          fs.writeFileSync(path.join(process.env.CUT_QA_CAPTURE,theme+'-'+locale+'.png'),(await active.webContents.capturePage()).toPNG());
        }
      }
      const nativeTheme=require('electron').nativeTheme;
      await run("window.tugou.settings('save',{theme:'system',followSystemLanguage:true})");
      const osLanguage=require('../core/preference-values.cjs').languageFor({followSystemLanguage:true},app.getLocale());
      await until(()=>inspect("document.documentElement.lang==="+JSON.stringify(osLanguage==='zh-CN'?'zh':osLanguage)),'语言未跟随系统');
      for(const theme of ['dark','light']){
        nativeTheme.themeSource=theme;
        await until(()=>inspect("document.documentElement.dataset.theme==="+JSON.stringify(theme)),'系统主题变更未同步');
      }
      nativeTheme.themeSource='system';
      assert.deepEqual(await inspect("window.tangramCutCommand('cut.timeline.get',{})"),snapshot);
      assert.ok(cutNavigations.includes('/tangram-start') && cutNavigations.some(route=>route.startsWith('/editor/')));
      assert.ok(!cutNavigations.some(route=>/^\/projects(?:\/|$)/.test(route)),cutNavigations.join(', '));
      await close(active);
      console.log('首页原生目录、创建横竖时间线、指定双击、多目标右键追加、工程包导入、切换项目、同名目录保护、真实媒体目录、语言跟随均通过');
      app.exit(0);
    } catch (error) { console.error(error); console.error(await run('document.body.innerText').catch(()=>'')); app.exit(1); }
  });
});
require('../desktop-main.cjs');
