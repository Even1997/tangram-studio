// Stub only the process boundary. Real adapters build argv and parse each vendor's JSON.
const fs=require('node:fs/promises'),path=require('node:path');
const {video}=require('./workflow-fixtures.cjs');
const {providers}=require('../core/official-providers.cjs');
const projectId='ad58c7fd-991f-42e5-a070-fa340a18aa9b',nodeId='node_12';
const tools=['text_to_image','image_to_image','text_to_video','image_to_video','omni_ref_video'];
function fixture(){
  const state={calls:[],submissions:[],loggedIn:true,available:true,modes:new Map()};
  const image=()=>require('sharp')({create:{width:8,height:8,channels:3,background:'orange'}}).png().toBuffer();
  const find=async id=>state.available?{file:id,...(id==='kling-cli'?{region:state.region||'cn'}:{})}:undefined;
  const run=async(id,args,{cwd,onStderrLine,signal,timeout})=>{
    signal?.throwIfAborted();
    state.calls.push({id,args,cwd,timeout});
    const [cmd,sub]=args,name=cmd+' '+sub;
    const value=key=>args[args.indexOf(key)+1];
    const submit=()=>state.submissions.push(id);
    async function save(dir,file){
      if(state.hold)await state.hold(signal);
      if(state.downloadError)throw Error('PRIVATE');
      const movie=state.modes.get(id)==='video';
      const bytes=state.corrupt?Buffer.from('invalid'):movie?video:await image();
      await fs.writeFile(file||path.join(dir,movie?'sample.mp4':'sample.png'),bytes);
    }
    if(cmd==='login'||name==='auth login')state.loggedIn=true;
    if(id==='libtv-cli'){
      if(cmd==='status')return JSON.stringify({auth:{loggedIn:state.loggedIn,token:'PRIVATE'}});
      if(cmd==='login')return '';
      if(cmd==='project')return JSON.stringify({projectMeta:{uuid:projectId}});
      if(cmd==='upload')return JSON.stringify({nodeKey:'ref'});
      if(cmd==='node'&&!args.includes('--run')){
        state.modes.set(id,value('-t'));return JSON.stringify({nodeKey:nodeId});
      }
      if(cmd==='node'){submit();await state.waitWrite?.();return JSON.stringify({status:2,taskId:'libtv_1'});}
      if(cmd==='download'){await save(value('-o'));return '';}
    }
    if(id==='dreamina-cli'){
      const subject={userId:'1',kind:'personal'};
      if(name==='node create')state.modes.set(id,args[2]);
      if(name==='node run')submit();
      if(name==='resource download')await save(null,value('--output'));
      const data={
        'auth status':{loggedIn:state.loggedIn,userId:'PRIVATE'},'auth login':{status:'logged_in',state:{loggedIn:true}},
        'space current':subject,'canvas create':{project:{projectId}},'resource upload':{nodeId:'node_ref'},
        'node create':{node:{nodeId}},'node quote':{items:[{nodeId,maxCredits:10}],totalMaxCredits:10,confirmable:true,confirmationRequired:true,consumptionSubject:subject},
        'node confirm':{creditCeiling:10,creditConfirmationToken:'PRIVATE'},
        'node run':{items:[{nodeId,submitId:value('--submit-id'),state:'accepted'}]},
        'operation wait':{operationRef:args[2],state:'succeeded',resources:[{state:'succeeded',resourceId:'resource_15'}]},
        'resource download':{resourceId:'resource_15'}
      }[name];
      return JSON.stringify({schemaVersion:'2',ok:true,data});
    }
    if(id==='kling-cli'){
      const result=body=>JSON.stringify({ok:true,status:200,body});
      if(cmd==='login')return JSON.stringify({ok:true,loggedIn:true});
      if(cmd==='who_am_i'){
        if(!state.loggedIn){onStderrLine?.('尚无登录态 PRIVATE');throw Error('PRIVATE');}
        const p=providers.find(item=>item.id===id);
        const availableModels=Object.fromEntries(tools.map(tool=>{
          const mode=tool.endsWith('image')?'image':'video',spec=p[mode];
          return [tool,{models:[{model:spec.model,arguments:[{name:mode==='image'?'aspect_ratio':'aspectRatio',allowedValues:spec.ratios},
            {name:mode==='image'?'img_resolution':'resolution',allowed_values:spec.resolutions},
            {name:mode==='image'?'image_count':'duration'}]}]}];
        }));
        return result({availableModels:state.noModels?{}:availableModels,userId:'PRIVATE'});
      }
      if(cmd==='account')return result({accountId:'PRIVATE'});
      if(tools.includes(cmd)){
        submit();state.modes.set(id,cmd.endsWith('image')?'image':'video');
        if(state.unknown)throw Error('PRIVATE');
        const output=result({generationId:'9223372036854775900'});
        if(state.lost)throw Object.assign(Error('PRIVATE'),{output});
        return output;
      }
      if(cmd==='query_tasks'){
        await save(value('--output'));
        return result({polled:true,timedOut:false,generations:[{generationId:sub,status:'succeeded'}]});
      }
    }
    throw Error('Unexpected command');
  };
  return {find,run,state,image};
}
module.exports={fixture};
