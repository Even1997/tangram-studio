const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {Schema}=require('@tiptap/pm/model');
const {EditorState,TextSelection}=require('@tiptap/pm/state');
const {wordProperties,wordTable,setTableHeader}=require('../core/word-properties.cjs');
const {fontKeys}=require('../core/office-format.cjs');
const {rowLayout}=require('../core/sheet-data.cjs');
const {rect,formatRange,removeWorksheet,editWorkbook}=require('../core/sheet-operations.cjs');
const {createOffice,validateItem}=require('../core/office.cjs');
const {importOffice,exportOffice}=require('../core/office-files.cjs');
const block={group:'block',content:'inline*',attrs:{align:{default:null}}};
const schema=new Schema({nodes:{doc:{content:'block+'},paragraph:block,heading:{...block,attrs:{...block.attrs,level:{default:1}}},text:{group:'inline'},
  table:{group:'block',content:'row+'},row:{content:'(table_cell|table_header)+'},table_cell:{content:'paragraph+'},table_header:{content:'paragraph+'}},
  marks:{textStyle:{attrs:Object.fromEntries(fontKeys.map(k=>[k,{default:null}]))},bold:{},italic:{},underline:{}}});
const n=(type,...content)=>schema.node(type,null,content);
test('Word properties edit exactly the selected characters, keep mixed styles and leave cursor-only paragraph edits local',()=>{
  const italic=schema.mark('italic'),green=schema.mark('textStyle',{color:'#008800'}),p=n('paragraph',schema.text('甲乙',[italic]),schema.text('丙丁',[green])),doc=n('doc',p,n('paragraph',schema.text('戊')));
  const state=EditorState.create({schema,doc,selection:TextSelection.create(doc,2,4)});
  const tr=wordProperties(state,{bold:true,fontSize:18,align:'center',block:'h2'}),node=tr.doc.firstChild;
  assert.equal(node.type.name,'heading');assert.equal(node.attrs.level,2);assert.equal(node.attrs.align,'center');
  const runs=[];node.forEach(t=>runs.push([t.text,!!schema.marks.bold.isInSet(t.marks),!!schema.marks.italic.isInSet(t.marks),schema.marks.textStyle.isInSet(t.marks)?.attrs.color]));
  assert.deepEqual(runs,[['甲',false,true,undefined],['乙',true,true,null],['丙',true,false,'#008800'],['丁',false,false,'#008800']]);
  const cursor=EditorState.create({schema,doc,selection:TextSelection.create(doc,3)});
  const cleared=wordProperties(cursor,{},{paragraphAtCaret:true,clear:true});
  assert.equal(cleared.doc.firstChild.childCount,1);assert.equal(cleared.doc.lastChild,doc.lastChild);assert.equal(cleared.selection.from,3);
  const empty=n('doc',n('paragraph')),st=EditorState.create({schema,doc:empty});
  assert.ok(schema.marks.italic.isInSet(wordProperties(st,{italic:true},{paragraphAtCaret:true}).storedMarks));
});
test('Word table properties change the first row and preserve content and the current cell',()=>{
  const cell=text=>n('table_cell',n('paragraph',schema.text(text)));
  const doc=n('doc',n('table',n('row',cell('甲'),cell('乙')),n('row',cell('丙'),cell('丁'))));
  let where;doc.descendants((node,pos)=>{if(node.text==='丁')where=pos;});
  let state=EditorState.create({schema,doc,selection:TextSelection.create(doc,where)});
  const table=wordTable(state.selection);assert.deepEqual(table,{pos:0,rows:2,cols:2,header:false});
  state=state.apply(setTableHeader(state,table,true));assert.equal(state.doc.textContent,'甲乙丙丁');
  assert.equal(state.doc.firstChild.firstChild.lastChild.type.name,'table_header');assert.equal(state.doc.firstChild.lastChild.lastChild.type.name,'table_cell');
  assert.equal(state.selection.from,where);assert.equal(wordTable(state.selection).header,true);
});
test('Excel applies only edited properties, adjusts removed-sheet references, and keeps literals and source workbook',()=>{
  const book=createOffice('excel','预算'),sheet=book.sheets[0];
  sheet.cells={A1:{v:1,style:{bold:true}},A2:{v:2,style:{italic:true}},B2:{v:'保留'}};
  const next=formatRange(sheet,rect('A1','A2'),{format:'0.00',color:'#336699'});
  assert.deepEqual(next.cells.A1,{v:1,format:'0.00',style:{bold:true,color:'#336699'}});
  assert.deepEqual(next.cells.A2,{v:2,format:'0.00',style:{italic:true,color:'#336699'}});assert.equal(next.cells.B2,sheet.cells.B2);
  assert.throws(()=>removeWorksheet(book,sheet.name),/至少/);
  book.sheets.push({name:'汇总',cells:{A1:{f:"SUM('Sheet1'!A1:B2)+Sheet1!A1"},A2:{f:'"Sheet1!A1"'},A3:{v:'原值'}}});
  const result=removeWorksheet(book,sheet.name);assert.equal(result.sheets[0].cells.A1.f,'SUM(#REF!)+#REF!');
  assert.equal(result.sheets[0].cells.A2.f,'"Sheet1!A1"');assert.equal(book.sheets.length,2);assert.equal(sheet.cells.A1.format,undefined);
});
test('custom row heights round-trip through both XLSX writers, follow structure edits and match grid hit testing',async t=>{
  const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'tugou-row-size-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  for(const styled of [false,true]){
    const book=createOffice('excel','行高'),s=book.sheets[0];s.cells={A1:{v:2,...(styled?{style:{bold:true}}:{})}};s.rowHeights={2:36,4000:45.75};
    const file=path.join(dir,'往返.xlsx');await fs.writeFile(file,await exportOffice('excel',book));const result=await importOffice('excel',file);
    assert.deepEqual(result.sheets[0].rowHeights,s.rowHeights);
    const inserted=editWorkbook(result,{sheet:'Sheet1',axis:'row',at:2,count:2,remove:false});
    assert.deepEqual(inserted.sheets[0].rowHeights,{4:36,4002:45.75});assert.deepEqual(editWorkbook(inserted,{sheet:'Sheet1',axis:'row',at:3,count:2,remove:true}).sheets[0].rowHeights,{4000:45.75});
    const l=rowLayout(s.rowHeights);assert.equal(l.at(29),2);assert.equal(l.at(76),2);assert.equal(l.at(77),3);assert.equal(l.offsets[4000]-l.offsets[3999],61);
    s.rowHeights={5001:30};assert.throws(()=>validateItem('excel',book),/行高/);s.rowHeights={1:Infinity};assert.throws(()=>validateItem('excel',book),/行高/);
  }
});
