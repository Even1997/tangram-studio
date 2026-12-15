// Isolated UI acceptance: no generation requests or edits to the user's projects.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {bridge}=require('../core/mcp.cjs');
const source=process.env.TUGOU_TEST_APP?path.dirname(path.resolve(process.env.TUGOU_TEST_APP)):path.resolve(__dirname,'..');
const out=path.resolve('test-results/prompt-hover');fs.mkdirSync(out,{recursive:true});
const profile=fs.realpathSync(fs.mkdtempSync(path.join(out,'profile-')));
process.env.TUGOU_DATA_DIR=profile;process.env.TUGOU_BUILD_DIR=process.env.TUGOU_TEST_APP?path.join(source,'dist'):path.join(out,'ui');delete process.env.TUGOU_DEV_PREVIEW;process.argv.push('--mcp-enable');
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({...require('../core/preference-values.cjs').defaults,theme:'light',autoCheck:false,notifyTasks:false}));
const report={checks:[],errors:[]};let done=false;
function finish(code){if(done)return;done=true;fs.writeFileSync(path.join(out,'desktop.json'),JSON.stringify(report,null,2));app.exit(code);}
setTimeout(()=>{report.failure='timeout';finish(1);},60000);
app.on('browser-window-created',(_,w)=>{
  w.show=()=>{};w.focus=()=>{};w.setIgnoreMouseEvents(true);w.webContents.setBackgroundThrottling(false);
  w.webContents.on('console-message',e=>{if(e.level==='error')report.errors.push(e.message);});
  w.webContents.once('did-finish-load',async()=>{
    const js=s=>w.webContents.executeJavaScript(s,true),delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const check=(name,value)=>{assert.ok(value,name);report.checks.push(name);console.log('PASS '+name);};
    const wait=async s=>{for(let i=0;i<150;i++){if(await js(`Boolean(${s})`))return;await delay(30);}throw Error('Timeout '+s);};
    const call=async(method,args={})=>{const r=await bridge(path.join(profile,'mcp-session.json'),method,args,{reconnectTimeoutMs:0,signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error(JSON.stringify(r.error));return r.value;};
    const run=async(command,args={})=>{await js('document.activeElement?.blur()');const r=await call('run_command',{command,args,expectedRevision:(await call('get_state')).revision});await delay(60);return r;};
    const popup='.prompt-hover-popover:not(.ant-popover-hidden)';
    const waitClosed=()=>wait(`!document.querySelector('${popup}')`);
    const move=async selector=>{
      const target=`document.querySelector(${JSON.stringify(selector)})`;
      await js(`${target}.scrollIntoView({block:'nearest'})`);
      // Ant mounts a dropdown before aligning it. Wait for the actual pointer hit target.
      const point=`(()=>{const e=${target};if(!e)return null;const r=e.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+Math.min(12,r.height/2));return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`;
      for(let i=0;i<100;i++){const p=await js(point);if(p){w.webContents.sendInputEvent({type:'mouseMove',...p});return;}await delay(40);}
      throw Error('No pointer target for '+selector);
    };
    const hover=async selector=>{await move(selector);await delay(420);await wait(`document.querySelector('${popup} .prompt-hover-text')`);};
    const close=async()=>{await js('document.activeElement?.blur()');w.webContents.sendInputEvent({type:'mouseMove',x:1000,y:90});await delay(400);};
    try{
      await wait("document.querySelector('.studio-header')");w.setSize(1280,800);w.showInactive();w.webContents.debugger.attach('1.3');
      await w.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
      await require('./system-menu.cjs')(js,'切换浅色主题');
      await run('project.create',{name:'悬浮预览验收'});
      const text='保留人物身份，使用自然光。\n'.repeat(45)+'<script>不得执行</script>';
      const module=(await run('prompt.create',{name:'人物要求',text,kind:'character',global:false})).id;
      const empty=(await run('prompt.create',{name:'空模块',text:'',kind:'other',global:false})).id;
      const recipe=(await run('recipe.create',{name:'人物配方',moduleIds:[module],output:'半身构图'})).id;
      const second=(await run('recipe.create',{name:'另一配方',moduleIds:[],output:'全身构图'})).id;
      await run('canvas.create',{type:'text',position:{x:0,y:0},properties:{text:'只属于画布'}});
      await run('ui.navigate',{workspace:'prompts'});
      const before=await call('get_state');
      check('sync draft is removed: canvas text is not added to module list',(await call('query_objects',{kind:'prompt'})).total===2&&await js("document.querySelectorAll('.module-items .module').length")===2);
      await hover('.module-items .module');
      check('module hover shows full text as plain text',await js(`document.querySelector('${popup} .prompt-hover-text').textContent`)===text);
      check('long text scrolls without overflowing the window',await js(`(()=>{const e=document.querySelector('${popup} .prompt-hover-text'),r=e.getBoundingClientRect();return e.scrollHeight>e.clientHeight&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()`));
      await move(popup+' .prompt-hover-text');await delay(400);
      check('preview remains open while pointer enters it',await js(`!!document.querySelector('${popup}')`));
      await js(`document.querySelector('${popup} .prompt-hover-text').scrollTop=400`);
      check('preview content can be scrolled',await js(`document.querySelector('${popup} .prompt-hover-text').scrollTop`)>0);
      await js(`document.querySelector('${popup} .prompt-hover-text').scrollTop=0`);await delay(150);
      fs.writeFileSync(path.join(out,'module-light.png'),(await w.webContents.capturePage()).toPNG());
      const after=await call('get_state');check('hover does not mutate project or history',before.revision===after.revision&&JSON.stringify(before.history)===JSON.stringify(after.history));
      await close();await js("document.querySelector('.module-items .module').focus()");await wait(`document.querySelector('${popup}')`);
      check('keyboard focus opens preview',await js(`!!document.querySelector('${popup}')`));
      await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");await waitClosed();
      check('Escape closes preview',!await js(`!!document.querySelector('${popup}')`));
      await close();await hover('.module-items .module:last-child');check('empty module has a clear empty state',await js(`document.querySelector('${popup} .prompt-hover-text').textContent`)==='暂无内容');
      await js("document.querySelector('.module-items .module:last-child').click()");await waitClosed();
      check('click still selects module and dismisses preview',await js("document.querySelector('[aria-label=模块名称]').value")==='空模块'&&!await js(`!!document.querySelector('${popup}')`));
      await close();await hover('.recipe-preview-trigger');
      check('recipe preview shows combined prompt and output',await js(`document.querySelector('${popup} .prompt-hover-text').textContent.includes('保留人物身份')&&document.querySelector('${popup} .prompt-hover-text').textContent.includes('半身构图')`));
      await close();await waitClosed();await js("document.querySelector('[aria-label=当前配方]').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))");
      await wait(`document.querySelector('[data-option-value="${second}"]')`);await move(`[data-option-value="${second}"]`);
      await wait(`document.querySelector('${popup} .prompt-hover-text')?.textContent.includes('全身构图')`);
      check('recipe dropdown previews the hovered choice',await js(`document.querySelector('${popup} .prompt-hover-text').textContent.includes('全身构图')`));
      check('recipe dropdown shows only one preview',await js(`document.querySelectorAll('${popup}').length`)===1);
      await js(`document.querySelector('[data-option-value="${second}"]').click()`);await delay(300);await close();
      check('recipe dropdown remains selectable',await js(`document.querySelector('.recipe-choice .studio-select').dataset.value`)===second);
      await run('ui.navigate',{workspace:'canvas'});
      await js("[...document.querySelectorAll('.palette-tabs button')].find(e=>e.textContent==='模块').click()");await hover('.palette-item');
      check('canvas module palette shows content',await js(`document.querySelector('${popup} .prompt-hover-text').textContent`)===text);
      const count=(await call('get_state')).counts.nodes;
      await js("document.querySelector('.palette-item').click()");await delay(350);
      check('click still adds one module node',(await call('get_state')).counts.nodes===count+1);
      await close();await hover('.palette-item');
      check('drag still carries original module payload',await js(`(()=>{const e=document.querySelector('.palette-item'),dataTransfer=new DataTransfer();e.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}));const p=JSON.parse(dataTransfer.getData('application/x-tugou'));return p.type==='module'&&p.id==='${module}'})()`));await waitClosed();
      check('drag dismisses preview',!await js(`!!document.querySelector('${popup}')`));
      await close();await js("[...document.querySelectorAll('.palette-tabs button')].find(e=>e.textContent==='配方').click()");await hover('.palette-item');
      check('canvas recipe palette shows compiled content',await js(`document.querySelector('${popup} .prompt-hover-text').textContent.includes('半身构图')`));
      await close();await require('./system-menu.cjs')(js,'切换深色主题');await hover('.palette-item');
      await delay(150);fs.writeFileSync(path.join(out,'recipe-dark.png'),(await w.webContents.capturePage()).toPNG());
      check('dark theme remains legible',await js(`document.documentElement.dataset.theme==='dark'&&getComputedStyle(document.querySelector('${popup} .prompt-hover-preview')).color===getComputedStyle(document.body).color`));
      await close();w.setSize(940,640);await delay(200);await hover('.palette-item');
      check('preview fits smaller window',await js(`(()=>{const r=document.querySelector('${popup}').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()`));
      check('no renderer errors',report.errors.length===0);finish(0);
    }catch(error){report.failure=error.stack;fs.writeFileSync(path.join(out,'failure.png'),(await w.webContents.capturePage()).toPNG());console.error(error);finish(1);}
  });
});
require(path.join(source,'desktop-main.cjs'));
