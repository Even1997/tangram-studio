const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { ProjectStore,validateDocument } = require('../core/storage.cjs');
const { directoryGroups } = require('../core/project-directory.cjs');
const { entriesOf, manageDirectory, validateDirectory } = require('../core/directory-management.cjs');
const { trackTimes } = require('../core/directory-times.cjs');
const { importDirectoryFiles } = require('../core/directory-import.cjs');
const pages=require('../core/pages.cjs'), ppt=require('../core/presentations.cjs');
const blank=()=>({name:'测试工程',width:500,height:300,assets:[],layers:[],modules:[],recipes:[],jobs:[]});
function workspace(document=blank()) {
  return {
    get doc(){return document;},
    entries(){return entriesOf(directoryGroups(document),document.directory);},
    do(action,input){const result=manageDirectory(document,this.entries(),action,input);document=result.document;return result.id;},
  };
}
test('独立建模文件拒绝重复标识、无效资源和非法检查点',()=>{
  const item={id:'file',name:'模型',data:{}};
  const check=models3d=>validateDocument({...blank(),models3d});
  check([item]);
  assert.throws(()=>check([item,item]),/建模文件/);
  assert.throws(()=>check([{...item,data:{design:{resource:'../model.glb',size:[1,2,3],engine:'test'}}}]),/资源无效/);
  assert.throws(()=>check([{...item,data:{checkpoints:[{tag:''}]}}]),/检查点无效/);
});
test('多级文件夹、重名、循环和可还原的删除',()=>{
  const w=workspace(), a=w.do('mkdir',{parentId:'root',name:'作品'}), b=w.do('mkdir',{parentId:a,name:'草稿'});
  assert.throws(()=>w.do('move',{id:a,parentId:b}),/子文件夹/);
  assert.throws(()=>w.do('copy',{id:a,parentId:b}),/子文件夹/);
  assert.throws(()=>w.do('mkdir',{parentId:a,name:'草稿'}),/同名/);
  assert.throws(()=>w.do('rename',{id:'cat:image',name:'影像'}),/可管理/);
  const file=w.do('newText',{parentId:b,name:'开场白',text:'开场内容'});
  w.do('trash',{id:a});
  assert.throws(()=>w.do('editText',{id:file,text:'误改'}),/先还原/);
  assert.equal(w.doc.assets[0].text,'开场内容');
  w.do('restore',{id:a});w.do('move',{id:file,parentId:a});w.do('rename',{id:file,name:'开头'});
  w.do('trash',{id:file});w.do('newText',{parentId:a,name:'开头',text:'另一篇'});
  w.do('restore',{id:file});assert.equal(w.doc.assets[0].name,'开头 副本');
  w.do('trash',{id:file});w.do('trash',{id:a});w.do('restore',{id:file});
  assert.equal(w.entries().find(e=>e.id===file).parentId,'root');
  assert.throws(()=>validateDirectory({folders:[{id:'folder:a',name:'A',parentId:'folder:b'},{id:'folder:b',name:'B',parentId:'folder:a'}],files:{}}),/包含自身/);
});
test('目录副本生成独立文件、页面和演示文稿',()=>{
  const doc=blank();doc.presentations=[ppt.create('提案')];
  const w=workspace(doc), folder=w.do('mkdir',{parentId:'root',name:'项目'}), note=w.do('newText',{parentId:folder,name:'脚本',text:'第一版'});
  for(const id of [w.entries().find(e=>e.type==='ppt').id,'canvas:canvas-main','layers:composition-main'])w.do('move',{id,parentId:folder});
  const copy=w.do('copy',{id:folder,parentId:'root'}), children=w.entries().filter(e=>e.parentId===copy);
  assert.equal(children.length,4);
  const note2=children.find(e=>e.type==='text');
  assert.notEqual(note,note2.id);w.do('editText',{id:note2.id,text:'改写'});
  assert.equal(w.doc.assets[0].text,'第一版');assert.equal(w.doc.assets[1].text,'改写');
  assert.equal(pages.group(w.doc,'canvas').activeId,'canvas-main');
  assert.notEqual(w.doc.presentations[0].slides[0].id,w.doc.presentations[1].slides[0].id);
  validateDocument(w.doc);
});
test('批量移动、复制、回收和还原是原子操作',()=>{
  const w=workspace(), a=w.do('mkdir',{parentId:'root',name:'甲'}), b=w.do('mkdir',{parentId:'root',name:'乙'}), c=w.do('mkdir',{parentId:'root',name:'丙'});
  const first=w.do('newText',{parentId:a,name:'同名',text:'甲'}),second=w.do('newText',{parentId:b,name:'同名',text:'乙'});
  const before=w.doc;
  assert.throws(()=>w.do('batch',{action:'move',ids:[first,second],parentId:c}),/同名/);
  assert.deepEqual(w.doc,before);
  w.do('batch',{action:'copy',ids:[first,second],parentId:c});
  assert.deepEqual(w.entries().filter(e=>e.parentId===c).map(e=>e.name),['同名','同名 副本']);
  w.do('batch',{action:'trash',ids:[a,first,b]});
  assert.equal(w.entries().filter(e=>e.parentId==='trash').length,2);
  w.do('batch',{action:'restore',ids:[a,b]});
  assert.equal(w.entries().find(e=>e.id===first).parentId,a);
  w.do('rename',{id:second,name:'另一个'});
  w.do('batch',{action:'move',ids:[first,second],parentId:'cat:text'});
  assert.equal(w.entries().filter(e=>e.parentId==='cat:text').length,2);
});
test('保存、重开及逐文件时间记录',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'tugou-file-management-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const store=new ProjectStore(root);await store.init();const record=await store.create('目录工程');
  const w=workspace(record.document), id=w.do('mkdir',{parentId:'root',name:'归档'});
  const text=path.join(root,'来稿.md');await fs.writeFile(text,'初稿');
  const assets=await importDirectoryFiles(root,[text]);const file=w.do('import',{parentId:id,assets});
  const first=await store.save(record.id,w.doc,record.revision);
  const opened=await new ProjectStore(root).readEditor(record.id);
  const listed=entriesOf(directoryGroups(opened.document),opened.document.directory,opened.directoryTimes);
  assert.equal(listed.find(e=>e.id===file).parentId,id);assert.equal(listed.find(e=>e.id===file).bytes,6);
  assert.equal(opened.document.assets[0].textExtension,'md');
  const doc={...opened.document,assets:opened.document.assets.map(a=>({...a,text:'工作人员重新编辑'}))};
  const out=trackTimes(doc,first,'2099-01-01T00:00:00.000Z');
  assert.equal(out[file].createdAt,first.directoryTimes[file].createdAt);
  assert.equal(out[file].updatedAt,'2099-01-01T00:00:00.000Z');
  assert.deepEqual(out['canvas:canvas-main'],first.directoryTimes['canvas:canvas-main']);
  assert.deepEqual({...trackTimes(blank(),{document:blank()},'2099-01-01',false)},{});
});