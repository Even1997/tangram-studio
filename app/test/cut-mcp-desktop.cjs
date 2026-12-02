// Exercise the bundled editor with a fresh profile and an empty component channel.
const {app,BrowserWindow} = require('electron');
const {Client} = require('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport} = require('@modelcontextprotocol/sdk/client/stdio.js');
const fs = require('node:fs'),path = require('node:path'),os = require('node:os');
const {execFileSync} = require('node:child_process');
const {once} = require('node:events');
const assert = require('node:assert/strict');

const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'cut-mcp-test-'));
const appData = path.join(root,'appData');
const profile = path.join(root,'profile');
const candidate = require('../core/cut-channel.json').offer;
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
process.env.TUGOU_DATA_DIR = profile;
fs.mkdirSync(appData,{recursive:true});
app.setPath('appData',appData);
process.argv.push('--mcp-enable');
require('../core/desktop-platform.cjs').defaultProjectParents = () => [root];
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
app.once('browser-window-created',(_,win) => win.webContents.once('did-finish-load',async () => {
  const client = new Client({name:'cut-lifecycle',version:'1'});
  try {
    const session = path.join(profile,'mcp-session.json');
    for(let i=0;i<100 && !fs.existsSync(session);i++) await delay(100);
    await client.connect(new StdioClientTransport({command:process.execPath,
      args:[require.resolve('../core/mcp.cjs'),'--session',session],
      env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stderr:'pipe'}));
    const call = async (name,args={}) => {
      const res = await client.callTool({name,arguments:args});
      if (res.isError) throw Error(res.structuredContent?.error?.message || JSON.stringify(res.content));
      return res.structuredContent;
    };
    const run = async (command,args={}) => call('run_command',{command,args,expectedRevision:(await call('get_state')).revision});
    const catalog = () => call('list_commands',{domain:'cut'});
    const js = script => win.webContents.executeJavaScript(script);
    const change = action => js("window.tugou.studioAction('cut',"+JSON.stringify(action)+")");
    const list = await catalog();
    assert.deepEqual(list.commands.map(c=>c.name).sort(),candidate.mcp.map(c=>c.name).sort());
    assert.equal((await js('window.tugou.listStudios()'))[0].mcp.length,list.total);
    assert.ok(!fs.existsSync(path.join(profile,'studio-components','cut','builtin')),'MCP 发现不应加载编辑器');
    const project = await run('project.create',{name:'剪辑 MCP 验收'});
    const dir = await js('window.tugou.open('+JSON.stringify(project.projectId)+').then(p=>p.diskFolder)');
    const portrait=process.env.CUT_QA_PORTRAIT;
    const fixture=portrait ? ['-loop','1','-framerate','30','-i',portrait] : ['-f','lavfi','-i','testsrc2=size=320x180:rate=30'];
    execFileSync('ffmpeg',['-loglevel','error',...fixture,
      '-f','lavfi','-i','sine=frequency=440','-t','2',...(portrait?['-vf','crop=256:256:90:0,scale=180:180,pad=320:180:70:0']:[]),'-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',path.join(dir,'测试镜头.mp4')]);
    assert.deepEqual((await run('cut.timeline.list')).timelines,[]);
    const payload={name:'初剪',width:1920,height:1080,fps:30};
    const one=await run('cut.timeline.create',payload);
    await run('cut.timeline.create',{...payload,name:'竖屏',width:1440,height:2560});
    const rows=(await run('cut.timeline.list')).timelines;
    assert.equal(rows.length,2);
    const vertical=rows.find(row=>row.name==='竖屏');
    assert.deepEqual([vertical.width,vertical.height],[1440,2560]);
    assert.equal((await run('cut.timeline.open',{timelineId:one.timelineId})).timelineId,one.timelineId);
    const source = (await run('cut.media.list')).items.find(x=>x.name==='测试镜头.mp4');
    assert.ok(source);
    if(candidate.mcp.find(c=>c.name==='cut.media.list')?.properties.folder){
      fs.mkdirSync(path.join(dir,'镜头','空目录'),{recursive:true});
      fs.copyFileSync(path.join(dir,'测试镜头.mp4'),path.join(dir,'镜头','近景.mp4'));
      const rootFiles=await run('cut.media.list',{folder:''});
      assert.ok(rootFiles.folders.includes('镜头'));
      assert.ok(!rootFiles.items.some(i=>i.name==='近景.mp4'));
      const nested=await run('cut.media.list',{folder:'镜头'});
      assert.deepEqual(nested.folders,['镜头/空目录']);
      assert.equal(nested.items[0].diskRelative,'镜头/近景.mp4');
      assert.equal((await run('cut.media.list',{folder:'镜头/空目录'})).total,0);
      await assert.rejects(run('cut.media.list',{folder:'../'}),/没有这个文件夹/);
    }
    const empty = await run('cut.timeline.get');
    const append = await run('cut.clip.append',{mediaId:source.id,timelineRevision:empty.timelineRevision});
    const before = await run('cut.timeline.get');
    const clipWindow=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/editor/'));
    const inspect=script=>clipWindow.webContents.executeJavaScript(script);
    const timecode="document.querySelector('button.font-mono > span.text-primary')?.textContent";
    clipWindow.show();clipWindow.focus();
    const initialTime=await inspect(timecode);
    assert.ok(initialTime);
    clipWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Right'});
    clipWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Right'});
    for(let i=0;i<80 && await inspect(timecode)===initialTime;i++)await delay(50);
    const position=await inspect(timecode);
    assert.notEqual(position,initialTime);
    await js("window.tugou.settings('save',{theme:'light',language:'en',followSystemLanguage:false})");
    for(let i=0;i<80 && await inspect("document.documentElement.lang")!=='en';i++)await delay(50);
    assert.equal(await inspect("document.documentElement.lang"),'en');
    assert.equal(await inspect(timecode),position);
    assert.deepEqual((await run('cut.timeline.get')).clips,before.clips);
    await js("window.tugou.settings('save',{theme:'dark',language:'zh-CN'})");
    const video = before.clips.find(c=>c.type==='video');
    assert.ok(append.clipIds.includes(video.id));
    const trim = {clipId:video.id,edge:'end',frames:15};
    await assert.rejects(run('cut.clip.trim',{...trim,timelineRevision:empty.timelineRevision}),/时间线已变化/);
    await assert.rejects(run('cut.clip.trim',{...trim,frames:video.durationInFrames,timelineRevision:before.timelineRevision}),/保留一帧/);
    const trimmed = await run('cut.clip.trim',{...trim,timelineRevision:before.timelineRevision});
    assert.equal(trimmed.trimmedFrames,15);
    const after = await run('cut.timeline.get');
    assert.ok(after.clips.some(c=>c.type==='audio'));
    assert.ok(after.clips.every(c=>c.durationInFrames===video.durationInFrames-15));
    let saved = after;
    if (list.commands.some(c=>c.name==='cut.timeline.edit')) {
      const {nativeImage} = require('electron');
      const image = async (command,args) => {
        const res = await client.callTool({name:'run_command',arguments:{command,args}});
        assert.ok(!res.isError,JSON.stringify(res.content).slice(0,500));
        const block = res.content.find(x=>x.type==='image');
        assert.equal(block?.mimeType,'image/png');
        const decoded = nativeImage.createFromBuffer(Buffer.from(block.data,'base64'));
        assert.ok(!decoded.isEmpty());
        return decoded;
      };
      const info = await run('cut.media.inspect',{mediaId:source.id});
      assert.equal(info.width,320);
      assert.equal(info.height,180);
      assert.ok(Math.abs(info.durationSeconds-2)<0.1);
      const still = await image('cut.media.frame',{mediaId:source.id,seconds:0.5});
      assert.deepEqual(still.getSize(),{width:320,height:180});
      const current = () => run('cut.timeline.get');
      const batch = async steps => run('cut.timeline.edit',{timelineRevision:(await current()).timelineRevision,steps});
      const preview = async frames => image('cut.timeline.preview',{timelineRevision:(await current()).timelineRevision,frames});
      const initial = await preview([1]);
      const undo = async () => run('cut.timeline.undo',{timelineRevision:(await current()).timelineRevision});
      if(portrait){
        await batch([{op:'beauty.set',clipId:video.id,smooth:75,brighten:85}]);
        assert.deepEqual((await current()).clips.find(c=>c.id===video.id).beauty,{enabled:true,smooth:75,brighten:85});
        const editedFace=await preview([1]);
        const baseline=initial.toBitmap(),edited=editedFace.toBitmap();
        let changed=0, totalDelta=0;
        for(let offset=0;offset<baseline.length;offset+=4){
          const delta=edited[offset+1]-baseline[offset+1];
          if(delta>2)changed++;
          totalDelta+=delta;
        }
        console.log(JSON.stringify({beautyPreview:{changed,totalDelta,size:initial.getSize()}}));
        fs.writeFileSync(path.join(root,'before.png'),initial.toPNG());
        fs.writeFileSync(path.join(root,'after.png'),editedFace.toPNG());
        assert.ok(changed>30 && totalDelta>300,'美颜应使人脸区域变亮');
        await undo();
        assert.deepEqual((await preview([1])).toBitmap(),baseline);
      }
      const audio = after.clips.find(c=>c.type==='audio');
      const addTitle = [{op:'track.create',kind:'video',name:'字幕'},
        {op:'text.add',role:'caption',trackId:'$1',from:0,durationInFrames:15,text:'Tangram',style:{fontSize:100,color:'#ffffff'}},
        {op:'text.set',clipId:'$2',text:'CUT',style:{color:'#ff0000'}},
        {op:'audio.set',clipId:audio.id,gainDb:-6,fadeInSeconds:0.1,fadeOutSeconds:0.1}];
      await assert.rejects(batch([...addTitle,{op:'clip.delete',clipId:'missing'}]),/找不到/);
      assert.deepEqual((await current()).clips,after.clips);
      assert.deepEqual((await current()).tracks,after.tracks);
      const edited = await batch(addTitle);
      assert.equal((await current()).clips.find(c=>c.type==='text').text,'CUT');
      const updated = await preview([1]);
      assert.notDeepEqual(updated.toBitmap(),initial.toBitmap());
      const board = await preview([1,20,30]);
      assert.equal(board.getSize().width,720);
      await undo();
      assert.deepEqual((await current()).clips,after.clips);
      assert.deepEqual((await current()).tracks,after.tracks);
      await assert.rejects(run('cut.timeline.edit',{timelineRevision:edited.timelineRevision,steps:addTitle}),/时间线已变化/);
      await batch([{op:'track.set',trackId:video.trackId,locked:true}]);
      await assert.rejects(batch([{op:'clip.delete',clipId:video.id}]),/锁定/);
      await undo();
      const v = after.clips.find(c=>c.type==='video');
      const split = await batch([{op:'clip.split',clipId:v.id,frame:10},
        {op:'clip.move',clipId:'$1',from:60},{op:'clip.duplicate',clipId:'$2',from:120},
        {op:'clip.delete',clipId:'$2',ripple:true}]);
      assert.equal(split.results.length,4);
      await undo();
      assert.deepEqual((await current()).clips,after.clips);
      await batch([{op:'track.create',kind:'video'}, {op:'clip.insert',trackId:'$1',mediaId:source.id,from:60,sourceIn:5,durationInFrames:10}]);
      assert.ok((await current()).clips.some(c=>c.type==='video' && c.from===60 && c.durationInFrames===10 && c.sourceStart>0));
      await undo();
      await batch(addTitle);
      saved = await current();
      assert.equal(saved.clips.find(c=>c.id===audio.id).gainDb,-6);
      const cut = BrowserWindow.getAllWindows().find(w=>w.getTitle().includes('剪辑工作室'));
      // Make a real editor change while this MCP client still holds its last revision.
      async function click(selector) {
        const point = await cut.webContents.executeJavaScript(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
        assert.ok(point,selector);
        for(const type of ['mouseDown','mouseUp']) cut.webContents.sendInputEvent({...point,type,button:'left',clickCount:1});
      }
      await click('[data-timeline-item][data-item-id="'+v.id+'"]');
      const panelSelector='[data-tangram-properties-panel="open"]';
      for(const theme of ['light','dark']){
        await js(`window.tugou.settings('save',{theme:${JSON.stringify(theme)}})`);
        const ready="document.documentElement.dataset.theme==="+JSON.stringify(theme)+" && !!document.querySelector('"+panelSelector+" input[inputmode=decimal]')";
        for(let i=0;i<80 && !await inspect(ready);i++)await delay(50);
        assert.ok(await inspect(ready),'没有打开视频属性面板');
        const back=theme==='light'?'rgb(233, 237, 243)':'rgb(37, 41, 53)';
        const settled=`getComputedStyle(document.querySelector('${panelSelector} input[inputmode=decimal]').parentElement).backgroundColor===${JSON.stringify(back)}`;
        for(let i=0;i<60 && !await inspect(settled);i++)await delay(25);
        const fields=await inspect(`Array.from(document.querySelectorAll('${panelSelector} input[inputmode=decimal]')).filter(el=>el.getBoundingClientRect().width>0).map(el=>({
          labels:el.parentElement.textContent.trim(),back:getComputedStyle(el.parentElement).backgroundColor,
          text:getComputedStyle(el).color,caption:getComputedStyle(el.parentElement.querySelector('span')||el).color
        }))`);
        for(const label of ['X','Y','W','H','px'])assert.ok(fields.some(f=>f.labels===label),label);
        for(const f of fields){
          assert.equal(f.back,back);
          const luminance=color=>color.match(/\d+/g).slice(0,3).map(Number).reduce((n,x,i)=>{
            const s=x/255;return n+[0.2126,0.7152,0.0722][i]*(s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4);
          },0);
          for(const ink of [f.text,f.caption]){
            const [lo,hi]=[luminance(ink),luminance(f.back)].sort((a,b)=>a-b);
            assert.ok((hi+0.05)/(lo+0.05)>=4.5,JSON.stringify(f));
          }
        }
        const focusVisible=await inspect(`(()=>{
          const input=document.querySelector('${panelSelector} input[inputmode=decimal]');
          input.focus({preventScroll:true});
          const visible=document.activeElement===input && getComputedStyle(input.parentElement).boxShadow!=='none';
          input.blur();
          return visible;
        })()`);
        assert.ok(focusVisible,'数值框获得焦点时应有可见的焦点环');
        if(process.env.CUT_QA_CAPTURE){
          const rect=await inspect(`document.querySelector('${panelSelector}').getBoundingClientRect().toJSON()`);
          const clip={x:Math.round(rect.x),y:Math.round(rect.y),width:Math.floor(rect.width),height:Math.floor(rect.height)};
          fs.writeFileSync(path.join(process.env.CUT_QA_CAPTURE,'properties-'+theme+'.png'),(await cut.webContents.capturePage(clip)).toPNG());
        }
      }
      if(portrait){
        const selector='[role="switch"][aria-label="自然美颜"]';
        assert.ok(await inspect(`Boolean(document.querySelector('${selector}'))`),'视频页显示美颜开关');
        await inspect(`document.querySelector('${selector}').scrollIntoView({block:'center'})`);
        await click(selector);
        for(let i=0;i<120 && !await inspect(`document.querySelector('${selector}')?.getAttribute('aria-checked')==='true'`);i++)await delay(100);
        assert.deepEqual((await current()).clips.find(c=>c.id===video.id).beauty,{enabled:true,smooth:38,brighten:15});
        assert.ok(await inspect("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('按住看原片'))"));
        const savedWithBeauty=await current();
        await inspect("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('按住看原片')).focus()");
        cut.webContents.sendInputEvent({type:'keyDown',keyCode:'Space'});
        assert.equal((await current()).timelineRevision,savedWithBeauty.timelineRevision);
        cut.webContents.sendInputEvent({type:'keyUp',keyCode:'Space'});
        await inspect(`document.querySelector('${selector}').scrollIntoView({block:'center'})`);
        await click(selector);
        for(let i=0;i<80 && await inspect(`document.querySelector('${selector}')?.getAttribute('aria-checked')==='true'`);i++)await delay(40);
        saved=await current();
        assert.equal(saved.clips.find(c=>c.id===video.id).beauty.enabled,false);
        const samples=await inspect(`(async()=>{
          const img=new Image();
          img.src=${JSON.stringify('data:image/png;base64,'+fs.readFileSync(portrait).toString('base64'))};
          await img.decode();
          const worker=new Worker('/beauty/worker.js');
          try{
            const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
            const ctx=canvas.getContext('2d',{willReadFrequently:true});
            const found=[];
            for(const positions of [[],[10],[150],[0,160]]){
              ctx.fillStyle='#333';ctx.fillRect(0,0,320,180);
              for(const x of positions)ctx.drawImage(img,90,0,256,256,x,10,150,150);
              const buffer=ctx.getImageData(0,0,320,180).data.buffer;
              const reply=await new Promise((resolve,reject)=>{worker.onmessage=e=>resolve(e.data);worker.onerror=reject;worker.postMessage({id:1,width:320,height:180,buffer},[buffer])});
              if(reply.error)throw Error(reply.error);
              const faces=reply.faces?JSON.parse(reply.faces):[];
              found.push(faces.map(rings=>Math.min(...rings[0].map(p=>p[0]))));
            }
            return found;
          }finally{worker.terminate()}
        })()`);
        assert.deepEqual(samples.map(s=>s.length),[0,1,1,2]);
        assert.ok(samples[2][0]-samples[1][0]>300,'人脸移动后遮罩应跟随');
        console.log(JSON.stringify({beautyFaces:samples.map(s=>s.length),moved:samples[2][0]-samples[1][0]}));
      }
      await click('[aria-label="跳到开始"]');
      for(let i=0;i<6;i++) { await click('[aria-label="下一帧"]'); await delay(45); }
      await click('[aria-label="在播放头位置分割"]');
      const manual = await current();
      assert.ok(manual.clips.length>saved.clips.length,'工作台手动分割应新增片段');
      await assert.rejects(run('cut.timeline.undo',{timelineRevision:saved.timelineRevision}),/时间线已变化/);
      await assert.rejects(undo(),/最近一次编辑/);
      saved = manual;
    }
    if(portrait){
      const state=await run('cut.timeline.get');
      await run('cut.timeline.edit',{timelineRevision:state.timelineRevision,steps:[{op:'beauty.set',clipId:video.id,smooth:75,brighten:85}]});
      saved=await run('cut.timeline.get');
    }
    const request = {timelineRevision:saved.timelineRevision,requestId:'export-1'};
    const job = await run('cut.export.start',request);
    const replay = await run('cut.export.start',request);
    assert.equal(replay.jobId,job.jobId);
    assert.equal(replay.replayed,true);
    await assert.rejects(run('cut.export.start',{...request,timelineRevision:empty.timelineRevision}),/requestId/);
    let result;
    for(let i=0;i<200;i++){
      result = await run('cut.export.status',{jobId:job.jobId});
      if (!['queued','rendering'].includes(result.status)) break;
      await delay(300);
    }
    assert.equal(result.status,'completed',JSON.stringify(result));
    assert.match(result.relative,/^成片\/[^/]+\.mp4$/);
    const file = path.join(dir,result.relative);
    const probe = JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',file]));
    assert.ok(probe.streams.some(s=>s.codec_name==='h264') && probe.streams.some(s=>s.codec_name==='aac'));
    assert.ok(Math.abs(Number(probe.format.duration)-after.durationFrames/after.fps)<0.08);
    if(portrait){
      const {nativeImage}=require('electron');
      const beforeImage=nativeImage.createFromPath(path.join(root,'before.png'));
      const {width,height}=beforeImage.getSize();
      const original=beforeImage.toBitmap();
      const preview=nativeImage.createFromPath(path.join(root,'after.png')).toBitmap();
      const exported=execFileSync('ffmpeg',['-v','error','-i',file,'-frames:v','1','-vf','scale='+width+':'+height,'-pix_fmt','bgra','-f','rawvideo','pipe:1']);
      let samples=0,originalError=0,previewError=0;
      for(let offset=1;offset<original.length;offset+=4){
        if(preview[offset]-original[offset]<8)continue;
        samples++;
        originalError+=Math.abs(exported[offset]-original[offset]);
        previewError+=Math.abs(exported[offset]-preview[offset]);
      }
      assert.ok(samples>30 && previewError<originalError*0.5,'导出人像应保留预览中的提亮');
      console.log(JSON.stringify({beautyExport:{samples,meanError:previewError/samples,originalError:originalError/samples}}));
    }
    const editor = BrowserWindow.getAllWindows().find(w=>w.getTitle().includes('剪辑工作室'));
    const closed = once(editor,'closed');editor.close();await closed;
    await assert.rejects(change('uninstall'),/无效/);
    assert.ok(fs.statSync(file).size>0);
    assert.equal((await catalog()).total,list.total);
    assert.deepEqual((await run('cut.timeline.get')).clips,saved.clips);
    console.log(JSON.stringify({passed:true,builtin:candidate.version,commands:list.total,frames:after.durationFrames,
      duration:probe.format.duration,codecs:probe.streams.map(s=>s.codec_name),file},null,2));
    await client.close(); app.exit(0);
  } catch(error) { console.error(error); app.exit(1); }
}));
require('../desktop-main.cjs');
