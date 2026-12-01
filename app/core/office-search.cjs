const {limits,position,cellInput}=require('./office.cjs');

function literalPattern(text,sensitive,global=false){
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),(global?'g':'')+(sensitive?'u':'iu'));
}
function wordMatches(doc,query,sensitive){
  const hits=[],blocks=[];
  if(!doc||!query)return {hits,blocks};
  const pattern=literalPattern(query,sensitive,true);
  doc.descendants((node,pos)=>{
    if(!node.isTextblock)return;
    const start=hits.length,text=node.textBetween(0,node.content.size,'','\n');
    for(const match of text.matchAll(pattern))hits.push(pos+1+match.index);
    if(hits.length>start)blocks.push({node,pos,start,end:hits.length});
    return false;
  });
  return {hits,blocks};
}
function matchIndex(hits,target){
  if(!hits.length)return -1;
  let lo=0,hi=hits.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(hits[mid]<target)lo=mid+1;else hi=mid;}
  return lo<hits.length?lo:0;
}
function replaceWord(state,matches,query,replacement,all,index){
  const {hits,blocks}=matches;
  if(!hits.length||index<0)return null;
  if(state.doc.textContent.length+(replacement.length-query.length)*(all?hits.length:1)>limits.text)
    throw Error('替换后的文档超过 100 万字符，请缩小替换范围');
  const tr=state.tr;
  if(!all){
    const from=hits[index],marks=state.doc.resolve(from).nodeAfter?.marks;
    if(replacement)tr.replaceWith(from,from+query.length,state.schema.text(replacement,marks));
    else tr.delete(from,from+query.length);
    return tr;
  }
  // Rebuild only matching text blocks. A single transaction preserves undo even for dense matches.
  const changed=new Map();
  for(const {node,pos,start,end} of blocks){
    const content=[];
    let child=0,offset=0,consumed=0;
    const take=(until,keep)=>{
      while(consumed<until){
        const n=node.child(child),size=Math.min(until-consumed,n.nodeSize-offset);
        if(keep)content.push(n.isText?n.cut(offset,offset+size):n);
        consumed+=size;offset+=size;
        if(offset===n.nodeSize){child++;offset=0;}
      }
    };
    if(node.childCount===1&&node.firstChild.isText){
      const original=node.firstChild,pieces=[];let prev=0;
      for(let i=start;i<end;i++){const at=hits[i]-pos-1;pieces.push(original.text.slice(prev,at),replacement);prev=at+query.length;}
      pieces.push(original.text.slice(prev));
      const text=pieces.join('');if(text)content.push(original.withText(text));
    }else{
      for(let i=start;i<end;i++){
        const at=hits[i]-pos-1;take(at,true);
        if(replacement)content.push(state.schema.text(replacement,node.child(child).marks));
        take(at+query.length,false);
      }
      take(node.content.size,true);
    }
    changed.set(pos,node.type.create(node.attrs,content,node.marks));
  }
  function rebuild(node,pos){
    if(changed.has(pos))return changed.get(pos);
    if(node.isLeaf||node.isTextblock)return node;
    const children=[];let modified=false;
    node.forEach((child,offset)=>{const next=rebuild(child,pos+1+offset);children.push(next);modified||=next!==child;});
    return modified?node.type.create(node.attrs,children,node.marks):node;
  }
  return tr.replaceWith(0,state.doc.content.size,rebuild(state.doc,-1).content);
}
function sheetMatches(sheet,show,query,sensitive){
  if(!query)return [];
  const pattern=literalPattern(query,sensitive),hits=[];
  for(const [address,cell] of Object.entries(sheet.cells)){
    if(cell.v===undefined&&!cell.f)continue;
    if(!pattern.test(show(sheet,address))&&!pattern.test(cellInput(cell))){
      const result=cell.f?show.value(sheet,address):undefined;
      if(typeof result!=='number'&&typeof result!=='boolean'||!pattern.test(String(result)))continue;
    }
    const {row,col}=position(address);hits.push((row-1)*limits.columns+col-1);
  }
  return hits.sort((a,b)=>a-b);
}
module.exports={wordMatches,matchIndex,replaceWord,sheetMatches};
