import {Box,Cylinder,Globe,Cone,Donut,CircleDot,Cog,Shell,Type,Amphora,Pentagon,Torus,Route,Waves,Spline,PenTool,Waypoints,ChartLine} from 'lucide-react';

const characterParts={
  body:'身体',face:'脸部',torso:'躯干',neck:'颈部',eye:'眼睛',iris:'虹膜',pupil:'瞳孔',glint:'眼部高光',brow:'眉毛',ear:'耳朵',cheek:'脸颊',
  white:'眼白',lash:'睫毛',blush:'腮红',smile:'嘴唇',tongue:'舌头',hair:'头发',fringe:'刘海',bun:'发髻',lock:'发束',temple:'鬓发',
  collar:'衣领',skirt:'裙摆',dress:'裙子',sash:'腰带',cape:'披肩',gem:'宝石',boot:'靴子',shoe:'鞋子',leg:'腿',hand:'手',arm:'手臂',
  sleeve:'衣袖',cuff:'袖口',foot:'脚',knee:'膝盖',wing:'眼尾',horn:'角',tail:'发尾',leaf:'叶片',petal:'花瓣',pollen:'花蕊',stem:'花茎',
  sprout:'嫩芽',bob:'短发',bang:'侧刘海',trim:'滚边',rim:'虹膜外圈',glow:'虹膜亮部',glimmer:'眼部高光',dot:'眼部光点',
  crown:'发顶',curl:'卷发',tuft:'额前发束',side:'侧发',toplock:'顶部发束',cap:'前发',back:'后发',tie:'发绳',loopgem:'发绳宝石',
  loopa:'发环 A',loopb:'发环 B',loopc:'发环 C',plaita:'发辫 A',plaitb:'发辫 B',plaitc:'发辫 C',
  edge:'披肩滚边',band:'颈环',brooch:'胸针',apron:'前裙',hem:'裙边',knot:'鞋扣',ribbon:'丝带',ribbonend:'丝带末端',
  bow:'蝴蝶结',leaftop:'发饰绿叶',leaves:'花束绿叶',rose:'玫瑰花瓣',jade:'碧玉花瓣',coral:'珊瑚花瓣',lily:'百合花瓣',
  sun:'向阳花瓣',bud:'花苞花瓣',icy:'冰蓝花瓣',roseheart:'玫瑰花心',jadeheart:'碧玉花心',coralheart:'珊瑚花心',
  lilyheart:'百合花心',sunheart:'向阳花心',budheart:'花苞花心',icycore:'冰蓝花心'
};
export function characterLabel(id){
  const [,base,side,index]=/^([a-zA-Z]+?)([LR])?(\d+)?$/.exec(id)||[];
  const key=base?.toLowerCase();
  if(!Object.hasOwn(characterParts,key))return id;
  if(key==='hair'&&index!=null)return index==='0'?'发顶':'发束 '+index;
  return (side==='L'?'左':side==='R'?'右':'')+characterParts[key]+(index==null?'':' '+(Number(index)+1));
}
// Each tool generates a normal editable Sculta-Pipe expression.
export const shapes=[
  ['方体',Box,'box(60, 60, 50)'],['圆柱',Cylinder,'cyl(30, 50)'],['球体',Globe,'sphere(30)'],
  ['锥体',Cone,'cone(30, 5, 60)'],['圆环',Donut,'torus(35, 9)'],['圆管',CircleDot,'pipe(30, 24, 60)'],
  ['齿轮',Cog,'gear(16, m=3, h=14, bore=8)'],['螺纹',Shell,'thread(12, 16, 8, 4)'],['文字',Type,'text3d("TANGRAM", height=18, depth=5)'],
  ['旋转体',Amphora,'revolve([(30,0),(42,35),(24,75),(20,95),(26,105)], segs=64)'],
  ['拉伸',Pentagon,'extrude2d([(0,0),(45,10),(62,55),(25,30),(0,40)], 0, 15)'],
  ['放样',Torus,'loft([(0,[(-30,-30),(30,-30),(30,30),(-30,30)]),(70,[(-10,-10),(20,-10),(20,20),(-10,20)])])'],
  ['扫掠',Route,'sweep([(-6,-6),(6,-6),(6,6),(-6,6)], [(0,0,0),(15,10,40),(32,0,60)], twist=45)'],
  ['曲面',Waves,'sheet([[(0,0,0),(45,0,0)],[(0,45,0),(45,45,20)]], t=2)'],
  ['弧管',Spline,'arc_tube(center=(0,0,0), rx=30, rz=25, start=-90, end=90, r=5)'],
  ['贝塞尔',PenTool,'tube(bezier([(0,0,0),(10,30,10),(30,0,25),(50,20,60)]), r=4)'],
  ['NURBS',Waypoints,'tube(nurbs([(0,0,0),(10,30,10),(30,0,25),(50,20,60)]), r=4)'],
  ['折线管',ChartLine,'tube([(0,0,0),(20,20,45),(40,0,65)], r=5)']
];
export const modifiers={
  '倒角':'bevel(vertical, 2, segs=3)','抽壳':'shell(2, open_top=true)','加厚':'solidify(2)',
  '并集':'add(sphere(35))','差集':'cut(cyl(10, 200))','交集':'intersect(sphere(35))',
  '镜像':'mirror(x)','直线阵列':'array(3, (80,0,0))','环形阵列':'radial(6, r=95, axis=z)',
  '细分':'subsurf(levels=1)','挤出':'extrude(top, 10)','内插':'inset(top, 3, depth=2)',
  '对齐':'align(z, min, 0)','落地':'align_z0(0)','贴合':'on(base, gap=0)','平面剖切':'bisect(normal=(0,0,1), offset=0, clear_inner=false)',
  '沿曲线变形':'deform("curve", path=bezier([(0,0,0),(0,0,35),(15,0,60)]), axis=z, subdivs=2)',
  '弯曲':'deform("bend", axis=z, angle=35, subdivs=2)','扭曲':'deform("twist", axis=z, angle=45, subdivs=2)',
  '锥化':'deform("taper", axis=z, factor=0.5, subdivs=2)','重网格':'remesh(voxel_size=0)',
  '减面':'decimate(ratio=0.5)','UV 展开':'unwrap(angle=45, margin=0.01)','平滑':'smooth(angle=35)','平面着色':'flat()',
  '分面着色':'color(0.24, 0.65, 0.87, faces=top)',
  '透光材质':'mat("glass", color=(.8,.93,1), transmission=.8, ior=1.5, roughness=.12, double_sided=true)',
  '自发光':'mat("light", color=(1,.84,.6), emissive=(1,.65,.2), emissive_strength=1)',
  '分组':'group("assembly")'
};
const faces={top:'朝上面',bottom:'朝下面',sides:'侧面',front:'正面',back:'背面',left:'左面',right:'右面',max_z:'最高面',min_z:'最低面',max_x:'最右面',min_x:'最左面',max_y:'最后面',min_y:'最前面',all:'全部面'};
const edges={vertical:'竖直边',horizontal:'水平边',top_rim:'上沿',bottom_rim:'下沿',outer_rim:'上下沿',sharp:'锐边',boundary:'开放边界',all:'全部边'};
const axes={x:'X 轴',y:'Y 轴',z:'Z 轴'};
// Only offer controls for literal values. Keep formulas and custom selectors intact.
export function modifierChoices(expr,targets){
  const fields=[];
  function choice(label,pattern,values){
    const found=pattern.exec(expr);
    if(!found||!Object.hasOwn(values,found[1]))return;
    const index=found.index+found[0].lastIndexOf(found[1]);
    fields.push({label,values,value:found[1],index});
  }
  choice('选择边',/^bevel\(\s*([a-z_]+)/,edges);
  choice('选择面',/^(?:extrude\(\s*|inset\(\s*|color\(.+faces=)([a-z_]+)/,faces);
  choice('轴向',/^(?:align\(\s*|mirror\(\s*|(?:radial|deform)\(.+axis=)([xyz])\b/,axes);
  choice('基准',/^align\([^,]+,\s*(\w+)/,{min:'最小值',center:'中心',max:'最大值'});
  choice('放在其上',/^on\((\w+)/,Object.fromEntries(targets.map(id=>[id,id])));
  choice('剖切方向',/clear_inner=(true|false)/,{true:'保留正侧',false:'保留负侧'});
  if(expr.startsWith('shell('))choice('顶部开口',/open_top=(true|false)/,{true:'开启',false:'关闭'});
  return fields;
}
// Describe literal arguments only; formulas and bound parameters stay in the source editor.
const labels={
  move:['X','Y','Z'],rot:['X','Y','Z'],scale:['X','Y','Z'],
  box:['宽','深','高'],cyl:['半径','高度'],sphere:['半径'],cone:['底半径','顶半径','高度'],torus:['主半径','管半径'],
  pipe:['外半径','内半径','高度'],gear:['齿数','模数','厚度','孔径'],thread:['内半径','外半径','螺距','圈数'],text3d:['文字','字高','厚度'],
  bevel:['宽度','分段'],shell:['厚度'],solidify:['厚度'],subsurf:['等级'],array:['数量','X','Y','Z'],radial:['数量','半径'],
  extrude:['距离'],inset:['内缩','深度'],align:['位置'],align_z0:['底面高度'],on:['间隙'],bisect:['法线 X','法线 Y','法线 Z','偏移'],
  group:['路径'],color:['红','绿','蓝'],remesh:['体素'],decimate:['比例'],unwrap:['角度','边距'],smooth:['角度'],
  arc_tube:['中心 X','中心 Y','中心 Z','横半径','纵半径','起始角','结束角','管半径']
};
export function literalFields(expression){
  const name=expression.split('(')[0];
  if(name==='deform'&&expression.startsWith('deform("curve", path=bezier([')){
    const names=['起点 X','起点 Y','起点 Z','控制 X','控制 Y','控制 Z','终点 X','终点 Y','终点 Z','细分'];
    const values=[...expression.matchAll(/-?\d+(?:\.\d+)?/g)];
    return values.length===names.length?values.map(([value],i)=>({label:names[i],value,index:values[i].index})):[];
  }
  if(name==='deform'&&/^deform\("(bend|twist|taper)",/.test(expression)){
    const values=[...expression.matchAll(/(?:angle|factor|subdivs)=(-?\d+(?:\.\d+)?)(?=[,)])/g)];
    return values.map(m=>({label:m[0].startsWith('subdivs')?'细分':m[0].startsWith('angle')?'角度':'系数',value:m[1],index:m.index+m[0].indexOf('=')+1}));
  }
  if(!Object.hasOwn(labels,name)||expression.includes('{{')||/[+*/]/.test(expression))return [];
  const literals=[...expression.matchAll(/"[^"]*"|(?<![\w.])-?(?:\d+\.?\d*|\.\d+)(?:[eE]-?\d+)?(?![\w.])/g)].filter(({0:v,index})=>{
    if(v[0]==='"')return name==='text3d'||name==='group';
    const key=expression.slice(0,index).match(/(\w+)\s*=\s*$/)?.[1];
    return !(key==='segs'&&name!=='bevel'||key==='pressure_angle'||key==='offset'&&name==='solidify');
  });
  if(literals.length!==labels[name].length)return [];
  return literals.map(({0:value,index},i)=>({label:labels[name][i],value,index}));
}
export const viewLabels={quad:'四视图',iso:'轴测',front:'正面',back:'背面',left:'左侧',right:'右侧',top:'俯视'};
