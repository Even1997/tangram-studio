import React,{useMemo,useState} from 'react';
import {Button,SearchField,ToolPopover} from './components.jsx';

const pageSize=40;
export function WordOutline({doc,jump}){
  const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[page,setPage]=useState(0);
  const headings=useMemo(()=>{
    const result=[];
    if(open)doc?.descendants((n,pos)=>{
      if(n.type.name==='heading')result.push({pos,level:n.attrs.level,label:n.textContent.trim()||'无标题'});
      if(n.isTextblock)return false;
    });
    return result;
  },[doc,open]);
  const found=useMemo(()=>{const q=query.trim().toLowerCase();return q?headings.filter(h=>h.label.toLowerCase().includes(q)):headings;},[headings,query]);
  const pages=Math.ceil(found.length/pageSize),shownPage=Math.min(page,Math.max(0,pages-1));
  function toggle(next){setOpen(next);if(next){setQuery('');setPage(0);}}
  return <ToolPopover icon="outline" label="文档大纲" triggerClassName="office-secondary" showLabel className="office-menu word-outline" onOpenChange={toggle} downward>
    {headings.length>10&&<div data-keep-open className="word-outline-search"><SearchField label="筛选标题" value={query} onChange={v=>{setQuery(v);setPage(0);}}/></div>}
    {found.length?found.slice(shownPage*pageSize,(shownPage+1)*pageSize).map(h=><Button key={h.pos} data-level={h.level} title={h.label} onClick={()=>{setOpen(false);jump(h.pos);}}>{h.label}</Button>):
      <span className="office-outline-empty">{headings.length?'没有匹配的标题':'使用标题样式后可在这里跳转'}</span>}
    {pages>1&&<div data-keep-open className="word-outline-pages"><Button disabled={!shownPage} onClick={()=>setPage(shownPage-1)}>上一页</Button><span>{shownPage+1} / {pages}</span><Button disabled={shownPage+1===pages} onClick={()=>setPage(shownPage+1)}>下一页</Button></div>}
  </ToolPopover>;
}
