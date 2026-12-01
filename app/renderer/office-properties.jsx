import React,{useState} from 'react';
import {Button,Checkbox,FormDialog,Input} from './components.jsx';
import {Scissors,Copy,ClipboardPaste,SlidersHorizontal} from 'lucide-react';
import {menuAction} from './context-menu.jsx';
import {OfficeTypeTools} from './office-format.jsx';
import {paragraphText,specs} from '../core/office.cjs';
import {walkWord} from '../core/office-format.cjs';

export const numberFormats=[['','常规'],['0','整数'],['0.00','两位小数'],['0.00%','百分比'],['"¥"#,##0.00','人民币'],['yyyy-mm-dd','日期']];
export const contextKey=e=>e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10');

export const officePropertyItem=(key,label,run)=>menuAction(key,label,run,{icon:<SlidersHorizontal size={14}/>});
export function officeClipboardItems(run,selected,disabled){
  return [[Scissors,'cut','剪切'],[Copy,'copy','复制'],[ClipboardPaste,'paste','粘贴']].map(([Glyph,key,label])=>
    menuAction(key,label,()=>run(key),{icon:<Glyph size={14}/>,disabled:key==='copy'?!selected:disabled||(key==='cut'&&!selected)}));
}

export function PropertyForm({title,close,save,children,disabled=false,confirmLabel='确定',danger=false}){
  const [error,setError]=useState('');
  function submit(e){
    e.preventDefault();
    try{if(save()!==false)close();else setError('未能应用更改，请重试');}
    catch(err){setError(err.message);}
  }
  return <FormDialog title={title} close={close} width={432}>
    <form className="office-properties" onSubmit={submit}>
      {children}
      {error&&<span className="office-property-error" role="alert">{error}</span>}
      <div className="office-dialog-actions"><Button onClick={close}>{disabled?'关闭':'取消'}</Button>
        {!disabled&&<Button primary danger={danger} type="submit">{confirmLabel}</Button>}</div>
    </form>
  </FormDialog>;
}
export function PropertyFacts({facts}){
  return <dl className="office-property-facts">{facts.map(([k,v])=><React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>;
}
export function OfficeFileProperties({kind,item,close,save,disabled,sheet}){
  const [name,setName]=useState(sheet?.name??item.name);
  const [facts]=useState(()=>{
    if(sheet)return [['所属工作簿',item.name],['有内容的单元格',Object.values(sheet.cells).filter(c=>c.v!==undefined||c.f).length.toLocaleString()],['合并区域',sheet.merges?.length||0]];
    if(kind==='excel')return [['文件格式','Excel 工作簿 (.xlsx)'],['工作表',item.sheets.length+' 张']];
    let paragraphs=0,tables=0;walkWord(item.body,n=>{if(n.type==='paragraph'||n.type==='heading')paragraphs++;if(n.type==='table')tables++;});
    return [['文件格式','Word 文档 (.docx)'],['段落',paragraphs.toLocaleString()],['字符',paragraphText(item.body).replace(/\n/g,'').length.toLocaleString()],['表格',tables]];
  });
  const label=sheet?'工作表名称':kind==='excel'?'工作簿名称':'文档名称';
  return <PropertyForm title={sheet?'工作表属性':kind==='excel'?'工作簿属性':'文档属性'} close={close} disabled={disabled} save={()=>{
    if(!name.trim())throw Error('请输入'+label);
    return save(name.trim());
  }}>
    <label className="office-property-field">{label}<Input autoFocus disabled={disabled} aria-label={label} onFocus={e=>e.target.select()} value={name} maxLength={sheet?31:120} onChange={e=>setName(e.target.value)}/></label>
    <PropertyFacts facts={facts}/>
  </PropertyForm>;
}
export function TypeProperties({title,scope,facts=[],style,numberFormat,block,mixed,save,close,disabled}){
  const [patch,setPatch]=useState({}), draft={...style,...patch};
  const sheet=numberFormat!==undefined;
  const update=values=>setPatch(prev=>({...prev,...values}));
  function font(values){update(Object.hasOwn(values,'fontWeight')?{...values,bold:null}:values);}
  const displayed=patch.format??numberFormat;
  return <PropertyForm title={title} close={close} disabled={disabled} save={()=>save(patch)}>
    <PropertyFacts facts={[['应用于',scope],...facts]}/>
    {mixed&&<p className="office-property-note">选区内有多种格式，只应用你改动的项目。</p>}
    <div className="office-property-type">
      <OfficeTypeTools propertyLayout target={scope} style={draft} disabled={disabled} withFill={sheet} onStyle={font} onAlign={align=>update({align})}
        onToggle={key=>update(key==='bold'?{bold:!(draft.bold||draft.fontWeight>=600),fontWeight:null}:{[key]:!draft[key]})}/>
    </div>
    {sheet?<label className="office-property-field">数字格式<select aria-label="数字格式" value={displayed} disabled={disabled} onChange={e=>update({format:e.target.value})}>
      {!numberFormats.some(([v])=>v===displayed)&&<option value={displayed}>{displayed}</option>}
      {numberFormats.map(([v,text])=><option key={v} value={v}>{text}</option>)}
    </select></label>:<label className="office-property-field">段落样式<select aria-label="段落样式" value={patch.block??block} disabled={disabled} onChange={e=>update({block:e.target.value})}>
      <option value="paragraph">正文</option>{[1,2,3].map(n=><option key={n} value={'h'+n}>标题 {n}</option>)}
    </select></label>}
  </PropertyForm>;
}
export function AxisProperties({columns,scope,value,min,max,save,close,disabled}){
  const [draft,setDraft]=useState(String(value)),[touched,setTouched]=useState(false),label=columns?'列宽（像素）':'行高（磅）';
  return <PropertyForm title={columns?'列属性':'行属性'} close={close} disabled={disabled} save={()=>{
    if(!touched)return true;
    const n=Number(draft);if(!draft.trim()||!Number.isFinite(n)||n<min||n>max)throw Error('请输入 '+min+' 至 '+max+' 之间的数值');
    return save(n);
  }}>
    <PropertyFacts facts={[['应用于',scope]]}/>
    <label className="office-property-field">{label}<Input autoFocus aria-label={label} type="number" min={min} max={max} step="any" value={draft} disabled={disabled} onChange={e=>{setTouched(true);setDraft(e.target.value);}}/></label>
  </PropertyForm>;
}
export function TableProperties({table,scope,save,close,disabled}){
  const [header,setHeader]=useState(table.header);
  return <PropertyForm title="表格属性" close={close} disabled={disabled} save={()=>save(header)}>
    <PropertyFacts facts={[['所在文档',scope],['表格大小',table.rows+' 行 × '+table.cols+' 列']]}/>
    <Checkbox checked={header} disabled={disabled} onChange={e=>setHeader(e.target.checked)}>首行作为表头</Checkbox>
  </PropertyForm>;
}
