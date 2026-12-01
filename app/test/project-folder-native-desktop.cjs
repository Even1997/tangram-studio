// Native acceptance, run from app/ with Electron and a built renderer. Only the generated fixtures are touched.
const {app}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync,execFile}=require('node:child_process');
const run=require('node:util').promisify(execFile),sleep=ms=>new Promise(done=>setTimeout(done,ms));
const {ProjectStore,atomicWrite}=require('../core/storage.cjs'),{Preferences}=require('../core/preferences.cjs');
const {fileManagerLabel}=require('../core/file-manager.cjs');

const seed=process.argv[2]==='--seed',mode=process.argv[seed?3:2];
assert.ok(['picker','finder','trash'].includes(mode),'Use picker, finder or trash');
const base=seed?process.argv[4]:fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'tugou-native-'));
const profile=path.join(base,'profile'),startFolder=path.join(base,'选择起点'),root=path.join(startFolder,mode==='picker'?'FinderQA 设计资料':'设计 资料'),sub='现场 照片',target='报价 明细.txt';
const token=path.basename(base),fileName='清单 '+token+'.txt',dirName='照片 '+token;
const proof={platform:process.platform,arch:process.arch,mode,checks:[]};
const evidenceDir=process.env.TUGOU_NATIVE_EVIDENCE || base;
process.env.TUGOU_DATA_DIR=profile;
async function setup(){
  const store=new ProjectStore(path.join(profile,'workspace'));await store.init();
  fs.mkdirSync(path.join(root,sub),{recursive:true});
  fs.writeFileSync(path.join(root,sub,target),'子目录中的文件');fs.writeFileSync(path.join(root,target),'根目录里的同名文件');
  fs.writeFileSync(path.join(root,fileName),'原始清单');fs.mkdirSync(path.join(root,dirName));
  fs.writeFileSync(path.join(root,dirName,'照片目录.txt'),'保留内容');
  const id=await store.folders.openDirectory(mode==='picker'?startFolder:root);
  await atomicWrite(path.join(profile,'last-project.json'),JSON.stringify({id}));
  if(mode==='trash')await store.folders.manage(id,'trash',{id:'disk:'+dirName});
  const prefs=new Preferences(profile);await prefs.init();
  await prefs.save({startupWorkspace:mode==='picker'?'home':'directory',restoreProject:true,autoCheck:false,theme:'light'});
}
function pass(label,actual){proof.checks.push({label,actual});console.log('PASS',label,actual);}
async function until(check,message,ms=18000){
  const end=Date.now()+ms;
  while(Date.now()<end){const value=await check();if(value)return value;await sleep(130);}
  throw Error(message);
}
const apple=(script,args=[])=>run('/usr/bin/osascript',['-e',script,...args],{timeout:22000}).then(r=>r.stdout.trim());
async function chooseMacDirectory(shot){
  const proc='(first application process whose unix id is '+process.pid+')';
  await apple('tell application "System Events" to tell '+proc+'\nrepeat 90 times\nif exists sheet 1 of window 1 then return\ndelay 0.1\nend repeat\nerror "Native Open panel did not appear"\nend tell');
  await sleep(450);
  await run('/usr/sbin/screencapture',['-x',shot]);
  const driver=path.join(__dirname,'fixtures','choose-mac-folder.swift');
  const {stdout}=await run('/usr/bin/xcrun',['swift',driver,shot,'finderqa'],{timeout:75000});
  const at=stdout.trim().match(/^AX (\d+) (\d+)$/);
  if(at)await apple('tell application "System Events" to click at {'+at[1]+','+at[2]+'}');
  console.log(stdout.trim());
  await sleep(400);
  await run('/usr/sbin/screencapture',['-x',shot]);
  await apple('tell application "System Events" to tell '+proc+'\nif exists sheet 1 of window 1 then click button "打开" of sheet 1 of window 1\nend tell');
}
async function finderFront(expected,selected){
  const script='on run argv\nset goal to (POSIX file (item 1 of argv)) as alias\n'+
    'set itemPath to item 2 of argv\nif itemPath is not "" then set wanted to (POSIX file itemPath) as alias\n'+
    'tell application "Finder"\nrepeat 75 times\ntry\nif (target of front Finder window as alias) = goal then\n'+
    'if itemPath = "" then return POSIX path of (target of front Finder window as alias)\n'+
    'set picked to selection\nif (count picked) = 1 then\nif ((item 1 of picked) as alias) = wanted then return POSIX path of ((item 1 of picked) as alias)\nend if\n'+
    'end if\nend try\ndelay 0.15\nend repeat\nend tell\nerror "Finder target or selection differs"\nend run';
  const actual=await apple(script,[expected,selected||'']);
  assert.equal(fs.realpathSync(actual).normalize('NFC'),fs.realpathSync(selected||expected).normalize('NFC'));
  return path.relative(root,actual).normalize('NFC')||'.';
}
async function verifyWindowsBin(restore=false){
  const script=[
    '$ErrorActionPreference="Stop"','$shell=New-Object -ComObject Shell.Application','$bin=$shell.Namespace(10)',
    '$end=[DateTime]::UtcNow.AddSeconds(12)','do {',
    '$items=@($bin.Items() | Where-Object { $_.ExtendedProperty("System.Recycle.DeletedFrom") -like ($env:QA_BIN_ROOT+"\\*") -and @($env:QA_FILE,$env:QA_FOLDER) -contains $_.ExtendedProperty("System.FileName") })',
    'if($items.Count -eq 2){break}; Start-Sleep -Milliseconds 160','} while([DateTime]::UtcNow -lt $end)',
    'if($items.Count -ne 2){throw "The two original names were not found in the Windows Recycle Bin"}',
    'foreach($i in $items){Write-Output $i.ExtendedProperty("System.FileName"); if($env:QA_PUT_BACK -eq "1"){$i.InvokeVerb("undelete")}}'
  ].join('\n');
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:22000,
    env:{...process.env,QA_BIN_ROOT:path.join(root,'.tugou-project','trash'),QA_FILE:fileName,QA_FOLDER:dirName,QA_PUT_BACK:restore?'1':'0'}});
  assert.ok(stdout.trim());
}
async function verifyMacBin(){
  const script='on run argv\nset f to item 1 of argv\nset d to item 2 of argv\n'+
    'tell application "Finder"\nrepeat 65 times\ntry\nif (exists file f of trash) and (exists folder d of trash) then\n'+
    'if exists file "照片目录.txt" of folder d of trash then return (name of file f of trash) & linefeed & (name of folder d of trash)\n'+
    'end if\nend try\ndelay 0.15\nend repeat\nend tell\nerror "Finder Trash lacks test file or folder contents"\nend run';
  const names=(await apple(script,[fileName,dirName])).split(/\r?\n/).map(s=>s.normalize('NFC'));
  assert.deepEqual(names,[fileName,dirName]);
}
function boot(){
  assert.ok(['darwin','win32'].includes(process.platform));
  if(process.env.TUGOU_EXPECT_ARCH)assert.equal(process.arch,process.env.TUGOU_EXPECT_ARCH);
  if(process.platform==='darwin'){
    proof.host=execFileSync('/usr/bin/uname',['-m'],{encoding:'utf8'}).trim();
    assert.equal(proof.host,process.arch==='arm64'?'arm64':'x86_64');proof.macos=execFileSync('/usr/bin/sw_vers',['-productVersion'],{encoding:'utf8'}).trim();
    assert.notEqual(execFileSync('/usr/sbin/sysctl',['-in','sysctl.proc_translated'],{encoding:'utf8'}).trim(),'1');
  }
  fs.mkdirSync(evidenceDir,{recursive:true});
  execFileSync(process.execPath,[__filename,'--seed',mode,base],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true});
  const evidence=name=>path.join(evidenceDir,mode+'-'+process.arch+name);
  app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
    const js=code=>win.webContents.executeJavaScript(code,true);
    const q=value=>JSON.stringify(value);
    const button=(label,scope='document')=>'Array.from('+scope+'?.querySelectorAll("button")||[]).find(e=>(e.getAttribute("aria-label")||e.textContent.trim())==='+q(label)+')';
    const row=name=>'Array.from(document.querySelectorAll(".directory-browser [data-entry-id]")).find(e=>e.dataset.entryId==='+q('disk:'+name)+')';
    const click=async expr=>{
      await until(()=>js('(()=>{const e='+expr+';if(!e || e.disabled || e.getAttribute("aria-disabled")==="true" || e.classList.contains("ant-dropdown-menu-item-disabled"))return false;const r=e.getBoundingClientRect();if(!e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))return false;e.click();return true})()'),'Control unavailable: '+expr);
    };
    const directoryAction=async label=>{
      await click(button('当前目录更多操作'));
      await click('Array.from(document.querySelectorAll("[role=menuitem]")).find(e=>e.textContent.trim()==='+q(label)+')');
    };
    const trashRow='document.querySelector(".directory-tree-row.is-trash")',clearButton=button('清空工程回收站…');
    const list=async()=>{const projects=await js('window.tugou.list()');return js('window.tugou.projectFolder("list",'+q(projects[0].id)+')');};
    try{
      win.setSize(1180,760);win.show();win.focus();
      if(mode==='picker'){
        await click(button('切换项目'));await click(button('打开文件夹…'));
        await chooseMacDirectory(evidence('-selection.png'));
        await until(()=>js('Boolean('+row(fileName)+')'),'Chosen native directory did not appear in the workspace');
        const opened=(await js('window.tugou.list()')).find(project=>project.name===path.basename(root));
        assert.ok(opened,'A separate project should be created for the chosen child directory');
        const data=await js('window.tugou.projectFolder("list",'+q(opened.id)+')');assert.equal(fs.realpathSync(data.root),root);
        assert.equal(fs.existsSync(path.join(root,'.tugou-project')),false);pass('native directory chooser',path.basename(data.root));
      }else if(mode==='finder'){
        await until(()=>js('Boolean('+row(sub)+')'),'Project did not open in the directory');
        const open=fileManagerLabel('darwin',true),reveal=fileManagerLabel('darwin',false);
        await directoryAction(open);pass('Finder front window at project root',await finderFront(root));
        win.focus();await click(row(sub));await click(button(open));
        pass('Finder front window at child folder',await finderFront(path.join(root,sub)));
        win.focus();
        await click(button('更多操作 '+target));
        await click('Array.from(document.querySelectorAll("[role=menuitem]")).find(e=>e.textContent.trim()==='+q(reveal)+')');
        pass('Finder selected exact nested file',await finderFront(path.join(root,sub),path.join(root,sub,target)));
        await run('/usr/sbin/screencapture',['-x',evidence('-selection.png')],{timeout:7000});
      }else{
        const osBin=process.platform==='darwin'?'废纸篓':'系统回收站';
        await until(()=>js('Boolean('+row(fileName)+')'),'Directory did not finish opening');
        const project=(await js('window.tugou.list()'))[0];
        const manage=(action,id)=>js('window.tugou.projectFolder("manage",'+q(project.id)+','+q({action,payload:{id}})+')');
        const original='disk:'+fileName;
        const entry=await manage('trash',original);assert.equal(fs.existsSync(path.join(root,fileName)),false);
        await manage('restore',entry.id);
        assert.equal(fs.readFileSync(path.join(root,fileName),'utf8'),'原始清单');pass('project trash and restore',fileName);
        await manage('trash',original);
        assert.equal((await list()).entries.filter(e=>e.trashed).length,2);
        await directoryAction('刷新磁盘目录');
        await click(trashRow);
        await until(()=>js('document.querySelector(".directory-browser")?.textContent.includes("还原后可查看内容")'),'Trashed folder should describe how to view its contents');
        await click(clearButton);
        await until(()=>js('document.querySelector("[role=dialog]")?.textContent.includes("2 项")'),'Confirmation missing count');
        fs.writeFileSync(evidence('-confirm.png'),(await win.webContents.capturePage()).toPNG());
        await click(button('取消','document.querySelector("[role=dialog]")'));
        assert.equal((await list()).entries.filter(e=>e.trashed).length,2);pass('cancel preserves both items',2);
        await js('('+trashRow+').dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:110,clientY:220}))');
        await until(()=>js('Array.from(document.querySelectorAll("[role=menuitem]")).some(e=>e.textContent.trim()==="清空工程回收站…")'),'Clear missing from the bin context menu');
        await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
        await click(clearButton);
        await click(button('移入'+osBin,'document.querySelector("[role=dialog]")'));
        await until(async()=>(await list()).entries.every(e=>!e.trashed),'Project trash did not empty');
        await until(()=>js('Boolean(('+clearButton+')?.disabled)'),'Clear button should be disabled when empty');
        if(process.platform==='win32')await verifyWindowsBin(true);else await verifyMacBin();
        pass('system bin original names and folder', [fileName,dirName]);
        if(process.platform==='win32'){
          await until(async()=>(await list()).entries.filter(e=>e.trashed).length===2,'Windows Put Back did not return both entries to project bin');
          await click(button('刷新磁盘目录'));
          const returned=(await list()).entries.filter(e=>e.trashed);
          for(const item of returned)await manage('restore',item.id);
          await until(()=>fs.existsSync(path.join(root,fileName)),'Missing data after two-level restore');
          assert.equal(fs.readFileSync(path.join(root,fileName),'utf8'),'原始清单');
          assert.equal(fs.readFileSync(path.join(root,dirName,'照片目录.txt'),'utf8'),'保留内容');
          pass('Windows Put Back followed by project restore',[fileName,dirName+'/照片目录.txt']);
        }
      }
      proof.success=true;
    }catch(error){
      proof.error=error.message;console.error(error.stack);
      proof.visible=await js('document.body.innerText.slice(-1400)').catch(()=>null);
      if(mode==='picker' && process.platform==='darwin'){
        await run('/usr/sbin/screencapture',['-x',evidence('-system.png')],{timeout:7000}).catch(()=>{});
        const tree='tell application "System Events" to tell (first application process whose unix id is '+process.pid+') to get description of every UI element of sheet 1 of window 1';
        proof.pickerControls=await apple(tree).catch(e=>e.message);
      }
    }finally{
      fs.writeFileSync(evidence('.json'),JSON.stringify(proof,null,2));
      fs.writeFileSync(evidence('.png'),(await win.webContents.capturePage()).toPNG());console.log('Evidence',evidence('.json'));app.exit(proof.success?0:1);
    }
  }));
  setTimeout(()=>{console.error('Native acceptance timed out',mode);app.exit(1);},125000).unref();
  require('../main.cjs');
}
if(seed)setup().catch(e=>{console.error(e);process.exitCode=1;});else boot();
