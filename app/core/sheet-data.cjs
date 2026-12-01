const {columnName,position,limits}=require('./office.cjs');
const {addr,rect,readRange,intersects,updateFormula}=require('./sheet-operations.cjs');
const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'});
const hasValue=c=>c?.f!==undefined||c?.v!==undefined&&c.v!=='';

function currentRegion(sheet,address){
  const r=rect(address);
  if(!hasValue(sheet.cells[address]))return r;
  const rowPopulated=row=>{for(let c=r.c1;c<=r.c2;c++)if(hasValue(sheet.cells[addr(row,c)]))return true;return false;};
  const colPopulated=col=>{for(let row=r.r1;row<=r.r2;row++)if(hasValue(sheet.cells[addr(row,col)]))return true;return false;};
  let expanded;
  do{
    expanded=false;
    while(r.r1>1&&rowPopulated(r.r1-1)){r.r1--;expanded=true;}
    while(r.r2<limits.rows&&rowPopulated(r.r2+1)){r.r2++;expanded=true;}
    while(r.c1>1&&colPopulated(r.c1-1)){r.c1--;expanded=true;}
    while(r.c2<limits.columns&&colPopulated(r.c2+1)){r.c2++;expanded=true;}
  }while(expanded);
  return r;
}
function sortRange(sheet,selected,anchor){
  let range=selected,start=anchor;
  const fullRows=selected.c1===1&&selected.c2===limits.columns,fullCols=selected.r1===1&&selected.r2===limits.rows;
  if(fullCols||fullRows){
    let used;
    for(const [a,v] of Object.entries(sheet.cells)){
      if(!hasValue(v))continue;
      const {row,col}=position(a);
      if(row<selected.r1||row>selected.r2||col<selected.c1||col>selected.c2)continue;
      if(!used){used={r1:row,r2:row,c1:col,c2:col};start=a;continue;}
      if(row<used.r1||row===used.r1&&col<position(start).col)start=a;
      used.r1=Math.min(used.r1,row);used.r2=Math.max(used.r2,row);used.c1=Math.min(used.c1,col);used.c2=Math.max(used.c2,col);
    }
    if(!used)return rect(anchor);
    range={r1:fullCols?used.r1:selected.r1,r2:fullCols?used.r2:selected.r2,c1:fullRows?used.c1:selected.c1,c2:fullRows?used.c2:selected.c2};
  }
  if(range.c1!==range.c2&&!(fullRows&&range.r1===range.r2))return range;
  const adjacent=currentRegion(sheet,start);
  if(range.r1===range.r2)return adjacent;
  return {r1:fullCols?Math.min(range.r1,adjacent.r1):range.r1,r2:fullCols?Math.max(range.r2,adjacent.r2):range.r2,
    c1:Math.min(range.c1,adjacent.c1),c2:Math.max(range.c2,adjacent.c2)};
}
function sortSheet(sheet,range,keyColumn,descending,header,show){
  const first=range.r1+(header?1:0);
  if(first>=range.r2)throw Error('请至少选择两行可排序的数据');
  if(!Number.isInteger(keyColumn)||keyColumn<range.c1||keyColumn>range.c2)throw Error('排序列超出选区');
  if((sheet.merges||[]).some(m=>intersects(readRange(m),{...range,r1:first})))throw Error('排序区域含合并单元格，请调整范围或先拆分');
  const rows=[];
  for(let row=first;row<=range.r2;row++){
    const a=addr(row,keyColumn),v=show.value(sheet,a);
    if(typeof v==='symbol')throw Error('该列含尚不能计算的公式，请改用其他排序列');
    const type=v==null||v===''?3:typeof v==='number'?0:typeof v==='boolean'?2:1;
    rows.push({row,type,v});
  }
  rows.sort((a,b)=>{
    if(a.type===3||b.type===3)return a.type-b.type;
    const order=a.type-b.type||(a.type===1?collator.compare(a.v,b.v):Number(a.v)-Number(b.v));
    return descending?-order:order;
  });
  const destinations=new Map(rows.map((entry,i)=>[entry.row,first+i]));
  if(rows.every((entry,i)=>entry.row===first+i))return sheet;
  const cells={};
  for(const [a,cell] of Object.entries(sheet.cells)){
    const {row,col}=position(a),to=destinations.get(row);
    if(to===undefined||row===to||col<range.c1||col>range.c2){cells[a]=cell;continue;}
    cells[addr(to,col)]=cell.f?{...cell,f:updateFormula(cell.f,sheet.name,{copy:true,dr:to-row,dc:0})}:cell;
  }
  return {...sheet,cells};
}

// Excel stores widths in units of the workbook font's maximum digit width. The grid uses 7-pixel digits.
const defaultPixels=108, minPixels=24, maxPixels=1785;
function pixelsFor(width){return width===undefined?defaultPixels:Math.max(minPixels,Math.min(maxPixels,Math.round(width*7)));}
function unitsFor(px){return Math.round(Math.max(minPixels,Math.min(maxPixels,px))*256/7)/256;}
function axisLayout(count,size){
  const offsets=[0];
  for(let i=1;i<=count;i++)offsets[i]=offsets[i-1]+size(i);
  function at(px){
    let lo=1,hi=count;
    while(lo<hi){const mid=(lo+hi)>>>1;if(offsets[mid]<=px)lo=mid+1;else hi=mid;}
    return lo;
  }
  return {offsets,at};
}
function columnLayout(widths){return axisLayout(limits.columns,c=>pixelsFor(widths?.[columnName(c-1)]));}
const defaultRowPoints=21.75;
function rowLayout(heights){return axisLayout(limits.rows,r=>Math.max(2,Math.round((heights?.[r]??defaultRowPoints)*4/3)));}
module.exports={rowLayout,defaultRowPoints,currentRegion,sortRange,sortSheet,columnLayout,pixelsFor,unitsFor,minPixels,maxPixels};
