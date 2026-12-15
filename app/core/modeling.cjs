const engine='sculta-3d@0.4.6';
const modelLimits={parts:400,triangles:330000,characters:32000};
function modelUsage(source,parts,scene){
  const instances=scene?.instances||0;
  return {parts:parts.length+instances,instances,triangles:scene?.triangles??parts.reduce((n,p)=>n+(p.triangles??p.tris),0),characters:source.length,limits:modelLimits};
}
const formats=['glb','obj','stl','3mf','step','stp','blend','svg','png'];
const views=['quad','iso','front','back','left','right','top'];
const topics=['pipe','gbnf','curves','deform','remesh','uv','scene'];
const material={color:'#cb8153',metallic:0.45,roughness:0.32};
const finishes=[
  {name:'哑光',metallic:0,roughness:.84},
  {name:'丝光',metallic:.12,roughness:.42},
  {name:'釉面',metallic:0,roughness:.16},
  {name:'磨砂金属',metallic:.94,roughness:.38},
  {name:'抛光金属',metallic:1,roughness:.13}
];
const figureParams=[
  ['stature','身高 · mm',1660,1450,1910],['build','体型',0,-80,80],['tone','肌肉线条',18,0,85],
  ['contour','脸型',12,-80,80],['blinkL','左眼闭合',0,0,100],['blinkR','右眼闭合',0,0,100],
  ['mouth','张嘴',0,0,50],['smile','微笑',30,0,65],['turn','转头',0,-40,40],
  ['raiseL','左臂外展',0,-14,58],['bendL','左肘弯曲',0,0,48],['raiseR','右臂外展',0,-14,58],['bendR','右肘弯曲',0,0,48],
  ['fringe','发束外展',20,0,80],['length','发束长度',45,0,100],['tint','发色深浅',30,0,100],
  ['eyeGap','眼距',0,-64,64],['noseWidth','鼻翼宽度',0,-65,65],['noseDepth','鼻梁高度',0,-65,65],
  ['lipWidth','唇宽',0,-60,60],['jaw','下巴长度',0,-65,65],['jawWidth','下巴宽度',0,-65,65],
  ['kneeL','左膝弯曲',0,0,55],['kneeR','右膝弯曲',0,0,55],
  ...['左腕','右腕','左踝','右踝'].flatMap((name,i)=>['X','Y','Z'].map(axis=>['ik'+i+axis,name+axis,0,-2500,2500])),
  ...Array.from({length:13},(_,i)=>['X','Y','Z'].map(axis=>['lock'+i+axis,'发束 '+(i+1)+axis,0,-90,90])).flat(),
  ['flare','裙摆放量 · mm',0,-20,90],['pleat','褶深',56,0,85],
  ['warmth','肤色暖度',0,-60,60],['gloss','发丝光泽',50,0,100]
];
const presets=[
  {name:'圆角展台',source:'stand = box({{width}}, {{depth}}, {{height}}) | bevel(vertical, {{radius}}) | {{material}}',
    params:[['width','宽度',200,60,600],['depth','深度',120,60,400],['height','高度',40,4,200],['radius','倒角',12,1,26]]},
  {name:'环形底座',source:'ring = cyl({{radius}}, {{height}}) | cut(cyl({{hole}}, 200)) | {{material}}',
    params:[['radius','外半径',70,50,160],['hole','孔半径',24,2,48],['height','高度',20,4,120]],color:'#57958b'},
  {name:'双层展架',source:'base = box({{width}}, 140, 20) | bevel(vertical, 10) | {{material}}\ntop = box({{top}}, 100, 30) | bevel(vertical, 8) | move(0, 0, 25) | mat("ivory", color=(0.93, 0.89, 0.78))',
    params:[['width','底座宽度',240,180,420],['top','上层宽度',160,80,180]],color:'#647398'},
  {name:'重瓣花',color:'#f57682',metallic:.05,roughness:.6,
    params:[['width','花瓣宽度',18,14,22],['lift','花瓣翘高',10,5,22]],
    source:[
      'def petal(a,w,h)=sheet([[(2+16*(1-cos((i+1)*pi/22)),(j-7)*w*sin((i+1)*pi/22),h*(1-cos((i+1)*pi/22))/2-2.6*sin((i+1)*pi/22)+(0.055*(j-7)*(j-7)+0.3*(j-7))*sin((i+1)*pi/22)) for j in range(15)] for i in range(21)],t=0.66)|rot(0,0,a)|smooth()',
      ...Array.from({length:8},(_,i)=>'outer'+i+' = petal('+i*45+',{{width}}/10,{{lift}}) | {{material}} | group("花瓣/外层")'),
      ...Array.from({length:6},(_,i)=>'inner'+i+' = petal('+(i*60+19)+',{{width}}/10,{{lift}}+12) | scale(.72,.72,.95) | color(1,.69,.58) | group("花瓣/内层")'),
      'heart = sphere(9) | scale(1,1,.77) | move(0,0,5) | color(1,.72,.12)'
    ].join('\n')},
  {name:'三股发辫',color:'#cdbadd',metallic:.06,roughness:.49,
    params:[['length','辫长',145,120,190],['turns','编织圈数',4,2,6],['bend','末端偏移',32,-45,45]],
    source:[
      'def plait(a)=loft([({{length}}*j/120,[((0.62+0.38*j/120)*(7.6*cos(a+{{turns}}*pi*j/60)+5.3*cos(i*pi/9))+({{bend}})*(120-j)*(120-j)/14400,(0.62+0.38*j/120)*(3.5*sin(2*a+{{turns}}*pi*j/30)+4.6*sin(i*pi/9))) for i in range(18)]) for j in range(121)])|smooth()',
      'weaveA = plait(0) | {{material}} | group("发辫")',
      'weaveB = plait(2.094) | {{material}} | group("发辫")',
      'weaveC = plait(4.189) | {{material}} | group("发辫")',
      'tie = cyl(8.1,7,segs=36) | bevel(all,.8,segs=3) | move({{bend}},0,0) | color(.12,.53,.54) | group("发饰")',
      'pin = sphere(2.4) | move({{bend}},-8.1,0) | color(1,.75,.36) | group("发饰")',
      'tail = sweep([(5.3*cos(i*pi/10),4.8*sin(i*pi/10)) for i in range(20)],bezier([(0,0,-2),(0,-1,-18),(10,0,-26),(20,1,-18)]),scale_end=.035) | smooth() | move({{bend}},0,0) | {{material}}'
    ].join('\n')},
  {name:'花芽人偶',source:require('./model-doll.cjs'),color:'#f68a67',metallic:0,roughness:.62,
    params:[['turn','转头角度',-8,-35,35],['tilt','歪头角度',-7,-18,18],['arm','抬手角度',67,25,110],['elbow','屈肘角度',0,0,100],['hem','裙摆半径',28,22,32],
      ['eye','眼睛大小',100,75,125],['spacing','眼距半径',12,9,15],['eyeLift','眼睛高度',0,-3,4],['smile','笑容宽度',4,2,6],['lipLift','嘴部高度',0,-2,2]]},
  require('./model-florist.cjs'),
  {name:'云杉 · 人体',params:figureParams,color:'#327b78',metallic:0,roughness:.65,
    source:['body = figure('+figureParams.map(([k])=>'{{'+k+'}}').join(',')+') | smooth() | group("人物")',
      ...['L','R'].flatMap((s,i)=>['eye','iris','pupil','glint','brow'].map((key,j)=>key+s+' = detail('+(i*5+j+1)+') | smooth() | group("面部")')),
      ...Array.from({length:14},(_,i)=>'hair'+i+' = detail('+(11+i)+') | smooth() | group("发型")'),
      'collar = detail(25) | smooth() | group("衣饰")',
      'skirt = detail(26) | smooth() | group("衣饰")',
      'sash = detail(27) | smooth() | group("衣饰")',
      'bootL = detail(28) | smooth() | group("衣饰")',
      'bootR = detail(29) | smooth() | group("衣饰")'].join('\n')}
].map(({params,...p})=>({...material,...p,params:params.map(([key,label,value,min,max])=>({key,label,value,min,max}))}));

