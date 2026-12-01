const generalSizes=['1280x720','1920x1080','720x1280','1080x1920','1024x1024','auto'];
const soraSizes=['1280x720','720x1280'];
function videoChoices(model,protocol){
  const known=protocol==='sora'&&['sora-2','sora-2-pro'].includes(model);
  return {known,seconds:known?[4,8,12,16,20]:[4,5,6,8,10,12],
    sizes:!known?generalSizes:model==='sora-2'?soraSizes:[...soraSizes,'1792x1024','1024x1792','1920x1080','1080x1920']};
}
function videoSettingsError(model,protocol,settings){
  if(protocol==='sora'&&['frames','references'].includes(settings.videoMode))return 'Sora 协议只支持文生视频或单张首帧';
  const choices=videoChoices(model,protocol);
  if(choices.known&&!choices.seconds.includes(Number(settings.seconds??4)))return '请重新选择当前模型支持的时长';
  if(choices.known&&!choices.sizes.includes(settings.size||'1280x720'))return '请重新选择当前模型支持的尺寸';
  return '';
}
module.exports={videoChoices,videoSettingsError};
