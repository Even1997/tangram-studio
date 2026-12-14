const ns='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const tableSeparator='TangramTableSeparator';
const kids=(el,tag)=>Array.from(el?.childNodes||[]).filter(c=>c.nodeType===1&&c.namespaceURI===ns&&(!tag||c.localName===tag));
const child=(el,tag)=>kids(el,tag)[0];
const attr=(el,key='val')=>el?.getAttributeNS(ns,key)||undefined;
function dom(source){
  if(!source)return null;
  const bad=()=>{throw Error('Word XML 无效');};
  return new (require('@xmldom/xmldom').DOMParser)({errorHandler:{warning(){},error:bad,fatalError:bad}}).parseFromString(source,'application/xml');
}
function readLists(parts){
  const nums=new Map(),abstract=new Map(),styleLists=new Map(),styleNames=new Map();
  const root=dom(parts['word/numbering.xml'])?.documentElement;
  for(const n of kids(root,'abstractNum')){
    const levels=new Map();
    for(const lvl of kids(n,'lvl'))levels.set(Number(attr(lvl,'ilvl')),{type:attr(child(lvl,'numFmt'))==='bullet'?'bullet_list':'ordered_list',start:Number(attr(child(lvl,'start')))||1});
    abstract.set(attr(n,'abstractNumId'),levels);
  }
  for(const n of kids(root,'num')){
    const levels=new Map(abstract.get(attr(child(n,'abstractNumId'))));
    for(const override of kids(n,'lvlOverride')){
      const level=Number(attr(override,'ilvl')), start=Number(attr(child(override,'startOverride')));
      if(start&&levels.has(level))levels.set(level,{...levels.get(level),start});
    }
    nums.set(attr(n,'numId'),levels);
  }
  for(const style of kids(dom(parts['word/styles.xml'])?.documentElement,'style')){
    const id=attr(style,'styleId'),num=child(child(style,'pPr'),'numPr');
    styleNames.set(id,attr(child(style,'name'))||id);
    if(num)styleLists.set(id,num);
  }
  return {nums,styleLists,styleNames};
}
function readWord(parts,name){
  const body=dom(parts['word/document.xml'])?.getElementsByTagNameNS(ns,'body')[0];
  if(!body)throw Error('没有找到 Word 正文');
  if(['drawing','pict','object','fldChar','fldSimple','ins','del','sdt','footnoteReference','endnoteReference','headerReference','footerReference','vMerge','gridSpan','altChunk'].some(t=>body.getElementsByTagNameNS(ns,t).length))throw Error('此文档含有暂不支持的嵌入内容、域、修订、页眉页脚或合并表格');
  const {nums,styleLists,styleNames}=readLists(parts);
  function paragraph(el){
    const pPr=child(el,'pPr'),style=attr(child(pPr,'pStyle'))||'', title=/^(heading|标题)\s*([123])$/i.exec(styleNames.get(style)||style);
    const align=attr(child(pPr,'jc')),attrs={};
    if(title)attrs.level=Number(title[2]);
    if(['left','center','right','both','justify','start','end'].includes(align))attrs.align=({both:'justify',start:'left',end:'right'})[align]||align;
    const p={type:title?'heading':'paragraph'},content=[];
    if(Object.keys(attrs).length)p.attrs=attrs;
    for(const run of Array.from(el.getElementsByTagNameNS(ns,'r'))){
      const props=child(run,'rPr'),marks=[];
      for(const [tag,type] of [['b','bold'],['i','italic'],['u','underline']]){
        const node=child(props,tag);
        if(node&&!['false','0','off','none'].includes(attr(node)))marks.push({type});
      }
      const fonts=child(props,'rFonts'),family=attr(fonts,'eastAsia')||attr(fonts,'ascii')||attr(fonts,'hAnsi');
      const size=Number(attr(child(props,'sz')))/2,color=attr(child(props,'color')),format={};
      if(['false','0','off'].includes(attr(child(props,'b'))))format.fontWeight=400;
      if(family)format.fontFamily=family;
      if(size)format.fontSize=size;
      if(/^[a-f\d]{6}$/i.test(color||''))format.color='#'+color.toUpperCase();
      if(Object.keys(format).length)marks.push({type:'textStyle',attrs:format});
      for(const n of kids(run)){
        if(['br','cr'].includes(n.localName))content.push({type:'hard_break'});
        else if(n.localName==='t'||n.localName==='tab'){
          const text=n.localName==='tab'?'\t':n.textContent;
          if(text)content.push({type:'text',text,...(marks.length?{marks}:{})});
        }
      }
    }
    if(content.length)p.content=content;
    const num=child(pPr,'numPr')||styleLists.get(style),id=attr(child(num,'numId')),depth=Number(attr(child(num,'ilvl')))||0;
    const numbering=id!=='0'&&nums.get(id)?.get(depth);
    return {p,list:numbering?{...numbering,id,depth}:null};
  }
  function blocks(container,inTable=false){
    const result=[], stack=[];
    const elements=kids(container);
    for(const [i,el] of elements.entries()){
      if(el.localName==='p' && elements[i-1]?.localName==='tbl' && elements[i+1]?.localName==='tbl'
        && [tableSeparator,'TugouTableSeparator'].includes(attr(child(child(el,'pPr'),'pStyle'))) && !el.getElementsByTagNameNS(ns,'r').length)continue;
      if(['sectPr','tcPr','bookmarkStart','bookmarkEnd','proofErr','permStart','permEnd'].includes(el.localName))continue;
      if(el.localName==='tbl'){
        if(inTable)throw Error('暂不支持嵌套表格');
        stack.length=0;
        result.push({type:'table',content:kids(el,'tr').map(row=>{
          const flag=child(child(row,'trPr'),'tblHeader'),header=!!flag&&!['0','false','off'].includes(attr(flag));
          return {type:'table_row',content:kids(row,'tc').map(cell=>({type:header?'table_header':'table_cell',content:blocks(cell,true)}))};
        })});continue;
      }
      if(el.localName!=='p')throw Error('文档含有暂不支持的正文结构');
      const {p,list}=paragraph(el);
      if(!list){stack.length=0;result.push(p);continue;}
      const depth=Math.min(list.depth,stack.length);
      stack.length=Math.min(stack.length,depth+1);
      if(stack[depth]?.id!==list.id || stack[depth]?.node.type!==list.type){
        const node={type:list.type,content:[]};
        if(list.type==='ordered_list'&&list.start!==1)node.attrs={order:list.start};
        const target=depth?stack[depth-1].node.content.at(-1).content:result;
        target.push(node);stack[depth]={node,id:list.id};
      }
      stack[depth].node.content.push({type:'list_item',content:[{...p,type:'paragraph'}]});
    }
    return result.length?result:[{type:'paragraph'}];
  }
  return {id:globalThis.crypto.randomUUID(),name,body:{type:'doc',content:blocks(body)}};
}
async function writeWord(item){
  const {Document,Paragraph,TextRun,Table,TableRow,TableCell,WidthType,HeadingLevel,AlignmentType,LevelFormat,LineRuleType,Packer}=require('docx');
  const numbering=[];
  function render(block,context){
    if(block.type==='table'){
      const cols=block.content[0].content.length, widths=Array(cols).fill(Math.floor(9000/cols));
      return [new Table({width:{size:100,type:WidthType.PERCENTAGE},columnWidths:widths,rows:block.content.map(row=>new TableRow({
        tableHeader:row.content.every(c=>c.type==='table_header'),children:row.content.map(cell=>new TableCell({
          width:{size:widths[0],type:WidthType.DXA},children:cell.content.flatMap(b=>render(b)),...(cell.type==='table_header'?{shading:{fill:'E8EDF3'}}:{}),
        })),
      }))})];
    }
    if(['ordered_list','bullet_list'].includes(block.type)){
      const level=context?.depth||0,reference='list'+(numbering.length+1);
      numbering.push({reference,levels:[{level,format:block.type==='ordered_list'?LevelFormat.DECIMAL:LevelFormat.BULLET,
        text:block.type==='ordered_list'?'%'+(level+1)+'.':'•',start:block.attrs?.order||1,alignment:AlignmentType.LEFT,
        style:{paragraph:{indent:{left:720*(level+1),hanging:360}}}}]});
      return block.content.flatMap(li=>li.content.flatMap((b,i)=>render(b,i===0?{reference,level}:{depth:level+1})));
    }
    const alignment=block.attrs?.align;
    return [new Paragraph({...(block.type==='heading'?{heading:HeadingLevel['HEADING_'+block.attrs.level]}:{}),
      ...(alignment?{alignment:alignment==='justify'?AlignmentType.JUSTIFIED:alignment}:{}),
      ...(context?.reference?{numbering:{reference:context.reference,level:context.level}}:{}),
      children:(block.content||[]).map(run=>{
        if(run.type==='hard_break')return new TextRun({break:1});
        const marks=run.marks||[],has=type=>marks.some(m=>m.type===type),fmt=marks.find(m=>m.type==='textStyle')?.attrs||{};
        const family=fmt.fontFamily;
        return new TextRun({text:run.text,bold:has('bold')?true:fmt.fontWeight!=null?fmt.fontWeight>=600:undefined,italics:has('italic')||undefined,
          underline:has('underline')?{}:undefined,font:family?{ascii:family,hAnsi:family,eastAsia:family,cs:family}:undefined,
          size:fmt.fontSize?Math.round(fmt.fontSize*2):undefined,color:fmt.color?.slice(1)});
      }),
    })];
  }
  const children=[];
  for(const [i,block] of item.body.content.entries()){
    // Word-compatible editors join adjacent tables unless a paragraph separates them.
    if(block.type==='table' && item.body.content[i-1]?.type==='table')children.push(new Paragraph({style:tableSeparator}));
    children.push(...render(block));
  }
  const styles={paragraphStyles:[{id:tableSeparator,name:'表格间距',basedOn:'Normal',run:{size:6},paragraph:{spacing:{before:0,after:0,line:60,lineRule:LineRuleType.EXACT}}}]};
  return Packer.toBuffer(new Document({title:item.name,creator:'Tangram Studio',styles,numbering:{config:numbering},sections:[{children}]}));
}
module.exports={readWord,writeWord};
