const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),http=require('node:http');
const {app}=require('electron'),{setTimeout:delay}=require('node:timers/promises');
const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js');
const out=path.resolve('test-results/modeling');
const profile=fs.mkdtempSync(path.join(fs.realpathSync(require('node:os').tmpdir()),'tangram-model-test-'));
process.env.TUGOU_DATA_DIR=profile;
const theme=process.env.TUGOU_MODEL_LIGHT?'light':'dark';
fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({...require('../core/preference-values.cjs').defaults,theme,autoCheck:false,notifyTasks:false}));
const packaged=process.env.TUGOU_TEST_APP;
if(packaged)delete process.env.TUGOU_BUILD_DIR;else process.env.TUGOU_BUILD_DIR=path.join(out,'build');
process.argv.push('--mcp-enable');
if(process.platform==='darwin'){app.commandLine.appendSwitch('use-angle','swiftshader');app.commandLine.appendSwitch('enable-unsafe-swiftshader');}
const errors=[],report={profile,errors,checks:[]};
const check=(name,v)=>{assert.ok(v,name);report.checks.push(name);};
const client=new Client({name:'modeling-acceptance',version:'1.0.0'});
const finish=code=>{fs.writeFileSync(path.join(out,packaged?'packaged.json':'acceptance.json'),JSON.stringify(report,null,2));app.exit(code);};
setTimeout(()=>finish(1),110000);
app.once('browser-window-created',(_,w)=>{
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
      const transport=new StdioClientTransport({command:process.env.TUGOU_MCP_BINARY||process.execPath,args:[packaged?path.join(path.dirname(packaged),'core/mcp.cjs'):path.resolve('core/mcp.cjs'),'--session',descriptor],env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stderr:'pipe'});
      await client.connect(transport);
      const call=async(name,args={})=>{const r=await client.callTool({name,arguments:args});if(r.isError)throw Error(r.content[0].text);return r;};
      const value=async(...args)=>(await call(...args)).structuredContent;
      const state=()=>value('get_state');
      const run=async(command,args={})=>value('run_command',{command,args,expectedRevision:(await state()).revision});
      const data=async id=>(await value('get_object',{kind:'canvasNode',id})).object.data;
      const found=await value('list_commands',{domain:'modeling',schemas:true});
      check('MCP discovers eight modeling schemas',found.commands.length===8&&found.commands.every(c=>c.inputSchema));
      await run('project.create',{name:'建模验证'});
      await run('workspace.show',{workspace:'canvas'});
      const {id:nodeId}=await run('canvas.create',{type:'model3d',position:{x:70,y:120}});
      const {presets}=await run('modeling.presets');
      const initial=await run('modeling.edit',{nodeId,steps:[{op:'add',part:'base',expression:'box(200,120,20)'},{op:'add',part:'top',expression:'box(120,80,30) | move(0,0,25)'}]});
      const preview=await call('run_command',{command:'modeling.preview',args:{nodeId}});
      check('direct model preview without director',preview.content.some(c=>c.type==='image')&&(await state()).counts.nodes===1);
      await run('modeling.open',{nodeId});
      const live='!!document.querySelector("[data-model-view] canvas") && ![...document.querySelectorAll(".model-actions button")].at(-1).disabled';
      await wait(live);
      await js(`[...document.querySelectorAll('.model-parts button')].find(b=>b.textContent.startsWith('top')).click()`);
      await until(async()=>(await run('modeling.inspect',{nodeId})).editor?.selected==='top');
      const edited=await run('modeling.edit',{nodeId,steps:[{op:'move',part:'top',xyz:[0,0,30]},{op:'material',part:'top',color:'#468acc'},{op:'append',part:'top',expression:'cut(cyl(12,200))'}]});
      const part=(model,id)=>model.parts.find(p=>p.id===id);
      assert.deepEqual(part(edited,'base'),part(initial,'base'));
      check('AI changes only top geometry',part(edited,'top').max[2]===70&&part(edited,'top').triangles>part(initial,'top').triangles);
      await wait('document.querySelector(".model-size")?.textContent.includes("80 mm") && '+live);
      await js(`[...document.querySelectorAll('.model-parts button')].find(b=>b.textContent.startsWith('top')).click()`);
      await wait('document.documentElement.dataset.theme==="'+theme+'"');
      await snap('parts-'+theme);
      const windowSize=w.getSize();
      for(const [width,height] of [[940,640],windowSize]){
        w.setSize(width,height);
        await until(()=>{const [cw,ch]=w.getContentSize();return js(`Math.abs(innerWidth-${cw})<=2 && Math.abs(innerHeight-${ch})<=2`);});
        await wait(`(()=>{const c=document.querySelector('[data-model-view] canvas');return c.clientHeight>100&&Math.abs(c.width-c.clientWidth*Math.min(devicePixelRatio,2))<2;})()`);
        await snap('editor-'+theme+'-'+width);
        check('3D layout fits '+width,await js(`[...document.querySelectorAll('.model-parts,.model-inspector,.model-actions,.model-command,.model-studio')].every(e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().bottom<=innerHeight)`));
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
      const {directorId,id}=await run('modeling.send',{nodeId});
      await run('scene.frame.set',{nodeId:directorId,time:0});
      await run('scene.object.update',{nodeId:directorId,id,patch:{position:[.05,0,0]}});
      await run('scene.frame.set',{nodeId:directorId,time:1});
      recipe.params[0].value=300;
      const after=await run('modeling.build',{nodeId,recipe});
      const scene=async()=>(await data(directorId)).scene;
      const changed=await scene();
      check('changed mesh, preserved motion',before.resource!==after.resource&&changed.frames.every(f=>f.objects[0].resource===after.resource)&&changed.frames[1].objects[0].position[0]===.05);
      await run('history.undo');check('atomic undo',(await scene()).objects[0].resource===before.resource);
      await run('history.redo');check('atomic redo',(await scene()).objects[0].resource===after.resource);
      const invalid=await state();
      await assert.rejects(run('modeling.build',{nodeId,recipe:{name:'invalid',source:'p = nothing(1)'}}));
      await assert.rejects(run('modeling.build',{nodeId,recipe:{name:'invalid',source:'p = load("outside.glb")'}}));
      check('rejected invalid model without mutation',(await state()).revision===invalid.revision);
      for(const format of ['glb','obj','stl','3mf']){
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
      const server=http.createServer(async(req,res)=>{
        let raw='';for await(const chunk of req)raw+=chunk;
        const ok=req.url==='/v1/chat/completions'&&raw.includes('换成双层')&&raw.includes('300');
        const local=raw.includes('仅允许编辑选中部件 top')&&raw.includes('上移十毫米');
        const reply=local?{steps:[{op:'move',part:'top',xyz:[0,0,10]}]}:ok?presets[2]:null;
        res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)}}]}));
      });
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
      await js(`tugou.saveConnection({baseUrl:'http://127.0.0.1:${server.address().port}/v1',apiKey:'fixture',textModel:'fixture',analysisModel:'fixture'})`);
      await run('workspace.show',{workspace:'canvas'});
      await run('canvas.viewport',{x:30,y:30,zoom:1});
      const selector=`document.querySelector('[data-id="${nodeId}"] .node-empty')`;
      await wait(selector+'!==null');await js('document.querySelector(\'[title="打开 3D 编辑器"]\').click()');
      const ready='!!document.querySelector("[data-model-view] canvas") && ![...document.querySelectorAll(".model-actions button")].at(-1).disabled';
      await wait(ready);check('editor uses saved geometry',await js('document.querySelector(".model-size").innerText.includes("300")'));
      const click=label=>js(`[...document.querySelectorAll('.model-dialog button')].find(b=>b.textContent.trim()==='${label}').click()`);
      await js(`(()=>{const el=document.querySelector('textarea[aria-label="建模要求"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'换成双层');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await wait('!document.querySelector(".model-command button").disabled');
      await click('AI 建模');
      await wait('document.querySelector(".model-size").textContent.includes("240") && '+ready);
      check('AI request includes previous recipe and user instruction',true);
      await click('撤销');await wait('document.querySelector(".model-size").textContent.includes("300") && '+ready);
      await click('重做');await wait('document.querySelector(".model-size").textContent.includes("240") && '+ready);
      check('editor undo redo across AI changes',true);
      await snap('model-'+theme);
      await js(`[...document.querySelectorAll('.model-parts button')].find(b=>b.textContent.startsWith('top')).click()`);
      await js(`(()=>{const el=document.querySelector('textarea[aria-label="建模要求"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'上移十毫米');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await wait('!document.querySelector(".model-command button").disabled');
      await click('AI 修改部件');
      await wait('document.querySelector(".model-size").textContent.includes("60 mm") && '+ready);
      check('selected part prompt executes a local operation',true);
      server.close();
      await click('保存并送入导演台');await wait('!!document.querySelector("[data-scene-view] canvas")');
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
      const saved=await data(nodeId);
      check('saved thumbnail and same linked object',!!saved.design.preview&&(await scene()).objects[0].resource===saved.design.resource);
      check('no renderer errors',!errors.length);
      await client.close();finish(0);
    }catch(e){
      report.failure=e.stack||String(e);report.status=await js('document.querySelector(".model-status")?.textContent').catch(()=>null);
      await snap('failure').catch(()=>{});finish(1);
    }
  });
});
require(packaged||'../desktop-main.cjs');
