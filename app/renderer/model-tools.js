import {Box,Cylinder,Globe,Cone,Donut,CircleDot,Cog,Shell,Type,Amphora,Pentagon,Torus,Route,Waves,Spline,PenTool,Waypoints,ChartLine} from 'lucide-react';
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
  '对齐':'align(z, min, 0)','贴合':'on(base)','平面剖切':'bisect(normal=(0,0,1), offset=0)',
  '弯曲':'deform("bend", axis=z, angle=35, subdivs=2)','扭曲':'deform("twist", axis=z, angle=45, subdivs=2)',
  '锥化':'deform("taper", axis=z, factor=0.5, subdivs=2)','重网格':'remesh(voxel_size=0)',
  '减面':'decimate(ratio=0.5)','UV 展开':'unwrap(angle=45, margin=0.01)','平滑':'smooth(angle=35)','平面着色':'flat()',
  '分组':'group("assembly")'
};
// Describe literal arguments only; formulas and bound parameters stay in the source editor.
const labels={
  box:['宽','深','高'],cyl:['半径','高度'],sphere:['半径'],cone:['底半径','顶半径','高度'],torus:['主半径','管半径'],
  pipe:['外半径','内半径','高度'],gear:['齿数','模数','厚度','孔径'],thread:['内半径','外半径','螺距','圈数'],text3d:['文字','字高','厚度'],
  bevel:['宽度','分段'],shell:['厚度'],solidify:['厚度'],subsurf:['等级'],array:['数量','X','Y','Z'],radial:['数量','半径'],
  extrude:['距离'],inset:['内缩','深度'],align:['位置'],deform:['幅度','细分'],remesh:['体素'],decimate:['比例'],unwrap:['角度','边距'],smooth:['角度'],
  arc_tube:['中心 X','中心 Y','中心 Z','横半径','纵半径','起始角','结束角','管半径']
};
export function literalFields(expression){
  const name=expression.split('(')[0];
  if(!Object.hasOwn(labels,name)||expression.includes('{{')||/[+*/]/.test(expression))return [];
  const literals=[...expression.matchAll(/"[^"]*"|(?<![\w.])-?\d+(?:\.\d+)?(?![\w.])/g)].filter(([v])=>name==='text3d'||v[0]!=='"');
  if(literals.length!==labels[name].length)return [];
  return literals.map(({0:value,index},i)=>({label:labels[name][i],value,index}));
}
export const viewLabels={quad:'四视图',iso:'轴测',front:'正面',back:'背面',left:'左侧',right:'右侧',top:'俯视'};
