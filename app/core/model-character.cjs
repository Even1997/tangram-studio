const {mat3,vec3}=require('gl-matrix');

function characterOf(recipe){
  if(!recipe)return '';
  if(recipe.params?.some(p=>p.key==='stature')&&/\bbody\s*=\s*figure\(/.test(recipe.source))return 'figure';
  if(recipe.params?.some(p=>p.key==='weave')&&recipe.source.includes('def braid('))return 'florist';
  if(recipe.params?.some(p=>p.key==='arm')&&recipe.source.includes('def skirt('))return 'doll';
  return '';
}

const poses={
  figure:{自然:{turn:0,raiseL:0,raiseR:0,bendL:0,bendR:0},展开:{turn:0,raiseL:48,raiseR:48,bendL:0,bendR:0},招呼:{turn:16,raiseL:55,bendL:48,raiseR:-14,bendR:8}},
  florist:{捧花:{turn:0,tilt:0,lift:0},回眸:{turn:16,tilt:-5,lift:-3},献花:{turn:-10,tilt:6,lift:4}},
  doll:{放松:{arm:25,elbow:0,turn:0,tilt:0},招手:{arm:76,elbow:64,turn:-8,tilt:-5},伸手:{arm:90,elbow:0,turn:14,tilt:0}}
};
// Two links (13 and 12 mm), solving the outward elbow in the frontal XZ plane.
function reach(x,z){
  if(![x,z].every(Number.isFinite))throw Error('请提供手部目标 X、Z 坐标');
  const dx=x-14,dz=61-z,d=Math.hypot(dx,dz);
  const elbow=Math.acos(Math.min(1,Math.max(-1,(d*d-313)/312)));
  const arm=Math.atan2(dx,dz)-Math.atan2(12*Math.sin(elbow),13+12*Math.cos(elbow));
  if(d>25.001||arm*180/Math.PI<24.99||arm*180/Math.PI>110.01||elbow*180/Math.PI>100.01)throw Error('目标超出右手活动范围，请靠近肩膀右侧');
  return {arm:Math.round(arm*1800/Math.PI)/10,elbow:Math.round(elbow*1800/Math.PI)/10};
}
// Sculpt before the head rotation so a stroke stays on the same cheek across poses.
function headFrame(recipe){
  const origin=[0,0,characterOf(recipe)==='doll'?100:128];
  const angle=key=>(recipe.params.find(p=>p.key===key)?.value||0)*Math.PI/180;
  const axis=[0,0,0],rotate=v=>vec3.rotateZ([],vec3.rotateY([],v,axis,angle('tilt')),axis,angle('turn'));
  const basis=mat3.fromValues(...rotate([1,0,0]),...rotate([0,1,0]),...rotate([0,0,1]));
  const inverse=mat3.transpose([],basis);
  const direction=v=>vec3.transformMat3([],v,inverse);
  return {direction,local:p=>direction(vec3.sub([],p,origin)),world:p=>vec3.add([],vec3.transformMat3([],p,basis),origin)};
}
const headPose=/\s*\|\s*rot\(0,\{\{tilt\}\},\{\{turn\}\}\)\s*\|\s*move\(0,0,(?:100|128)\)$/;
// Reference landmarks in image pixels, ordered from viewer's left to right.
function fitPortrait(recipe,marks){
  if(!Array.isArray(marks)||marks.length!==7||marks.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isFinite(n)||n<0||n>1e5)))
    throw Error('请按顺序标出双眼、两侧脸颊、嘴角和下巴');
  const [a,b,l,r,m,n,chin]=marks;
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const width=dist(l,r),eye=dist(a,b),lip=dist(m,n);
  const down=p=>((p[1]-a[1])*(b[0]-a[0])-(p[0]-a[0])*(b[1]-a[1]))/eye;
  const mouth=(down(m)+down(n))/2,height=down(chin);
  if(width<12||a[0]>=b[0]||l[0]>=a[0]||r[0]<=b[0]||m[0]>=n[0]||
    eye<width*.18||eye>width*.85||lip>width*.75||mouth<=0||height<=mouth||height>width*1.45)
    throw Error('标点顺序或比例异常，请按画面从左到右重新标注正脸');
  const kind=characterOf(recipe);
  const values=kind==='figure'?{
    eyeGap:(eye/width-.455)*1350,lipWidth:(lip/width-.345)*1100,
    jaw:((height-mouth)/width-.28)*750,contour:(.76-height/width)*540
  }:{
    spacing:(kind==='doll'?29:33)*eye/width,smile:(kind==='doll'?26:32)*lip/width,
    lipLift:(.225-mouth/width)*35,eyeLift:(height/width-.425)*26,
    tilt:Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI
  };
  return Object.fromEntries(recipe.params.filter(p=>Object.hasOwn(values,p.key)).map(({key,min,max})=>
    [key,Math.max(min,Math.min(max,Math.round(values[key]*10)/10))]));
}
// Map a front view to the template in millimetres. Use each limb's own anchor
// so a tilted camera or a long torso does not translate the entire body.
function fitPose(recipe,marks){
  if(characterOf(recipe)!=='figure'||!Array.isArray(marks)||marks.length!==8||
    marks.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)||v<0||v>100000)))
    throw Error('请标出双肩、髋、腕和踝');
  const torso=(marks[2][1]+marks[3][1]-marks[0][1]-marks[1][1])/2;
  if(torso<16||marks[1][0]-marks[0][0]<torso*.2||marks[2][0]>=marks[3][0])
    throw Error('请使用正面站姿，左右按画面顺序标点');
  const height=recipe.params.find(p=>p.key==='stature').value/1660;
  const values={};
  for(const [i,anchor] of [1,0,3,2].entries()){
    const [x,z]=marks[anchor], [u,v]=marks[anchor+4],leg=i>=2;
    const dx=(u-x)*469/torso,dz=(z-v)*469/torso;
    if(Math.hypot(dx,dz)>(leg?1100:740))throw Error('手脚离关节太远，请核对标点');
    const pos=[(leg?98:160)*(i%2?-1:1)+dx,leg?-32:-140,(leg?849:1318)+dz];
    pos.forEach((n,j)=>{values['ik'+i+'XYZ'[j]]=Math.round(n*height*10)/10;});
  }
  return values;
}
module.exports={characterOf,poses,reach,headPose,headFrame,fitPortrait,fitPose};
