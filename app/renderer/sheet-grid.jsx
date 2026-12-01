import React,{useLayoutEffect,useMemo,useRef,useState} from 'react';
import {columnName,position,limits} from '../core/office.cjs';
import {addr,rect,intersects} from '../core/sheet-operations.cjs';
import {officeTextCSS} from './office-format.jsx';
import {columnLayout,pixelsFor,unitsFor,minPixels,maxPixels} from '../core/sheet-data.cjs';
const gutter=49,heading=28;
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi));
export function revealCell(el,address,layout,rows,focus=true){
  if(!el)return;
  const {row,col}=position(address),left=layout.offsets[col-1],right=layout.offsets[col],top=rows.offsets[row-1],bottom=rows.offsets[row];
  if(left<el.scrollLeft)el.scrollLeft=left;
  else if(right+gutter>el.scrollLeft+el.clientWidth)el.scrollLeft=Math.min(left,right+gutter-el.clientWidth);
  if(top<el.scrollTop)el.scrollTop=top;
  else if(bottom+heading>el.scrollTop+el.clientHeight)el.scrollTop=Math.min(top,bottom+heading-el.clientHeight);
  if(focus)requestAnimationFrame(()=>el.querySelector('[data-address="'+address+'"] input')?.focus({preventScroll:true}));
}
export function SheetGrid({sheet,show,active,range,merges,editing,value,disabled,grid,baseLayout,rowSizes,onContext,onWidth,onFit,onPick,onRange,onEdit,onStart,onCommit,onCancel,onCopy,onPaste,onKey}){
  const [port,setPort]=useState({x:0,y:0,w:1000,h:620});
  const drag=useRef(null),frame=useRef(0),live=useRef(null),resizing=useRef(null);
  const [preview,setPreview]=useState(null);
  const layout=useMemo(()=>preview?columnLayout({...sheet.columnWidths,[preview.name]:unitsFor(preview.px)}):baseLayout,[baseLayout,preview,sheet.columnWidths]);
  const {offsets}=layout;
  live.current={onPick,onRange,active};
  useLayoutEffect(()=>{
    const el=grid.current;
    const refresh=()=>setPort({x:el.scrollLeft,y:el.scrollTop,w:el.clientWidth,h:el.clientHeight});
    const observer=new ResizeObserver(refresh);observer.observe(el);el.addEventListener('scroll',refresh,{passive:true});refresh();
    return ()=>{observer.disconnect();el.removeEventListener('scroll',refresh);cancelAnimationFrame(frame.current);};
  },[]);
  const tops=rowSizes.offsets,rowStart=Math.max(0,rowSizes.at(port.y)-3),colStart=Math.max(0,layout.at(port.x)-2);
  const rows=Array.from({length:Math.min(limits.rows,rowSizes.at(port.y+port.h)+2)-rowStart},(_,i)=>rowStart+i+1);
  const cols=Array.from({length:Math.min(limits.columns,layout.at(port.x+port.w)+2)-colStart},(_,i)=>colStart+i+1);
  const visible={r1:rows[0],r2:rows.at(-1),c1:cols[0],c2:cols.at(-1)};
  const covered=new Set(),merged=new Map(),extra=[];
  for(const m of merges){
    if(!intersects(m,visible))continue;
    const anchor=addr(m.r1,m.c1);
    merged.set(anchor,m);
    if(m.r1<visible.r1||m.c1<visible.c1)extra.push([m.r1,m.c1]);
    for(let r=Math.max(m.r1,visible.r1);r<=Math.min(m.r2,visible.r2);r++)for(let c=Math.max(m.c1,visible.c1);c<=Math.min(m.c2,visible.c2);c++)if(r!==m.r1||c!==m.c1)covered.add(addr(r,c));
  }
  const geometry=r=>({left:gutter+offsets[r.c1-1],top:heading+tops[r.r1-1],width:offsets[r.c2]-offsets[r.c1-1],height:tops[r.r2]-tops[r.r1-1]});
  function pointCell(x,y){
    const el=grid.current,b=el.getBoundingClientRect();
    return addr(rowSizes.at(y-b.top+el.scrollTop-heading),layout.at(x-b.left+el.scrollLeft-gutter));
  }
  function autoscroll(){
    const d=drag.current,el=grid.current;if(!d||!el)return;
    const b=el.getBoundingClientRect(),dx=d.x>b.right-18?36:d.x<b.left+gutter?-36:0,dy=d.y>b.bottom-18?29:d.y<b.top+heading?-29:0;
    if(dx||dy){el.scrollBy(dx,dy);live.current.onPick(pointCell(d.x,d.y),true,false);}
    frame.current=requestAnimationFrame(autoscroll);
  }
  function start(e,a){
    if(e.button!==0||editing&&e.target.matches('input'))return;
    e.preventDefault();
    onPick(a,e.shiftKey,true);
    drag.current={x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY};
    e.currentTarget.setPointerCapture(e.pointerId);cancelAnimationFrame(frame.current);frame.current=requestAnimationFrame(autoscroll);
  }
  function end(){
    cancelAnimationFrame(frame.current);drag.current=null;
  }
  function cell(row,col){
    const a=addr(row,col);if(covered.has(a))return null;
    const m=merged.get(a),isActive=a===active,selected=row>=range.r1&&row<=range.r2&&col>=range.c1&&col<=range.c2;
    const data=sheet.cells[a],shown=show(sheet,a);
    const style=officeTextCSS(data?.style);
    if(!style.textAlign && data && typeof show.value(sheet,a)==='number')style.textAlign='right';
    return <div key={a} role="gridcell" className={'sheet-cell'+(selected?' in-range':'')+(isActive?' selected':'')}
      aria-label={a} aria-selected={selected} aria-colindex={col} aria-rowindex={row} data-address={a}
      aria-colspan={m?m.c2-m.c1+1:undefined} aria-rowspan={m?m.r2-m.r1+1:undefined}
      style={{...geometry(m||{r1:row,r2:row,c1:col,c2:col}),...style}}
      onPointerDown={e=>start(e,a)} onClick={e=>{if(e.detail===0)onPick(a,e.shiftKey,true);}}
      onDoubleClick={()=>{if(!disabled)onStart();}}>
      {(!isActive||!editing)&&<span>{shown}</span>}
      {isActive&&<input className={editing?'sheet-editor':'sheet-capture'} aria-label={'编辑 '+a} value={editing?value:''} disabled={disabled}
        onChange={e=>onEdit(e.target.value)} onCompositionStart={()=>{if(!editing)onStart('');}} onBlur={onCommit}
        onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(editing&&e.key==='Escape'){e.preventDefault();e.stopPropagation();onCancel();}}}/>}
    </div>;
  }
  return <div className="sheet-desk" tabIndex={-1} ref={grid} onContextMenu={onContext} onCopy={onCopy} onCut={onCopy} onPaste={onPaste} onKeyDown={onKey}
    onPointerMove={e=>{if(!drag.current)return;const d=drag.current;d.x=e.clientX;d.y=e.clientY;if(Math.abs(d.x-d.startX)+Math.abs(d.y-d.startY)>3){if(!grid.current.hasPointerCapture(e.pointerId))grid.current.setPointerCapture(e.pointerId);onPick(pointCell(d.x,d.y),true,false);}}}
    onPointerUp={end} onLostPointerCapture={e=>{if(e.target===grid.current)end();}} onPointerCancel={end}>
    <div className="sheet-surface" role="grid" aria-label={sheet.name} aria-rowcount={limits.rows} aria-colcount={limits.columns}
      style={{width:gutter+offsets[limits.columns],height:heading+tops[limits.rows]}}>
      {rows.map(row=><div key={row} role="row" aria-rowindex={row} className="sheet-grid-row">{cols.map(col=>cell(row,col))}</div>)}
      {extra.map(([r,c])=>cell(r,c))}
      <div aria-hidden="true" className="sheet-range-border" style={geometry(range)}/>
      {rows.map(r=><button type="button" key={'r'+r} data-row={r} className={'sheet-row-index'+(r>=range.r1&&r<=range.r2?' marked':'')} aria-label={'选择第 '+r+' 行'}
        style={{left:port.x,top:heading+tops[r-1],width:gutter,height:tops[r]-tops[r-1]}} onClick={e=>onRange(addr(e.shiftKey?position(active).row:r,1),addr(r,limits.columns),false)}>{r}</button>)}
      {cols.map(c=>{
        const name=columnName(c-1),px=offsets[c]-offsets[c-1];
        return <React.Fragment key={name}><button type="button" data-col={c} className={'sheet-col-index'+(c>=range.c1&&c<=range.c2?' marked':'')} aria-label={'选择 '+name+' 列'}
          style={{top:port.y,left:gutter+offsets[c-1],width:px,height:heading}} onClick={e=>onRange(addr(1,e.shiftKey?position(active).col:c),addr(limits.rows,c),false)}>{name}</button>
          <span role="separator" aria-orientation="vertical" aria-label={'调整 '+name+' 列宽'} aria-valuenow={px} aria-valuemin={minPixels} aria-valuemax={maxPixels}
            data-col={c} tabIndex={c===range.c1&&!disabled?0:-1} title="拖动调整列宽，双击适应内容" className="sheet-width-handle"
            style={{top:port.y,left:gutter+offsets[c]-4,height:heading}}
            onPointerDown={e=>{if(e.button!==0||disabled)return;e.preventDefault();resizing.current={name,x:e.clientX,start:px};e.currentTarget.setPointerCapture(e.pointerId);}}
            onPointerMove={e=>{const d=resizing.current;if(d?.name===name)setPreview({name,px:clamp(d.start+e.clientX-d.x,minPixels,maxPixels)});}}
            onPointerUp={e=>{const d=resizing.current;if(d?.name!==name)return;resizing.current=null;setPreview(null);const end=clamp(d.start+e.clientX-d.x,minPixels,maxPixels);if(end!==d.start)onWidth(name,end);}}
            onLostPointerCapture={()=>{resizing.current=null;setPreview(null);}} onDoubleClick={()=>{if(!disabled)onFit(c);}}
            onKeyDown={e=>{if(disabled)return;if(['ArrowLeft','ArrowRight','Home','Enter'].includes(e.key)){e.preventDefault();e.stopPropagation();if(e.key==='Enter')onFit(c);else onWidth(name,e.key==='Home'?pixelsFor():px+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?32:8));}}}/>
        </React.Fragment>;
      })}
      <div className="sheet-corner" aria-hidden="true" style={{left:port.x,top:port.y,width:gutter,height:heading}}/>
    </div>
    {!intersects(rect(active),visible)&&!extra.some(([r,c])=>addr(r,c)===active)&&<input className="sheet-capture sheet-offscreen-capture" tabIndex={-1} aria-label={'编辑 '+active} disabled={disabled} value="" onChange={e=>{onEdit(e.target.value);revealCell(grid.current,active,baseLayout,rowSizes);}}/>}
  </div>;
}
