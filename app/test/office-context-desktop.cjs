// Run with Electron after building the desktop renderer.
const {app}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {ProjectStore,atomicWrite}=require('../core/storage.cjs');
const {Preferences}=require('../core/preferences.cjs'),{createOffice}=require('../core/office.cjs');
const seeding=process.argv[2]==='--seed';
const profile=seeding?process.argv[3]:fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'tugou-office-context-'));
process.env.TUGOU_DATA_DIR=profile;
process.env.TUGOU_BUILD_DIR=path.resolve(process.env.TUGOU_BUILD_DIR||path.join(__dirname,'../dist'));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function seed(){
  const store=new ProjectStore(path.join(profile,'workspace'));await store.init();
  const rec=await store.create('右键验收'),word=createOffice('word','手记'),book=createOffice('excel','预算');
  word.body.content=[{type:'paragraph',content:[{type:'text',text:'文字属性检查'}]}];
  book.sheets[0].cells={A1:{v:'表头'},A2:{v:4},B2:{v:8}};book.sheets[0].merges=['A1:C1'];
  await store.save(rec.id,{...rec.document,wordDocuments:[word],workbooks:[book]},rec.revision);
  await atomicWrite(path.join(profile,'last-project.json'),JSON.stringify({id:rec.id}));
  const prefs=new Preferences(profile);await prefs.init();await prefs.save({startupWorkspace:'word',restoreProject:true,theme:'light'});
  return rec.id;
}
function main(){
  const id=require('node:child_process').execFileSync(process.execPath,[__filename,'--seed',profile],{encoding:'utf8',windowsHide:true,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}}).trim();
  app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
    const wc=win.webContents,js=source=>wc.executeJavaScript(source,true);
    async function wait(expr){
      for(let i=0;i<120;i++){if(await js('Boolean('+expr+')').catch(()=>false))return;await delay(50);}
      throw Error('未就绪 '+expr);
    }
    const element=selector=>'document.querySelector('+JSON.stringify(selector)+')';
    const menu=title=>'Array.from(document.querySelectorAll(".office-context-menu:not(.ant-dropdown-hidden) [role=menuitem]")).find(node=>node.textContent.trim()==='+JSON.stringify(title)+')';
    async function click(expr){await wait(expr);await js('('+expr+').click()');}
    const mouse=(x,y)=>{for(const type of ['mouseDown','mouseUp'])wc.sendInputEvent({type,button:'right',x:Math.round(x),y:Math.round(y),clickCount:1});};
    async function right(expr){
      await wait(expr);const p=await js('(()=>{const r=('+expr+').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()');mouse(...p);
    }
    async function escape(){for(const type of ['keyDown','keyUp'])wc.sendInputEvent({type,keyCode:'Escape'});await wait('!document.querySelector(".ant-modal,.office-context-menu:not(.ant-dropdown-hidden)")');}
    const edit=element('.ProseMirror'),ribbon='.office-ribbon';
    async function checkRibbon(){
      const centers=await js('Array.from(document.querySelectorAll(".office-ribbon .font-picker .ant-select,.office-ribbon .compact-number input,.office-ribbon .office-tool,.office-ribbon .color-control-trigger")).map(e=>{const r=e.getBoundingClientRect();return r.y+r.height/2})');
      assert.ok(centers.length>=6&&Math.max(...centers)-Math.min(...centers)<=1,'格式工具未在同一水平线上');
      assert.ok(await js(element(ribbon)+'.scrollWidth<='+element(ribbon)+'.clientWidth+1'),'窄窗口工具栏溢出');
    }
    try{
      win.setSize(940,680);win.show();win.focus();await wait(edit);await checkRibbon();
      const point=await js('(()=>{const e=document.querySelector(".ProseMirror");e.focus();const r=document.createRange();r.setStart(e.firstChild.firstChild,1);r.setEnd(e.firstChild.firstChild,3);const s=getSelection();s.removeAllRanges();s.addRange(r);document.dispatchEvent(new Event("selectionchange"));const b=r.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()');
      await delay(90);mouse(...point);await wait(menu('文字与段落属性'));
      const starts=await js('Array.from(document.querySelectorAll(".office-context-menu .ant-dropdown-menu-title-content")).map(n=>n.getBoundingClientRect().left)');
      assert.ok(Math.max(...starts)-Math.min(...starts)<=1,'菜单文字起线不一致');
      await click(menu('文字与段落属性'));await wait(element('[role=dialog] dl')+'.textContent.includes("所选文字")');
      await click(element('[role=dialog] button[aria-label="斜体"]'));await click(element('[role=dialog] button[type=submit]'));
      await wait(edit+'.querySelector("em")?.textContent==="字属"');
      await js('sessionStorage.setItem("tugou-reload-view",'+JSON.stringify(JSON.stringify({id,workspace:'excel'}))+')');
      const ready=new Promise(resolve=>wc.once('did-finish-load',resolve));wc.reload();await ready;await wait(element('.sheet-surface'));await checkRibbon();
      const address=element('[aria-label="单元格地址"]');
      await js('(()=>{const e='+address+';e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,"A2:B2");e.dispatchEvent(new Event("input",{bubbles:true}))})()');
      for(const type of ['keyDown','keyUp'])wc.sendInputEvent({type,keyCode:'Enter'});
      await wait(address+'.value==="A2:B2"');await right(element('[data-address="B2"]'));await wait(menu('区域属性'));assert.equal(await js(address+'.value'),'A2:B2');await escape();
      await right(element('[data-col="1"].sheet-col-index'));await click(menu('列属性'));await wait(element('[role=dialog] dd')+'.textContent==="A 列"');await escape();
      await right(element('[data-row="2"]'));await click(menu('行属性'));await wait(element('[aria-label="行高（磅）"]'));await escape();
      console.log('PASS Word and Excel context targets, selection, editable properties and compact alignment');app.exit(0);
    }catch(e){console.error(e);app.exit(1);}
  }));
  require('../main.cjs');
}
if(seeding)seed().then(id=>console.log(id)).catch(e=>{console.error(e);process.exitCode=1;});
else{
  setTimeout(()=>{console.error('桌面验收超时');app.exit(1);},90000).unref();
  main();
}
