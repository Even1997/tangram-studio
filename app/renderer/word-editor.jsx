import React,{useLayoutEffect,useMemo,useRef,useState} from 'react';
import {DOMSerializer,Schema} from '@tiptap/pm/model';
import {EditorState,TextSelection,AllSelection,Plugin,PluginKey} from '@tiptap/pm/state';
import {EditorView,Decoration,DecorationSet} from '@tiptap/pm/view';
import {baseKeymap,setBlockType,toggleMark} from '@tiptap/pm/commands';
import {history,undo,redo,closeHistory} from '@tiptap/pm/history';
import {keymap} from '@tiptap/pm/keymap';
import {bulletList,orderedList,listItem,wrapInList,liftListItem,splitListItem,sinkListItem} from '@tiptap/pm/schema-list';
import {tableNodes,tableEditing,isInTable,goToNextCell,addRowBefore,addColumnBefore,addRowAfter,addColumnAfter,deleteRow,deleteColumn,deleteTable} from '@tiptap/pm/tables';
import {List,ListOrdered,IndentIncrease,IndentDecrease,Search} from 'lucide-react';
import {Button,ToolPopover} from './components.jsx';
import {OfficeTool,OfficeTypeTools,officeTextCSS,useOfficeFonts} from './office-format.jsx';
import {cleanStyle,fontKeys,paragraphText,validateStyle} from '../core/office-format.cjs';

import {OfficeFindBar,useOfficeFind} from './office-find.jsx';
import {ContextMenu,useContextMenu,menuAction,menuDivider} from './context-menu.jsx';
import {officePropertyItem,officeClipboardItems,TypeProperties,TableProperties,contextKey} from './office-properties.jsx';
import {wordProperties,mixedWordProperties,wordTable,setTableHeader} from '../core/word-properties.cjs';
import {WordOutline} from './word-outline.jsx';
import {wordMatches,matchIndex,replaceWord} from '../core/office-search.cjs';

