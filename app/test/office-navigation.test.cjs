const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Schema}=require('@tiptap/pm/model'),{EditorState}=require('@tiptap/pm/state');
const {wordMatches,replaceWord,matchIndex,sheetMatches}=require('../core/office-search.cjs');
const {sortSheet,currentRegion,sortRange,columnLayout,unitsFor,pixelsFor}=require('../core/sheet-data.cjs');
const {engineFor}=require('../core/sheet-formulas.cjs');
const {rect,editWorkbook}=require('../core/sheet-operations.cjs');
const {exportOffice,importOffice}=require('../core/office-files.cjs');
const {createOffice,validateItem}=require('../core/office.cjs');
const schema=new Schema({nodes:{doc:{content:'block+'},paragraph:{content:'inline*',group:'block'},text:{group:'inline'},hard_break:{inline:true,group:'inline'},list:{group:'block',content:'paragraph+'}},marks:{bold:{},italic:{}}});
const n=(type,...content)=>schema.node(type,null,content),bold=schema.mark('bold'),it=schema.mark('italic');
test('Word finds literal text across marks and nested paragraphs, keeps styles, breaks and literal replacement',()=>{
  const doc=n('doc',n('paragraph',schema.text('a.'),schema.text('数',[bold]),schema.text('据与',[it]),schema.text('数据',[bold]),schema.node('hard_break'),schema.text('尾')),
    n('list',n('paragraph',schema.text('数据'))));
  const st=EditorState.create({schema,doc}),m=wordMatches(doc,'数据',false);
  assert.equal(m.hits.length,3);assert.equal(m.blocks.length,2);assert.equal(matchIndex(m.hits,10000),0);
  const all=replaceWord(st,m,'数据','$&',true,0).doc;
  assert.equal(all.textContent,'a.$&与$&尾$&');assert.equal(all.child(0).child(1).marks[0],bold);
  assert.equal(all.child(0).child(2).marks[0],it);assert.ok(all.child(0).content.content.some(c=>c.type.name==='hard_break'));
  const single=replaceWord(st,m,'数据','',false,1).doc;
  assert.equal(single.textContent,'a.数据与尾数据');
  assert.equal(wordMatches(doc,'a.',true).hits.length,1);assert.equal(wordMatches(doc,'A.',true).hits.length,0);
  assert.equal(wordMatches(doc,'A.',false).hits.length,1);assert.throws(()=>replaceWord(st,m,'数据','x'.repeat(500000),true,0),/100 万/);
});
test('sorting preserves records, typed ordering, stable equal keys, formulas, formats, blank rows and neighbors',()=>{
  const w=createOffice('excel','排序'),style={color:'#886622'};
  const s={name:'明细',cells:{A1:{v:'项目'},B1:{v:'单价'},C1:{v:'小计'},A2:{v:'摄影'},B2:{v:20},C2:{f:'B2*$E$1',style},A3:{v:'餐饮'},B3:{v:3},C3:{f:'B3*$E$1'},A4:{v:'交通'},B4:{v:3},C4:{f:'B4*$E$1'},A5:{v:'待定'},E1:{v:2}},columnWidths:{A:30}};
  w.sheets=[s];const show=engineFor(w.sheets),r=rect('A1','C5');
  assert.deepEqual(currentRegion(s,'C2'),r);
  assert.deepEqual(sortRange(s,rect('B1','B5000'),'B1'),r);
  assert.deepEqual(sortRange(s,rect('A2','IV2'),'A2'),r);
  const out=sortSheet(s,r,2,false,true,show);
  assert.deepEqual([2,3,4,5].map(i=>out.cells['A'+i].v),['餐饮','交通','摄影','待定']);
  assert.equal(out.cells.C4.f,'B4*$E$1');assert.deepEqual(out.cells.C4.style,style);
  assert.equal(out.cells.E1,s.cells.E1);assert.equal(out.cells.A1,s.cells.A1);assert.equal(out.columnWidths.A,30);
  assert.equal(engineFor([out])(out,'C4'),'40');
  assert.deepEqual(sheetMatches(out,engineFor([out]),'$E$1',true),[258,514,770]);assert.deepEqual(sheetMatches(out,engineFor([out]),'摄影',false),[768]);
  assert.throws(()=>sortSheet({...s,merges:['A2:B2']},r,1,false,true,show),/合并单元格/);
  assert.equal(sortSheet(s,r,2,true,true,show),s);
  const money={name:'金额',cells:{A1:{v:1600,format:'#,##0.00'},A2:{f:'A1*2',format:'#,##0.00'}}};
  assert.deepEqual(sheetMatches(money,engineFor([money]),'1600',true),[0]);
  assert.deepEqual(sheetMatches(money,engineFor([money]),'3200',true),[256]);
});
test('column widths round-trip in both XLSX writers and follow column insertion and deletion',async t=>{
  const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'tugou-office-widths-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for(const styled of [false,true]){
    const w=createOffice('excel','列宽');w.sheets[0].cells={A1:{v:'样本',...(styled?{style:{bold:true}}:{})}};
    w.sheets[0].columnWidths={A:unitsFor(199),C:34.25};
    const file=path.join(root,'列宽.xlsx');await fs.writeFile(file,await exportOffice('excel',w));
    const copy=await importOffice('excel',file);assert.deepEqual(copy.sheets[0].columnWidths,w.sheets[0].columnWidths);
    const shifted=editWorkbook(copy,{sheet:'Sheet1',axis:'col',at:1,count:1,remove:false});assert.deepEqual(shifted.sheets[0].columnWidths,{B:unitsFor(199),D:34.25});
    assert.deepEqual(editWorkbook(shifted,{sheet:'Sheet1',axis:'col',at:2,count:1,remove:true}).sheets[0].columnWidths,{C:34.25});
    const l=columnLayout(copy.sheets[0].columnWidths);assert.equal(l.at(198),1);assert.equal(l.at(199),2);assert.equal(pixelsFor(unitsFor(199)),199);
    copy.sheets[0].columnWidths={ZZ:3};assert.throws(()=>validateItem('excel',copy),/列宽/);
  }
});
