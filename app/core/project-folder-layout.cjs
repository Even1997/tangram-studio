const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const disk=require('./disk-directory.cjs');
const {workCategories}=require('./work-categories.cjs');
const {categoryParent}=require('./project-work-files.cjs');

const contentStamp=stat=>stat.size+':'+stat.mtimeNs;

// Prefer an exclusive hard link. Volumes without hard links use a unique
// reservation before renaming, so an interrupted move can be resumed.
async function finishMove(root,state,save){
  const move=state.layoutMove,source=await disk.resolveFile(root,move.from),target=await disk.resolveFile(root,move.to);
  const before=await disk.optional(source);
  let after=await disk.optional(target);
  const matches=stat=>stat?.isFile()&&contentStamp(stat)===move.content&&(!move.identity||disk.identity(stat)===move.identity);
  const reserved=after?.isFile()&&after.size===BigInt(move.token.length)&&
    (await disk.readBounded(target,move.token.length)).toString()===move.token;
  const sameObject=move.identity&&before?.isFile()&&after?.isFile()&&
    disk.identity(before)===move.identity&&disk.identity(after)===move.identity;
  if(matches(before)||sameObject){
    let linked=sameObject;
    if(!after&&move.identity){
      try{await fs.link(source,target);linked=true;}
      catch(e){if(!['EPERM','EACCES','EXDEV','ENOTSUP','EOPNOTSUPP','ENOSYS'].includes(e.code))throw e;}
    }
    if(linked)await fs.unlink(source);
    else if(!after||reserved){
      if(!after)await fs.writeFile(target,move.token,{flag:'wx'});
      try{await fs.rename(source,target);}
      catch(e){
        if((await disk.readBounded(target,move.token.length)).toString()===move.token)await fs.unlink(target);
        throw e;
      }
    }else{
      // Another writer claimed the name before we reserved it. Pick again on retry.
      delete state.layoutMove;await save();return false;
    }
    after=await fs.stat(target,{bigint:true});
  }else if(reserved){
    await fs.unlink(target);
  }
  const link=state.links[move.key];
  if(link&&after?.isFile()&&(move.identity?disk.identity(after)===move.identity:matches(after))){
    link.relative=move.to;
    // Preserve a pending external content change for the regular reader to import.
    if(link.contentStamp===contentStamp(after)){
      link.identity=disk.identity(after);link.stamp=disk.stamp(after);
    }
  }
  state.layoutQueue=state.layoutQueue.filter(item=>item.from!==move.from);
  delete state.layoutMove;
  await save();
  return true;
}

async function legacyFiles(root,state,parents){
  const candidates=new Map();
  for(const [key,link] of Object.entries(state.links)){
    if(!link.absent&&Object.hasOwn(workCategories,link.type)&&link.relative&&!disk.parentOf(link.relative))
      candidates.set(link.relative,{key,type:link.type});
  }
  // Old directory-created text files have no editor link. A dedicated project
  // folder can also contain loose documents. A user-selected folder may be shared.
  const dedicated=parents.some(parent=>path.relative(path.join(parent,'七巧项目'),path.dirname(root))==='');
  if(dedicated&&!state.unmarked){
    for(const entry of await fs.readdir(root,{withFileTypes:true})){
      const type=disk.typeOf(entry.name);
      if(entry.isFile()&&Object.hasOwn(workCategories,type)&&!candidates.has(entry.name))
        candidates.set(entry.name,{type});
    }
  }
  return Array.from(candidates,([from,item])=>({from,...item}));
}
async function organizeLegacyRoot(root,state,parents,save){
  if(state.categoryLayout===1)return;
  if(!state.layoutQueue){
    state.layoutQueue=await legacyFiles(root,state,parents);
    await save();
  }
  const warnings=[];
  for(const {from,key,type} of state.layoutQueue){
    const source=await disk.resolveFile(root,from),stat=await disk.optional(source);
    const link=state.links[key];
    if(!stat?.isFile()||(link&&(link.absent||link.relative!==from||link.identity&&link.identity!==disk.identity(stat)))){
      state.layoutQueue=state.layoutQueue.filter(item=>item.from!==from);continue;
    }
    let parent;
    try{parent=await categoryParent(root,type);}
    catch(e){warnings.push(from+'：'+e.message);continue;}
    for(;;){
      const to=await disk.available(root,parent,from);
      state.layoutMove={from,to,key,identity:disk.identity(stat),content:contentStamp(stat),token:'tangram-move-'+randomUUID()};
      await save();
      if(await finishMove(root,state,save))break;
    }
  }
  if(warnings.length){await save();throw Error(warnings.join('；'));}
  delete state.layoutQueue;
  state.categoryLayout=1;
  await save();
}
module.exports={organizeLegacyRoot,finishMove};
