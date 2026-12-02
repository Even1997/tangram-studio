// TUGOU_STUDIO_QA is an isolated profile. Run with Electron from app/.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const output=process.env.TUGOU_STUDIO_QA;
if (!output) throw Error('请指定独立的 TUGOU_STUDIO_QA 目录');
const profile=path.join(output,'profile');
async function desktop() {
  const {app}=require('electron');
  const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js');
  process.env.TUGOU_DATA_DIR=profile;
  process.argv.push('--mcp-enable');
  const main=path.resolve(process.env.TUGOU_TEST_APP || 'desktop-main.cjs');
  const delay=n=>new Promise(r=>setTimeout(r,n));
  app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
    const client=new Client({name:'builtin-office',version:'1'});
    try {
      win.showInactive();
      const session=path.join(profile,'mcp-session.json');
      for(let i=0;i<100&&!fs.existsSync(session);i++)await delay(70);
      await client.connect(new StdioClientTransport({command:process.execPath,args:[require.resolve('../core/mcp.cjs'),'--session',session],env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stderr:'pipe'}));
      const call=async(name,args={})=>{
        const result=await client.callTool({name,arguments:args});
        assert.ok(!result.isError,JSON.stringify(result.structuredContent || result.content).slice(0,400));
        return result;
      };
      const run=async(command,args={})=>call('run_command',{command,args,expectedRevision:(await call('get_state')).structuredContent.revision});
      for (const [domain,count] of [['ppt',24],['word',5],['excel',5]]) assert.equal((await call('list_commands',{domain})).structuredContent.total,count);
      assert.deepEqual(await win.webContents.executeJavaScript('window.tugou.listStudios().then(items=>items.map(item=>item.id))'),['cut']);
      const name='办公验收 '+Date.now();
      await run('project.create',{name});
      const {presentationId,slideId}=(await run('ppt.create',{name:'内置演示'})).structuredContent;
      const shot=await run('ppt.preview',{presentationId,slideId,maxSize:512});
      assert.ok(shot.content.some(c=>c.type==='image'&&c.mimeType==='image/png'));
      await run('ppt.present',{action:'stop'});
      const word=(await run('word.create',{name:'说明'})).structuredContent;
      await run('word.setText',{id:word.id,text:'第一段\n第二段'});
      const excel=(await run('excel.create',{name:'预算'})).structuredContent;
      await run('excel.setCells',{id:excel.id,sheet:'Sheet1',cells:[{address:'A1',input:'12'}]});
      for(const [command,id,ext] of [['ppt.export',{presentationId},'pptx'],['word.export',{id:word.id},'docx'],['excel.export',{id:excel.id},'xlsx']]){
        const result=(await run(command,{...id,path:name+'.'+ext})).structuredContent;
        assert.ok(fs.statSync(result.path).size>500);
      }
      assert.ok(!fs.existsSync(path.join(profile,'studio-components','ppt')));
      fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,commands:{ppt:24,word:5,excel:5},preview:true,exported:['pptx','docx','xlsx']}));
      await client.close();app.exit(0);
    } catch(error) {fs.writeFileSync(path.join(output,'failure.txt'),error.stack);app.exit(1);}
  }));
  setTimeout(()=>app.exit(3),80000).unref();
  require(main);
}
fs.mkdirSync(output,{recursive:true});
if (process.argv.includes('--prepare')) {
  if(fs.existsSync(profile))throw Error('请使用新的验收目录');
} else desktop().catch(e=>{console.error(e);process.exitCode=1;});
