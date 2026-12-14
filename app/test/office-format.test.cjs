const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'), os=require('node:os'), path=require('node:path');
const {createOffice,validateItem,paragraphText,parseCell}=require('../core/office.cjs');
const {resourcesIn}=require('../core/storage.cjs');
const {exportOffice,importOffice}=require('../core/office-files.cjs');
const {engineFor}=require('../core/sheet-formulas.cjs');
const {rect,formatRange,editWorkbook,updateFormula,mergeRange,formattedCell}=require('../core/sheet-operations.cjs');
async function roundtrip(t,kind,item,ext){
  const dir=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'tugou-rich-office-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'编辑样本.'+ext);await fs.writeFile(file,await exportOffice(kind,item));return importOffice(kind,file);
}
const text=(text,marks)=>({type:'text',text,...(marks?{marks}:{})});
const p=(...content)=>({type:'paragraph',content});
const list=(type,...items)=>({type,content:items.map(content=>({type:'list_item',content}))});
test('Word preserves mixed runs, paragraph alignment, nested lists and table text through DOCX',async t=>{
  const w=createOffice('word','简报'),styled=text('重点',[{type:'bold'},{type:'underline'},{type:'textStyle',attrs:{fontFamily:'Arial',fontSize:16.5,color:'#227755'}}]);
  w.body.content=[{...p(text('普通'),styled,text('后文')),attrs:{align:'center'}},
    list('ordered_list',[p(text('主项')),list('bullet_list',[p(text('细项'))])],[p(text('末项'))]),
    {type:'table',content:[{type:'table_row',content:['甲','乙'].map(v=>({type:'table_header',content:[p(text(v))]}))},{type:'table_row',content:['一','二'].map(v=>({type:'table_cell',content:[p(text(v))]}))}]}];
  w.body.content.push(structuredClone(w.body.content.at(-1)));
  const zip=await require('jszip').loadAsync(await exportOffice('word',w));
  const xml=await zip.file('word/document.xml').async('string');
  assert.match(xml,/<\/w:tbl><w:p><w:pPr><w:pStyle w:val="TangramTableSeparator"\/><\/w:pPr><\/w:p><w:tbl>/);
  const copy=await roundtrip(t,'word',w,'docx');
  assert.deepEqual(copy.body,w.body);assert.match(paragraphText(copy.body),/甲\t乙/);
});
test('Excel preserves blanks, styled formulas, fills, number formats and joins in XLSX',async t=>{
  const w=createOffice('excel','工作簿');
  w.sheets=[{name:'数据',cells:{A1:{v:0.35},A2:{v:0.15},B1:{f:'SUM(A1:A2)'},D1:{v:'说明'}}}];
  const fmt={fontFamily:'Arial',fontSize:15,color:'#225533',fill:'#ECF8EF',align:'center',bold:true,italic:true,underline:true};
  let s=formatRange(w.sheets[0],rect('B1','B2'),fmt);
  s=formatRange(s,rect('B1','B2'),{format:'0.00%'});w.sheets[0]=mergeRange(s,rect('D1','E1'));
  const archive=await require('jszip').loadAsync(await exportOffice('excel',w));
  const xml=await archive.file('xl/styles.xml').async('string');
  assert.doesNotMatch(xml,/<fill\s*\/>/);assert.match(xml,/rgb="FFECF8EF"/);
  const copy=await roundtrip(t,'excel',w,'xlsx');const sheet=copy.sheets[0];
  assert.equal(sheet.cells.B1.f,'SUM(A1:A2)');assert.equal(sheet.cells.B2.v,undefined);
  for(const a of ['B1','B2']){assert.deepEqual(sheet.cells[a].style,fmt);assert.equal(sheet.cells[a].format,'0.00%');}
  assert.deepEqual(sheet.merges,['D1:E1']);assert.equal(engineFor(copy.sheets)(sheet,'B1'),'50.00%');
  assert.deepEqual(formattedCell(sheet.cells.B2,{v:2}),{style:fmt,format:'0.00%',v:2});
});
test('structural edits, renamed sheets and copied formulas keep relative, absolute and quoted references',()=>{
  const w=createOffice('excel','工作簿');
  w.sheets=[{name:'Data',cells:{A1:{v:2},A2:{v:3},B1:{f:'SUM(A1:A2)'}}},{name:'Report',cells:{A1:{f:"IF('Data'!$A$1>0,SUM('Data'!A1:A2),0)"},A2:{f:'"Data!A1"'}}}];
  const show=engineFor(w.sheets);assert.equal(show(w.sheets[1],'A1'),'5');
  const other=editWorkbook(w,{sheet:'Report',axis:'row',at:1,count:1,remove:false});
  assert.equal(other.sheets[1].cells.A2.f,w.sheets[1].cells.A1.f);
  const n=editWorkbook(w,{sheet:'Data',axis:'row',at:1,count:1,remove:false});
  assert.equal(n.sheets[0].cells.B2.f,'SUM(A2:A3)');assert.equal(n.sheets[1].cells.A1.f,"IF('Data'!$A$2>0,SUM('Data'!A2:A3),0)");
  assert.equal(n.sheets[1].cells.A2.f,'"Data!A1"');
  const renamed=editWorkbook(n,{sheet:'Data',rename:"Cost's sheet"});
  assert.ok(renamed.sheets[1].cells.A1.f.includes("'Cost''s sheet'!$A$2"));assert.equal(engineFor(renamed.sheets)(renamed.sheets[1],'A1'),'5');
  assert.equal(updateFormula('A1+$A1+A$1+$A$1','Data',{copy:true,dr:2,dc:1}),'B3+$A3+B$1+$A$1');
  assert.equal(editWorkbook(w,{sheet:'Data',axis:'row',at:1,count:1,remove:true}).sheets[1].cells.A1.f,"IF(#REF!>0,SUM('Data'!A1:A1),0)");
  assert.throws(()=>mergeRange(w.sheets[0],rect('A1','A2')),/含有/);
});
test('Office font resources remain reachable while resource-like body and cell strings stay literal',()=>{
  const word=createOffice('word','文档'),excel=createOffice('excel','表格');
  const ref=n=>({projectId:'p',jobId:'j',resource:String(n).repeat(64)+'.ttf'});
  const wfont=ref(1),xfont=ref(2);
  word.body.content=[p(text('/api/studio/resource/ignored',[{type:'textStyle',attrs:{fontFamily:'自选',fontResource:wfont}}]))];
  excel.sheets[0].cells={A1:{v:'/api/studio/resource/ignored',style:{fontFamily:'字体',fontResource:xfont}}};
  validateItem('word',word);validateItem('excel',excel);
  assert.deepEqual([...resourcesIn({assets:[],layers:[],wordDocuments:[word],workbooks:[excel]})].sort(),[wfont.resource,xfont.resource]);
});
test('typed dates, percentages and number formats on empty cells survive export',async t=>{
  const w=createOffice('excel','输入'), sheet=w.sheets[0];
  sheet.cells={A1:parseCell('2024-02-29'),A2:parseCell('2025-02-29'),B1:parseCell('12.50%'),B2:{format:'0.00%'}};
  assert.equal(sheet.cells.A1.date,true);assert.equal(sheet.cells.A2.v,'2025-02-29');assert.equal(sheet.cells.B1.v,.125);
  assert.equal(parseCell("'12%").v,'12%');
  const copy=await roundtrip(t,'excel',w,'xlsx'),s=copy.sheets[0],display=engineFor(copy.sheets);
  assert.equal(display(s,'A1'),'2024-02-29');assert.equal(display(s,'B1'),'12.50%');assert.equal(s.cells.B2.v,undefined);assert.equal(s.cells.B2.format,'0.00%');
});
