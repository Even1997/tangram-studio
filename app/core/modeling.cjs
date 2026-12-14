const engine='sculta-3d@0.4.6';
const formats=['glb','obj','stl','3mf','step','stp','blend','svg','png'];
const views=['quad','iso','front','back','left','right','top'];
const topics=['pipe','gbnf','curves','deform','remesh','uv','scene'];
const material={color:'#cb8153',metallic:0.45,roughness:0.32};
const presets=[
  {name:'圆角展台',source:'stand = box({{width}}, {{depth}}, {{height}}) | bevel(vertical, {{radius}}) | {{material}}',
    params:[['width','宽度',200,60,600],['depth','深度',120,60,400],['height','高度',40,4,200],['radius','倒角',12,1,26]]},
  {name:'环形底座',source:'ring = cyl({{radius}}, {{height}}) | cut(cyl({{hole}}, 200)) | {{material}}',
    params:[['radius','外半径',70,50,160],['hole','孔半径',24,2,48],['height','高度',20,4,120]],color:'#57958b'},
  {name:'双层展架',source:'base = box({{width}}, 140, 20) | bevel(vertical, 10) | {{material}}\ntop = box({{top}}, 100, 30) | bevel(vertical, 8) | move(0, 0, 25) | mat("ivory", color=(0.93, 0.89, 0.78))',
    params:[['width','底座宽度',240,180,420],['top','上层宽度',160,80,180]],color:'#647398'}
].map(({params,...p})=>({...material,...p,params:params.map(([key,label,value,min,max])=>({key,label,value,min,max}))}));

// Only substitute bounded numbers and a material. Sculta-Pipe is never JavaScript.
function recipeOf(input){
  const {name,source,assets=[],params=[],color=material.color,metallic=material.metallic,roughness=material.roughness}=input||{};
  if(typeof name!=='string'||!name.trim()||name.length>64||typeof source!=='string'||!source.trim()||source.length>16000||
    /\b(?:load_scene|units)\s*\(/i.test(source)||(!assets?.length&&/\bload\s*\(/i.test(source))||!Array.isArray(params)||params.length>24)throw Error('请提供模型名称和毫米制建模指令，不可加载外部资源或改写单位');
  if(typeof color!=='string'||!/^#[a-f\d]{6}$/i.test(color)||![metallic,roughness].every(n=>Number.isFinite(n)&&n>=0&&n<=1))throw Error('材质颜色或金属度、粗糙度无效');
  if(!Array.isArray(assets)||assets.length>16||assets.some(file=>typeof file!=='string'||!/^([a-f0-9]{64})\.(glb|obj|stl)$/.test(file)))throw Error('模型文件引用无效');
  const keys=new Set(['material']);
  const clean=params.map(({key,label,value,min,max})=>{
    if(typeof key!=='string'||!(/^[a-zA-Z]\w{0,31}$/).test(key)||keys.has(key)||!source.includes('{{'+key+'}}')||
      typeof label!=='string'||!label.trim()||label.length>24||![value,min,max].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)||min>=max||value<min||value>max)
      throw Error('参数名称、占位符或取值范围无效：'+String(key).slice(0,32));
    keys.add(key);return {key,label,value,min,max};
  });
  return {name:name.trim(),source,assets,params:clean,color,metallic,roughness};
}
function program(recipe){
  const {source,params,color,metallic,roughness}=recipeOf(recipe);
  const rgb=color.slice(1).match(/../g).map(v=>(parseInt(v,16)/255).toFixed(5));
  const vars=new Map(params.map(p=>[p.key,String(p.value)]));
  vars.set('material','mat("finish", color=('+rgb.join(', ')+'), metallic='+metallic+', roughness='+roughness+')');
  return 'units("mm")\n'+source.replace(/{{(\w+)}}/g,(_,key)=>{
    if(!vars.has(key))throw Error('缺少参数：'+key);
    return vars.get(key);
  });
}
function withMesh(recipe,file){
  const assets=[...new Set([...(recipe?.assets||[]),file])];
  let i=1;
  while(recipe?.source.includes('mesh'+i))i++;
  return recipeOf({...recipe,name:recipe?.name||'导入模型',assets,source:[recipe?.source,'mesh'+i+' = load("'+file+'")'].filter(Boolean).join('\n')});
}
function updateModel(nodes,nodeId,design){
  if(!nodes.some(n=>n.id===nodeId&&n.type==='model3d'))throw Error('原建模节点已移除');
  return nodes.map(n=>n.id===nodeId?{...n,data:{...n.data,design}}:n);
}
function modelScene(design){
  const [width,depth,height]=design.size;
  const span=Math.max(.025,Math.hypot(width,depth,height)/1000),y=height/2000;
  const camera={id:'camera',name:'主机位',fov:45,position:[span*.8,y+span*.65,span*1.1],target:[0,y,0]};
  const object={id:crypto.randomUUID(),name:design.recipe.name,resource:design.resource,kind:'model',position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]};
  return {activeCamera:camera.id,cameras:[camera],objects:[object]};
}
function toDirector(nodes,nodeId,directorId,file){
  const node=file||nodes.find(n=>n.id===nodeId&&n.type==='model3d'),design=node?.data.design;
  if(!design)throw Error('请先保存模型');
  const director=directorId?nodes.find(n=>n.id===directorId&&n.type==='director'):
    require('./workflow-nodes.cjs').workflowNode('director',{x:file?70:node.position.x+(node.width||300)+70,y:file?120:node.position.y});
  if(!director)throw Error('未找到导演台');
  const scene=structuredClone(director.data.scene);
  const {objects:[object],cameras}=modelScene(design);
  if(!directorId){
    scene.cameras=cameras;
    director.data.name=design.recipe.name+' · 导演台';
  }
  const existing=scene.objects.find(o=>o.modelNodeId===nodeId);
  for(const frame of [scene,...scene.frames||[]]){
    if(existing){
      const item=frame.objects.find(o=>o.id===existing.id);
      if(item)Object.assign(item,{name:object.name,resource:object.resource});
    }else{
      if(frame.objects.length>=200)throw Error('导演台预览最多支持 200 个物体');
      frame.objects.push({...structuredClone(object),modelNodeId:nodeId});
    }
  }
  const next={...director,data:{...director.data,scene}};
  return {nodes:directorId?nodes.map(n=>n.id===directorId?next:n):[...nodes,next],directorId:director.id,id:existing?.id||object.id};
}
module.exports={withMesh,updateModel,modelScene,toDirector,engine,formats,views,topics,presets,recipeOf,program};
