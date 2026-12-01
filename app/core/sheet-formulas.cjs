const Parser=require('fast-formula-parser');
const {lex}=require('fast-formula-parser/grammar/lexing');
const {columnName,position,cellInput,limits}=require('./office.cjs');
// Only local scalar functions enter the interactive calculation path. Other expressions round-trip in the file.
const functions=new Set('ABS AND AVERAGE AVERAGEIF COUNT COUNTA COUNTBLANK COUNTIF COUNTIFS IF IFERROR INT LEN LOWER MAX MIN NOT OR ROUND ROUNDDOWN ROUNDUP SUM SUMIF SUMIFS TRIM UPPER'.split(' '));
const unsupported=Symbol('external-calculation');
const errors=new Set(['#REF!','#DIV/0!','#VALUE!','#NUM!','#NAME?','#N/A','#NULL!','#CYCLE!']);
const serialDate=iso=>Date.parse(iso)/86400000+25569;
const standalone=new WeakMap();
function engineFor(sheets){
  const byName=new Map(sheets.map(s=>[s.name.toLowerCase(),s])), cached=new Map(), reading=new Set();
  let formula,dependencies,remaining=0;
  const address=(r,c)=>columnName(c-1)+r;
  function raw(ref){
    const sheet=byName.get(String(ref.sheet).toLowerCase());
    if(!sheet||ref.row<1||ref.row>limits.rows||ref.col<1||ref.col>limits.columns)throw Parser.FormulaError.REF;
    const cell=sheet.cells[address(ref.row,ref.col)];
    if(!cell?.f)return cell?.date?serialDate(cell.v):cell?.v??null;
    const result=cached.get(sheet.name+'!'+address(ref.row,ref.col));
    if(result===unsupported)throw unsupported;
    if(errors.has(result))throw Parser.FormulaError.ERROR(result);
    return result;
  }
  function visitRange(ref,read){
    const {from,to,sheet}=ref, size=(to.row-from.row+1)*(to.col-from.col+1);
    if(!Number.isSafeInteger(size)||size<1||size>limits.cells||from.row<1||from.col<1||to.row>limits.rows||to.col>limits.columns)throw unsupported;
    remaining-=size;if(remaining<0)throw unsupported;
    const matrix=[];
    for(let row=from.row;row<=to.row;row++){
      const values=[];
      for(let col=from.col;col<=to.col;col++) values.push(read({sheet,row,col}));
      matrix.push(values);
    }
    return matrix;
  }
  function calculate(sheet,addr){
    const cell=sheet.cells[addr], key=sheet.name+'!'+addr;
    if(!cell?.f)return cell?.date?serialDate(cell.v):cell?.v;
    if(cached.has(key))return cached.get(key);
    if(reading.has(key))return '#CYCLE!';
    if(reading.size>=64 || --remaining<0)return unsupported;
    reading.add(key);
    let result;
    try {
      const source=cell.f, tokens=lex(source).tokens;
      if(tokens.length>512 || tokens.some(t=>t.tokenType.name==='Function'&&!functions.has(t.image.slice(0,-1).toUpperCase())))throw unsupported;
      const here={sheet:sheet.name,...position(addr)};
      dependencies??=new Parser.DepParser();
      const refs=dependencies.parse(source,here);
      const prepare=ref=>{
        const target=byName.get(String(ref.sheet).toLowerCase());
        if(!target)throw Parser.FormulaError.REF;
        const value=calculate(target,address(ref.row,ref.col));
        if(value==='#CYCLE!')throw Error('#CYCLE!');
        if(value===unsupported)throw unsupported;
        return null;
      };
      for(const ref of refs){if(ref.from)visitRange(ref,prepare);else prepare(ref);}
      formula??=new Parser({onCell:raw,onRange:ref=>visitRange(ref,raw)});
      result=formula.parse(source,here);
      if(result instanceof Parser.FormulaError)result=result.toString();
      if(typeof result==='string' && result.length>32767)result='#VALUE!';
    }catch(error){
      result=error===unsupported?unsupported:error?.message==='#CYCLE!'?'#CYCLE!':error instanceof Parser.FormulaError && errors.has(error.toString())?error.toString():unsupported;
    }finally{reading.delete(key);}
    cached.set(key,result);return result;
  }
  function value(sheet,addr){
    remaining=limits.cells*4;
    return calculate(sheet,addr);
  }
  function show(sheet,addr){
    const cell=sheet.cells[addr];
    if(!cell)return '';
    if(!cell.f && !cell.format)return cellInput(cell);
    const val=value(sheet,addr);
    if(val===unsupported)return '='+cell.f;
    if(val==null)return '';
    if(cell.format && typeof val==='number' && !(cell.date && cell.format==='General')){
      try{return Parser.SSF.format(cell.format,val);}catch{}
    }
    return cell.date?cellInput(cell):String(val);
  }
  show.value=value;
  return show;
}
function standaloneDisplay(cells,addr){
  let state=standalone.get(cells);
  if(!state){const sheet={name:'Sheet1',cells};state={sheet,show:engineFor([sheet])};standalone.set(cells,state);}
  return state.show(state.sheet,addr);
}
module.exports={engineFor,standaloneDisplay};