const activeMatch=new PluginKey('officeFind');
const markMatch=new Plugin({key:activeMatch,state:{
  init:()=>DecorationSet.empty,
  apply(tr,old){
    const hit=tr.getMeta(activeMatch);
    if(hit===undefined)return tr.docChanged?old.map(tr.mapping,tr.doc):old;
    return hit?DecorationSet.create(tr.doc,[Decoration.inline(hit.from,hit.to,{class:'word-find-hit'})]):DecorationSet.empty;
  }
},props:{decorations:state=>activeMatch.getState(state)}});
const alignAttr={align:{default:null}};
const alignOf=el=>{
  const align=el.dataset.officeAlign||el.style.textAlign;
  return {align:['left','center','right','justify'].includes(align)?align:null};
};
const htmlAttrs=node=>node.attrs.align?{'data-office-align':node.attrs.align,style:'text-align:'+node.attrs.align}:{};
const wordClipboard='application/x-tugou-word-html',maxClipboard=16*1024*1024;
function copyWord(v,event){
  const data=event.clipboardData,cut=event.type==='cut';
  if(!data||v.state.selection.empty||cut&&!v.editable)return false;
  const {dom,text}=v.serializeForClipboard(v.state.selection.content()),html=dom.innerHTML;
  event.preventDefault();data.clearData();data.setData('text/plain',text);data.setData('text/html',html);
  // Other applications use standard HTML. Internally use the same schema data without inline CSS.
  if(html.length<=maxClipboard){
    for(const el of dom.querySelectorAll('[style]'))el.removeAttribute('style');
    data.setData(wordClipboard,dom.innerHTML);
  }
  if(cut)v.dispatch(v.state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent','cut'));
  return true;
}
const schema=new Schema({
  nodes:{
    doc:{content:'block+'},text:{group:'inline'},
    paragraph:{group:'block',content:'inline*',attrs:alignAttr,parseDOM:[{tag:'p',getAttrs:alignOf}],toDOM:n=>['p',htmlAttrs(n),0]},
    heading:{group:'block',content:'inline*',attrs:{level:{default:1},...alignAttr},parseDOM:[1,2,3].map(level=>({tag:'h'+level,getAttrs:el=>({level,...alignOf(el)})})),toDOM:n=>['h'+n.attrs.level,htmlAttrs(n),0]},
    hard_break:{inline:true,group:'inline',selectable:false,parseDOM:[{tag:'br'}],toDOM:()=>['br']},
    bullet_list:{...bulletList,group:'block',content:'list_item+'},ordered_list:{...orderedList,group:'block',content:'list_item+'},
    list_item:{...listItem,content:'paragraph block*'},
    ...tableNodes({tableGroup:'block',cellContent:'block+',cellAttributes:{}}),
  },
  marks:{
    bold:{parseDOM:[{tag:'strong'},{tag:'b'},{style:'font-weight',getAttrs:v=>/^(bold|[6-9]00)$/.test(v)?null:false}],toDOM:()=>['strong',0]},
    italic:{parseDOM:[{tag:'i'},{tag:'em'}],toDOM:()=>['em',0]},underline:{parseDOM:[{tag:'u'}],toDOM:()=>['u',0]},
    textStyle:{attrs:Object.fromEntries(fontKeys.map(k=>[k,{default:null}])),parseDOM:[{tag:'span[data-office-style]',getAttrs:el=>{
      try{const a=JSON.parse(el.dataset.officeStyle);validateStyle(a);return a;}catch{return false;}
    }}],toDOM:mark=>{
      const fmt=cleanStyle(mark.attrs),span=document.createElement('span');
      span.dataset.officeStyle=JSON.stringify(fmt);
      Object.assign(span.style,officeTextCSS(fmt));
      return {dom:span,contentDOM:span};
    }},
  },
});
const {nodes,marks}=schema;
const plugins=[history(),markMatch,keymap({
  'Mod-z':undo,'Mod-y':redo,'Mod-Shift-z':redo,'Mod-b':toggleBold,'Mod-i':toggleMark(marks.italic),'Mod-u':toggleMark(marks.underline),
  Enter:splitListItem(nodes.list_item),Tab:(s,d)=>isInTable(s)?goToNextCell(1)(s,d):sinkListItem(nodes.list_item)(s,d),
  'Shift-Tab':(s,d)=>isInTable(s)?goToNextCell(-1)(s,d):liftListItem(nodes.list_item)(s,d),
  'Shift-Enter':(s,d)=>{d?.(s.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());return true;},
}),tableEditing(),keymap(baseKeymap)];
function listAt(selection){
  const p=selection.$from;
  for(let d=p.depth;d>0;d--)if(['ordered_list','bullet_list'].includes(p.node(d).type.name))return {node:p.node(d),pos:p.before(d)};
}
function status(state){
  const {from,to,$from,empty}=state.selection;
  const selected=empty?state.storedMarks||$from.marks():state.doc.resolve(from).nodeAfter?.marks||$from.marks();
  const style=cleanStyle(marks.textStyle.isInSet(selected)?.attrs);
  for(const key of ['bold','italic','underline'])style[key]=!!marks[key].isInSet(selected);
  style.align=$from.parent.attrs.align;
  return {style,block:$from.parent.type===nodes.heading?'h'+$from.parent.attrs.level:'paragraph',list:listAt(state.selection)?.node.type.name,inTable:isInTable(state),target:from+'-'+to};
}
function styleSelection(state,dispatch,patch,bold){
  dispatch(wordProperties(state,{...patch,...(bold===undefined?{}:{bold})}));return true;
}
function toggleBold(state,dispatch){
  const {style}=status(state),enable=!style.bold&&!(style.fontWeight>=600);
  return styleSelection(state,dispatch,{fontWeight:enable?700:400},enable);
}
function insertTable(state,dispatch,rows,cols){
  if(isInTable(state))return false;
  const row=nodes.table_row.create(null,Array.from({length:cols},()=>nodes.table_cell.createAndFill()));
  const tr=state.tr.replaceSelectionWith(nodes.table.create(null,Array(rows).fill(row)));
  let first=null;
  const near=tr.mapping.map(state.selection.from,-1);
  tr.doc.nodesBetween(Math.max(0,near-1),tr.selection.to,(node,pos)=>{if(first===null&&node.type===nodes.table_cell)first=pos+2;});
  if(first!==null)tr.setSelection(TextSelection.near(tr.doc.resolve(first)));
  dispatch(tr.scrollIntoView());return true;
}
export function WordSnapshot({item}){
  const page=useRef(null);
  useOfficeFonts('word',item);
  useLayoutEffect(()=>{
    const doc=schema.nodeFromJSON(item.body);
    page.current.replaceChildren(DOMSerializer.fromSchema(schema).serializeFragment(doc.content));
  },[item]);
  return <div className="directory-word-snapshot" ref={page}/>;
}
export function WordEditor({item,onChange,disabled,fileProperties}){
  const menu=useContextMenu(),[properties,setProperties]=useState(null);
  const mount=useRef(null),view=useRef(null),last=useRef(null),live=useRef(null);
  live.current={item,onChange,disabled};
  const [ui,setUI]=useState({style:{},block:'paragraph',target:'0'}),[rows,setRows]=useState(3),[cols,setCols]=useState(3);
  const fontError=useOfficeFonts('word',item),[notice,setNotice]=useState('');
  const doc=view.current?.state.doc;
  const find=useOfficeFind(true,()=>{
    const s=view.current?.state,sel=s?.selection;
    return sel&&!sel.empty&&sel.$from.sameParent(sel.$to)?s.doc.textBetween(sel.from,sel.to):'';
  },()=>view.current?.focus());
  const matches=useMemo(()=>wordMatches(doc,find.mode?find.query:'',find.sensitive),[doc,!!find.mode,find.query,find.sensitive]);
  const which=matchIndex(matches.hits,find.target),from=matches.hits[which],markedDoc=useRef(null);
  useLayoutEffect(()=>{
    const v=view.current;if(!v||v.state.doc!==doc)return;
    if(!find.mode&&!activeMatch.getState(v.state)?.find().length)return;
    const to=from===undefined?undefined:from+find.query.length;
    const tr=v.state.tr.setMeta(activeMatch,from===undefined?null:{from,to}).setMeta('addToHistory',false);
    if(from!==undefined&&!(v.hasFocus()&&doc!==markedDoc.current))tr.setSelection(TextSelection.create(doc,from,to)).scrollIntoView();
    markedDoc.current=doc;
    v.dispatch(tr);
  },[doc,from,find.mode,find.query]);
  useLayoutEffect(()=>{setNotice('');},[find.query,find.mode,find.sensitive]);
  function replace(all){
    const v=view.current;if(disabled||!v||v.state.doc!==doc)return;
    try{
      const tr=replaceWord(v.state,matches,find.query,find.replacement,all,which);
      if(!tr)return;
      tr.setSelection(TextSelection.near(tr.doc.resolve((all?matches.hits[0]:from)+find.replacement.length)));
      v.dispatch(tr);if(v.state.doc!==tr.doc)return;
      find.setTarget(all?0:from+find.replacement.length);setNotice('已替换 '+(all?matches.hits.length:1)+' 处');
    }catch(e){setNotice(e.message);}
  }
  function jump(pos){const v=view.current;if(!v)return;find.setMode('');v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc,pos+1)).scrollIntoView());v.focus();}
  useLayoutEffect(()=>{
    const body=live.current.item.body;last.current=body;
    let localPaste=null;
    const editor=new EditorView(mount.current,{
      state:EditorState.create({schema,doc:schema.nodeFromJSON(body),plugins}),editable:()=>!live.current.disabled,
      handleDOMEvents:{copy:copyWord,cut:copyWord,paste:(_v,e)=>{
        const html=e.clipboardData?.getData(wordClipboard);localPaste=html&&html.length<=maxClipboard?html:null;
        queueMicrotask(()=>{localPaste=null;});return false;
      }},
      transformPastedHTML:html=>localPaste||html,
      attributes:{role:'textbox','aria-label':'Word 正文','aria-multiline':'true',spellcheck:'true'},
      dispatchTransaction(tr){
        const next=editor.state.apply(tr);
        if(!next.doc.eq(editor.state.doc)){
          const body=next.doc.toJSON();
          if(!live.current.onChange({...live.current.item,body}))return;
          last.current=body;
        }
        editor.updateState(next);setUI(status(next));
      },
    });
    view.current=editor;setUI(status(editor.state));
    return ()=>{editor.destroy();view.current=null;};
  },[item.id]);
  useLayoutEffect(()=>{
    const v=view.current;if(!v)return;
    if(last.current!==item.body){
      v.updateState(EditorState.create({schema,doc:schema.nodeFromJSON(item.body),plugins}));
      last.current=item.body;setUI(status(v.state));
    }
    v.setProps({editable:()=>!disabled});
  },[item.body,disabled]);
  const apply=cmd=>{const v=view.current;if(!disabled&&v){cmd(v.state,v.dispatch,v);v.focus();}};
  function applyStyle(patch){apply((s,d)=>styleSelection(s,d,patch,patch.fontWeight===undefined?undefined:false));}
  function toggle(key){
    if(key!=='bold')return apply(toggleMark(marks[key]));
    apply(toggleBold);
  }
  function setAlign(align){apply((s,d)=>{d(wordProperties(s,{align}));return true;});}
  function list(type){apply((s,d)=>{
    const current=listAt(s.selection);
    if(!current)return wrapInList(type)(s,d);
    if(current.node.type===type)return liftListItem(nodes.list_item)(s,d);
    d(s.tr.setNodeMarkup(current.pos,type));return true;
  });}
  const count=useMemo(()=>{let paragraphs=0;const visit=n=>{if(['heading','paragraph'].includes(n.type))paragraphs++;n.content?.forEach(visit);};visit(item.body);return {paragraphs,chars:paragraphText(item.body).replace(/\n/g,'').length};},[item.body]);
  const tableActions=[['上方插入行',addRowBefore],['下方插入行',addRowAfter],['左侧插入列',addColumnBefore],['右侧插入列',addColumnAfter],['删除当前行',deleteRow],['删除当前列',deleteColumn],['删除表格',deleteTable]];
  function openContext(e){
    const v=view.current;if(!v||!v.dom.contains(e.target))return;
    const keyboard=e.type==='keydown'||!(e.clientX||e.clientY);
    const pos=keyboard?null:v.posAtCoords({left:e.clientX,top:e.clientY})?.pos;
    const sel=v.state.selection;
    if(pos!=null&&(sel.empty||!sel.ranges.some(r=>pos>=r.$from.pos&&pos<=r.$to.pos))){
      v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(pos))));
    }
    const caret=keyboard?v.coordsAtPos(v.state.selection.head):null;
    menu.open(e,{},{allowEditable:true,anchor:v.dom,point:caret?{x:caret.left,y:caret.bottom}:undefined});
  }
  const state=view.current?.state,table=menu.context&&state?wordTable(state.selection):null;
  function openProperties(kind){
    const v=view.current;if(!v)return;
    const {selection,doc}=v.state;
    setProperties({kind,doc,selection,mixed:kind==='text'&&mixedWordProperties(v.state),table:kind==='table'?wordTable(selection):null,ui:status(v.state)});
  }
  function saveProperties(data){
    const v=view.current;if(!v||disabled)return false;
    if(v.state.doc!==properties.doc||!v.state.selection.eq(properties.selection))throw Error('正文或选区已变化，请重新打开属性');
    const tr=properties.kind==='table'?setTableHeader(v.state,properties.table,data):wordProperties(v.state,data,{paragraphAtCaret:true});
    if(tr.docChanged||tr.storedMarksSet)v.dispatch(closeHistory(tr));
    return v.state.doc.eq(tr.doc);
  }
  function clipboard(command){
    const v=view.current;v?.focus();window.tugou.editCommand(command).catch(err=>setNotice(err.message));
  }
  function contextItems(){
    if(!menu.context||!state)return [];
    const action=(key,text,run,locked=disabled)=>menuAction(key,text,run,{disabled:locked});
    const items=[...officeClipboardItems(clipboard,!state.selection.empty,disabled),
      action('all','全选正文',()=>{const v=view.current;v.dispatch(v.state.tr.setSelection(new AllSelection(v.state.doc)));v.focus();},false),
      menuDivider,officePropertyItem('text-properties','文字与段落属性',()=>openProperties('text')),
      action('clear-style','清除文字格式',()=>apply((s,d)=>{d(closeHistory(wordProperties(s,{},{paragraphAtCaret:true,clear:true})));return true;}))];
    if(table)items.push(officePropertyItem('table-properties','表格属性',()=>openProperties('table')),
      {key:'table-edit',label:'编辑表格',disabled,children:tableActions.map(([label,cmd])=>action(label,label,()=>apply(cmd)))});
    return [...items,menuDivider,officePropertyItem('file-properties','文档属性',fileProperties)];
  }
  return <>
    <div className="office-ribbon" role="toolbar" aria-label="Word 格式">
      <select aria-label="段落样式" disabled={disabled} value={ui.block} onChange={e=>apply(setBlockType(e.target.value==='paragraph'?nodes.paragraph:nodes.heading,{...(e.target.value==='paragraph'?{}:{level:Number(e.target.value.slice(1))}),align:ui.style.align||null}))}>
        <option value="paragraph">正文</option>{[1,2,3].map(n=><option key={n} value={'h'+n}>标题 {n}</option>)}
      </select>
      <OfficeTypeTools target={item.id+':'+ui.target} style={ui.style} disabled={disabled} onStyle={applyStyle} onToggle={toggle} onAlign={setAlign}/>
      <div className="office-tool-group"><OfficeTool label="项目符号" icon={List} active={ui.list==='bullet_list'} disabled={disabled} onClick={()=>list(nodes.bullet_list)}/>
        <OfficeTool label="编号列表" icon={ListOrdered} active={ui.list==='ordered_list'} disabled={disabled} onClick={()=>list(nodes.ordered_list)}/>
        {ui.list&&<><OfficeTool label="增加缩进" icon={IndentIncrease} disabled={disabled} onClick={()=>apply(sinkListItem(nodes.list_item))}/><OfficeTool label="减少缩进" icon={IndentDecrease} disabled={disabled} onClick={()=>apply(liftListItem(nodes.list_item))}/></>}
      </div>
      <ToolPopover icon="table" label="表格" triggerClassName="office-secondary" showLabel className="office-menu" downward>
        {ui.inTable?tableActions.map(([label,cmd])=><Button key={label} disabled={disabled} onClick={()=>apply(cmd)}>{label}</Button>):
          <><div className="office-table-size">{[['行',rows,setRows],['列',cols,setCols]].map(([label,v,set])=><label key={label}>{label}<input type="number" aria-label={'表格'+label+'数'} min="1" max="20" value={v} onChange={e=>set(e.target.value)}/></label>)}</div>
          <Button icon="table" disabled={disabled||![rows,cols].every(n=>Number.isInteger(+n)&&+n>=1&&+n<=20)} onClick={()=>apply((s,d)=>insertTable(s,d,+rows,+cols))}>插入表格</Button></>}
      </ToolPopover>
      <WordOutline doc={doc} jump={jump}/>
      <OfficeTool icon={Search} label="查找" title="查找 (Ctrl/⌘+F) · 替换 (Ctrl/⌘+H)" active={!!find.mode} onClick={()=>find.open()}/>
    </div>
    <OfficeFindBar find={find} hits={matches.hits} onReplace={replace} disabled={disabled} message={notice}/>
    <div className="word-desk"><article className="word-paper"><div ref={mount} onMouseDownCapture={e=>{if(e.button===2)e.preventDefault();}} onContextMenu={openContext}
      onKeyDownCapture={e=>{if(contextKey(e))openContext(e);}}/></article></div>
    <ContextMenu context={menu.context} close={menu.close} items={contextItems()} className="office-context-menu"/>
    {properties?.kind==='text'&&<TypeProperties title="文字与段落属性" scope={properties.selection.empty?'当前段落':'所选文字'} style={properties.ui.style}
      block={properties.ui.block} mixed={properties.mixed} disabled={disabled} save={saveProperties} close={()=>{setProperties(null);view.current?.focus();}}/>}
    {properties?.kind==='table'&&<TableProperties table={properties.table} scope={item.name} disabled={disabled} save={saveProperties} close={()=>{setProperties(null);view.current?.focus();}}/>}
    {notice&&!find.mode&&<div role="status" className="office-message">{notice}</div>}
    <footer className="office-foot"><span>{count.paragraphs} 段</span><span>{count.chars.toLocaleString()} 字符</span>{fontError&&<span role="status">{fontError}</span>}</footer>
  </>;
}
