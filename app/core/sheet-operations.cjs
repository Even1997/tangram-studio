const {position,columnName,limits}=require('./office.cjs');
const {cleanStyle}=require('./office-format.cjs');
const addr=(row,col)=>columnName(col-1)+row;
function rect(a,b=a){
  const p=position(a),q=position(b);
  if(!p||!q)throw Error('单元格地址超出范围');
  return {r1:Math.min(p.row,q.row),r2:Math.max(p.row,q.row),c1:Math.min(p.col,q.col),c2:Math.max(p.col,q.col)};
}
const rangeName=r=>{const a=addr(r.r1,r.c1),b=addr(r.r2,r.c2);return a===b?a:a+':'+b;};
const area=r=>(r.r2-r.r1+1)*(r.c2-r.c1+1);
const intersects=(a,b)=>a.r1<=b.r2&&b.r1<=a.r2&&a.c1<=b.c2&&b.c1<=a.c2;
function readRange(name){
  const parts=String(name).trim().toUpperCase().split(':');
  if(parts.length>2)throw Error('请输入单元格或区域，例如 A1:C5');
  return rect(parts[0],parts[1]);
}
function addresses(r){
  if(area(r)>limits.cells)throw Error('一次最多操作 50000 个单元格');
  const result=[];
  for(let row=r.r1;row<=r.r2;row++)for(let col=r.c1;col<=r.c2;col++)result.push(addr(row,col));
  return result;
}
function formattedCell(original,value){
  const next={...value};
  if(original?.style)next.style=original.style;
  if(original?.format)next.format=original.format;
  return Object.keys(next).length?next:null;
}
function formatRange(sheet,range,patch){
  const cells={...sheet.cells}, styles=new Map();
  const {format,...textStyle}=patch,hasStyle=Object.keys(textStyle).length>0;
  for(const a of addresses(range)){
    const cell={...cells[a]};
    if(Object.hasOwn(patch,'format')){
      if(format)cell.format=format;else delete cell.format;
    }
    if(hasStyle){
      if(!styles.has(cell.style)){
        const next=cleanStyle({...cell.style,...textStyle});
        styles.set(cell.style,Object.keys(next).length?next:null);
      }
      const style=styles.get(cell.style);
      if(style)cell.style=style;else delete cell.style;
    }
    if(Object.keys(cell).length)cells[a]=cell;else delete cells[a];
  }
  return {...sheet,cells};
}
function validateMerges(sheet){
  if(!Array.isArray(sheet.merges)||sheet.merges.length>1000)throw Error('合并区域过多');
  const occupied=new Set();
  for(const name of sheet.merges){
    const range=readRange(name);
    if(rangeName(range)!==name||area(range)<2||occupied.size+area(range)>limits.cells)throw Error('合并区域无效或过大');
    const first=addr(range.r1,range.c1);
    for(const key of addresses(range)){
      if(occupied.has(key)||key!==first&&(sheet.cells[key]?.f||sheet.cells[key]?.v!=null&&sheet.cells[key].v!==''))throw Error('合并区域重叠或含有其他内容');
      occupied.add(key);
    }
  }
}
function mergeRange(sheet,range,remove=false){
  const merges=sheet.merges||[];
  if(remove)return {...sheet,merges:merges.filter(m=>!intersects(readRange(m),range))};
  if(area(range)<2)throw Error('请先选中多个单元格');
  const next={...sheet,merges:[...merges,rangeName(range)]};
  validateMerges(next);return next;
}
function boundsAfter(first,last,at,count,remove){
  if(!remove)return [first+(first>=at?count:0),last+(last>=at?count:0)];
  const end=at+count-1;
  if(first>=at&&last<=end)return null;
  return [first>end?first-count:first<at?first:at,last>end?last-count:last<at?last:at-1];
}
const unquote=t=>t.image.slice(0,-1).replace(/^'(.*)'$/s,(_,s)=>s.replaceAll("''","'"));
const isSheet=t=>t&&['Sheet','SheetQuoted'].includes(t.tokenType.name);
function refParts(text){
  const m=/^(\$?)([A-Z]+)(\$?)([1-9]\d*)$/i.exec(text);
  const p=m&&position(m[2].toUpperCase()+m[4]);
  return p&&{...p,absCol:m[1],absRow:m[3]};
}
const refText=p=>p.absCol+columnName(p.col-1)+p.absRow+p.row;
function updateFormula(source,owner,op){
  let tokens;
  try{
    const parsed=require('fast-formula-parser/grammar/lexing').lex(source);
    if(parsed.errors.length)throw Error();
    tokens=parsed.tokens;
  }catch{throw Error('公式含有无法安全移动的引用，请先调整公式');}
  const edits=[];
  const replace=(start,end,value)=>edits.push({start,end,value});
  for(let i=0;i<tokens.length;i++){
    const t=tokens[i],type=t.tokenType.name;
    if(op.removeSheet){
      if(!isSheet(t)||unquote(t).toLowerCase()!==op.sheet.toLowerCase())continue;
      const ref=tokens[i+1],allowed=['Cell','Column','Row','Number'];
      if(!allowed.includes(ref?.tokenType.name))throw Error('无法调整此跨表公式，请先修改引用');
      let end=i+1;
      if(tokens[end+1]?.tokenType.name==='Colon'){
        end+=2;
        if(isSheet(tokens[end])){
          if(unquote(tokens[end]).toLowerCase()!==op.sheet.toLowerCase())throw Error('无法调整跨多个工作表的区域引用');
          end++;
        }
        if(!allowed.includes(tokens[end]?.tokenType.name))throw Error('无法调整此跨表区域引用');
      }
      replace(t.startOffset,tokens[end].endOffset,'#REF!');i=end;continue;
    }
    if(isSheet(t)&&op.rename && unquote(t).toLowerCase()===op.sheet.toLowerCase()){
      replace(t.startOffset,t.endOffset,"'"+op.rename.replaceAll("'","''")+"'!");continue;
    }
    if(op.rename)continue;
    const sheet=isSheet(tokens[i-1])?unquote(tokens[i-1]):owner;
    if(!op.copy && sheet.toLowerCase()!==op.sheet.toLowerCase()){
      if(type==='Cell'&&tokens[i+1]?.tokenType.name==='Colon'&&tokens[i+2]?.tokenType.name==='Cell')i+=2;
      continue;
    }
    if((type==='Column'||type==='Number'||type==='Row')&&tokens[i+1]?.tokenType.name==='Colon')
      throw Error('公式含有整行或整列引用，请先改成明确的单元格区域');
    if(type!=='Cell')continue;
    const a=refParts(t.image),end=tokens[i+1]?.tokenType.name==='Colon' ? tokens[i+2] : null;
    if(end && end.tokenType.name!=='Cell')throw Error('暂不支持调整此跨表区域引用');
    const b=end?refParts(end.image):a;
    if(!a||!b)throw Error('公式引用超过当前工作表范围');
    if(op.copy){
      const shift=p=>({...p,row:p.row+(p.absRow?0:op.dr),col:p.col+(p.absCol?0:op.dc)});
      for(const [token,p] of end?[[t,a],[end,b]]:[[t,a]]){
        const moved=shift(p);
        replace(token.startOffset,token.endOffset,moved.row<1||moved.row>limits.rows||moved.col<1||moved.col>limits.columns?'#REF!':refText(moved));
      }
    }else{
      const k=op.axis, av=a[k],bv=b[k], next=boundsAfter(Math.min(av,bv),Math.max(av,bv),op.at,op.count,op.remove);
      if(!next)replace(isSheet(tokens[i-1])?tokens[i-1].startOffset:t.startOffset,(end||t).endOffset,'#REF!');
      else{
        if(next[1]>(k==='row'?limits.rows:limits.columns))throw Error('移动后公式引用超出范围');
        replace(t.startOffset,t.endOffset,refText({...a,[k]:next[av<=bv?0:1]}));
        if(end)replace(end.startOffset,end.endOffset,refText({...b,[k]:next[av<=bv?1:0]}));
      }
    }
    if(end)i+=2;
  }
  for(const change of edits.reverse())source=source.slice(0,change.start)+change.value+source.slice(change.end+1);
  return source;
}
function removeWorksheet(book,name){
  if(book.sheets.length===1)throw Error('工作簿至少需要一张工作表');
  const sheets=book.sheets.filter(s=>s.name!==name).map(s=>{
    let cells;
    for(const [address,cell] of Object.entries(s.cells)){
      if(!cell.f||!cell.f.includes('!'))continue;
      const f=updateFormula(cell.f,s.name,{sheet:name,removeSheet:true});
      if(f!==cell.f){cells??={...s.cells};cells[address]={...cell,f};}
    }
    return cells?{...s,cells}:s;
  });
  return {...book,sheets};
}
function editWorkbook(book,op){
  const sheets=book.sheets.map(sheet=>{
    const target=sheet.name===op.sheet, cells={};
    for(const [key,data] of Object.entries(sheet.cells)){
      let a=key;
      if(target&&!op.rename){
        const p=position(key),v=p[op.axis],bounds=boundsAfter(v,v,op.at,op.count,op.remove);
        if(!bounds)continue;
        if(bounds[0]>(op.axis==='row'?limits.rows:limits.columns))throw Error('插入后有内容超出工作表边界');
        p[op.axis]=bounds[0];a=addr(p.row,p.col);
      }
      cells[a]=data.f?{...data,f:updateFormula(data.f,sheet.name,op)}:data;
    }
    if(!target||op.rename)return {...sheet,name:target&&op.rename?op.rename:sheet.name,cells};
    const merges=(sheet.merges||[]).flatMap(m=>{
      const r=readRange(m), [lo,hi]=op.axis==='row'?['r1','r2']:['c1','c2'];
      const b=boundsAfter(r[lo],r[hi],op.at,op.count,op.remove);
      if(!b)return [];
      if(b[1]>(op.axis==='row'?limits.rows:limits.columns))throw Error('合并区域超出工作表边界');
      const moved={...r,[lo]:b[0],[hi]:b[1]};
      return area(moved)>1?[rangeName(moved)]:[];
    });
    let columnWidths=sheet.columnWidths;
    if(columnWidths&&op.axis==='col'){
      columnWidths={};
      for(const [col,width] of Object.entries(sheet.columnWidths)){
        const c=position(col+'1').col,b=boundsAfter(c,c,op.at,op.count,op.remove);
        if(b&&b[0]<=limits.columns)columnWidths[columnName(b[0]-1)]=width;
      }
    }
    let rowHeights=sheet.rowHeights;
    if(rowHeights&&op.axis==='row'){
      rowHeights={};
      for(const [index,height] of Object.entries(sheet.rowHeights)){
        const row=Number(index),b=boundsAfter(row,row,op.at,op.count,op.remove);
        if(b&&b[0]<=limits.rows)rowHeights[b[0]]=height;
      }
    }
    return {...sheet,cells,...(sheet.merges?{merges}:{}),...(columnWidths?{columnWidths}:{}),...(rowHeights?{rowHeights}:{})};
  });
  return {...book,sheets};
}
module.exports={addr,rect,readRange,rangeName,area,addresses,intersects,formattedCell,formatRange,mergeRange,validateMerges,updateFormula,removeWorksheet,editWorkbook};
