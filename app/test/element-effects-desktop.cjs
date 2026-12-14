const {app,dialog}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),sharp=require('sharp');
const out=path.resolve('test-results/element-effects');fs.mkdirSync(out,{recursive:true});const profile=fs.mkdtempSync(path.join(fs.realpathSync(out),'profile-'));
process.env.TUGOU_DATA_DIR=profile;process.env.TUGOU_BUILD_DIR=path.resolve('test-results/presentations/dist');if(process.env.TUGOU_TEST_APP)delete process.env.TUGOU_BUILD_DIR;delete process.env.TUGOU_DEV_PREVIEW;app.setAppPath(path.resolve('.'));
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({...require('../core/preference-values.cjs').defaults,theme:'light',autoCheck:false}));
// Raster effects use an offline font fixture; download behavior is tested separately.
require('./font-cache-fixture.cjs')(profile,[{...require('../core/builtin-fonts.cjs').builtinFonts.find(f=>f.family==='Source Han Sans SC'),variants:[]}]);
require('esbuild').buildSync({entryPoints:['test/effect-engine-entry.js'],bundle:true,outfile:path.join(out,'engine.js'),platform:'browser',format:'iife'});
const report={profile,checks:[],errors:[]};let done=false;const finish=code=>{if(done)return;done=true;fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));app.exit(code)};
const check=(name,value)=>{assert(value,name);report.checks.push(name);console.log('PASS '+name)};setTimeout(()=>{report.failure='timeout';finish(1)},150000);
dialog.showErrorBox=(title,message)=>{report.failure=title+message;finish(1)};
app.on('browser-window-created',(_,w)=>{w.show=()=>{};w.focus=()=>{};w.webContents.setBackgroundThrottling(false);w.webContents.on('console-message',e=>{if(e.level==='error')report.errors.push(e.message)});
w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s,true),delay=ms=>new Promise(r=>setTimeout(r,ms));let id,workspace='ppt';
 const wait=async s=>{for(let i=0;i<200;i++){if(await js(s))return;await delay(50)}throw Error('Timeout '+s)};
 const click=async label=>{await wait(`(()=>{const e=[...document.querySelectorAll('button,summary')].find(e=>e.getClientRects().length&&!e.disabled&&(e.getAttribute('aria-label')===${JSON.stringify(label)}||e.textContent.trim()===${JSON.stringify(label)}));if(!e)return false;e.click();return true;})()`);await delay(90)};
 const fill=async(selector,value)=>{await wait(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.matches(':disabled'))return false;e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);await delay(60);await js(`document.querySelector(${JSON.stringify(selector)}).blur()`);await delay(80)};
 const number=(label,v)=>fill(`input[aria-label="${label}"]`,v);
 const color=async(label,v)=>{await click(label);const panel='.color-control-panel[aria-label="'+label+'选择器"]';await wait(`!!document.querySelector(${JSON.stringify(panel)})`);await fill(panel+' .ant-color-picker-hex-input input',v.replace('#',''));await js(`[...document.querySelector(${JSON.stringify(panel)}).querySelectorAll('button')].find(b=>b.textContent==='应用颜色').click()`);await wait(`document.querySelector('button[aria-label="${label}"]').dataset.color.toLowerCase()===${JSON.stringify(v)}`)};
 const save=async()=>{if(await js(`!document.querySelector('.studio-header [aria-label="保存"]').disabled`))await js(`document.querySelector('.studio-header [aria-label="保存"]').click()`);await wait(`document.querySelector('.header-save-state').textContent.includes('已保存')`);return(await js(`tugou.open(${JSON.stringify(id)})`)).document};
 const reopen=async()=>{await js(`sessionStorage.setItem('tugou-reload-view',JSON.stringify({id:${JSON.stringify(id)},workspace:${JSON.stringify(workspace)}}))`);const loaded=new Promise(r=>w.webContents.once('did-finish-load',r));w.webContents.reload();await loaded;await wait(`!!document.querySelector(${JSON.stringify(workspace==='ppt'?'.ppt-library':'.layer-stage')})`)};
 const capture=async name=>{w.showInactive();await delay(180);const bytes=(await w.webContents.capturePage()).toPNG();fs.writeFileSync(path.join(out,name+'.png'),bytes);return bytes};
 const selectPpt=async eid=>{await js(`document.querySelector('.ppt-edit-page [data-element-id="${eid}"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1}));document.querySelector('.ppt-edit-surface').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1}))`);await delay(100);await js(`(()=>{const dock=document.querySelector('[aria-label="PPT 页面面板"]');if(dock.hidden||!document.querySelector('.ppt-property-sidebar'))document.querySelector('.ppt-workspace [data-panel="properties"]').click()})()`);await delay(100)};
 const pixel=async(bytes,x,y)=>{const r=await js(`(()=>{const r=document.querySelector('.ppt-edit-page .ppt-page').getBoundingClientRect();return {x:r.x,y:r.y,scale:r.width/1280}})()`);return [...await sharp(bytes).extract({left:Math.round(r.x+x*r.scale),top:Math.round(r.y+y*r.scale),width:1,height:1}).removeAlpha().raw().toBuffer()]};
 try{
  await wait(`!!document.querySelector('.studio-header')`);w.setSize(1280,800);w.showInactive();w.webContents.debugger.attach('1.3');await w.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  const asset=await js(`(async()=>{const c=document.createElement('canvas');c.width=200;c.height=200;const g=c.getContext('2d');g.fillStyle='#7399bb';g.beginPath();g.arc(100,100,70,0,Math.PI*2);g.fill();const b=await new Promise(r=>c.toBlob(r));return tugou.storeRaster(new Uint8Array(await b.arrayBuffer()),'透明图片')})()`);
  const P=require('../core/presentations.cjs'),A=require('../core/artboards.cjs'),L=require('../core/layers.cjs'),deck=P.create('阴影与边框验收');
  deck.slides[0].elements=[P.element('rect',{id:'rect',x:200,y:220,w:360,h:240,fill:'#7399bb'}),P.element('text',{id:'text',text:'阴影 · 边框',x:160,y:55,w:600,h:100,fontSize:60}),P.element('image',{id:'image',assetId:asset.id,x:700,y:220,w:300,h:240})];
  const fixture=A.normalize({name:'元素样式验收',width:1000,height:600,background:'#ffffff',assets:[asset],layers:[L.createLayer('shape',{id:'shape',name:'样式矩形',shape:'rect',x:200,y:180,width:300,height:200,color:'#7399bb'}),L.createLayer('image',{id:'image',name:'透明图片',assetId:asset.id,x:600,y:180,width:240,height:240})]});fixture.presentations=[deck];
  id=await js(`(async()=>{const r=await tugou.create('元素样式验收');await tugou.save(r.id,{...r.document,...${JSON.stringify(fixture)}},r.revision);return r.id})()`);report.id=id;
  await reopen();await click('打开 阴影与边框验收');await selectPpt('rect');
  for(const name of ['外阴影','内阴影','边框'])await click('添加'+name);
  await number('外阴影模糊半径',0);await number('外阴影距离',40);await number('外阴影角度',0);await number('外阴影不透明度',100);await color('外阴影颜色','#ee3322');
  await number('内阴影模糊半径',0);await number('内阴影距离',40);await number('内阴影角度',0);await number('内阴影不透明度',100);await color('内阴影颜色','#22bb55');await number('边框粗细',8);await color('边框颜色','#2233ee');
  let doc=await save(),style=doc.presentations[0].slides[0].elements[0].effects;
  report.savedPptEffects=style;
  check('PPT controls save independent outer/inner shadows and coloured border',style.length===3&&style[0].color==='#ee3322'&&style[1].distance===40&&style[2].size===8);
  await click('撤销 PPT 修改');check('border colour edit undoes once',(await save()).presentations[0].slides[0].elements[0].effects[2].color==='#000000');await click('重做 PPT 修改');check('redo restores saved border colour',(await save()).presentations[0].slides[0].elements[0].effects[2].color==='#2233ee');
  await click('取消选择');await wait(`!document.querySelector('.ppt-edit-page .ppt-element.selected')`);let bytes;
  // Native macOS capture may briefly return the frame before undo/redo or deselection.
  for(let i=0;i<30;i++){bytes=await capture('ppt-pixels');const p=await pixel(bytes,400,220);if(p[2]>200&&p[0]<80)break;await delay(100);}
  const samples={outside:await pixel(bytes,580,350),inside:await pixel(bytes,220,350),centre:await pixel(bytes,400,350),border:await pixel(bytes,400,220)};report.pixels=samples;
  check('outer shadow paints outside without replacing original',samples.outside[0]>210&&samples.outside[1]<90&&samples.centre[2]>150);
  check('inner shadow paints only inset source edge',samples.inside[1]>150&&samples.inside[0]<70);
  check('border colour and width appear at element frame',samples.border[2]>200&&samples.border[0]<80);
  await selectPpt('rect');await number('外阴影模糊半径',12);await number('外阴影不透明度',45);await number('外阴影距离',18);await number('内阴影模糊半径',8);await number('内阴影不透明度',55);await number('内阴影距离',10);
  await number('旋转',25);await save();await js(`document.querySelector('.element-effects').scrollIntoView({block:'center'})`);await capture('ppt-effects-light');
  await selectPpt('image');await click('添加内阴影');await number('内阴影角度',0);await number('内阴影距离',20);await number('内阴影模糊半径',0);await number('内阴影不透明度',100);await color('内阴影颜色','#22bb55');await click('取消选择');
  await wait(`!document.querySelector('.ppt-edit-page .ppt-element.selected') && !!document.querySelector('.ppt-edit-page [data-element-id="image"] [result="innerShadow-color"]')`);
  // A native screenshot can still contain the unfiltered image after the SVG updates.
  for(let i=0;i<12;i++){
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    bytes=await capture('ppt-transparent');
    const edge=await pixel(bytes,775,340);
    if(edge[1]>150&&edge[0]<70)break;
  }
  const transparent={corner:await pixel(bytes,735,235),edge:await pixel(bytes,775,340),centre:await pixel(bytes,850,340)};report.transparent=transparent;
  check('image inner shadow follows alpha rather than rectangular box',transparent.corner.every(v=>v>245)&&transparent.edge[1]>150&&transparent.edge[0]<70&&transparent.centre[2]>150);
  await selectPpt('text');await click('添加外阴影');await click('添加内阴影');await click('添加边框');await save();
  check('filter IDs are unique across editor and thumbnails',await js(`(()=>{const ids=[...document.querySelectorAll('.ppt-effect-defs filter')].map(e=>e.id);return ids.length===new Set(ids).size})()`));
  await click('预览');check('presentation uses the same shadow filters and border geometry',await js(`document.querySelectorAll('.ppt-player .ppt-effect-defs filter').length===3&&document.querySelectorAll('.ppt-player .ppt-element-border').length===2`));await click('退出演示');
  const lockText=async locked=>{
    await click('图层');
    const row='[data-layer-id="text"]';
    const before=locked?'锁定图层':'解锁图层',after=locked?'解锁图层':'锁定图层';
    await wait(`(()=>{const e=document.querySelector('${row} [aria-label="${before}"]');if(!e||e.disabled)return false;e.click();return true})()`);
    await wait(`!!document.querySelector('${row} [aria-label="${after}"]')`);
    await click('属性');
    await wait(`document.querySelector('[aria-label="外阴影模糊半径"]')?.matches(':disabled')===${locked}&&document.querySelector('[aria-label="外阴影颜色"]')?.disabled===${locked}`);
  };
  await lockText(true);check('locked PPT styles cannot be changed',true);await lockText(false);
  await js(`document.querySelector('[aria-label="启用内阴影"]').click()`);check('disabled inner shadow disappears from preview',await js(`!document.querySelector('.ppt-edit-page [data-element-id="text"] feComposite[result="inner-content"]')`));await click('撤销 PPT 修改');
  await click('移除边框');check('PPT border removal affects only the selected element',(await save()).presentations[0].slides[0].elements.find(e=>e.id==='text').effects.length===2);await click('撤销 PPT 修改');
  doc=await save();await reopen();await click('打开 阴影与边框验收');check('all PPT style settings restore after renderer restart',JSON.stringify((await save()).presentations)===JSON.stringify(doc.presentations));
  dialog.showSaveDialog=async()=>({canceled:false,filePath:path.join(out,'effects.pptx')});await click('导出 PPTX');await wait(`document.querySelector('.ppt-notice')?.textContent.includes('已导出')`);const zip=await require('jszip').loadAsync(fs.readFileSync(path.join(out,'effects.pptx'))),xml=await zip.file('ppt/slides/slide1.xml').async('string');check('real export includes native editable shadows and borders',xml.includes('a:innerShdw')&&xml.includes('a:outerShdw')&&xml.includes('2233ee')&&xml.includes('p:pic'));
  await selectPpt('rect');w.setSize(940,640);await require('./system-menu.cjs')(js,'切换深色主题');await js(`document.querySelector('.element-effects').scrollIntoView({block:'center'})`);await capture('ppt-effects-dark-narrow');check('PPT effects fit narrow dark inspector',await js(`(()=>{const e=document.querySelector('.element-effects');return e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth})()`));
  workspace='layers';await reopen();await click('选择 样式矩形');await wait(`!!document.querySelector('.element-effects')`);await js(fs.readFileSync(path.join(out,'engine.js'),'utf8'));report.engine=await js('fxQA.verify()');report.checks.push(...report.engine.checks);
  for(const name of ['外阴影','内阴影','边框'])await click('添加'+name);await number('边框粗细',9);await color('边框颜色','#ee3322');await number('外阴影距离',24);await number('内阴影不透明度',75);
  doc=await save();check('layer inspector adds and edits native shadows and border',doc.layers.find(l=>l.id==='shape').effects.length===3&&doc.layers.find(l=>l.id==='shape').effects[2].size===9);
  await click('撤销');check('layer style edit undoes once',(await save()).layers.find(l=>l.id==='shape').effects[1].opacity===50);await click('重做');await click('选择 样式矩形');
  await js(`document.querySelector('.element-effects').scrollIntoView({block:'start'})`);await capture('layers-effects-dark-narrow');check('layer effect cards fit narrow inspector without vertical control overlap',await js(`(()=>{const e=document.querySelector('.element-effects');return e.scrollWidth<=e.clientWidth+1&&[...e.querySelectorAll('.compact-number')].every(l=>{const a=l.getBoundingClientRect(),b=l.querySelector('input').getBoundingClientRect(),c=l.querySelector('span').getBoundingClientRect();return b.bottom<=a.bottom+1&&b.top>=c.bottom})})()`));
  await click('锁定 样式矩形');check('locked layer effects cannot be edited',await js(`document.querySelector('[aria-label="边框粗细"]').matches(':disabled')&&document.querySelector('[aria-label="边框颜色"]').disabled`));await click('解锁 样式矩形');
  await click('选择 透明图片');await click('添加内阴影');await click('添加边框');await save();check('image layers expose the same effects',await js(`!!document.querySelector('[aria-label="边框粗细"]')&&!!document.querySelector('[aria-label="内阴影模糊半径"]')`));
  await click('选择 样式矩形');w.setSize(1280,800);await require('./system-menu.cjs')(js,'切换浅色主题');await js(`document.querySelector('.element-effects').scrollIntoView({block:'start'})`);await capture('layers-effects-light');
  doc=await save();await reopen();check('layer styles persist after reload',JSON.stringify((await save()).layers)===JSON.stringify(doc.layers));check('no renderer errors',report.errors.length===0);finish(0);
 }catch(e){report.failure=e.stack;console.error(e);await capture('failure');finish(1)}
})});require(process.env.TUGOU_TEST_APP?path.resolve(process.env.TUGOU_TEST_APP):'../desktop-main.cjs');
