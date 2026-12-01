import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {CaseSensitive,ChevronUp,ChevronDown,Replace,X} from 'lucide-react';
import {Button,Input,SearchField} from './components.jsx';
import {OfficeTool} from './office-format.jsx';
import {matchIndex} from '../core/office-search.cjs';

export function useOfficeFind(canReplace,selection,restoreFocus){
  const [mode,setMode]=useState(''),[query,setQuery]=useState(''),[sensitive,setSensitive]=useState(false);
  const [replacement,setReplacement]=useState(''),[target,setTarget]=useState(0);
  const input=useRef(null),callbacks=useRef(null);
  function changeQuery(q){setQuery(q);setTarget(0);}
  function open(next='find'){
    const selected=selection?.();
    if(selected)changeQuery(selected);
    setMode(next);requestAnimationFrame(()=>{input.current?.focus();input.current?.select();});
  }
  function close(){setMode('');restoreFocus();}
  callbacks.current={open,close};
  useEffect(()=>{
    const key=e=>{
      if(e.isComposing||e.defaultPrevented||document.querySelector('[role="dialog"]'))return;
      if(!e.target.closest?.('.office-workspace')&&e.target!==document.body)return;
      const k=e.key.toLowerCase();
      if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&(k==='f'||canReplace&&k==='h')){
        e.preventDefault();callbacks.current.open(k==='h'?'replace':'find');
      }else if(k==='escape'&&mode){e.preventDefault();callbacks.current.close();}
    };
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  },[canReplace,mode]);
  return {mode,setMode,query,changeQuery,sensitive,toggleCase:()=>{setSensitive(!sensitive);setTarget(0);},
    replacement,setReplacement,target,setTarget,input,open,close};
}

export function OfficeFindBar({find,hits,onReplace,disabled,message}){
  const index=matchIndex(hits,find.target);
  useLayoutEffect(()=>{if(find.mode)find.input.current?.focus();},[find.mode]);
  if(!find.mode)return null;
  function step(direction){if(hits.length)find.setTarget(hits[(index+direction+hits.length)%hits.length]);}
  return <div className="office-find" role="search" aria-label={onReplace?'查找文档文字':'查找当前工作表'}>
    <div className="office-find-row" onKeyDown={e=>{
      if(e.key==='Enter'&&!e.nativeEvent.isComposing&&e.target.matches('input')){e.preventDefault();step(e.shiftKey?-1:1);}
    }}>
      <SearchField label="查找内容" placeholder={onReplace?'查找文档文字':'查找当前表的内容或公式'} inputRef={find.input} value={find.query} onChange={find.changeQuery}/>
      <span className="office-find-count" role="status">{find.query?(hits.length?(index+1).toLocaleString()+' / '+hits.length.toLocaleString():'无匹配'):''}</span>
      <OfficeTool icon={ChevronUp} label="上一个匹配" disabled={!hits.length} onClick={()=>step(-1)}/>
      <OfficeTool icon={ChevronDown} label="下一个匹配" disabled={!hits.length} onClick={()=>step(1)}/>
      <OfficeTool icon={CaseSensitive} label="区分大小写" active={find.sensitive} onClick={find.toggleCase}/>
      {onReplace&&<OfficeTool icon={Replace} label="展开或收起替换" active={find.mode==='replace'} onClick={()=>find.setMode(find.mode==='replace'?'find':'replace')}/>}
      {find.mode!=='replace'&&<OfficeTool icon={X} label="关闭查找" onClick={find.close}/>}
    </div>
    {onReplace&&find.mode==='replace'&&<div className="office-find-row">
      <Input aria-label="替换为" placeholder="替换为" value={find.replacement} onChange={e=>find.setReplacement(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&!disabled&&hits.length){e.preventDefault();onReplace(false);}}}/>
      <Button disabled={disabled||!hits.length} onClick={()=>onReplace(false)}>替换</Button>
      <Button disabled={disabled||!hits.length} onClick={()=>onReplace(true)}>全部替换</Button>
      <OfficeTool icon={X} label="关闭查找" onClick={find.close}/>
      {message&&<span className="office-find-note" role="status">{message}</span>}
    </div>}
  </div>;
}
