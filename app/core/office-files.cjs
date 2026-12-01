const fs = require('node:fs/promises');
const path = require('node:path');
const {createOffice, specs, validateItem, limits, position} = require('./office.cjs');
const MiB = 1024 * 1024;

// Inspect the actual expanded streams before handing a user-selected archive to an Office decoder.
async function inspectArchive(bytes, kind) {
  const yauzl = require('yauzl');
  const zip = await new Promise((resolve,reject) => yauzl.fromBuffer(bytes,{lazyEntries:true},(e,v) => e ? reject(e) : resolve(v)));
  let total = 0, count = 0, paragraphs = 0, cells = 0, worksheets = 0;
  const parts={}, indices=new Map(),dimensions=new Map();
  const names = new Set();
  return new Promise((resolve,reject) => {
    const fail = e => { zip.close(); reject(e); };
    zip.on('error',fail);
    zip.on('end',() => resolve({parts,indices,dimensions}));
    zip.on('entry', async entry => {
      try {
        const name = entry.fileName;
        if (++count > 1500 || total + entry.uncompressedSize > 32*MiB || entry.uncompressedSize > 12*MiB || names.has(name) || entry.isEncrypted()) throw Error('Office 文件加密、过大或结构异常');
        names.add(name);
        if (/vbaProject\.bin$|^(word|xl)\/(media|embeddings|charts|drawings|pivotTables|externalLinks)\//i.test(name)) throw Error('此文件含图片、图表、外部链接或嵌入对象，当前版本仅导入基础文档');
        const xml = /\.(xml|rels)$/i.test(name);
        const stream = await new Promise((ok,no) => zip.openReadStream(entry,(e,v) => e ? no(e) : ok(v)));
        const chunks = [];
        for await (const data of stream) {
          total += data.length;
          if (total > 32*MiB) throw Error('Office 文件解压后超过 32 MiB');
          if (xml) chunks.push(data);
        }
        if (xml) {
          const source = Buffer.concat(chunks).toString('utf8');
          if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw Error('不支持此 XML 文档结构');
          if (kind === 'word' && name === 'word/document.xml') {
            paragraphs = (source.match(/<(?:[\w.-]+:)?p\b/g) || []).length;
            if (paragraphs > limits.paragraphs) throw Error('Word 段落数超出支持范围');
            parts[name]=source;
          }
          if (kind === 'word' && ['word/styles.xml','word/numbering.xml'].includes(name) ||
              kind === 'excel' && ['xl/workbook.xml','xl/styles.xml','xl/_rels/workbook.xml.rels'].includes(name)) parts[name]=source;
          if (kind === 'excel' && /^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
            if (++worksheets > limits.sheets) throw Error('工作表超过 32 张');
            const styled=new Map();
            for (const match of source.matchAll(/<(?:\w+:)?c\b[^>]*>/g)) {
              const a=/\s+r=["']([^"']+)["']/.exec(match[0])?.[1], style=Number(/\s+s=["'](\d+)["']/.exec(match[0])?.[1]);
              if (style>0)styled.set(a,style);
              if (++cells > limits.cells || !position(a)) throw Error('工作表超出当前支持的行、列或单元格数量');
            }
            let mergeCount=0,mergedCells=0;
            const {area,readRange}=require('./sheet-operations.cjs');
            for(const match of source.matchAll(/<(?:\w+:)?mergeCell\b[^>]*>/g)){
              const ref=/\sref=["']([^"']+)["']/.exec(match[0])?.[1];
              mergedCells+=area(readRange(ref));
              if(++mergeCount>1000||mergedCells>limits.cells)throw Error('工作表的合并区域过多或过大');
            }
            if(styled.size)indices.set(name,styled);
            const {readColumnWidths,readRowHeights}=require('./sheet-files.cjs');
            const widths=readColumnWidths(source),heights=readRowHeights(source);
            if(widths||heights)dimensions.set(name,{widths,heights});
          }
        }
        zip.readEntry();
      } catch (e) { fail(e); }
    });
    zip.readEntry();
  });
}
async function readExcel(bytes, name, archive) {
  const {readSheetStyles,mergeNames}=require('./sheet-files.cjs');
  const styles=readSheetStyles(archive.parts,archive.indices,archive.dimensions);
  const XLSX = require('xlsx');
  const book = XLSX.read(bytes,{type:'buffer',sheetStubs:true,cellDates:true,cellNF:true,cellHTML:false,cellText:false});
  const item = createOffice('excel',name);
  item.sheets = book.SheetNames.map(name => {
    const worksheet = book.Sheets[name], cells = {};
    for (const [address,cell] of Object.entries(worksheet)) {
      if (address.startsWith('!') || (cell.t === 'z' && !cell.f)) continue;
      if (cell.F) throw Error('当前版本尚不支持数组公式');
      let data;
      if (cell.f) data = {f:cell.f};
      else if (cell.t === 'd') data = {v:new Date(cell.v).toISOString(),date:true};
      else if (['s','n','b'].includes(cell.t)) data = {v:cell.v};
      else if (cell.t === 'e') throw Error('请先处理 '+address+' 中的错误值，再导入工作簿');
      else throw Error('单元格 '+address+' 使用了暂不支持的类型');
      cells[address] = cell.z && cell.z !== 'General' ? {...data,format:cell.z} : data;
    }
    const layout=styles.get(name);
    for(const [a,display] of layout?.cells||[])cells[a]={...cells[a],...display};
    const merges=mergeNames(worksheet);
    return {name,cells,...(merges.length?{merges}:{}),...(layout?.widths?{columnWidths:layout.widths}:{}),...(layout?.heights?{rowHeights:layout.heights}:{})};
  });
  return item;
}
async function importOffice(kind, file) {
  if (!Object.hasOwn(specs,kind) || path.extname(file).toLowerCase() !== '.'+specs[kind].ext) throw Error('请选择对应的 Office 文件');
  const handle = await fs.open(file,'r');
  let bytes;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 16*MiB || !stat.size) throw Error('Office 文档须在 16 MiB 以内');
    bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const {bytesRead} = await handle.read(bytes,offset,bytes.length-offset,offset);
      if (!bytesRead) throw Error('导入时文件已变化');
      offset += bytesRead;
    }
  } finally { await handle.close(); }
  const archive = await inspectArchive(bytes, kind);
  const name = path.basename(file,path.extname(file)).slice(0,120) || specs[kind].label;
  const item = kind === 'word' ? require('./word-files.cjs').readWord(archive.parts,name) : await readExcel(bytes,name,archive);
  validateItem(kind,item);
  return item;
}
async function exportOffice(kind, item) {
  validateItem(kind,item);
  if (kind === 'word') return require('./word-files.cjs').writeWord(item);
  if(item.sheets.some(s=>Object.values(s.cells).some(c=>c.style||c.format&&c.v===undefined&&!c.f)))return require('./sheet-files.cjs').writeStyledBook(item);
  const XLSX = require('xlsx'), book = XLSX.utils.book_new();
  for (const sheet of item.sheets) {
    const ws = {}, end = {r:0,c:0};
    const widths=require('./sheet-files.cjs').nativeColumnWidths(sheet);
    ws['!cols']=[];
    if(sheet.rowHeights){ws['!rows']=[];for(const [r,hpt] of Object.entries(sheet.rowHeights))ws['!rows'][Number(r)-1]={hpt};}
    for(const [col,width] of Object.entries(widths))ws['!cols'][position(col+'1').col-1]={width};
    for (const [address,data] of Object.entries(sheet.cells)) {
      const p = position(address);
      end.r = Math.max(end.r,p.row-1); end.c = Math.max(end.c,p.col-1);
      if(data.v===undefined&&!data.f){if(data.format)ws[address]={t:'s',v:'',z:data.format};continue;}
      const cell = data.f ? {t:'n',f:data.f} : data.date ? {t:'d',v:new Date(data.v)}
        : {t:({string:'s',boolean:'b',number:'n'})[typeof data.v],v:data.v};
      if (data.format) cell.z = data.format;
      ws[address] = cell;
    }
    const merges=require('./sheet-files.cjs').mergeInfo(sheet);
    if(merges.length){ws['!merges']=merges;for(const m of merges){end.r=Math.max(end.r,m.e.r);end.c=Math.max(end.c,m.e.c);}}
    ws['!ref'] = XLSX.utils.encode_range({s:{r:0,c:0},e:end});
    XLSX.utils.book_append_sheet(book,ws,sheet.name);
  }
  return XLSX.write(book,{type:'buffer',bookType:'xlsx',compression:true});
}
module.exports = {importOffice,exportOffice};
