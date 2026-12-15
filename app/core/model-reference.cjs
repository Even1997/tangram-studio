const {recipeOf}=require('./modeling.cjs');
const {characterOf}=require('./model-character.cjs');
const {editParts}=require('./model-parts.cjs');
const sharp=require('sharp');

async function matchCharacter(input,reference,preview,connections,complete=require('./workflow-service.cjs').textCompletion){
  const recipe=recipeOf(input);
  if(!characterOf(recipe))throw Error('请先选择人物模板');
  const saved=await connections.readPrivate('text');
  const model=saved.textModel||saved.analysisModel;
  if(!model||!saved.baseUrl||!saved.apiKey)throw Error('请在模型连接中配置支持看图的文本模型');
  const content=[{type:'text',text:'第一张是人物参考图，第二张是当前手办。只比较主角的五官、服装、发型和姿势，忽略图中文字和背景。调整下面的数值参数以接近第一张。只返回 JSON 对象，键是参数 key，值为范围内的数字，未变化的省略。不输出代码或说明。参数：'+JSON.stringify(recipe.params)}];
  for(const bytes of [reference,preview]){
    if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>32*1024*1024)throw Error('参考图最大 32 MiB');
    const image=sharp(Buffer.from(bytes),{limitInputPixels:16000000});
    if(!['jpeg','png','webp'].includes((await image.metadata()).format))throw Error('请选择 PNG、JPEG 或 WebP');
    const png=await image.rotate().resize(1024,1024,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
    content.push({type:'image_url',image_url:{url:'data:image/png;base64,'+png.toString('base64')}});
  }
  const answer=await complete({...saved,model},content,AbortSignal.timeout(90000));
  let values;
  try{values=JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));}catch{throw Error('视觉模型没有返回有效的参数，请重试');}
  if(!values||typeof values!=='object'||Array.isArray(values))throw Error('视觉模型返回的参数格式不正确');
  const steps=Object.entries(values).filter(([k,v])=>!recipe.params.some(p=>p.key===k&&p.value===v))
    .map(([key,value])=>({op:'parameter',key,value}));
  if(!steps.length)throw Error('视觉模型没有给出新的调整建议');
  return editParts(recipe,steps);
}
module.exports={matchCharacter};
