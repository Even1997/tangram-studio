import React,{useLayoutEffect,useMemo,useRef,useState} from 'react';
import Papa from 'papaparse';
import {Button,Input,ToolPopover} from './components.jsx';
import {OfficeTool,OfficeTypeTools,officeTextCSS,useOfficeFonts} from './office-format.jsx';
import {SheetGrid,revealCell} from './sheet-grid.jsx';
import {cellInput,parseCell,position,columnName,emptySheet,limits} from '../core/office.cjs';
import {addr,rect,readRange,rangeName,area,intersects,formattedCell,formatRange,mergeRange,editWorkbook,removeWorksheet,updateFormula} from '../core/sheet-operations.cjs';
import {engineFor} from '../core/sheet-formulas.cjs';

import {Search} from 'lucide-react';
import {OfficeFindBar,useOfficeFind} from './office-find.jsx';
import {matchIndex,sheetMatches} from '../core/office-search.cjs';
import {ContextMenu,useContextMenu,menuAction,menuDivider} from './context-menu.jsx';
import {TypeProperties,AxisProperties,PropertyForm,OfficeFileProperties,contextKey,numberFormats as formats,officePropertyItem,officeClipboardItems} from './office-properties.jsx';
import {columnLayout,rowLayout,defaultRowPoints,minPixels,maxPixels,pixelsFor,unitsFor} from '../core/sheet-data.cjs';
import {SheetSort} from './sheet-sort.jsx';

