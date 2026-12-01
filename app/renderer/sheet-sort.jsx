import React,{useState} from 'react';
import {Button,Checkbox,FormDialog,Input} from './components.jsx';
import {columnName,position} from '../core/office.cjs';
import {addr,readRange,rangeName} from '../core/sheet-operations.cjs';
import {sortRange,sortSheet} from '../core/sheet-data.cjs';

export function SheetSort({sheet,selection,anchor,show,commit,close}){
  const [initial]=useState(()=>sortRange(sheet,selection,anchor));
  const [address,setAddress]=useState(rangeName(initial)),[col,setCol]=useState(position(anchor).col),[desc,setDesc]=useState(false);
  const [header,setHeader]=useState(()=>{
    let strings=0;
    for(let c=initial.c1;c<=initial.c2;c++){const cell=sheet.cells[addr(initial.r1,c)];if(!cell||cell.v==='')continue;if(cell.f||cell.date||typeof cell.v!=='string')return false;strings++;}
    return strings>0&&initial.r2>initial.r1;
  });
  const [error,setError]=useState('');let range;
  try{range=readRange(address);}catch{}
  const columns=range?Array.from({length:range.c2-range.c1+1},(_,i)=>range.c1+i):[];
  const key=columns.includes(col)?col:columns[0];
  function apply(e){
    e.preventDefault();setError('');
    try{
      const sorted=sortSheet(sheet,readRange(address),key,desc,header,show);
      if(commit(sorted,range))close();
    }catch(err){setError(err.message);}
  }
  return <FormDialog title="区域排序" close={close} width={370}>
    <form className="sheet-sort" onSubmit={apply}>
      <div className="sheet-sort-range"><div className="sheet-sort-heading"><label htmlFor="office-sort-range">排序范围</label>
        <Checkbox checked={header} onChange={e=>setHeader(e.target.checked)}>首行是表头</Checkbox></div>
        <Input autoFocus id="office-sort-range" aria-label="排序范围" value={address} onChange={e=>{setAddress(e.target.value.toUpperCase());setError('');}}/></div>
      <div className="sheet-sort-fields"><label>排序依据<select aria-label="排序依据" value={key??''} onChange={e=>setCol(Number(e.target.value))}>
        {columns.map(c=>{const name=columnName(c-1),title=header&&show(sheet,addr(range.r1,c));return <option value={c} key={c}>{title?name+' · '+title:name+' 列'}</option>;})}
      </select></label><label>顺序<select aria-label="排序顺序" value={desc?'desc':'asc'} onChange={e=>setDesc(e.target.value==='desc')}>
        <option value="asc">升序</option><option value="desc">降序</option></select></label></div>
      {error&&<span role="alert">{error}</span>}
      <div className="office-dialog-actions"><Button onClick={close}>取消</Button><Button primary type="submit" disabled={!range}>排序</Button></div>
    </form>
  </FormDialog>;
}
