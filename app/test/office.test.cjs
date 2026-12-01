const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs/promises'), path=require('node:path'), os=require('node:os');
const {createOffice,parseCell,displayCell,validateOffice}=require('../core/office.cjs');
const {importOffice,exportOffice}=require('../core/office-files.cjs');
const {manageDirectory,entriesOf}=require('../core/directory-management.cjs');
const {directoryGroups}=require('../core/project-directory.cjs');
const {createDispatcher}=require('../core/automation-host.cjs');
const {StudioMarket}=require('../core/studio-market.cjs');
const {ProjectStore,resourcesIn}=require('../core/storage.cjs');
async function temp(t) {
  const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'tugou-office-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;
}
test('empty Office collections, directory imports and source text are ordinary project content',async t=>{
  const root=await temp(t), store=new ProjectStore(root);await store.init();
  const record=await store.create('工程');validateOffice(record.document);
  const word=createOffice('word','文件');word.body.content=[{type:'paragraph',content:[{type:'text',text:'/api/studio/resource/这是一段正文'}]}];
  const workbook=createOffice('excel','同目录工作簿');workbook.sheets[0].cells={A1:{v:2},A2:{v:5},B1:{f:'SUM(A1:A2)'}};
  const imported=manageDirectory(record.document,entriesOf(directoryGroups(record.document)),'import',{parentId:'root',assets:[{kind:'word',...word},{kind:'excel',...workbook}]});
  assert.equal(imported.document.assets.length,0);
  assert.equal(resourcesIn(imported.document).size,0);
  await store.save(record.id,imported.document,record.revision);
  const saved=await store.readEditor(record.id);
  assert.equal(saved.document.workbooks[0].sheets[0].cells.B1.f,'SUM(A1:A2)');
  const groups=directoryGroups(saved.document);
  assert.equal(groups.find(g=>g.id==='word').items[0].preview[0].text,'/api/studio/resource/这是一段正文');
  assert.equal(groups.find(g=>g.id==='excel').items[0].entityId,workbook.id);
});
test('DOCX and XLSX round trip basic styles, multiple sheets, dates, formulas and literal values',async t=>{
  const root=await temp(t);
  const word=createOffice('word','示例');word.body.content=[{type:'heading',attrs:{level:2},content:[{type:'text',text:'计划'}]},
    {type:'paragraph',content:[{type:'text',text:'强调',marks:[{type:'bold'},{type:'italic'}]},{type:'hard_break'},{type:'text',text:'第二行'}]}];
  const excel=createOffice('excel','示例');excel.sheets=[{name:'收入',cells:{A1:{v:12.5},A2:{v:2},A3:{f:'SUM(A1:A2)'},B1:{v:'001'},B2:{v:true},B3:{v:'2026-11-30T00:00:00.000Z',date:true,format:'yyyy-mm-dd'}}},{name:'备注',cells:{C2:{v:'=示例文本'}}}];
  for(const [kind,item,ext] of [['word',word,'docx'],['excel',excel,'xlsx']]){
    const file=path.join(root,'示例.'+ext);await fs.writeFile(file,await exportOffice(kind,item));
    const copy=await importOffice(kind,file);assert.notEqual(copy.id,item.id);assert.equal(copy.name,'示例');
    assert.deepEqual(copy.body || copy.sheets,item.body || item.sheets);
  }
});
test('unsupported or oversized Office content fails before project mutation',async t=>{
  const root=await temp(t),zip=new (require('jszip'))(), file=path.join(root,'复杂样本.xlsx');
  zip.file('xl/media/p1.png','x');await fs.writeFile(file,await zip.generateAsync({type:'nodebuffer'}));
  await assert.rejects(importOffice('excel',file),/嵌入对象/);
  const invalid=createOffice('excel','超出范围');invalid.sheets[0].cells.A5001={v:1};
  await assert.rejects(exportOffice('excel',invalid),/5000/);
  const badWord=createOffice('word','样本');badWord.body.content=[{type:'paragraph',content:[{type:'text',text:'x',marks:[{type:'script'}]}]}];
  assert.throws(()=>validateOffice({wordDocuments:[badWord]}),/格式/);
});
test('formula preview is bounded and old files keep literal types',()=>{
  const cells={A1:{v:4},A2:{v:6},B1:{f:'SUM(A1:A2)'},B2:{f:'B1/2'},C1:{f:'C1+1'},D1:{f:'IF(A1>2,1,0)'}};
  assert.equal(displayCell(cells,'B2'),'5');assert.equal(displayCell(cells,'C1'),'#CYCLE!');assert.equal(displayCell(cells,'D1'),'1');assert.equal(displayCell({A1:{f:'UNSUPPORTED(1)'}},'A1'),'=UNSUPPORTED(1)');
  assert.deepEqual(parseCell('0003'),{v:'0003'});assert.deepEqual(parseCell("'=100"),{v:'=100'});assert.deepEqual(parseCell('TRUE'),{v:true});
});
test('one MCP session discovers all built-ins, edits and exports without a component', async t=>{
  const root=await temp(t),store=new ProjectStore(root);await store.init();const r=await store.create('工作');
  let state={document:r.document,projectId:r.id,revision:'r1'};
  const dispatch=await createDispatcher({root,filesRoot:root,studios:new StudioMarket(),projects:store,ui:async(action,args)=>{
    if(action==='snapshot')return structuredClone(state);
    if(action==='commit'){state={...state,document:args.document,revision:state.revision+'x'};return structuredClone(state);}
    throw Error(action);
  }});
  const run=(command,args)=>dispatch('run_command',{command,args,expectedRevision:state.revision});
  for(const [domain,count] of [['ppt',24],['word',8],['excel',13]])assert.equal((await dispatch('list_commands',{domain})).total,count);
  assert.deepEqual((await dispatch('get_state',{})).capabilities.studios,[]);
  const {id}=await run('word.create',{name:'方案'});await run('word.setText',{id,text:'标题\n内容'});
  assert.equal((await run('word.get',{id})).document.body.content.length,2);
  await run('word.export',{id,path:'方案.docx'});
  await assert.rejects(run('word.export',{id,path:'方案.docx'}),{code:'EEXIST'});
  await assert.rejects(run('word.export',{id,path:'../方案.docx'}),{code:'PATH_DENIED'});
  const book=await run('excel.create',{name:'测算'});await run('excel.setCells',{id:book.id,sheet:'Sheet1',cells:[{address:'A1',input:'2'},{address:'B1',input:'=A1*3'}]});
  await run('excel.export',{id:book.id,path:'测算.xlsx'});const read=await importOffice('excel',path.join(root,'测算.xlsx'));assert.equal(displayCell(read.sheets[0].cells,'B1'),'6');
});
test('the marketplace keeps built-ins out and still routes optional provider actions',async t=>{
  const root=await temp(t);
  const extension=require('../core/automation-commands.cjs').studioCommands('extra',({define})=>define('extra.info','查看组件信息',{},[],'read',()=>({active:true})));
  let installed=false;
  const provider={list:()=>[{id:'extra',registered:installed}],refresh(){return this.list()},change:(_,action)=>{installed=action==='install';},
    withMcp:use=>use({id:'extra',version:installed?'1.0.0':null,commands:installed?extension:null})};
  const market=new StudioMarket({extra:provider});assert.throws(()=>new StudioMarket({ppt:provider}),/内置/);
  assert.deepEqual(await market.list(true),[{id:'extra',registered:false}]);assert.equal((await market.change('extra','install'))[0].registered,true);await assert.rejects(market.change('ppt','uninstall'));
  const client=await createDispatcher({root,filesRoot:root,studios:market,ui:()=>({document:null,revision:'1'})});
  assert.equal((await client('list_commands',{domain:'ppt'})).total,24);
  assert.equal((await client('run_command',{command:'extra.info'})).active,true);
  await market.change('extra','uninstall');
  assert.equal((await client('list_commands',{domain:'extra'})).total,0);
  assert.equal((await client('list_commands',{domain:'ppt'})).total,24);
});
