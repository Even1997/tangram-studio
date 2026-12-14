const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {app}=require('electron'),{setTimeout:delay}=require('node:timers/promises');
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js');
const out=path.resolve('test-results/modeling');
fs.mkdirSync(out,{recursive:true});
const profile=fs.mkdtempSync(path.join(fs.realpathSync(require('node:os').tmpdir()),'tangram-model-test-'));
process.env.TUGOU_DATA_DIR=profile;
const theme=process.env.TUGOU_MODEL_LIGHT?'light':'dark';
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({...require('../core/preference-values.cjs').defaults,theme,autoCheck:false,notifyTasks:false}));
const packaged=process.env.TUGOU_TEST_APP&&path.resolve(process.env.TUGOU_TEST_APP);
if(packaged)delete process.env.TUGOU_BUILD_DIR;else process.env.TUGOU_BUILD_DIR=path.join(out,'build');
process.argv.push('--mcp-enable');
if(process.platform==='darwin'){app.commandLine.appendSwitch('use-angle','swiftshader');app.commandLine.appendSwitch('enable-unsafe-swiftshader');}
const errors=[],report={profile,errors,checks:[],httpAttempts:0};
const localFetch=globalThis.fetch;
globalThis.fetch=async (resource,...args)=>{
  if(/^https?:/i.test(resource?.url||String(resource))){
    report.httpAttempts++;
    throw Error('离线建模验收禁止网络下载');
  }
  return localFetch(resource,...args);
};
const check=(name,v)=>{assert.ok(v,name);report.checks.push(name);};
const client=new Client({name:'modeling-acceptance',version:'1.0.0'});
const finish=code=>{fs.writeFileSync(path.join(out,packaged?'packaged.json':'acceptance.json'),JSON.stringify(report,null,2));app.exit(code);};
setTimeout(()=>{report.failure='timeout after '+(report.checks.at(-1)||'startup');console.error(report.failure);finish(1);},180000);
app.once('browser-window-created',(_,w)=>{
  w.webContents.session.enableNetworkEmulation({offline:true});
  w.webContents.setBackgroundThrottling(false);
  w.webContents.on('console-message',d=>{if(d.level==='error')errors.push(d.message);});
  w.webContents.once('did-finish-load',async()=>{
    const js=s=>w.webContents.executeJavaScript(s,true);
    async function until(f){
      for(let i=0;i<160;i++){if(await f())return;await delay(75);}
      throw Error('等待超时 '+f);
    }
    const wait=s=>until(()=>js(s));
    const snap=async name=>{
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      fs.writeFileSync(path.join(out,name+'.png'),(await w.capturePage()).toPNG());
    };
    try{
      w.showInactive();
      const descriptor=path.join(profile,'mcp-session.json');
      await until(()=>fs.existsSync(descriptor));
      const transport=new StdioClientTransport({command:process.env.TUGOU_MCP_BINARY?path.resolve(process.env.TUGOU_MCP_BINARY):process.execPath,args:[packaged?path.join(path.dirname(packaged),'core/mcp.cjs'):path.resolve('core/mcp.cjs'),'--session',descriptor],env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stderr:'pipe'});
      await client.connect(transport);
      const call=async(name,args={})=>{const r=await client.callTool({name,arguments:args});if(r.isError)throw Error(r.content[0].text);return r;};
      const value=async(...args)=>(await call(...args)).structuredContent;
      const state=()=>value('get_state');
      const run=async(command,args={})=>value('run_command',{command,args,expectedRevision:(await state()).revision});
      const data=async id=>(await value('get_object',{kind:'canvasNode',id})).object.data;
      const found=await value('list_commands',{domain:'modeling',schemas:true});
      check('MCP discovers 14 modeling schemas',found.commands.length===14&&found.commands.every(c=>c.inputSchema));
      const home='document.querySelector(\'[data-module="model3d"]\')';
      await wait(home+'&&!'+home+'.disabled');
      await snap('home-'+theme);
      await js(home+'.click()');
      await wait('!!document.querySelector("[data-model-view] canvas") && !document.querySelector(".model-actions button:last-child").disabled');
      const closeModel=()=>js('document.querySelector(".studio-tab.is-active .studio-tab-close").click()');
      check('home opens a temporary tab without a project',!(await state()).projectId&&await js('!!document.querySelector(".model-workspace")&&!document.querySelector(".canvas-workspace")'));
      await js("document.querySelector('.model-shapes button').click()");
      await wait('!!document.querySelector(".model-tree button[aria-pressed=true]")');
      await closeModel();
      await wait('!!document.querySelector(".model-status strong")');
      await js("document.querySelector('.model-status button:last-child').click()");
      await wait(home);
      check('closing leaves no project',!(await state()).projectId&&!(await js('window.tugou.list().then(items=>items.length)')));
      await js(home+'.click()');
      await wait('!!document.querySelector("[data-model-view] canvas") && !document.querySelector(".model-actions button:last-child").disabled');
      const press=label=>js(`[...document.querySelectorAll('.model-dialog button')].find(b=>b.textContent.trim()==='${label}').click()`);
      await press('齿轮');
      const canSave='!document.querySelector(".model-actions button:last-child").disabled';
      await wait('!!document.querySelector(".model-fields input[aria-label=齿数]") && '+canSave);
      await js(`(()=>{const el=document.querySelector('input[aria-label="齿数"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'20');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await wait('document.querySelector("[aria-label=建模指令]").value.includes("gear(20,") && '+canSave);
      check('gear parameters change the generated geometry',await js('document.querySelector(".model-size").textContent.includes("mm")'));
      await snap('gear-'+theme);
      const beforeResize=w.getSize();
      w.setSize(940,640);
      await until(()=>{const [cw,ch]=w.getContentSize();return js(`Math.abs(innerWidth-${cw})<=2 && Math.abs(innerHeight-${ch})<=2`);});
      await wait('document.querySelector("[data-model-view] canvas").clientHeight>100');
      await snap('tab-narrow-'+theme);
      check('standalone tab fits narrow window',await js('[...document.querySelectorAll(".model-toolbar,.model-actions,.model-studio,.model-inspector")].every(e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().bottom<=innerHeight)'));
      w.setSize(...beforeResize);
      await press('撤销');await press('撤销');
      await wait('!document.querySelector(".model-tree").innerText.includes("part1") && '+canSave);
      await press('曲线与面');await press('扫掠');
      await wait('document.querySelector(".model-tree").innerText.includes("part1") && !document.querySelector(".model-actions button:last-child").disabled');
      await press('检查模型');await wait('!!document.querySelector(".model-report")');
      await snap('check-'+theme);
      await wait(canSave);
      await press('保存模型');
      await until(async()=>{const s=await state();return s.counts?.models3d===1&&!s.dirty&&!s.modelEditor?.busy;});
      const savedFile=(await run('modeling.list')).models[0];
      check('first save creates a file without canvas nodes',savedFile.location==='file'&&(await state()).counts.nodes===0);
      const files=await run('directory.list',{search:'3D 建模'});
      check('model in real project directory',files.entries.some(e=>e.type==='model3d'&&e.entityId===savedFile.nodeId));
      await js('document.querySelector(".studio-tab-pin.is-home").click()');await wait(home);await js(home+'.click()');
      await wait('document.querySelectorAll(".studio-tab").length===2&&'+canSave);
      await press('齿轮');await wait('!!document.querySelector(".model-fields input[aria-label=齿数]") && '+canSave);
      await js('document.querySelectorAll(".studio-tab-trigger")[0].click()');
      await until(async()=> (await state()).modelEditor?.nodeId===savedFile.nodeId);
      await js('document.querySelectorAll(".studio-tab-trigger")[1].click()');
      await wait('!!document.querySelector(".model-fields input[aria-label=齿数]") && '+canSave);
      check('switching tabs retains edits without writing',(await run('modeling.list')).total===1);
      await closeModel();await wait('!!document.querySelector(".model-status strong")');await press('放弃修改');
      await until(async()=> (await state()).modelEditor?.nodeId===savedFile.nodeId);
      check('discard second draft preserves first file',(await run('modeling.list')).total===1&&(await state()).counts.nodes===0);
      await closeModel();
      await run('project.open',{id:(await state()).projectId});
      await run('workspace.show',{workspace:'directory'});
      const row=id=>'document.querySelector(\'.directory-browser [data-entry-id="'+id+'"]\')';
      for(const id of ['disk:3D 建模',files.entries.find(e=>e.type==='model3d').id]){
        await wait('!!'+row(id));await js(row(id)+'.click()');
      }
      await wait('!!document.querySelector(".model-workspace")&&'+canSave);
      check('directory opens original file',(await state()).modelEditor?.nodeId===savedFile.nodeId);
      await closeModel();
      await run('modeling.open',{nodeId:savedFile.nodeId});
      await wait('!!document.querySelector(".model-workspace")&&'+canSave);
      check('MCP opens saved model in tab',(await state()).workspace==='model3d'&&(await run('modeling.inspect',{nodeId:savedFile.nodeId})).parts.length===2);
      await closeModel();
      await run('directory.createFile',{type:'model3d',name:'独立盒子'});
      const boxFile=(await run('modeling.list',{search:'独立盒子'})).models[0];
      await run('modeling.edit',{nodeId:boxFile.nodeId,steps:[{op:'add',part:'box',expression:'box(20,10,5)'}]});
      check('MCP edits independent directory file',(await run('modeling.inspect',{nodeId:boxFile.nodeId})).parts.length===1&&(await state()).counts.nodes===0);
      await run('project.save');
      await run('project.create',{name:'建模验证'});
      await run('workspace.show',{workspace:'canvas'});
      const {id:nodeId}=await run('canvas.create',{type:'model3d',position:{x:70,y:120}});
      check('MCP curve reference',(await run('modeling.spec',{topic:'curves'})).spec.includes('sweep'));
      const {presets}=await run('modeling.presets');
      const initial=await run('modeling.edit',{nodeId,steps:[{op:'add',part:'base',expression:'box(200,120,20)'},{op:'add',part:'top',expression:'box(120,80,30) | move(0,0,25)'}]});
      const pattern=await run('modeling.check',{nodeId,steps:[
        {op:'add',part:'hole',expression:'cyl(5,100)'},{op:'subtract',part:'base',target:'hole'},
        {op:'mirror',part:'top',axis:'x'},{op:'linear',part:'top',count:2,xyz:[160,0,0]}]});
      check('typed boolean and linear array',!pattern.parts.hole&&pattern.parts.base.genus===1&&pattern.parts.top.size[0]===280);
      const radial=await run('modeling.check',{nodeId,steps:[{op:'radial',part:'top',count:4,radius:200,axis:'z'}]});
      check('typed circular pattern',radial.parts.top.components===4);
      await assert.rejects(run('modeling.edit',{nodeId,steps:[{op:'subtract',part:'base',target:'base'}]}));
      await assert.rejects(run('modeling.edit',{nodeId,steps:[{op:'linear',part:'top',count:2,xyz:[0,0,0]}]}));
      const preview=await call('run_command',{command:'modeling.preview',args:{nodeId}});
      check('direct model preview without director',preview.content.some(c=>c.type==='image')&&(await state()).counts.nodes===1);
      const match=await run('modeling.list',{search:'TOP'});
      check('discover named parts without guessing node IDs',match.total===1&&match.models[0].nodeId===nodeId&&match.models[0].matches[0]==='top');
      await run('modeling.open',{nodeId,part:'top'});
      const live='!!document.querySelector("[data-model-view] canvas") && ![...document.querySelectorAll(".model-actions button")].at(-1).disabled';
      await wait(live);
      check('MCP opens and focuses selected part',(await run('modeling.inspect',{nodeId})).editor.selected==='top');
      await js('window.modelViewportBefore=document.querySelector("[data-model-view] canvas");true');
      const steps=[{op:'move',part:'top',xyz:[0,0,30]},{op:'material',part:'top',color:'#468acc'},{op:'append',part:'top',expression:'cut(cyl(12,200))'}];
      const initialPreview=(await data(nodeId)).design.preview;
      const trial=await run('modeling.check',{nodeId,steps});
      const trialPng=await call('run_command',{command:'modeling.render',args:{nodeId,steps,view:'iso',size:384}});
      const meta=JSON.parse(trialPng.content.find(c=>c.type==='text').text);
      check('trial does not modify scene or revision',trial.trial&&meta.trial&&meta.revision===match.revision&&(await state()).revision===match.revision&&(await data(nodeId)).design.resource===initial.resource);
      await assert.rejects(run('modeling.check',{nodeId,recipe:presets[0],steps}));
      const edited=await value('run_command',{command:'modeling.edit',args:{nodeId,steps},expectedRevision:meta.revision});
      const updated=(await data(nodeId)).design;
      check('MCP refreshed canvas preview',!!initialPreview&&initialPreview!==updated.preview&&updated.preview.endsWith('.png'));
      assert.deepEqual(meta.modelSizeMm,updated.size);
      check('trial matches committed geometry',trial.parts.top.tris===edited.parts.find(p=>p.id==='top').triangles);
      await assert.rejects(value('run_command',{command:'modeling.edit',args:{nodeId,steps},expectedRevision:meta.revision}));
      const part=(model,id)=>model.parts.find(p=>p.id===id);
      assert.deepEqual(part(edited,'base'),part(initial,'base'));
      check('AI changes only top geometry',part(edited,'top').max[2]===70&&part(edited,'top').triangles>part(initial,'top').triangles);
      await wait('document.querySelector(".model-size")?.textContent.includes("80 mm") && '+live);
      check('live changes preserve selection and viewport',await js('window.modelViewportBefore===document.querySelector("[data-model-view] canvas")')&&(await run('modeling.inspect',{nodeId})).editor.selected==='top');
      await wait('document.documentElement.dataset.theme==="'+theme+'"');
      await snap('parts-'+theme);
      const windowSize=w.getSize();
      for(const [width,height] of [[940,640],windowSize]){
        w.setSize(width,height);
        await until(()=>{const [cw,ch]=w.getContentSize();return js(`Math.abs(innerWidth-${cw})<=2 && Math.abs(innerHeight-${ch})<=2`);});
        await wait(`(()=>{const c=document.querySelector('[data-model-view] canvas');return c.clientHeight>100&&Math.abs(c.width-c.clientWidth*Math.min(devicePixelRatio,2))<2;})()`);
        await snap('editor-'+theme+'-'+width);
        check('full height independent model preview '+width,await js(`(()=>{
          const dialog=document.querySelector('.model-dialog'),view=dialog.querySelector('[data-model-view] canvas');
          return !dialog.querySelector('[aria-label="建模要求"],[aria-label="目标导演台"]')&&!/AI 编辑|导演台/.test(dialog.textContent)
            && Math.abs(view.clientHeight-dialog.querySelector('.model-studio').clientHeight)<2;
        })()`));
        check('3D layout fits '+width,await js(`[...document.querySelectorAll('.model-parts,.model-inspector,.model-actions,.model-studio')].every(e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().bottom<=innerHeight)`));
      }
      await js(`[...document.querySelectorAll('.model-dialog button')].find(b=>b.textContent==='复制').click()`);
      await until(async()=>(await run('modeling.inspect',{nodeId})).editor?.dirty);
      await assert.rejects(run('modeling.edit',{nodeId,steps:[{op:'remove',part:'base'}]}),/未保存/);
      check('MCP refuses to overwrite the live draft',(await data(nodeId)).design.resource===edited.resource);
      await js(`[...document.querySelectorAll('.model-dialog button')].find(b=>b.textContent==='撤销').click()`);
      await js(`document.querySelector('.model-dialog .ant-modal-close').click()`);
      await wait('!document.querySelector(".model-dialog")');
      const recipe=presets[0];
      const before=await run('modeling.build',{nodeId,recipe});
      const inspect=await run('modeling.check',{nodeId,part:'stand'});
      check('MCP topology and thickness',inspect.parts.stand.watertight&&inspect.facts.features.wall_thickness.min>0);
      const native=await call('run_command',{command:'modeling.render',args:{nodeId,part:'stand',view:'front',size:512}});
      check('native part render',native.content.some(c=>c.type==='image'&&c.data.startsWith('iVBOR')));
      await run('modeling.tx',{nodeId,action:'checkpoint',tag:'展台'});
      const {directorId,id}=await run('modeling.send',{nodeId});
      await run('scene.frame.set',{nodeId:directorId,time:0});
      await run('scene.object.update',{nodeId:directorId,id,patch:{position:[.05,0,0]}});
      await run('scene.frame.set',{nodeId:directorId,time:1});
      const second=await run('modeling.send',{nodeId});
      await run('canvas.update',{id:second.directorId,position:{x:440,y:480}});
      const snapshot=(await data(second.directorId)).scene;
      const originalScene=(await data(directorId)).scene;
      recipe.params[0].value=300;
      const after=await run('modeling.build',{nodeId,recipe});
      const scene=async()=>(await data(directorId)).scene;
      assert.deepEqual(await scene(),originalScene);
      assert.deepEqual((await data(second.directorId)).scene,snapshot);
      check('rebuild leaves both scenes and animation untouched',before.resource!==after.resource);
      const resend=await run('modeling.send',{nodeId,directorId});
      const changed=await scene();
      assert.deepEqual((await data(second.directorId)).scene,snapshot);
      check('explicit send updates only the requested scene without duplication',resend.id===id&&changed.objects.length===1&&changed.objects[0].resource===after.resource);
      check('changed mesh, preserved motion',before.resource!==after.resource&&changed.frames.every(f=>f.objects[0].resource===after.resource)&&changed.frames[1].objects[0].position[0]===.05);
      await run('history.undo');check('atomic undo',(await scene()).objects[0].resource===before.resource);
      await run('history.redo');check('atomic redo',(await scene()).objects[0].resource===after.resource);
      const invalid=await state();
      await assert.rejects(run('modeling.build',{nodeId,recipe:{name:'invalid',source:'p = nothing(1)'}}));
      await assert.rejects(run('modeling.build',{nodeId,recipe:{name:'invalid',source:'p = load("outside.glb")'}}));
      check('rejected invalid model without mutation',(await state()).revision===invalid.revision);
      for(const format of ['glb','obj','stl','3mf','step','svg','png']){
        const args={nodeId,format,path:'stand.'+format};
        const file=await run('modeling.export',args),bytes=fs.readFileSync(file.path);
        check(format+' export',bytes.length===file.bytes&&bytes.length>100);
        if(format==='glb'){
          const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js'),{Box3,Vector3}=await import('three');
          const glb=await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'');
          const size=new Box3().setFromObject(glb.scene).getSize(new Vector3());
          check('GLB physical scale and metalness',Math.abs(size.x-.3)<.00001&&Math.abs(size.y-.04)<.00001&&Math.abs(glb.scene.children[0].material.metalness-.45)<.001);
        }
      }
      await assert.rejects(run('modeling.import',{nodeId,path:'../stand.obj'}));
      await assert.rejects(run('modeling.export',{nodeId,format:'obj',path:'../stand.obj'}));
      await assert.rejects(run('modeling.export',{nodeId,format:'obj',path:'stand.obj'}));
      const image=await call('run_command',{command:'scene.preview',args:{nodeId:directorId,maxSize:512,time:.5}});
      check('renderer can load generated GLB',image.content.some(c=>c.type==='image'&&c.data.length>500));
      const capture=await run('scene.capture',{nodeId:directorId,maxSize:512});
      check('still frame becomes a canvas asset',!!capture.assetId);
      const recording=await run('scene.record',{requestId:'model-recording',nodeId:directorId,duration:1,maxSize:512});
      await run('task.wait',{id:recording.taskId,timeoutMs:15000});
      const task=await run('task.get',{id:recording.taskId});
      assert.equal(task.status,'completed',task.message);
      const {result}=await run('task.result',{id:recording.taskId});
      const asset=(await value('get_object',{kind:'asset',id:result.assetIds[0]})).object;
      check('one second video recording',asset.kind==='video');
      report.recording=asset.resource;
      const decoded=await js(`(async()=>{
        const video=document.createElement('video');video.muted=true;video.crossOrigin='anonymous';
        video.src='tugou-media://original/${asset.resource}';
        const wait=event=>new Promise((ok,fail)=>{video.onerror=()=>fail(Error('解码失败'));video.addEventListener(event,()=>ok(),{once:true});});
        await wait('loadeddata');
        const canvas=document.createElement('canvas');canvas.width=128;canvas.height=72;
        const capture=()=>{canvas.getContext('2d').drawImage(video,0,0,128,72);return canvas.toDataURL();};
        const first=capture();video.currentTime=.95;await wait('seeked');
        return video.duration>=.99&&video.duration<=1.05&&video.videoWidth===512&&capture()!==first;
      })()`);
      check('video decodes with distinct start and end frames',decoded);
      await run('project.save');
      await run('project.open',{id:(await state()).projectId});
      check('saved recipe survives reopening',(await data(nodeId)).design.recipe.params[0].value===300);
      await run('workspace.show',{workspace:'canvas'});
      await run('canvas.viewport',{x:30,y:30,zoom:1});
      const selector=`document.querySelector('[data-id="${nodeId}"] .node-empty')`;
      await wait(selector+'!==null');await js(selector+'.click()');
      const ready='!!document.querySelector("[data-model-view] canvas") && ![...document.querySelectorAll(".model-actions button")].at(-1).disabled';
      await wait(ready);check('editor uses saved geometry',await js('document.querySelector(".model-size").innerText.includes("300")'));
      const click=label=>js(`[...document.querySelectorAll('.model-dialog button')].find(b=>b.textContent.trim()==='${label}').click()`);
      await click('双层展架');
      await wait('document.querySelector(".model-size").textContent.includes("240") && '+ready);
      await click('撤销');await wait('document.querySelector(".model-size").textContent.includes("300") && '+ready);
      await click('重做');await wait('document.querySelector(".model-size").textContent.includes("240") && '+ready);
      check('editor undo redo across template changes',true);
      await snap('model-'+theme);
      await js(`[...document.querySelectorAll('.model-parts button')].find(b=>b.textContent.startsWith('top')).click()`);
      await js(`(()=>{const el=document.querySelector('input[aria-label="部件 Z"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'10');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await click('应用变换');
      await wait('document.querySelector(".model-size").textContent.includes("60 mm") && '+ready);
      await click('保存模型');await wait('!document.querySelector(".model-dialog")');
      const saved=await data(nodeId);
      check('manual transform and thumbnail saved independently',!!saved.design.preview&&saved.design.resource!==after.resource&&!await js('!!document.querySelector(".scene-dialog")'));
      assert.deepEqual(await scene(),changed);
      assert.deepEqual((await data(second.directorId)).scene,snapshot);
      const directorButton=`document.querySelector('[data-id="${directorId}"] [aria-label="打开导演台"]')`;
      await wait(directorButton+'!==null');await js(directorButton+'.click()');
      await wait('!!document.querySelector("[data-scene-view] canvas")');
      await wait('![...document.querySelectorAll("button")].find(b=>b.textContent==="截图送入画布")?.disabled');
      for(const [width,height] of [windowSize,[940,640]]){
        w.setSize(width,height);
        await until(()=>{const [cw,ch]=w.getContentSize();return js(`Math.abs(innerWidth-${cw})<=2 && Math.abs(innerHeight-${ch})<=2`);});
        await wait(`(()=>{const c=document.querySelector('[data-scene-view] canvas'),host=c.parentElement;
          return c.clientWidth>200 && Math.abs(c.clientWidth-Math.min(host.clientWidth,host.clientHeight*c.width/c.height))<2;
        })()`);
        await snap('director-'+theme+'-'+width);
        check('director preview and actions fit '+width,await js(`(()=>{
          const dialog=document.querySelector('.scene-dialog'),rect=e=>e.getBoundingClientRect();
          const seconds=rect(dialog.querySelector('[aria-label="录制秒数"]')),record=rect(dialog.querySelector('.model-actions button:last-child'));
          const canvas=rect(dialog.querySelector('canvas'));
          return Math.abs(canvas.width/canvas.height-16/9)<.01 && Math.abs(seconds.top-record.top)<7 && record.bottom<=innerHeight &&
            [...dialog.querySelectorAll('.scene-tools,.model-toolbar,.model-actions,aside')].every(e=>e.scrollWidth<=e.clientWidth+1);
        })()`));
      }
      await js(`document.querySelectorAll('.scene-dialog details summary').forEach(s=>s.click())`);
      await wait(`document.querySelector('.scene-dialog aside').scrollHeight>document.querySelector('.scene-dialog aside').clientHeight`);
      await js(`const side=document.querySelector('.scene-dialog aside');side.scrollTop=side.scrollHeight`);
      await snap('director-settings-'+theme);
      check('animation controls stay accessible above recording bar',await js(`(()=>{
        const slider=document.querySelector('[aria-label="动画预览"]').getBoundingClientRect();
        return slider.width>0 && slider.top>0 && slider.bottom<=document.querySelector('.scene-dialog footer').getBoundingClientRect().top;
      })()`));
      await js('document.querySelector("[data-scene-view]").closest(".ant-modal").querySelector(".ant-modal-close").click()');
      await wait('!document.querySelector("[role=dialog]")');
      await run('modeling.edit',{nodeId,steps:[{op:'move',part:'top',xyz:[0,0,20]}]});
      check('MCP edit keeps previous scene resources',(await scene()).objects[0].resource===after.resource&&(await data(second.directorId)).scene.objects[0].resource===before.resource);
      await run('modeling.tx',{nodeId,action:'rollback',tag:'展台'});
      check('restore checkpoint after reopening',(await data(nodeId)).design.recipe.params[0].value===200);
      await run('modeling.tx',{nodeId,action:'drop',tag:'展台'});
      const {id:other}=await run('canvas.create',{type:'model3d',position:{x:1200,y:600}});
      for(const ext of ['obj','glb','stl']){
        const imported=await run('modeling.import',{nodeId:other,path:'stand.'+ext});
        check('import '+ext,imported.recipe.assets.length===imported.parts.length);
      }
      await run('project.save');
      await run('project.open',{id:(await state()).projectId});
      const imported=await run('modeling.edit',{nodeId:other,steps:[{op:'move',part:'mesh2',xyz:[0,0,50]}]});
      check('imported meshes remain editable after reopening',imported.parts.length===3&&part(imported,'mesh2').min[2]>20);
      check('offline first run and MCP require no download or engine cache',!report.httpAttempts&&!fs.existsSync(path.join(profile,'components','sculta')));
      check('no renderer errors',!errors.length);
      await client.close();finish(0);
    }catch(e){
      report.failure=e.stack||String(e);console.error(report.failure);report.status=await js('document.querySelector(".model-status")?.textContent').catch(()=>null);
      await snap('failure').catch(()=>{});finish(1);
    }
  });
});
try{require(packaged||'../desktop-main.cjs');}catch(error){report.failure=error.stack;console.error(error);finish(1);}
