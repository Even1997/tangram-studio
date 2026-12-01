const {fontKeys,cleanStyle}=require('./office-format.cjs');

function wordProperties(state,patch,{paragraphAtCaret=false,clear=false}={}){
  const {doc,schema,selection}=state,{nodes,marks}=schema,tr=state.tr;
  const styles=fontKeys.filter(k=>Object.hasOwn(patch,k));
  const flags=['bold','italic','underline'].filter(k=>Object.hasOwn(patch,k));
  const block=patch.block==='paragraph'?nodes.paragraph:patch.block?nodes.heading:null;
  const paragraph=selection.empty&&paragraphAtCaret&&selection.$from.parent.isTextblock;
  const ranges=paragraph?[{from:selection.$from.start(),to:selection.$from.end()}]:
    selection.ranges.map(r=>({from:r.$from.pos,to:r.$to.pos}));
  function styled(old){
    if(clear)return [];
    let result=old;
    if(styles.length){
      const current={...marks.textStyle.isInSet(old)?.attrs};
      for(const k of styles)current[k]=patch[k];
      result=marks.textStyle.removeFromSet(old);
      const next=cleanStyle(current);
      if(Object.keys(next).length)result=marks.textStyle.create(next).addToSet(result);
    }
    for(const k of flags)result=patch[k]?marks[k].create().addToSet(result):marks[k].removeFromSet(result);
    return result;
  }
  const format=clear||styles.length||flags.length, blocks=new Set();
  for(const {from,to} of ranges){
    if(!format&&!block&&patch.align===undefined)continue;
    doc.nodesBetween(from,to,(node,pos,parent,index)=>{
      if(node.isTextblock&&(block||patch.align!==undefined)&&!blocks.has(pos)){
        blocks.add(pos);
        if(block&&!parent.canReplaceWith(index,index+1,block))throw Error('此段落在列表中不支持该标题样式');
        const type=block||node.type,attrs={...node.attrs};
        if(patch.align!==undefined)attrs.align=patch.align;
        if(block===nodes.heading)attrs.level=Number(patch.block.slice(1));
        tr.setNodeMarkup(pos,type,attrs);
      }
      if(!format||!node.isInline||from===to)return;
      const start=Math.max(pos,from),end=Math.min(pos+node.nodeSize,to),updated=styled(node.marks);
      for(const m of node.marks)if(!m.isInSet(updated))tr.removeMark(start,end,m);
      for(const m of updated)if(!m.isInSet(node.marks))tr.addMark(start,end,m);
    });
  }
  if(format&&selection.empty&&(!paragraph||!selection.$from.parent.content.size))tr.setStoredMarks(styled(state.storedMarks||selection.$from.marks()));
  return tr;
}
function mixedWordProperties(state){
  const {selection,doc}=state;
  const ranges=selection.empty&&selection.$from.parent.isTextblock?[{from:selection.$from.start(),to:selection.$from.end()}]:
    selection.ranges.map(r=>({from:r.$from.pos,to:r.$to.pos}));
  let marks,block,mixed=false;
  for(const {from,to} of ranges){
    doc.nodesBetween(from,to,n=>{
      if(mixed)return false;
      if(n.isTextblock){
        const current=[n.type.name,n.attrs.level,n.attrs.align].join('/');
        if(block!==undefined&&block!==current)mixed=true;
        block=current;
      }else if(n.isText){
        if(marks&&(marks.length!==n.marks.length||marks.some((m,i)=>!m.eq(n.marks[i]))))mixed=true;
        marks=n.marks;
      }
    });
    if(mixed)break;
  }
  return mixed;
}
function wordTable(selection){
  const p=selection.$from;
  for(let d=p.depth;d>0;d--){
    const table=p.node(d);
    if(table.type.name!=='table')continue;
    const row=table.firstChild;
    return {pos:p.before(d),rows:table.childCount,cols:row.childCount,header:Array.from({length:row.childCount},(_,i)=>row.child(i)).every(c=>c.type.name==='table_header')};
  }
  return null;
}
function setTableHeader(state,table,header){
  const tr=state.tr,row=state.doc.nodeAt(table.pos).firstChild;
  const target=header?state.schema.nodes.table_header:state.schema.nodes.table_cell;
  row.forEach((cell,offset)=>{if(cell.type!==target)tr.setNodeMarkup(table.pos+2+offset,target,cell.attrs);});
  return tr;
}
module.exports={wordProperties,mixedWordProperties,wordTable,setTableHeader};
