import React,{lazy,Suspense,useState} from 'react';
import {FileText,Table2} from 'lucide-react';
import {Button,EmptyState,Input} from './components.jsx';
import {specs} from '../core/office.cjs';
import {ContextMenu,useContextMenu} from './context-menu.jsx';
import {OfficeFileProperties,officePropertyItem,contextKey} from './office-properties.jsx';
import './office-workspace.css';

const WordEditor=lazy(()=>import('./word-editor.jsx').then(m=>({default:m.WordEditor})));
const ExcelEditor=lazy(()=>import('./excel-editor.jsx').then(m=>({default:m.ExcelEditor})));

export function OfficeWorkspace({kind,item,hasProject,disabled,onChange,onImport,onExport,onCreate,createProject}) {
  const menu=useContextMenu(),[properties,setProperties]=useState(false);
  const fileProperties=()=>setProperties(true),propertyTitle=kind==='word'?'文档属性':'工作簿属性';
  const spec=specs[kind], Glyph=kind==='word'?FileText:Table2;
  if (!item) return <section className={'office-workspace office-'+kind}><EmptyState icon={kind} title={spec.label} description={hasProject ? '新建空白文件，或导入已有的 .'+spec.ext+' 文件。' : '打开或创建工程，即可开始编辑。'}>
    {hasProject ? <div className="office-empty-actions"><Button primary icon="add" onClick={onCreate}>新建{spec.label}</Button><Button icon="open" onClick={onImport}>导入 .{spec.ext}</Button></div> : <Button primary icon="add" onClick={createProject}>创建工程</Button>}</EmptyState></section>;
  return <section className={'office-workspace office-'+kind} aria-label={spec.label+'编辑器'} onContextMenu={e=>{if(!e.target.closest('[role="dialog"],[role="menu"]'))menu.open(e,{});}}>
    <header className="office-head"><button type="button" className="office-doc-icon" title={propertyTitle} aria-label={propertyTitle} onClick={fileProperties}
        onKeyDown={e=>{if(contextKey(e))menu.open(e,{});}}><Glyph size={17}/></button>
      <Input variant="borderless" className="office-document-name" aria-label="文档名称" key={item.id+':'+item.name} defaultValue={item.name} maxLength={120} disabled={disabled} onBlur={e=>{const value=e.target.value.trim();if(value&&value!==item.name)onChange({...item,name:value});else e.target.value=item.name;}} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}/>
      <div><Button icon="open" disabled={disabled} onClick={onImport} title="导入为工程副本，仅保留支持的内容和基础格式">导入 .{spec.ext}</Button><Button className="office-export-btn" icon="export" disabled={disabled} onClick={onExport}>导出 .{spec.ext}</Button></div>
    </header>
    <Suspense fallback={<div className="office-message" role="status">正在打开编辑器…</div>}>{kind==='word' ? <WordEditor item={item} onChange={onChange} disabled={disabled} fileProperties={fileProperties}/> : <ExcelEditor item={item} onChange={onChange} disabled={disabled} fileProperties={fileProperties}/>}</Suspense>
    <ContextMenu context={menu.context} close={menu.close} className="office-context-menu" items={[officePropertyItem('file-properties',propertyTitle,fileProperties)]}/>
    {properties&&<OfficeFileProperties kind={kind} item={item} disabled={disabled} close={()=>setProperties(false)} save={name=>name===item.name||onChange({...item,name})}/>}
  </section>;
}
