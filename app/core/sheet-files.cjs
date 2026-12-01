const {DOMParser}=require('@xmldom/xmldom');
const path=require('node:path').posix;
const {readRange,addr}=require('./sheet-operations.cjs');
const {cleanStyle}=require('./office-format.cjs');
const children=(node,tag)=>Array.from(node?.childNodes||[]).filter(n=>n.nodeType===1&&n.localName===tag);
const first=(node,tag)=>children(node,tag)[0];
const value=(node,key='val')=>node?.getAttribute(key)||undefined;
function xml(source){
  if(!source)return null;
  const bad=()=>{throw Error('工作簿样式 XML 无效');};
  return new DOMParser({errorHandler:{warning(){},error:bad,fatalError:bad}}).parseFromString(source,'application/xml').documentElement;
}
function paletteColor(node){
  const rgb=value(node,'rgb');
  return /^(?:[a-f\d]{2})?[a-f\d]{6}$/i.test(rgb||'')?'#'+rgb.slice(-6).toUpperCase():undefined;
}
const {limits,columnName,position}=require('./office.cjs');
const {unitsFor,pixelsFor}=require('./sheet-data.cjs');
const editorDefault=unitsFor(pixelsFor());
function nativeColumnWidths(sheet){
  // Explicit widths keep adjacent columns in the same proportions in WPS and Excel.
  let last=0;
  for(const a of Object.keys(sheet.cells))last=Math.max(last,position(a).col);
  for(const m of sheet.merges||[])last=Math.max(last,readRange(m).c2);
  const widths={...sheet.columnWidths};
  for(let c=1;c<=last;c++){const name=columnName(c-1);widths[name]??=editorDefault;}
  return widths;
}
function readColumnWidths(source){
  const widths={};let definitions=0;
  const format=/<(?:[\w.-]+:)?sheetFormatPr\b[^>]*>/.exec(source)?.[0];
  const def=Number(/\sdefaultColWidth\s*=\s*["']([^"']+)["']/.exec(format||'')?.[1]);
  if(def>0&&def<=255&&def!==editorDefault)for(let c=0;c<limits.columns;c++)widths[columnName(c)]=def;
  for(const [tag] of source.matchAll(/<(?:[\w.-]+:)?col\b[^>]*>/g)){
    const attrs=Object.fromEntries(Array.from(tag.matchAll(/\s(min|max|width)\s*=\s*["']([^"']+)["']/g),m=>[m[1],Number(m[2])]));
    const {min,max,width}=attrs;
    if(!Number.isInteger(min)||!Number.isInteger(max)||min<1||min>max||max>16384||++definitions>16384)throw Error('Excel 列定义无效');
    if(!(width>0)||min>limits.columns)continue;
    if(width>255)throw Error('Excel 列宽超出支持范围');
    for(let c=min;c<=Math.min(max,limits.columns);c++){
      const name=columnName(c-1);
      if(width===editorDefault)delete widths[name];else widths[name]=width;
    }
  }
  return Object.keys(widths).length?widths:undefined;
}
function readRowHeights(source){
  const heights={};
  for(const [tag] of source.matchAll(/<(?:[\w.-]+:)?row\b[^>]*>/g)){
    const ht=/\sht\s*=\s*["']([^"']+)["']/.exec(tag);
    if(!ht)continue;
    const row=Number(/\sr\s*=\s*["'](\d+)["']/.exec(tag)?.[1]),height=Number(ht[1]);
    if(!Number.isInteger(row)||row<1||row>1048576||!Number.isFinite(height)||height<0||height>409)throw Error('Excel 行高定义无效');
    if(row<=limits.rows&&height>0)heights[row]=height;
  }
  return Object.keys(heights).length?heights:undefined;
}
function readSheetStyles(parts,indices,dimensions){
  const result=new Map();
  if(!indices.size&&!dimensions.size)return result;
  const styles=xml(parts['xl/styles.xml']), root=xml(parts['xl/workbook.xml']), rels=xml(parts['xl/_rels/workbook.xml.rels']);
  const fonts=children(first(styles,'fonts'),'font'),fills=children(first(styles,'fills'),'fill'),xfs=children(first(styles,'cellXfs'),'xf');
  const formatCodes=new Map(children(first(styles,'numFmts'),'numFmt').map(f=>[Number(value(f,'numFmtId')),value(f,'formatCode')]));
  const builtins=require('xlsx').SSF.get_table();
  const lookup=new Map(children(rels,'Relationship').map(r=>[value(r,'Id'),value(r,'Target')]));
  const cache=new Map();
  function styleOf(id){
    if(cache.has(id))return cache.get(id);
    const xf=xfs[id], fontId=Number(value(xf,'fontId')),fill=fills[Number(value(xf,'fillId'))];
    const font=fonts[fontId], props={},align=value(first(xf,'alignment'),'horizontal');
    if(fontId>0&&font){
      const on=tag=>{const n=first(font,tag);return !!n&&!['0','false','none'].includes(value(n));};
      Object.assign(props,{fontFamily:value(first(font,'name')),fontSize:Number(value(first(font,'sz')))||undefined,
        color:paletteColor(first(font,'color')),bold:on('b'),italic:on('i'),underline:on('u')});
    }
    const pattern=first(fill,'patternFill');
    if(value(pattern,'patternType')==='solid')props.fill=paletteColor(first(pattern,'fgColor'));
    if(['left','center','right','justify'].includes(align))props.align=align;
    const style=cleanStyle(props),formatId=Number(value(xf,'numFmtId')),format=formatCodes.get(formatId)||builtins[formatId];
    const cell={...(Object.keys(style).length?{style}:{}),...(format&&format!=='General'?{format}:{})};
    cache.set(id,cell);return cell;
  }
  for(const s of children(first(root,'sheets'),'sheet')){
    const rel=s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')||value(s,'r:id');
    const target=lookup.get(rel);
    if(!target)continue;
    const file=target.startsWith('/')?target.slice(1):path.join('xl',target);
    const cells=new Map();
    for(const [a,id] of indices.get(file)||[]){
      const style=styleOf(id);if(Object.keys(style).length)cells.set(a,style);
    }
    result.set(value(s,'name'),{cells,...dimensions.get(file)});
  }
  return result;
}
async function writeStyledBook(item){
  const Populate=require('xlsx-populate'),book=await Populate.fromBlankAsync(),cache=new Map();
  for(const [index,sheet] of item.sheets.entries()){
    const ws=index===0?book.sheet(0).name(sheet.name):book.addSheet(sheet.name);
    for(const [r,h] of Object.entries(sheet.rowHeights||{}))ws.row(Number(r)).height(h);
    for(const [col,width] of Object.entries(nativeColumnWidths(sheet)))ws.column(col).width(width);
    for(const [a,data] of Object.entries(sheet.cells)){
      const cell=ws.cell(a);
      if(data.f)cell.formula(data.f);
      else if(data.v!==undefined)cell.value(data.date?new Date(data.v):data.v);
      if(!data.style&&!data.format)continue;
      const s=data.style||{}, key=JSON.stringify([s,data.format]);
      let style=cache.get(key);
      if(!style){
        style=book.styleSheet().createStyle(0);
        const attrs={fontFamily:s.fontFamily,fontSize:s.fontSize,fontColor:s.color?'FF'+s.color.slice(1):undefined,bold:s.bold||s.fontWeight>=600,
          italic:s.italic,underline:s.underline,horizontalAlignment:s.align,fill:s.fill?'FF'+s.fill.slice(1):{type:'pattern',pattern:'none'},numberFormat:data.format};
        for(const [name,v] of Object.entries(attrs))if(v!==undefined&&v!==false)style.style(name,v);
        cache.set(key,style);
      }
      cell.style(style);
    }
    for(const merge of sheet.merges||[])ws.range(merge).merged(true);
  }
  return Buffer.from(await book.outputAsync());
}
function mergeInfo(sheet){
  return (sheet.merges||[]).map(name=>{const r=readRange(name);return {s:{r:r.r1-1,c:r.c1-1},e:{r:r.r2-1,c:r.c2-1}};});
}
function mergeNames(ws){return (ws['!merges']||[]).map(({s,e})=>addr(s.r+1,s.c+1)+':'+addr(e.r+1,e.c+1));}
module.exports={nativeColumnWidths,readColumnWidths,readRowHeights,readSheetStyles,writeStyledBook,mergeInfo,mergeNames};