// Only substitute bounded numbers and a material. Sculta-Pipe is never JavaScript.
function recipeOf(input){
  const {name,source,assets=[],params=[],color=material.color,metallic=material.metallic,roughness=material.roughness}=input||{};
  if(typeof source==='string'&&source.length>modelLimits.characters)throw Error('建模指令过长：'+source.length+'/'+modelLimits.characters+' 字符，请用 def 复用重复形体');
  if(typeof name!=='string'||!name.trim()||name.length>64||typeof source!=='string'||!source.trim()||
    /\b(?:load_scene|units)\s*\(/i.test(source)||(!assets?.length&&/\bload\s*\(/i.test(source))||!Array.isArray(params)||params.length>80)throw Error('请提供模型名称和毫米制建模指令，不可加载外部资源或改写单位');
  if(typeof color!=='string'||!/^#[a-f\d]{6}$/i.test(color)||![metallic,roughness].every(n=>Number.isFinite(n)&&n>=0&&n<=1))throw Error('材质颜色或金属度、粗糙度无效');
  if(!Array.isArray(assets)||assets.length>32||assets.some(file=>typeof file!=='string'||!/^([a-f0-9]{64})\.(glb|obj|stl)$/.test(file)))throw Error('模型最多引用 32 个有效网格资源');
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
  return 'units("mm")\n'+require('./model-steps.cjs').enabledSource(source).replace(/{{(\w+)}}/g,(_,key)=>{
    if(!vars.has(key))throw Error('缺少参数：'+key);
    return vars.get(key);
  });
}
function withMesh(recipe,file){
  if(file?.source){
    const used=new Set(require('./model-parts.cjs').partsOf(recipe?.source||'')?.keys());
    const lines=file.source.split('\n').map(line=>{
      const [id,expr]=line.split(' = ');
      let key=id,i=1;
      while(used.has(key))key=id.slice(0,42)+'_'+i++;
      used.add(key);return key+' = '+expr;
    });
    return recipeOf({...(recipe||file),source:[recipe?.source,...lines].filter(Boolean).join('\n'),assets:[...new Set([...(recipe?.assets||[]),...file.assets])]});
  }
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
module.exports={withMesh,updateModel,modelScene,toDirector,engine,formats,views,topics,presets,finishes,recipeOf,program,modelLimits,modelUsage};
