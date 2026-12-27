const MAX_VIDEO_SECONDS=30;
const {providerOf,HAPPY_WAN_MODEL}=require('./official-providers.cjs');
function videoDurationRange(model){
  const profile=providerOf(model)?.video;
  return profile?{min:profile.min,max:profile.max}:{min:1,max:MAX_VIDEO_SECONDS};
}
function validVideoSeconds(seconds,model){
  const {min,max}=videoDurationRange(model);
  return Number.isInteger(seconds)&&seconds>=min&&seconds<=max;
}
const videoProtocols=['auto','json','gateway-json','multipart','sora','ark','minimax'];
const nativeModels={
  ark:['doubao-seedance-2-5-260628','doubao-seedance-2-0-260128','doubao-seedance-2-0-fast-260128','doubao-seedance-1-5-pro-251215'],
  minimax:['MiniMax-H3','MiniMax-H3-Highspeed','MiniMax-H3-Lite','MiniMax-H3-Max','MiniMax-Hailuo-2.3','MiniMax-Hailuo-2.3-Fast','MiniMax-Hailuo-02']
};
// Aliases are used only for local capability matching. The gateway receives its original ID.
const videoAliases=new Map();
const modelKey=id=>id.toLowerCase().replace(/[_. ]/g,'-');
for(const [family,models] of Object.entries({...nativeModels,sora:['sora-2','sora-2-pro']})){
  for(const id of models){
    const aliases=[id];
    if(family==='ark'){
      const short=id.replace(/-\d{6}$/,'');
      aliases.push(short,short.replace('doubao-',''));
    }else if(family==='minimax'){
      aliases.push(id.replace('MiniMax-',''));
      if(id.startsWith('MiniMax-Hailuo-2.3'))aliases.push(id.replace('Hailuo-','Video-v'));
    }
    for(const alias of aliases)videoAliases.set(modelKey(alias),{model:id,protocol:family});
  }
}
function matchVideoModel(id){
  if(typeof id!=='string')return undefined;
  return videoAliases.get(modelKey(id.trim().split('/').at(-1)));
}
function officialVideoProtocol(baseUrl){
  let url;
  try{url=new URL(baseUrl);}catch{return null;}
  if(url.protocol!=='https:')return null;
  const host=url.hostname;
  if(/^ark\.[a-z0-9-]+\.(?:volces|bytepluses)\.com$/.test(host))return 'ark';
  if(['api.minimax.cn','api.minimax.io','api.minimaxi.com','api.minimax.chat'].includes(host))return 'minimax';
  return host==='api.openai.com'?'sora':null;
}
function resolveVideoProtocol(baseUrl,configured,model){
  if(providerOf(model))return model;
  if(configured==='gateway-json')return 'json';
  // Older connections stored "json" even when the user never selected a protocol.
  if(configured&&configured!=='auto'&&configured!=='json')return configured;
  return officialVideoProtocol(baseUrl)||matchVideoModel(model)?.protocol||'json';
}
function connectionVideoProtocol(connection,model){
  return resolveVideoProtocol(connection?.videoBaseUrl,connection?.videoProtocolSetting,model);
}
const allModes=['text','first','frames','references'];
const allRatios=['16:9','9:16','1:1','4:3','3:4','21:9'];
const generalSizes=['1280x720','1920x1080','720x1280','1080x1920','1024x1024','auto'];
const soraSizes=['1280x720','720x1280'];
function videoChoices(model,protocol,{videoMode='text',seconds}={}){
  const profile=providerOf(model)?.video;
  if(profile)return {native:true,known:true,models:[model],modes:allModes,maxRefs:profile.maxRefs,
    ratios:['first','frames'].includes(videoMode)?['adaptive']:profile.ratios,resolutions:profile.resolutions,sizes:[],
    seconds:[5,10,15,30,45].filter(n=>n<=profile.max),customSeconds:videoDurationRange(model)};
  model=matchVideoModel(model)?.model||model;
  if(nativeModels[protocol]){
    if(!nativeModels[protocol].includes(model))return {native:true,known:false,models:nativeModels[protocol],modes:[],seconds:[],customSeconds:null,ratios:[],resolutions:[],sizes:[]};
    const ark=protocol==='ark',h3=model.startsWith('MiniMax-H3');
    const v25=model.startsWith('doubao-seedance-2-5-'),v15=model.startsWith('doubao-seedance-1-5-'),fast=model.includes('-fast-');
    const frames=['first','frames'].includes(videoMode),hailuo=!ark&&!h3,old02=model==='MiniMax-Hailuo-02';
    const modes=hailuo?(old02?['text','first','frames']:model.endsWith('-Fast')?['first']:['text','first']):v15?['text','first','frames']:allModes;
    const min=model==='MiniMax-H3-Max'?5:4,max=v25?30:v15?12:15;
    let ratios=allRatios,resolutions;
    if(ark){
      ratios=v25&&frames?['adaptive']:[...allRatios,'adaptive'];
      resolutions=fast?['720p','480p']:v15?['720p','480p','1080p']:['720p','480p','1080p','4k'];
    }else if(h3){
      ratios=frames?['adaptive']:videoMode==='text'||model==='MiniMax-H3-Lite'?allRatios:[...allRatios,'adaptive'];
      resolutions=model==='MiniMax-H3'?['768P','2K']:['768P','480P'];
    }else{
      ratios=[];
      resolutions=['768P',...(seconds===10?[]:['1080P']),...(old02&&videoMode==='first'?['512P']:[])];
    }
    return {native:true,known:true,modes,models:nativeModels[protocol],ratios,resolutions,sizes:[],seconds:hailuo?[6,10]:[5,10,15,30].filter(n=>n<=max),customSeconds:hailuo?null:{min,max}};
  }
  const known=protocol==='sora'&&['sora-2','sora-2-pro'].includes(model);
  return {known,modes:protocol==='sora'?['text','first']:allModes,customSeconds:known?null:{min:1,max:MAX_VIDEO_SECONDS},seconds:known?[4,8,12,16,20]:[5,10,15,MAX_VIDEO_SECONDS],
    sizes:!known?generalSizes:model==='sora-2'?soraSizes:[...soraSizes,'1792x1024','1024x1792','1920x1080','1080x1920']};
}
function supportsDuration(choices,value){
  const range=choices.customSeconds;
  return Number.isInteger(value)&&(range?value>=range.min&&value<=range.max:choices.seconds.includes(value));
}
function videoSettingsError(model,protocol,settings){
  const choices=videoChoices(model,protocol,settings);
  if(choices.native&&!choices.known)return '请选择该原生协议已适配的模型 ID';
  if(settings.videoMode&&settings.videoMode!=='auto'&&!choices.modes.includes(settings.videoMode))return protocol==='sora'?'Sora 协议只支持文生视频或单张首帧':'该模型不支持当前输入方式，请调整连线或切换模型';
  const {min,max}=videoDurationRange(model);
  if(!validVideoSeconds(settings.seconds??4,model))return `视频时长须为 ${min}–${max} 秒的整数`;
  if(!supportsDuration(choices,settings.seconds??4))return '请重新选择当前模型支持的时长';
  if(choices.native){
    if(settings.videoResolution&&!choices.resolutions.includes(settings.videoResolution))return '请重新选择当前时长和模型支持的分辨率';
    const followsFrame=providerOf(model)&&choices.ratios[0]==='adaptive';
    if(!followsFrame&&choices.ratios.length&&settings.videoRatio&&!choices.ratios.includes(settings.videoRatio))return '请重新选择当前输入方式支持的比例';
  }else if(choices.known&&!choices.sizes.includes(settings.size||'1280x720'))return '请重新选择当前模型支持的尺寸';
  return '';
}
module.exports={HAPPY_WAN_MODEL,videoDurationRange,MAX_VIDEO_SECONDS,validVideoSeconds,videoChoices,videoSettingsError,videoProtocols,nativeModels,supportsDuration,resolveVideoProtocol,connectionVideoProtocol,matchVideoModel,officialVideoProtocol};
