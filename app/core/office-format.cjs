const {styleKeys,validateTextRuns}=require('./rich-text.cjs');
const alignments=['left','center','right','justify'];
const fontKeys=styleKeys.filter(k=>k!=='italic');
const cleanStyle=style=>Object.fromEntries(Object.entries(style || {}).filter(([,v])=>v!==null && v!==undefined && v!==false));
const hex=value=>typeof value==='string' && /^#[\da-f]{6}$/i.test(value);
function validateStyle(style,cell=false){
  if(!style || typeof style!=='object' || Array.isArray(style))throw Error('文字格式无效');
  const allowed=cell ? [...fontKeys,'italic','bold','underline','fill','align'] : fontKeys;
  if(Object.keys(style).some(k=>!allowed.includes(k)))throw Error('未知文字格式');
  const run={text:'x'};
  for(const k of styleKeys)if(style[k]!=null)run[k]=style[k];
  validateTextRuns({kind:'text',text:'x',textRuns:[run]},1,400);
  for(const k of ['bold','italic','underline'])if(style[k]!=null && typeof style[k]!=='boolean')throw Error('字体样式无效');
  if(style.fill!=null && !hex(style.fill) || style.align!=null && !alignments.includes(style.align))throw Error('单元格格式无效');
}
function walkWord(node,visit){
  visit(node);
  for(const child of node.content || [])walkWord(child,visit);
}
function paragraphText(block){
  if(block.type==='text')return block.text;
  if(block.type==='hard_break')return '\n';
  const joiner=block.type==='table_row'?'\t':['paragraph','heading'].includes(block.type)?'':'\n';
  return (block.content||[]).map(paragraphText).join(joiner);
}
function validateBody(body,limits){
  let paragraphs=0,text=0,nodes=0;
  const bad=()=>{throw Error('Word 内容或文字格式无效');};
  function visit(node,parent,depth){
    if(!node || depth>16 || ++nodes>150000)bad();
    const type=node.type, content=node.content??[];
    if(!Array.isArray(content))bad();
    if(type==='text'||type==='hard_break'){
      if(!['paragraph','heading'].includes(parent)||content.length)bad();
      if(type==='text' && (typeof node.text!=='string'||!node.text.length))bad();
      text+=type==='text'?node.text.length:1;
      if(node.marks!==undefined && (!Array.isArray(node.marks)||node.marks.length>4))bad();
      for(const mark of node.marks||[]){
        if(mark?.type==='textStyle')validateStyle(mark.attrs);
        else if(!['bold','italic','underline'].includes(mark?.type))bad();
      }
      return;
    }
    if(type==='paragraph'||type==='heading'){
      if(!['doc','list_item','table_cell','table_header'].includes(parent))bad();
      if(++paragraphs>limits.paragraphs)throw Error('Word 段落数超出支持范围');
      if(type==='heading' && ![1,2,3].includes(node.attrs?.level))bad();
      if(node.attrs?.align!=null && !alignments.includes(node.attrs.align))bad();
    }else if(type==='bullet_list'||type==='ordered_list'){
      if(!['doc','list_item','table_cell','table_header'].includes(parent)||!content.length||content.some(n=>n?.type!=='list_item'))bad();
      if(type==='ordered_list' && node.attrs?.order!=null && (!Number.isSafeInteger(node.attrs.order)||node.attrs.order<1||node.attrs.order>999999))bad();
    }else if(type==='list_item'){
      if(!['bullet_list','ordered_list'].includes(parent)||content[0]?.type!=='paragraph')bad();
    }else if(type==='table'){
      if(parent!=='doc'||!content.length||content.length>500)bad();
      const cols=content[0]?.content?.length;
      if(!cols||cols>50||content.some(row=>row?.type!=='table_row'||row?.content?.length!==cols))bad();
    }else if(type==='table_row'){
      if(parent!=='table'||content.some(c=>!['table_cell','table_header'].includes(c?.type)))bad();
    }else if(type==='table_cell'||type==='table_header'){
      if(parent!=='table_row'||!content.length||(node.attrs?.colspan??1)!==1||(node.attrs?.rowspan??1)!==1)bad();
    }else if(type!=='doc'||parent!==null||!content.length)bad();
    for(const child of content)visit(child,type,depth+1);
  }
  visit(body,null,0);
  if(text>limits.text)throw Error('单份文档最多支持 100 万字符');
}
function fontStyles(kind,item){
  const fonts=new Map(), visited=new WeakSet();
  function add(style){
    if(!style?.fontFamily && !style?.fontResource)return;
    if(visited.has(style))return;
    visited.add(style);
    const {fontFamily,fontSource,fontResource,fontWeight}=style;
    const key=JSON.stringify([fontFamily,fontSource,fontResource?.resource,fontWeight]);
    if(!fonts.has(key))fonts.set(key,{fontFamily,fontSource,fontResource,fontWeight});
  }
  if(kind==='word')walkWord(item.body,node=>(node.marks||[]).forEach(mark=>add(mark.attrs)));
  else for(const sheet of item.sheets)for(const cell of Object.values(sheet.cells))add(cell.style);
  return [...fonts.values()];
}
module.exports={alignments,fontKeys,cleanStyle,validateStyle,validateBody,walkWord,paragraphText,fontStyles};
