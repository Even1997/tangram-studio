const {paragraphText,validateBody,validateStyle}=require('./office-format.cjs');
const specs = {
  word: { key: 'wordDocuments', label: 'Word 文档', ext: 'docx' },
  excel: { key: 'workbooks', label: 'Excel 工作簿', ext: 'xlsx' },
};
const limits = { documents: 100, rows: 5000, columns: 256, cells: 50000, sheets: 32, paragraphs: 10000, text: 1000000 };
const uid = () => globalThis.crypto.randomUUID();
const fail = message => { throw Error(message); };
const nameOK = name => typeof name === 'string' && !!name.trim() && name.length <= 120;
function columnName(index) {
  let value = index + 1, result = '';
  while (value > 0) { value--; result = String.fromCharCode(65 + value % 26) + result; value = Math.floor(value / 26); }
  return result;
}
function position(address) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,3})$/.exec(address);
  if (!match) return null;
  const col = [...match[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  const row = Number(match[2]);
  return row <= limits.rows && col <= limits.columns ? { row, col } : null;
}
const emptySheet = (name = 'Sheet1') => ({ name, cells: {} });
function createOffice(kind, name) {
  const base = { id: uid(), name };
  if (kind === 'word') return { ...base, body: { type: 'doc', content: [{ type: 'paragraph' }] } };
  if (kind === 'excel') return { ...base, sheets: [emptySheet()] };
  fail('未知文档类型');
}
function validateItem(kind, item) {
  if (!item || !nameOK(item.id) || !nameOK(item.name)) fail('文档名称或标识无效');
  let length = 0;
  if (kind === 'word') {
    validateBody(item.body,limits);
  } else if (kind === 'excel') {
    if (!Array.isArray(item.sheets) || !item.sheets.length || item.sheets.length > limits.sheets) fail('每个工作簿支持 1 至 32 张工作表');
    const names = new Set(), styles = new Set();
    let count = 0;
    for (const sheet of item.sheets) {
      if (!nameOK(sheet?.name) || sheet.name.length > 31 || /[\\/:*?\[\]]/.test(sheet.name) || /^'|'$/.test(sheet.name) || names.has(sheet.name.toLowerCase())) fail('工作表名称无效或重复');
      names.add(sheet.name.toLowerCase());
      if (!sheet.cells || typeof sheet.cells !== 'object' || Array.isArray(sheet.cells)) fail('工作表内容无效');
      if(sheet.rowHeights!==undefined){
        if(!sheet.rowHeights||typeof sheet.rowHeights!=='object'||Array.isArray(sheet.rowHeights))fail('行高设置无效');
        for(const [r,h] of Object.entries(sheet.rowHeights))if(!position('A'+r)||!Number.isFinite(h)||h<=0||h>409)fail('行高设置无效');
      }
      if(sheet.columnWidths!==undefined){
        if(!sheet.columnWidths||typeof sheet.columnWidths!=='object'||Array.isArray(sheet.columnWidths))fail('列宽设置无效');
        for(const [col,width] of Object.entries(sheet.columnWidths))if(!/^[A-Z]{1,2}$/.test(col)||!position(col+'1')||!Number.isFinite(width)||width<=0||width>255)fail('列宽设置无效');
      }
      if(sheet.merges!==undefined) require('./sheet-operations.cjs').validateMerges(sheet);
      for (const [address, cell] of Object.entries(sheet.cells)) {
        if (++count > limits.cells || !position(address)) fail('工作簿最多支持 5000 行、256 列和 50000 个有内容的单元格');
        if (!cell || typeof cell !== 'object') fail('单元格无效');
        if (cell.style!==undefined && !styles.has(cell.style)) { validateStyle(cell.style,true); styles.add(cell.style); }
        if (cell.f !== undefined) {
          if (typeof cell.f !== 'string' || !cell.f.length || cell.f.length > 8192) fail('公式无效');
          length += cell.f.length;
        } else if (cell.v!==undefined || !cell.style && !cell.format) {
          if (!['string','number','boolean'].includes(typeof cell.v) || (typeof cell.v === 'number' && !Number.isFinite(cell.v))) fail('单元格值无效');
          if (typeof cell.v === 'string' && cell.v.length > 32767) fail('单元格文本超过 32767 字');
          if (cell.date && (typeof cell.v !== 'string' || !Number.isFinite(Date.parse(cell.v)))) fail('日期单元格无效');
          length += String(cell.v).length;
        }
        if (cell.format !== undefined && (typeof cell.format !== 'string' || cell.format.length > 255)) fail('单元格格式无效');
      }
    }
  } else fail('未知文档类型');
  if (length > limits.text) fail('单份文档最多支持 100 万字符');
}
function validateOffice(project) {
  for (const [kind, {key}] of Object.entries(specs)) {
    const list = project[key];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.length > limits.documents || new Set(list.map(item => item?.id)).size !== list.length) fail('文档数量超限或标识重复');
    list.forEach(item => validateItem(kind, item));
  }
}
function cellInput(cell) {
  if (!cell) return '';
  if (cell.f) return '=' + cell.f;
  if (cell.date) return String(cell.v).replace(/T00:00:00\.000Z$/, '');
  return cell.v===undefined ? '' : String(cell.v);
}
function parseCell(input) {
  if (input === '') return null;
  if (input.startsWith("'")) return {v:input.slice(1)};
  if (input.startsWith('=') && input.length > 1) return {f:input.slice(1)};
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const date=new Date(input+'T00:00:00.000Z');
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===input) return {v:date.toISOString(),date:true,format:'yyyy-mm-dd'};
  }
  const percent=/^(-?(?:0|[1-9]\d*)(?:\.(\d+))?)%$/.exec(input);
  if(percent && percent[1].length<=15) return {v:Number(percent[1])/100,format:'0'+(percent[2]?'.'+'0'.repeat(percent[2].length):'')+'%'};
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(input) && input.replace(/[^0-9]/g,'').length <= 15 && Number.isFinite(Number(input))) return {v:Number(input)};
  if (/^(TRUE|FALSE)$/i.test(input)) return {v:input.toUpperCase() === 'TRUE'};
  return {v:input};
}
function displayCell(cells,address){
  if (!cells[address]?.f && !cells[address]?.format) return cellInput(cells[address]);
  return require('./sheet-formulas.cjs').standaloneDisplay(cells,address);
}
module.exports = { specs, limits, emptySheet, createOffice, validateOffice, validateItem, paragraphText, columnName, position, cellInput, parseCell, displayCell };
