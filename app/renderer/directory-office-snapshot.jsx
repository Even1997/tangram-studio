import React,{useEffect,useMemo,useState} from 'react';
import {SlideStage} from './presentations.jsx';
import {WordSnapshot} from './word-editor.jsx';
import {officeTextCSS,useOfficeFonts} from './office-format.jsx';
import {columnName,position} from '../core/office.cjs';
import {engineFor} from '../core/sheet-formulas.cjs';
import {sizes} from '../core/presentations.cjs';
import {Button} from './components.jsx';
import {ChevronLeft,ChevronRight} from 'lucide-react';

function SheetSnapshot({item,sheet}){
  useOfficeFonts('excel',item);
  const show=useMemo(()=>engineFor(item.sheets),[item]);
  let rows=1,cols=1;
  for(const address of Object.keys(sheet.cells)){
    const point=position(address);
    if(point){rows=Math.max(rows,point.row);cols=Math.max(cols,point.col);}
  }
  const columns=Array.from({length:Math.min(cols,16)},(_,i)=>columnName(i));
  return <>
    {(rows>40||cols>16)&&<p>预览前 {Math.min(rows,40)} 行、{columns.length} 列</p>}
    <table aria-label={sheet.name}><thead><tr><th/>{columns.map(c=><th key={c}>{c}</th>)}</tr></thead>
      <tbody>{Array.from({length:Math.min(rows,40)},(_,i)=><tr key={i}><th>{i+1}</th>{columns.map(c=>{
        const address=c+(i+1);
        return <td key={c} style={officeTextCSS(sheet.cells[address]?.style)}>{show(sheet,address)}</td>;
      })}</tr>)}</tbody></table>
  </>;
}

export function DirectoryOfficeSnapshot({projectId,entry,assets,onEdit}){
  const [item,setItem]=useState(null),[error,setError]=useState(''),[page,setPage]=useState(0);
  useEffect(()=>{
    let active=true;
    window.tugou.projectFolder('snapshot',projectId,{id:entry.id}).then(
      result=>{if(active)setItem(result);},e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[projectId,entry.id,entry.stamp]);
  if(!item)return <p className="directory-preview-empty" role={error?'alert':'status'}>{error||'正在读取快照…'}</p>;
  const pages=item.slides||item.sheets;
  if(item.slides){
    const [width,height]=sizes[item.ratio];
    return <div className="directory-slide-preview">
      <div className="snapshot-slide-area">
        <div className="directory-office-paper" style={{'--snapshot-ratio':width/height}} onDoubleClick={onEdit} title="双击进入编辑器">
          <SlideStage deck={item} slide={pages[page]} assets={assets}/>
        </div>
      </div>
      <nav className="snapshot-slide-nav" aria-label="幻灯片翻页">
        <Button iconOnly icon={<ChevronLeft size={16}/>} aria-label="上一页" disabled={!page} onClick={()=>setPage(page-1)}/>
        <span className="snapshot-page-count" aria-live="polite" aria-atomic="true">{page+1} / {pages.length}</span>
        <Button iconOnly icon={<ChevronRight size={16}/>} aria-label="下一页" disabled={page===pages.length-1} onClick={()=>setPage(page+1)}/>
      </nav>
    </div>;
  }
  return <div className="directory-office-snapshot">
    {pages&&<div className="directory-pager"><strong>{pages[page].name}</strong>
      {pages.length>1&&<div><Button disabled={!page} onClick={()=>setPage(page-1)}>上一张</Button>
        <Button disabled={page===pages.length-1} onClick={()=>setPage(page+1)}>下一张</Button></div>}</div>}
    <div className="directory-office-paper" onDoubleClick={onEdit} title="双击进入编辑器">
      {item.sheets?<SheetSnapshot item={item} sheet={pages[page]}/>:<WordSnapshot item={item}/>}
    </div>
  </div>;
}
