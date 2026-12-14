// Run with Electron and TUGOU_BUILD_DIR pointing at the desktop renderer.
const {app,dialog,shell}=require('electron'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {ProjectStore,atomicWrite}=require('../core/storage.cjs'),{Preferences}=require('../core/preferences.cjs');
const {createOffice}=require('../core/office.cjs'),{importOffice,exportOffice}=require('../core/office-files.cjs');
const {fileManagerLabel}=require('../core/file-manager.cjs');
const execFile=require('node:util').promisify(require('node:child_process').execFile);
const simulateMac=process.argv.includes('--mac-ui')&&process.platform!=='darwin';
const uiPlatform=simulateMac?'darwin':process.platform;
const seedMode=process.argv[2]==='--seed',startEmpty=process.env.TUGOU_FOLDER_QA_EMPTY==='1';
const qa=seedMode?process.argv[3]:fs.mkdtempSync(path.join(process.env.TUGOU_FOLDER_QA_PARENT||fs.realpathSync(os.tmpdir()),'project-folder-'));
const profile=path.join(qa,'profile'),root=path.join(qa,'设计资料');
process.env.TUGOU_DATA_DIR=profile;
const wordText=text=>({type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]});
async function seed(){
  const store=new ProjectStore(path.join(profile,'workspace'));await store.init();
  if(!startEmpty){
    const rec=await store.create('文件夹验收'),word={...createOffice('word','现场手记'),body:wordText('第一稿')};
    const deck=require('../core/presentations.cjs').create('预览验收'),book=createOffice('excel','报价工作表');
    const png=fs.readFileSync(path.join(__dirname,'../assets/brand/logo.png'));
    const resource=require('../core/storage.cjs').hash(png)+'.png';
    fs.writeFileSync(path.join(profile,'workspace/resources',resource),png);
    const cover={id:'qa-cover',kind:'image',name:'封面素材',resource,generation:{taskId:'qa-job',nodeId:'qa-node'}};
    deck.slides[0].elements.push(require('../core/presentations.cjs').element('image',{assetId:cover.id}));
    book.sheets[0].cells.A1={v:'含税金额'};
    await store.save(rec.id,{...rec.document,assets:[cover],wordDocuments:[word],presentations:[deck],workbooks:[book]},rec.revision);
    await atomicWrite(path.join(profile,'last-project.json'),JSON.stringify({id:rec.id}));
  }
  const prefs=new Preferences(profile);await prefs.init();await prefs.save({startupWorkspace:'directory',restoreProject:true,theme:'light',autoCheck:false});
  fs.mkdirSync(path.join(root,'现场 照片'),{recursive:true});fs.writeFileSync(path.join(root,'拍摄清单.txt'),'收音、机位');
}
async function wait(check,message,timeout=8500){
  const until=Date.now()+timeout;
  while(Date.now()<until){if(await check())return;await new Promise(resolve=>setTimeout(resolve,60));}
  throw Error(message);
}
async function verifyFileManager(directory,selected=''){
  if(process.platform==='win32'){
    const command=`
      $shell=New-Object -ComObject Shell.Application
      $end=[DateTime]::UtcNow.AddSeconds(8)
      do {
        foreach($w in $shell.Windows()){
          try{
            if($w.Document.Folder.Self.Path -ne $env:TUGOU_QA_FOLDER){continue}
            if(!$env:TUGOU_QA_ITEM -or @($w.Document.SelectedItems() | ForEach-Object {$_.Path}) -contains $env:TUGOU_QA_ITEM){exit 0}
          }catch{}
        }
        Start-Sleep -Milliseconds 150
      }while([DateTime]::UtcNow -lt $end)
      exit 1`;
    await execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],
      {windowsHide:true,env:{...process.env,TUGOU_QA_FOLDER:directory,TUGOU_QA_ITEM:selected}});
  }else if(process.platform==='darwin'){
    const script=`on run argv
      set expectedFolder to (POSIX file (item 1 of argv)) as alias
      set expectedItem to item 2 of argv
      tell application "Finder"
        repeat 55 times
          repeat with w in Finder windows
            try
              if (target of w as alias) = expectedFolder then
                if expectedItem = "" then return
                repeat with s in selection
                  if (POSIX path of (s as alias)) = expectedItem then return
                end repeat
              end if
            end try
          end repeat
          delay 0.15
        end repeat
      end tell
      error "Finder did not show the expected location"
    end run`;
    await execFile('/usr/bin/osascript',['-e',script,directory,selected]);
  }
}
function start(){
  require('../core/desktop-platform.cjs').defaultProjectParents=()=>[qa];
  execFileSync(process.execPath,[__filename,'--seed',qa],{windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
  if(simulateMac){
    // Only the renderer receives macOS UI conventions. Native Finder verification runs on a Mac.
    const electron=require('electron'),Module=require('node:module'),load=Module._load;
    const preload=path.join(qa,'mac-ui-preload.cjs');
    const data=fs.readFileSync(path.resolve('preload.cjs'),'utf8').replace('platform:process.platform',"platform:'darwin'");
    const translate='const value=response.value; if(value) for(const key of ["diskFolder","root"]){if(typeof value[key]==="string") value[key]=value[key].split(String.fromCharCode(92)).join("/").replace(/^([a-z]):/i,"/Volumes/$1");} return value;';
    fs.writeFileSync(preload,data.replace('return response.value;',translate),'utf8');
    class MacUiWindow extends electron.BrowserWindow{
      constructor(options){super({...options,webPreferences:{...options.webPreferences,preload}});}
    }
    const api=new Proxy(electron,{get:(target,key)=>key==='BrowserWindow'?MacUiWindow:target[key]});
    Module._load=function(name,...args){return name==='electron'?api:load.call(this,name,...args);};
  }
  let picked=root,native=false,pickerCalls=0;
  const calls=[],openPath=shell.openPath.bind(shell),showItem=shell.showItemInFolder.bind(shell);
  shell.openPath=async file=>{calls.push(['open',file]);return native?openPath(file):'';};
  shell.showItemInFolder=file=>{calls.push(['show',file]);if(native)showItem(file);};
  dialog.showOpenDialog=async()=>{pickerCalls++;return {canceled:!picked,filePaths:picked?[picked]:[]};};
  app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
    const wc=win.webContents,js=s=>wc.executeJavaScript(s,true),errors=[];
    wc.on('render-process-gone',(_,d)=>errors.push(d.reason));
    wc.on('console-message',e=>{if(e.level==='error')errors.push(e.message);});
    const button=label=>"Array.from(document.querySelectorAll('button')).find(b=>(b.getAttribute('aria-label')||b.textContent.trim())==="+JSON.stringify(label)+")";
    const row=name=>"Array.from(document.querySelectorAll('.directory-browser [data-entry-id]')).find(e=>e.dataset.entryId==="+JSON.stringify('disk:'+name)+")";
    const rootRow="document.querySelector('.directory-tree [role=treeitem]')";
    const click=async expr=>{await wait(()=>js('Boolean(('+expr+') && !('+expr+').disabled)'),'未找到可用按钮 '+expr);await js('('+expr+').click()');};
    const context=async(expr,label)=>{
      await js('('+expr+').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:180,clientY:170}))');
      await click("Array.from(document.querySelectorAll('[role=menuitem]')).find(e=>e.textContent.trim()==="+JSON.stringify(label)+")");
    };
    async function expectSystem(action,kind,target,verify=false){
      const count=calls.length;native=verify&&!simulateMac&&process.env.TUGOU_FOLDER_QA_NATIVE==='1';
      try{
        await action();await wait(()=>calls.length>count,'系统文件管理器未收到操作');
        assert.deepEqual(calls[count],[kind,target]);
        if(native){
          await verifyFileManager(kind==='open'?target:path.dirname(target),kind==='show'?target:'');
          console.log('PASS native file manager',kind,path.basename(target));
          win.show();win.focus();
        }
      }finally{native=false;}
    }
    try{
      win.setSize(1180,760);win.showInactive();
      if(startEmpty){
        await click("document.querySelector('.studio-tab-pin.is-home')");
        await click("Array.from(document.querySelectorAll('.home-heading button')).find(e=>e.textContent.trim()==='打开文件夹…')");
        await wait(()=>js('Boolean('+row('拍摄清单.txt')+')'),'无工程时没有打开真实目录');
        assert.ok(!fs.existsSync(path.join(root,'.tugou-project')));
        const list=await js('window.tugou.list()');assert.deepEqual(list.map(p=>p.name),['设计资料']);
        assert.deepEqual(errors,[]);console.log('PASS first-launch folder picker opens an existing folder without changing its contents');
        app.exit(0);return;
      }
      await wait(()=>js('Boolean('+row('Word')+')'),'旧工程未自动创建磁盘目录');
      assert.equal(pickerCalls,0);
      assert.ok(await js("!document.querySelector('.directory-tree-pane button[title=打开文件夹]') && !document.querySelector('.directory-tree-pane').textContent.includes('打开文件夹')"));
      assert.ok(fs.existsSync(path.join(qa,'七巧项目','文件夹验收','Word','现场手记.docx')));
      picked=null;await click(button('切换项目'));await click(button('打开文件夹…'));await wait(()=>pickerCalls===1,'打开文件夹没有请求选择器');
      await wait(()=>js('Boolean('+row('Word')+')'),'取消后工程没有恢复');
      picked=root;await context("document.querySelector('.directory-tree [role=treeitem]')",'重新关联工程文件夹…');
      await wait(()=>js('Boolean('+row('Word')+')'),'已有 Word 没有出现在真实文件夹');
      await wait(()=>fs.existsSync(path.join(root,'Word','现场手记.docx')),'重新关联后未写入所选文件夹');
      await wait(()=>js('Boolean('+row('拍摄清单.txt')+')'),'重新关联后目录没有切换');
      assert.ok(!fs.existsSync(path.join(root,'封面素材.png')));
      const exportPath=path.join(root,'正式封面.png');
      const exportCover=()=>js("(async()=>{const r=await window.tugou.open((await window.tugou.list())[0].id);return window.tugou.exportAsset(r.id,r.document,'qa-cover')})()");
      dialog.showSaveDialog=async()=>({canceled:true});
      assert.equal(await exportCover(),false);assert.ok(!fs.existsSync(exportPath));
      dialog.showSaveDialog=async()=>({canceled:false,filePath:exportPath});
      assert.equal(await exportCover(),true);
      assert.deepEqual(fs.readFileSync(exportPath),fs.readFileSync(path.join(__dirname,'../assets/brand/logo.png')));
      const picture=row('正式封面.png');
      await wait(()=>js('Boolean('+picture+')'),'导出的图片没有出现在目录');
      await context(picture,'加入素材库');
      await wait(()=>js("document.querySelector('.studio-toast')?.textContent.includes('已加入素材库')"),'目录入库没有反馈');
      await context(picture,'在素材库中查看');
      await wait(()=>js("!!document.querySelector('.material-details-dialog')"),'未显示所选图片详情');
      await click("document.querySelector('.material-details-dialog [aria-label=收藏素材], .material-details-dialog .material-details-actions button[aria-pressed=false]')");
      await click("document.querySelector('.material-details-dialog .ant-modal-close')");
      await click("Array.from(document.querySelectorAll('.library-filters button')).find(e=>e.textContent.trim()==='收藏')");
      await wait(()=>js("document.querySelectorAll('.asset-card').length===1 && document.querySelector('.asset-caption strong')?.textContent==='正式封面.png'"),'收藏标签没有显示所选图片');
      const materialList=()=>js("(async()=>{const r=await window.tugou.open((await window.tugou.list())[0].id);return r.document.assets.map(a=>({name:a.name,favorite:a.favorite}))})()");
      await wait(async()=>{const items=(await materialList()).filter(a=>a.name==='正式封面.png');return items.length===1&&items[0].favorite;},'重开后收藏丢失或文件重复入库');
      await click("Array.from(document.querySelectorAll('.library-filters button')).find(e=>e.textContent.trim()==='生成结果')");
      await wait(()=>js("document.querySelectorAll('.asset-card').length===1 && document.querySelector('.asset-caption strong')?.textContent==='封面素材'"),'生成结果标签没有按来源筛选');
      await click("Array.from(document.querySelectorAll('.library-filters button')).find(e=>e.textContent.trim()==='收藏')");
      await click("document.querySelector('.asset-card .asset-favorite[aria-pressed=true]')");
      await wait(()=>js("!document.querySelector('.asset-card') && document.body.textContent.includes('暂无收藏')"),'取消收藏后没有显示空状态');
      await wait(async()=>(await materialList()).some(a=>a.name==='正式封面.png'&&!a.favorite),'取消收藏后未保留素材或未保存',15000);
      await click("document.querySelector('.studio-project-tab')");
      assert.equal(await js('window.tugou.platform'),uiPlatform);
      const folderLabel=fileManagerLabel(uiPlatform,true),fileLabel=fileManagerLabel(uiPlatform,false);
      const subPath=path.join(root,'现场 照片');
      const subRow="Array.from(document.querySelectorAll('.directory-tree-label')).find(e=>e.textContent==='现场 照片').closest('[role=treeitem]')";
      assert.equal(await js("document.querySelector('.studio-project-caret').textContent.trim()"),'切换项目');
      assert.equal(await js("!!document.querySelector('.directory-toolbar :is(.directory-breadcrumbs,.directory-system-location,[aria-label=刷新磁盘目录])')"),false);
      const directoryAction=async label=>{
        await click(button('当前目录更多操作'));
        await click("Array.from(document.querySelectorAll('[role=menuitem]')).find(e=>e.textContent.trim()==="+JSON.stringify(label)+")");
      };
      assert.equal(await js("document.querySelector('.directory-tree').textContent.includes('现场手记.docx')"),false);
      await click(button('新建文件'));
      const menuItem=label=>"Array.from(document.querySelectorAll('[role=menuitem]')).find(e=>e.textContent.trim()==="+JSON.stringify(label)+")";
      for(const type of ['画布','图层','PPT','Word','Excel','文本'])assert.ok(await js('Boolean('+menuItem('新建'+type)+')'));
      await click(menuItem('新建画布'));
      await js("(()=>{const input=document.querySelector('[aria-label=文件名称]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'右键验收');input.dispatchEvent(new Event('input',{bubbles:true}));})()");
      await click(button('创建'));
      await wait(()=>js('Boolean('+row('画布/右键验收.tangram-canvas')+')'),'创建画布后未显示所属目录');
      assert.ok(fs.existsSync(path.join(root,'画布','右键验收.tangram-canvas')));
      await context("document.querySelector('.directory-tree-row.is-selected')",'新建画布');
      await click(button('取消'));
      await click(rootRow);
      await directoryAction('刷新磁盘目录');
      await expectSystem(()=>directoryAction(folderLabel),'open',root,true);
      await click(subRow);
      await expectSystem(()=>click(button(folderLabel)),'open',subPath,true);
      await click("document.querySelector('.directory-crumb-btn')");
      await expectSystem(()=>context(subRow,folderLabel),'open',subPath);
      await click(row('Word'));
      await expectSystem(()=>context(row('Word/现场手记.docx'),fileLabel),'show',path.join(root,'Word','现场手记.docx'),true);
      await click(rootRow);
      await click(row('拍摄清单.txt'));await wait(()=>js("document.querySelector('.directory-reader')?.textContent.includes('收音、机位')"),'文本内容未从磁盘加载');
      await expectSystem(()=>click(button(fileLabel)),'show',path.join(root,'拍摄清单.txt'));
      await click(button('编辑文本'));await js("(()=>{const t=document.querySelector('.directory-reader textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'新机位');t.dispatchEvent(new Event('input',{bubbles:true}));})()");
      await click(button('保存文本'));await wait(()=>fs.readFileSync(path.join(root,'拍摄清单.txt'),'utf8')==='新机位','保存的文本没有落盘');
      await click(rootRow);
      fs.renameSync(path.join(root,'拍摄清单.txt'),path.join(root,'现场清单.txt'));
      await wait(()=>js('Boolean('+row('现场清单.txt')+')'),'资源管理器改名未刷新');
      await click(row('Excel'));await click(row('Excel/报价工作表.xlsx'));await wait(()=>js("document.querySelector('.directory-office-paper table')?.textContent.includes('含税金额')"),'Excel 快照未展示实际单元格');
      await click(button('打开编辑器'));
      await wait(()=>js("Array.from(document.querySelectorAll('.studio-tab-trigger'),b=>b.title).includes('报价工作表')"),'Excel 快照无法进入对应工作簿');
      await click("document.querySelector('.studio-project-pill [role=tab]')");await click(rootRow);
      await click(row('PPT'));await click(row('PPT/预览验收.tangram-ppt'));await wait(()=>js("!!document.querySelector('.directory-office-paper .ppt-stage .ppt-element')"),'PPT 快照未渲染');
      await wait(()=>js("document.querySelector('.directory-office-paper img')?.naturalWidth>0"),'快照封面素材未解码');
      const tabs=()=>js("Array.from(document.querySelectorAll('.studio-tab-trigger'),b=>b.title)");
      assert.ok(!(await tabs()).includes('预览验收'));
      await js("document.querySelector('.directory-office-paper').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))");
      await wait(async()=>(await tabs()).includes('预览验收'),'双击快照未进入 PPT');
      assert.equal((await tabs()).filter(name=>name==='预览验收'||name==='PPT').length,1);
      await click("document.querySelector('.studio-project-pill [role=tab]')");await click(rootRow);
      await click(row('PPT'));await click(row('PPT/预览验收.tangram-ppt'));await click(button('打开编辑器'));
      await wait(()=>js("!!document.querySelector('.studio-tab.is-active .studio-tab-trigger[title=预览验收]')"),'再次打开没有选中原 PPT 标签');
      assert.equal((await tabs()).filter(name=>name==='预览验收'||name==='PPT').length,1);
      await click("document.querySelector('.studio-project-pill [role=tab]')");await click(rootRow);
      await click(row('Word'));await click(row('Word/现场手记.docx'));await wait(()=>js("document.querySelector('.directory-word-snapshot')?.textContent==='第一稿'"),'Word 快照未显示');
      assert.equal(await js("!!document.querySelector('.directory-word-snapshot [contenteditable=true]')"),false);
      await click(button('打开编辑器'));await wait(()=>js("document.querySelector('.ProseMirror')?.textContent==='第一稿'"),'Word 文件没有进入编辑器');
      await js("(()=>{const ed=document.querySelector('.ProseMirror');ed.focus();const range=document.createRange();range.selectNodeContents(ed);const s=getSelection();s.removeAllRanges();s.addRange(range);document.execCommand('insertText',false,'编辑器写入');})()");
      const wordFile=path.join(root,'Word','现场手记.docx');
      await wait(async()=>{const w=await importOffice('word',wordFile);return JSON.stringify(w.body).includes('编辑器写入');},'自动保存未更新 DOCX');
      const w=await importOffice('word',wordFile);w.body=wordText('外部写入');fs.writeFileSync(wordFile,await exportOffice('word',w));
      await wait(()=>js("document.querySelector('.ProseMirror')?.textContent==='外部写入'"),'外部修改未回到已打开的 Word');
      await click("document.querySelector('button[aria-label^=\"切换目录侧栏\"]')");
      const drawerText="Array.from(document.querySelectorAll('.directory-drawer [role=treeitem]')).find(e=>e.textContent.trim()==='现场清单.txt')";
      await expectSystem(()=>context(drawerText,fileLabel),'show',path.join(root,'现场清单.txt'));
      await click(drawerText);
      await wait(()=>js("document.querySelector('.directory-reader')?.textContent.includes('新机位')"),'快捷侧栏没有打开同一个磁盘文件');
      await click("document.querySelector('.directory-crumb-btn')");
      await wait(()=>js("document.querySelector('.directory-browser')!==null"),'面包屑没有返回真实文件夹');
      const other=path.join(qa,'客户 来稿');fs.mkdirSync(other);fs.writeFileSync(path.join(other,'来稿.txt'),'独立目录');
      picked=other;await click(button('切换项目'));await click(button('打开文件夹…'));
      await wait(()=>js('Boolean('+row('来稿.txt')+')'),'打开其他目录后没有显示它的文件');
      assert.ok(!fs.existsSync(path.join(other,'现场手记.docx')));
      await click(button('切换项目'));await click("Array.from(document.querySelectorAll('.project-switcher-list button')).find(e=>e.textContent.trim()==='文件夹验收')");
      await wait(()=>js('Boolean('+row('Word')+')'),'从工程菜单未能重开原目录');
      await wait(()=>js("document.querySelector('.studio-project-tab')?.textContent.trim()==='文件夹验收' && !!document.querySelector('.directory-toolbar.is-root') && !!document.querySelector('.directory-browser') && document.querySelector('.studio-project-caret')?.getAttribute('aria-expanded')==='false'"),'重新打开文件夹后没有回到根目录');
      assert.deepEqual(errors,[]);
      console.log('PASS',simulateMac?'macOS renderer simulation':uiPlatform,'folder chooser, cancellation, project switching, folder and file actions, context menus, Word autosave and live edit');
      if(process.env.TUGOU_FOLDER_QA_SHOT){
        await js(`(async()=>{
          const paint=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          await paint();
          const motions=Array.from(document.querySelectorAll('.ant-popover')).flatMap(p=>p.getAnimations({subtree:true}));
          await Promise.allSettled(motions.filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished));
          await paint();
        })()`);
        fs.writeFileSync(path.join(qa,'preview.png'),(await wc.capturePage()).toPNG());
      }
      app.exit(0);
    }catch(e){
      console.error(e,errors,await js("({crumb:document.querySelector('.directory-crumb-current')?.textContent,browser:!!document.querySelector('.directory-browser'),busy:document.querySelector('[aria-label=刷新磁盘目录]')?.disabled,menu:document.querySelector('.studio-project-caret')?.getAttribute('aria-expanded')})"));
      fs.writeFileSync(path.join(qa,'failure.png'),(await wc.capturePage()).toPNG());app.exit(1);}
  }));
  setTimeout(()=>{console.error('磁盘目录桌面测试超时');app.exit(1);},80000).unref();require('../main.cjs');
}
if(seedMode)seed().catch(e=>{console.error(e);process.exitCode=1;});else start();