const mime='application/x-tugou-sheet-range';
export function ExcelEditor({item,onChange,disabled,fileProperties}){
  const menu=useContextMenu(),[properties,setProperties]=useState(null),inlineMenu=useRef(null);
  const [sheetNo,setSheetNo]=useState(0),sheet=item.sheets[Math.min(sheetNo,item.sheets.length-1)],grid=useRef(null);
  const [anchor,setAnchor]=useState('A1'),[head,setHead]=useState('A1'),[addressDraft,setAddressDraft]=useState(null);
  const [edit,setEdit]=useState(null),old=useRef(null),[message,setMessage]=useState('');
  const [sortOpen,setSortOpen]=useState(false);
  const layout=useMemo(()=>columnLayout(sheet.columnWidths),[sheet.columnWidths]);
  const rowSizes=useMemo(()=>rowLayout(sheet.rowHeights),[sheet.rowHeights]);
  const reveal=(a,focus=true)=>revealCell(grid.current,a,layout,rowSizes,focus);
  const find=useOfficeFind(false,null,()=>reveal(anchor));
  const fontError=useOfficeFonts('excel',item),show=useMemo(()=>engineFor(item.sheets),[item.sheets]);
  const merges=useMemo(()=>(sheet.merges||[]).map(readRange),[sheet.merges]);
  const hits=useMemo(()=>sheetMatches(sheet,show,find.mode?find.query:'',find.sensitive),[sheet,show,!!find.mode,find.query,find.sensitive]);
  const hit=hits[matchIndex(hits,find.target)];
  useLayoutEffect(()=>{
    if(hit===undefined||edit)return;
    const a=addr(Math.floor(hit/limits.columns)+1,hit%limits.columns+1);
    pick(a);reveal(a,false);
  },[hit,sheet.name,find.query,find.mode]);
  const range=useMemo(()=>{
    let r=rect(anchor,head),changed;
    if(r.c1===1&&r.c2===limits.columns||r.r1===1&&r.r2===limits.rows)return r;
    do{changed=false;for(const m of merges)if(intersects(m,r)&&(m.r1<r.r1||m.c1<r.c1||m.r2>r.r2||m.c2>r.c2)){
      r={r1:Math.min(r.r1,m.r1),r2:Math.max(r.r2,m.r2),c1:Math.min(r.c1,m.c1),c2:Math.max(r.c2,m.c2)};changed=true;
    }}while(changed);
    return r;
  },[anchor,head,merges]);
  const selectedName=rangeName(range),cell=sheet.cells[anchor],raw=cellInput(cell),value=edit?.a===anchor?edit.value:raw;
  const stats=useMemo(()=>{
    if(area(range)===1)return null;
    let count=0,sum=0,numbers=0;
    for(const [a,data] of Object.entries(sheet.cells)){
      const p=position(a);
      if(p.row<range.r1||p.row>range.r2||p.col<range.c1||p.col>range.c2||data.v===undefined&&!data.f)continue;
      count++;
      const v=show.value(sheet,a);
      if(typeof v==='number'){sum+=v;numbers++;}
    }
    return {count,numbers,sum};
  },[sheet,range,show]);
  function guarded(work){
    if(disabled)return false;
    try{setMessage('');return work();}catch(e){setMessage(e.message);return false;}
  }
  const saveSheet=(next,options)=>onChange({...item,sheets:item.sheets.map(s=>s===sheet?next:s)},options);
  function endEdit(){old.current=null;setEdit(null);}
  function pick(a,extend=false,focus=false){
    const p=rect(a), m=merges.find(m=>intersects(m,p));
    if(m&&!extend)a=addr(m.r1,m.c1);
    if(!extend)setAnchor(a);
    setHead(a);setAddressDraft(null);setMessage('');endEdit();
    if(focus)reveal(extend?anchor:a);
  }
  function selectRange(a,b,focus=true){setAnchor(a);setHead(b);setAddressDraft(null);endEdit();setMessage('');if(focus)reveal(a);}
  function write(text,inline=true){
    if(disabled)return;
    if(!old.current)old.current={cell,changed:false};
    const data=formattedCell(cell,parseCell(text)),cells={...sheet.cells};
    if(data)cells[anchor]=data;else delete cells[anchor];
    if(saveSheet({...sheet,cells},{history:!old.current.changed})){
      old.current.changed=true;setEdit({a:anchor,value:text,inline});
    }
  }
  function start(text){
    if(disabled)return;
    if(!old.current)old.current={cell,changed:false};
    setEdit({a:anchor,value:text??raw,inline:true});
    requestAnimationFrame(()=>grid.current?.querySelector('.sheet-editor')?.focus({preventScroll:true}));
  }
  function cancel(){
    if(old.current?.changed){
      const cells={...sheet.cells};if(old.current.cell)cells[anchor]=old.current.cell;else delete cells[anchor];
      saveSheet({...sheet,cells},{history:false});
    }
    endEdit();reveal(anchor);
  }
  function move(dr,dc,extend=false){
    const a=extend?head:anchor,p=position(a),m=merges.find(m=>intersects(m,rect(a)));
    const baseR=m&&dr?(dr>0?m.r2:m.r1):p.row,baseC=m&&dc?(dc>0?m.c2:m.c1):p.col;
    const next=addr(Math.max(1,Math.min(limits.rows,baseR+dr)),Math.max(1,Math.min(limits.columns,baseC+dc)));
    pick(next,extend,!extend);if(extend){reveal(next,false);grid.current?.focus({preventScroll:true});}
  }
  function clear(onlyFormat=false){
    const cells={...sheet.cells};
    for(const [key,cell] of Object.entries(sheet.cells)){
      if(!intersects(range,rect(key)))continue;
      const {style,format,...content}=cell;
      const data=onlyFormat?content:formattedCell(cell,null);
      if(data&&Object.keys(data).length)cells[key]=data;else delete cells[key];
    }
    return saveSheet({...sheet,cells});
  }
  function keydown(e){
    if(contextKey(e)){openGridMenu(e);return;}
    if(disabled||e.nativeEvent.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
    if(edit?.inline && !['Escape','Enter','Tab'].includes(e.key)||e.target.matches('button'))return;
    const moves={ArrowDown:[1,0],ArrowUp:[-1,0],ArrowLeft:[0,-1],ArrowRight:[0,1],Enter:[e.shiftKey?-1:1,0],Tab:[0,e.shiftKey?-1:1]};
    if(moves[e.key]){e.preventDefault();move(...moves[e.key],e.shiftKey&&e.key.startsWith('Arrow'));}
    else if(e.key==='F2'){e.preventDefault();start();}
    else if(e.key==='Escape'){e.preventDefault();cancel();}
    else if(['Delete','Backspace'].includes(e.key)){e.preventDefault();guarded(clear);}
    else if(!e.target.matches('input')&&e.key.length===1){e.preventDefault();write(e.key);reveal(anchor);}
  }
  function copy(e){
    if(edit?.inline||disabled&&e.type==='cut')return;
    e.preventDefault();
    try{
      if(area(range)>limits.cells)throw Error('一次最多复制 50000 个单元格');
      const rows=[],data=[];
      for(let r=range.r1;r<=range.r2;r++){
        const textRow=[],row=[];
        for(let c=range.c1;c<=range.c2;c++){const a=addr(r,c);textRow.push(show(sheet,a));row.push(sheet.cells[a]||null);}
        rows.push(textRow);data.push(row);
      }
      const cut=e.type==='cut';
      e.clipboardData.setData('text/plain',Papa.unparse(rows,{delimiter:'\t',newline:'\n',header:false}));
      e.clipboardData.setData(mime,JSON.stringify({r:range.r1,c:range.c1,cut,data}));
      if(cut)clear();
    }catch(err){setMessage(err.message);}
  }
  function paste(e){
    if(disabled)return;
    const plain=e.clipboardData.getData('text/plain'),internal=e.clipboardData.getData(mime);
    if(edit?.inline&&!/[\t\n]/.test(plain)&&!internal)return;
    if(!plain&&!internal)return;
    e.preventDefault();guarded(()=>{
      if(plain.length>limits.text+limits.cells||internal.length>16*1024*1024)throw Error('剪贴板区域过大');
      const payload=internal?JSON.parse(internal):null;
      const rows=payload?.data||Papa.parse(plain.replace(/\r?\n$/,''),{delimiter:'\t',skipEmptyLines:false}).data;
      if(!Array.isArray(rows)||rows.length>limits.rows||rows.some(r=>!Array.isArray(r)))throw Error('剪贴板内容不是有效的单元格区域');
      if(payload && (!Number.isInteger(payload.r)||!Number.isInteger(payload.c)||payload.r<1||payload.c<1||payload.r>limits.rows||payload.c>limits.columns))throw Error('剪贴板的来源地址无效');
      const start=position(anchor), h=rows.length,w=rows.reduce((max,row)=>Math.max(max,row.length),0);
      if(!h||!w||h*w>limits.cells||start.row+h-1>limits.rows||start.col+w-1>limits.columns)throw Error('粘贴区域超出工作表范围');
      const last=addr(start.row+h-1,start.col+w-1),target=rect(anchor,last);
      if(merges.some(m=>intersects(m,target))&&h*w>1)throw Error('请先拆分目标区域的合并单元格');
      const cells={...sheet.cells};
      rows.forEach((row,r)=>row.forEach((v,c)=>{
        const a=addr(start.row+r,start.col+c);
        let next=payload?(v&&{...v}):formattedCell(cells[a],parseCell(v));
        if(next?.f&&payload&&!payload.cut)next.f=updateFormula(next.f,sheet.name,{copy:true,dr:start.row-payload.r,dc:start.col-payload.c});
        if(next)cells[a]=next;else delete cells[a];
      }));
      if(saveSheet({...sheet,cells}))selectRange(anchor,last);
    });
  }
  const format=patch=>guarded(()=>saveSheet(formatRange(sheet,range,Object.hasOwn(patch,'fontWeight')&&!Object.hasOwn(patch,'bold')?{...patch,bold:null}:patch)));
  function structure(axis,remove,after=false){
    guarded(()=>{
      const at=axis==='row'?(after?range.r2+1:range.r1):(after?range.c2+1:range.c1),count=axis==='row'?range.r2-range.r1+1:range.c2-range.c1+1;
      if(at>(axis==='row'?limits.rows:limits.columns))throw Error('已到工作表边界');
      if(onChange(editWorkbook(item,{sheet:sheet.name,axis,at,count,remove})))pick(addr(range.r1,range.c1),false,true);
    });
  }
  function width(name,px){guarded(()=>saveSheet({...sheet,columnWidths:{...sheet.columnWidths,[name]:unitsFor(px)}}));}
  function fitRange(first=range.c1,last=range.c2){
    guarded(()=>{
      const ctx=document.createElement('canvas').getContext('2d');if(!ctx)return;
      const base=getComputedStyle(grid.current.querySelector('.sheet-surface'));
      const wide=new Set(merges.filter(m=>m.c2>m.c1).map(m=>addr(m.r1,m.c1)));
      const sizes=new Map();
      for(const [a,data] of Object.entries(sheet.cells)){
        const c=position(a).col;
        if(c<first||c>last||wide.has(a)||data.v===undefined&&!data.f)continue;
        const style=officeTextCSS(data.style);
        ctx.font=[style.fontStyle||'normal',style.fontWeight||400,style.fontSize||base.fontSize,style.fontFamily?JSON.stringify(style.fontFamily):base.fontFamily].join(' ');
        sizes.set(c,Math.max(sizes.get(c)||32,Math.ceil(ctx.measureText(show(sheet,a)).width)+18));
      }
      const columnWidths={...sheet.columnWidths};
      for(let c=first;c<=last;c++)columnWidths[columnName(c-1)]=unitsFor(sizes.get(c)||32);
      return saveSheet({...sheet,columnWidths});
    });
  }
  function switchSheet(index){setSheetNo(index);find.setTarget(0);pick('A1');if(grid.current){grid.current.scrollTop=0;grid.current.scrollLeft=0;}}
  function addSheet(){guarded(()=>{
    let n=item.sheets.length+1;while(item.sheets.some(s=>s.name.toLowerCase()==='sheet'+n))n++;
    if(onChange({...item,sheets:[...item.sheets,emptySheet('Sheet'+n)]}))switchSheet(item.sheets.length);
  });}
  function rename(name){
    if(name===sheet.name)return true;
    if(!name||name.length>31||/[\\/:*?\[\]]/.test(name)||/^'|'$/.test(name)||item.sheets.some(s=>s!==sheet&&s.name.toLowerCase()===name.toLowerCase()))throw Error('请输入不重复的工作表名称，最多 31 个字符');
    return onChange(editWorkbook(item,{sheet:sheet.name,rename:name}));
  }
  function openGridMenu(e){
    if(e.defaultPrevented)return;
    const keyboard=e.type==='keydown'||!(e.clientX||e.clientY);
    const trigger=e.target.closest('[data-address],[data-row],[data-col]')||(keyboard&&grid.current?.querySelector('[data-address="'+anchor+'"]'));
    if(!trigger)return;
    let kind='cell',focus=grid.current;
    const {row,col,address}=trigger.dataset;
    if(row){
      kind='row';const r=Number(row);
      if(!(range.c1===1&&range.c2===limits.columns&&r>=range.r1&&r<=range.r2))selectRange(addr(r,1),addr(r,limits.columns),false);
      focus=trigger;
    }else if(col){
      kind='col';const c=Number(col);
      if(!(range.r1===1&&range.r2===limits.rows&&c>=range.c1&&c<=range.c2))selectRange(addr(1,c),addr(limits.rows,c),false);
      focus=trigger;
    }else if(e.target.matches('.sheet-editor')){
      kind='inline';focus=e.target;
      inlineMenu.current={el:focus,start:focus.selectionStart,end:focus.selectionEnd};
    }else if(address&&!intersects(range,rect(address)))pick(address);
    else if(!address)return;
    const b=keyboard?trigger.getBoundingClientRect():null;
    menu.open(e,{kind},{allowEditable:true,anchor:focus,point:b?{x:b.left+8,y:b.bottom}:undefined});
  }
  function openTabMenu(e,i){
    if(i!==sheetNo)switchSheet(i);
    menu.open(e,{kind:'sheet'});
  }
  useLayoutEffect(()=>{if(!menu.context)inlineMenu.current=null;},[menu.context]);
  function clipboard(command){
    const field=inlineMenu.current;
    if(field?.el.isConnected){field.el.focus({preventScroll:true});field.el.setSelectionRange(field.start,field.end);}
    else{
      const input=grid.current?.querySelector('.sheet-capture');
      (input||grid.current)?.focus({preventScroll:true});
    }
    window.tugou.editCommand(command).catch(err=>setMessage(err.message));
  }
  function openProperty(kind){
    if(kind!=='inline')endEdit();
    let mixed=false;
    if(kind==='cell'&&area(range)>1){
      const first=sheet.cells[anchor],style=first?.style||{};let count=0;
      for(const [a,c] of Object.entries(sheet.cells)){
        if(!intersects(range,rect(a)))continue;
        count++;const other=c.style||{};
        if(first?.format!==c.format||Object.keys(style).length!==Object.keys(other).length||Object.keys(style).some(key=>JSON.stringify(style[key])!==JSON.stringify(other[key]))){mixed=true;break;}
      }
      if(count<area(range)&&(first?.format||Object.keys(style).length))mixed=true;
    }
    let facts=[];
    if(kind==='cell'){
      if(area(range)>1)facts=[['区域大小',(range.r2-range.r1+1)+' 行 × '+(range.c2-range.c1+1)+' 列']];
      else{
        const type=cell?.f?'公式':cell?.date?'日期':cell?.v===undefined?'空白':({string:'文本',number:'数值',boolean:'逻辑值'})[typeof cell.v];
        facts=[['数据类型',type]];
        if(cell?.f)facts.push(['公式',cellInput(cell)],['显示结果',show(sheet,anchor)]);
        else if(cell?.v!==undefined)facts.push(['显示值',show(sheet,anchor)]);
      }
    }
    setProperties({kind,sheet,range,anchor,mixed,facts});
  }
  function closeProperty(){setProperties(null);(grid.current?.querySelector('.sheet-capture')||grid.current)?.focus({preventScroll:true});}
  function propertySave(work){
    if(disabled)return false;
    if(properties.sheet!==sheet)throw Error('工作表已变化，请重新打开属性');
    return work();
  }
  function setDimension(value){
    const {range:r,kind}=properties,columns=kind==='col',key=columns?'columnWidths':'rowHeights',sizes={...sheet[key]};
    for(let i=columns?r.c1:r.r1;i<=(columns?r.c2:r.r2);i++)sizes[columns?columnName(i-1):i]=columns?unitsFor(value):value;
    return saveSheet({...sheet,[key]:sizes});
  }
  function moveSheet(delta){
    guarded(()=>{
      const at=item.sheets.indexOf(sheet),sheets=[...item.sheets];
      const next=at+delta;if(next<0||next>=sheets.length)return;
      [sheets[at],sheets[next]]=[sheets[next],sheets[at]];
      if(onChange({...item,sheets}))setSheetNo(next);
    });
  }
  function contextItems(){
    const kind=menu.context?.kind;if(!kind)return [];
    const act=(key,label,run,locked=disabled)=>menuAction(key,label,run,{disabled:locked});
    const file=officePropertyItem('file-properties','工作簿属性',fileProperties);
    if(kind==='sheet')return [officePropertyItem('sheet-properties','工作表属性',()=>openProperty('sheet')),
      act('rename','重命名工作表',()=>openProperty('sheet')),menuDivider,
      act('add','新建工作表',addSheet,disabled||item.sheets.length>=limits.sheets),
      act('left','向左移动工作表',()=>moveSheet(-1),disabled||sheet===item.sheets[0]),
      act('right','向右移动工作表',()=>moveSheet(1),disabled||sheet===item.sheets.at(-1)),
      menuAction('delete','删除工作表',()=>openProperty('delete'),{disabled:disabled||item.sheets.length===1,danger:true}),menuDivider,file];
    if(kind==='inline')return [...officeClipboardItems(clipboard,inlineMenu.current?.start!==inlineMenu.current?.end,disabled),
      act('select','全选文字',()=>{const field=inlineMenu.current?.el;field?.focus();field?.select();},false),menuDivider,officePropertyItem('cell-properties','单元格属性',()=>openProperty('cell'))];
    const common=officeClipboardItems(clipboard,true,disabled);
    const cellProps=officePropertyItem('cell-properties',area(range)>1?'区域属性':'单元格属性',()=>openProperty('cell'));
    const axisActions=axis=>{
      const isRow=axis==='row';
      return [act(axis+'-before',isRow?'上方插入行':'左侧插入列',()=>structure(axis,false)),
        act(axis+'-after',isRow?'下方插入行':'右侧插入列',()=>structure(axis,false,true)),
        menuAction(axis+'-delete',isRow?'删除所选行':'删除所选列',()=>structure(axis,true),{disabled,danger:true})];
    };
    if(kind==='row'||kind==='col'){
      const out=[...common,menuDivider,officePropertyItem('size',kind==='row'?'行属性':'列属性',()=>openProperty(kind))];
      if(kind==='col')out.push(act('auto-fit','自动适应列宽',()=>fitRange()));
      return [...out,...axisActions(kind),menuDivider,cellProps];
    }
    return [...common,menuDivider,cellProps,act('edit','编辑单元格',()=>start(),disabled||anchor!==head),act('sort','区域排序',()=>setSortOpen(true)),
      {key:'structure',label:'插入与删除',disabled,children:[...axisActions('row'),menuDivider,...axisActions('col')]},
      act('merge','合并单元格',()=>guarded(()=>saveSheet(mergeRange(sheet,range))),disabled||area(range)<2||merges.some(m=>intersects(m,range))),
      act('split','拆分单元格',()=>guarded(()=>saveSheet(mergeRange(sheet,range,true))),disabled||!merges.some(m=>intersects(m,range))),
      {key:'clear',label:'清除',disabled,children:[act('contents','清除内容',()=>guarded(()=>clear())),act('format','清除格式',()=>guarded(()=>clear(true)))]},
      menuDivider,file];
  }
  const style=cell?.style||{}, numberFormat=cell?.format||'';
  return <>
    <div className="office-ribbon" role="toolbar" aria-label="Excel 格式">
      <OfficeTypeTools withFill target={item.id+':'+sheet.name+':'+selectedName} style={style} disabled={disabled} onStyle={format} onAlign={align=>format({align})}
        onToggle={key=>format(key==='bold'?{bold:!(style.bold||style.fontWeight>=600),fontWeight:null}:{[key]:!style[key]})}/>
      <select aria-label="数字格式" value={numberFormat} disabled={disabled} onChange={e=>format({format:e.target.value||null})}>
        {!formats.some(([f])=>f===numberFormat)&&<option value={numberFormat}>自定义格式</option>}
        {formats.map(([f,label])=><option key={f} value={f}>{label}</option>)}
      </select>
      <ToolPopover icon="table" label="行列与单元格" triggerClassName="office-secondary" showLabel className="office-menu" downward>
        {[['上方插入行','row',false],['左侧插入列','col',false],['删除所选行','row',true],['删除所选列','col',true]].map(([label,axis,remove])=>
          <Button key={label} disabled={disabled} onClick={()=>structure(axis,remove)}>{label}</Button>)}
        <div className="popover-divider"/><Button disabled={disabled||area(range)<2} onClick={()=>guarded(()=>saveSheet(mergeRange(sheet,range)))}>合并单元格</Button>
        <Button disabled={disabled||!merges.some(m=>intersects(m,range))} onClick={()=>guarded(()=>saveSheet(mergeRange(sheet,range,true)))}>拆分单元格</Button>
        <Button disabled={disabled} onClick={()=>openProperty('sheet')}>重命名工作表</Button>
      </ToolPopover>
      <div className="office-tool-group office-data-tools"><Button icon="sort" className="office-secondary" title="区域排序" aria-label="区域排序" disabled={disabled} onClick={()=>setSortOpen(true)}>排序</Button>
        <OfficeTool icon={Search} label="查找" title="查找当前工作表 (Ctrl/⌘+F)" active={!!find.mode} onClick={()=>find.open()}/></div>
    </div>
    <OfficeFindBar find={find} hits={hits}/>
    <div className="office-format sheet-formula">
      <Input aria-label="单元格地址" value={addressDraft??selectedName} onFocus={e=>e.target.select()} onBlur={()=>setAddressDraft(null)}
        onChange={e=>setAddressDraft(e.target.value.toUpperCase())} onKeyDown={e=>{if(e.key==='Enter'){try{const r=readRange(e.target.value);selectRange(addr(r.r1,r.c1),addr(r.r2,r.c2));}catch(err){setMessage(err.message);}}}}/>
      <span className="office-rule"/><label htmlFor="sheet-value" title="单元格内容或公式">ƒx</label>
      <Input variant="borderless" id="sheet-value" aria-label="单元格内容或公式" disabled={disabled} value={value} onChange={e=>write(e.target.value,false)} onBlur={endEdit} onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter')move(1,0);if(e.key==='Escape')cancel();}}/>
    </div>
    <SheetGrid baseLayout={layout} rowSizes={rowSizes} onContext={openGridMenu} onWidth={width} onFit={col=>fitRange(col,col)} sheet={sheet} show={show} active={anchor} range={range} merges={merges} editing={!!edit?.inline} value={value} disabled={disabled} grid={grid}
      onPick={pick} onRange={selectRange} onEdit={write} onStart={start} onCommit={()=>{if(!inlineMenu.current)endEdit();}} onCancel={cancel} onCopy={copy} onPaste={paste} onKey={keydown}/>
    <footer className="office-foot sheet-foot"><div className="sheet-tabs" aria-label="工作表">
      {item.sheets.map((s,i)=><button type="button" key={s.name} aria-pressed={s===sheet} onClick={()=>switchSheet(i)} onContextMenu={e=>openTabMenu(e,i)} onKeyDown={e=>{if(contextKey(e))openTabMenu(e,i);}} onDoubleClick={()=>openProperty('sheet')}>{s.name}</button>)}
      <Button icon="add" iconOnly aria-label="添加工作表" disabled={disabled||item.sheets.length>=limits.sheets} onClick={addSheet}/></div>
      {stats&&<span className="sheet-summary"><span className="sheet-stat-pill">计数 {stats.count}</span>{stats.numbers>0&&<span className="sheet-stat-pill">求和 {Number(stats.sum.toPrecision(12)).toLocaleString()}</span>}</span>}
    </footer>
    {(message||fontError)&&<div role="status" className="office-message">{message||fontError}</div>}
    {sortOpen&&<SheetSort sheet={sheet} selection={rect(anchor,head)} anchor={anchor} show={show} close={()=>setSortOpen(false)} commit={(next,r)=>{
      if(disabled||next!==sheet&&!saveSheet(next))return false;selectRange(addr(r.r1,r.c1),addr(r.r2,r.c2));return true;
    }}/>}
    <ContextMenu context={menu.context} close={menu.close} items={contextItems()} className="office-context-menu"/>
    {properties?.kind==='cell'&&<TypeProperties title={area(properties.range)>1?'区域属性':'单元格属性'} scope={sheet.name+' · '+rangeName(properties.range)}
      facts={properties.facts} mixed={properties.mixed} style={sheet.cells[properties.anchor]?.style||{}} numberFormat={sheet.cells[properties.anchor]?.format||''} disabled={disabled} close={closeProperty}
      save={patch=>propertySave(()=>!Object.keys(patch).length||saveSheet(formatRange(sheet,properties.range,patch)))}/>}
    {['row','col'].includes(properties?.kind)&&<AxisProperties columns={properties.kind==='col'}
      scope={properties.kind==='col'?columnName(properties.range.c1-1)+(properties.range.c1===properties.range.c2?'':' 至 '+columnName(properties.range.c2-1))+' 列':'第 '+properties.range.r1+(properties.range.r1===properties.range.r2?'':' 至 '+properties.range.r2)+' 行'}
      value={properties.kind==='col'?pixelsFor(sheet.columnWidths?.[columnName(properties.range.c1-1)]):sheet.rowHeights?.[properties.range.r1]??defaultRowPoints}
      min={properties.kind==='col'?minPixels:1} max={properties.kind==='col'?maxPixels:409} close={closeProperty} disabled={disabled} save={n=>propertySave(()=>setDimension(n))}/>}
    {properties?.kind==='sheet'&&<OfficeFileProperties kind="excel" item={item} sheet={properties.sheet} close={closeProperty} disabled={disabled} save={name=>propertySave(()=>rename(name))}/>}
    {properties?.kind==='delete'&&<PropertyForm title="删除工作表" danger confirmLabel="删除工作表" close={closeProperty} save={()=>propertySave(()=>{
      if(!onChange(removeWorksheet(item,sheet.name)))return false;
      switchSheet(Math.min(sheetNo,item.sheets.length-2));return true;
    })}><p>删除「{sheet.name}」及其中的内容？引用这张表的公式将显示 #REF!。可以撤销此次删除。</p></PropertyForm>}

  </>;
}
