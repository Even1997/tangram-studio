// Local part coordinates keep the eyes, hair and flowers on the same head pivot.
const lines=`def e(x,y,z,a,b,c)=sphere(1,segs=32)|scale(a,b,c)|move(x,y,z)
def q(x,y,z,a,b,c,r,s,t)=sphere(1,segs=20)|scale(a,b,c)|rot(r,s,t)|move(x,y,z)
def f(p,r)=sweep([(r*cos(i*pi/7),r*sin(i*pi/7)) for i in range(14)],bezier(p,segs=18),scale_end=0.045)
Face=e(0,-7,128,{{width}},35,36)|color(1,.84,.73)
Crown=e(0,2,135,43,40,43)|color(.92,.9,.94)
Fringe=f([(-3,-29,152),(-12,-43,145),(-7,-46,132),(5,-44,120)],{{bang}})|color(1,.98,.95)
Curl=f([(-3,-19,167),(-11,-21,193),(10,-19,196),(8,-20,180)],4)|color(1,1,.98)
Tuft=f([(0,-26,153),(7,-40,149),(8,-44,139),(1,-46,127)],8)|color(.98,.97,1)
Smile=q(0,-32,102,{{smile}},2,4,45,0,0)|bisect(normal=(0,-1,1),offset=136)|color(.66,.16,.25)
Tongue=q(0,-32.7,100.5,3.4,1.3,2,45,0,0)|color(1,.52,.54)
WhiteL=q(-14,-35,113,9,3.4,9,25,0,-23)|color(1,1,1)
RimL=q(-14,-37,113,6.4,2.8,8.5,25,0,-23)|color(.44,.07,.19)
IrisL=q(-14,-38,112.6,5.7,2.7,7.5,25,0,-23)|color(.98,.23,.44)
GlowL=q(-14,-38,110,5,2.4,4.5,25,0,-23)|color(1,.56,.7)
PupilL=q(-14,-40,113,2.4,1.7,4.4,25,0,-23)|color(.67,.09,.25)
GlimmerL=e(-14-2,-42,116,1.55,1,1.6)|color(1,1,1)
DotL=e(-14+1,-40.3,110,1,.7,1)|color(1,.96,.93)
LashL=f([(-22,-36,120),(-17,-41,125),(-9,-43,124),(-5,-42,117)],2.4)|color(.19,.1,.13)
WingL=f([(-21,-36,120),(-24,-34,119),(-26,-32,120),(-28,-30,121)],2.2)|color(.19,.1,.13)
BrowL=q(-15,-38.7,130,6,1.4,.85,0,-4,-23)|color(.52,.34,.26)
BlushL=q(-21,-29,104,4,.95,1.5,35,0,-35)|color(1,.56,.52)
HornL=f([(-31,-1,154),(-40,0,165),(-40,0,175),(-34,0,179)],6)|color(1,.94,.76)
LockL=f([(-9,-27,157),(-19,-40,154),(-22,-39,133),(-30,-31,126)],11)|color(.99,.97,.95)
TempleL=f([(-21,-21,151),(-38,-21,144),(-40,-22,116),(-24,-27,103)],10)|color(.96,.94,.92)
SideL=f([(-29,-6,148),(-47,-14,139),(-41,-12,110),(-25,-15,98)],9)|color(.88,.87,.9)
WhiteR=q(14,-35,113,9,3.4,9,25,0,23)|color(1,1,1)
RimR=q(14,-37,113,6.4,2.8,8.5,25,0,23)|color(.44,.07,.19)
IrisR=q(14,-38,112.6,5.7,2.7,7.5,25,0,23)|color(.98,.23,.44)
GlowR=q(14,-38,110,5,2.4,4.5,25,0,23)|color(1,.56,.7)
PupilR=q(14,-40,113,2.4,1.7,4.4,25,0,23)|color(.67,.09,.25)
GlimmerR=e(14-2,-42,116,1.55,1,1.6)|color(1,1,1)
DotR=e(14+1,-40.3,110,1,.7,1)|color(1,.96,.93)
LashR=f([(22,-36,120),(17,-41,125),(9,-43,124),(5,-42,117)],2.4)|color(.19,.1,.13)
WingR=f([(21,-36,120),(24,-34,119),(26,-32,120),(28,-30,121)],2.2)|color(.19,.1,.13)
BrowR=q(15,-38.7,130,6,1.4,.85,0,4,23)|color(.52,.34,.26)
BlushR=q(21,-29,104,4,.95,1.5,35,0,35)|color(1,.56,.52)
HornR=f([(31,-1,154),(40,0,165),(40,0,175),(34,0,179)],6)|color(1,.94,.76)
LockR=f([(9,-27,157),(19,-40,154),(22,-39,133),(30,-31,126)],11)|color(.99,.97,.95)
TempleR=f([(21,-21,151),(38,-21,144),(40,-22,116),(24,-27,103)],10)|color(.96,.94,.92)
SideR=f([(29,-6,148),(47,-14,139),(41,-12,110),(25,-15,98)],9)|color(.88,.87,.9)
def ring(s,t)=tube([(s*(47+(18+2.35*cos(i*.51+t))*cos(2.5-i*.052)),5-i*.13+2.25*sin(i*.51+t),113+(23+2.35*cos(i*.51+t))*sin(2.5-i*.052)) for i in range(105)],r=2.8)
def braid(s,t)=tube([(s*(34+{{swing}}*i*i/8649+2.35*cos(i*{{weave}}/100+t)),8-i*.16+2.35*sin(i*{{weave}}/100+t),106-i) for i in range(94)],r=2.6)
LoopAL=ring(-1,0)|color(1,.99,.94)
LoopBL=ring(-1,2.09)|color(.85,.83,.91)
LoopCL=ring(-1,4.19)|color(.96,.94,.91)
PlaitAL=braid(-1,0)|color(1,.99,.94)
PlaitBL=braid(-1,2.09)|color(.85,.83,.91)
PlaitCL=braid(-1,4.19)|color(.96,.94,.91)
TieL=e(-66,-7,13,4.4,4.4,3.8)|color(.09,.47,.56)
TailL=f([(-66,-7,12),(-69,-10,0),(-53,-16,1),(-51,-16,10)],3.2)|color(.96,.95,.99)
LoopAR=ring(1,0)|color(1,.99,.94)
LoopBR=ring(1,2.09)|color(.85,.83,.91)
LoopCR=ring(1,4.19)|color(.96,.94,.91)
PlaitAR=braid(1,0)|color(1,.99,.94)
PlaitBR=braid(1,2.09)|color(.85,.83,.91)
PlaitCR=braid(1,4.19)|color(.96,.94,.91)
TieR=e(66,-7,13,4.4,4.4,3.8)|color(.09,.47,.56)
TailR=f([(66,-7,12),(69,-10,0),(53,-16,1),(51,-16,10)],3.2)|color(.96,.95,.99)
def row(w,d)=[(w*cos(i*pi/20),d*sin(i*pi/20)) for i in range(40)]
Neck=e(0,0,88,11,11,14)|color(1,.84,.73)
Torso=e(0,0,59,22,19,27)|color(.8,.9,.64)
Cape=loft([(62,row(35,27)),(65,row(35,27)),(77,row(27,21)),(85,row(14,15)),(86,row(11,12))])|{{material}}
Edge=loft([(61,row(35,27)),(63,row(35.5,27.5))])|color(1,.93,.72)
Band=torus(12,1.7)|scale(1,1.1,1)|move(0,0,86)|color(.96,.72,.29)
Brooch=e(0,-21,77,4,2.8,5)|color(.98,.76,.34)
Gem=e(0,-23,77,3,2.2,4)|color(.31,.99,.76)
Skirt=loft([(10+2*j,[((20+({{hem}}-20)*(1-j/19)+{{fold}}*cos(i*pi/4)*(1-j/19))*cos(i*pi/32),(17+11*(1-j/19)+{{fold}}*cos(i*pi/4)*(1-j/19))*sin(i*pi/32)) for i in range(64)]) for j in range(20)])|smooth()|color(.29,.6,.46)
Apron=f([(0,-14,43),(1,-29,26),(0,-31,23),(-5,-37,13)],12)|color(1,.97,.82)
LegL=e(-12,-15,12,12,23,12)|color(1,.81,.66)
FootL=q(-34,23,8,10,16,8,0,0,-24)|color(.09,.28,.3)
HemL=f([(-13,-9,38),(-22,-22,25),(-24,-30,13),(-34,-31,8)],12)|color(.78,.92,.68)
ArmL=q(-21,0,52,11,14,20,0,-16,0)|color(.81,.89,.68)
SleeveL=q(-16,-20,46,13,24,13,0,0,32)|color(1,.96,.77)
CuffL=q(-10,-34,47,13.5,3.4,13.5,0,0,32)|color(.2,.59,.57)
HandL=e(-6-9,-38,55,7,9,8)|color(1,.83,.7)
LegR=e(12,-15,12,12,23,12)|color(1,.81,.66)
FootR=q(34,23,8,10,16,8,0,0,24)|color(.09,.28,.3)
HemR=f([(13,-9,38),(22,-22,25),(24,-30,13),(34,-31,8)],12)|color(.78,.92,.68)
ArmR=q(21,0,52,11,14,20,0,16,0)|color(.81,.89,.68)
SleeveR=q(16,-20,46,13,24,13,0,0,-32)|color(1,.96,.77)
CuffR=q(10,-34,47,13.5,3.4,13.5,0,0,-32)|color(.2,.59,.57)
HandR=e(6-9,-38,55,7,9,8)|color(1,.83,.7)
def pet(x,y,z,r,a)=q(x+.53*r*sin(a*pi/180),y,z+.53*r*cos(a*pi/180),r*.52,r*.5,r*.48,0,a+39,0)
RoseHeart=e(38,-37,151,2.73,2,2.73)|color(1,.75,.43)
JadeHeart=e(23,-39,161,2.31,2,2.31)|color(1,.75,.43)
CoralHeart=e(-23,-58,67,2.73,2,2.73)|color(1,.75,.43)
LilyHeart=e(-12,-55,51,1.47,7,1.47)|color(1,.75,.43)
SunHeart=e(-33,-56,52,1.47,2,1.47)|color(1,.75,.43)
BudHeart=e(-8,-57,75,1.26,2,1.26)|color(1,.75,.43)
Leaves=e(-19,-42,62,25,13,17)|color(.3,.58,.25)
Stem=q(-12,-43,50,3,3,15,0,-24,0)|color(.32,.62,.22)
Ribbon=q(39,-26,138,5,4,14,0,15,0)|color(.09,.51,.73)
Bow=q(47,-25,145,5,4,12,0,-53,0)|color(.17,.64,.86)
LeafTop=q(43,-26,157,5,3,11,0,40,0)|color(.48,.75,.25)
IcyCore=e(-3,-52,63,2,6,2)|color(1,.86,.52)
ShoeL=q(-24,15,8,9,16,7,0,-25,0)|color(.21,.44,.35)
KnotL=e(-38,10,8,2.4,2,2.4)|color(1,.79,.37)
RibbonL=q(-6,-39,46,9,4,3,0,-43,0)|color(1,.84,.4)
RibbonEndL=q(-6,-38,39,2.5,2,10,0,-24,0)|color(.97,.72,.3)
TopLockL=q(-14,-25,154,13,11,17,-25,-30,0)|color(.98,.96,.95)
LoopGemL=e(-66,-11,13,1.9,1.6,1.9)|color(.96,.72,.3)
KneeL=q(-24,1,21,8,26,13,0,-20,-28)|color(.34,.65,.47)
ShoeR=q(24,15,8,9,16,7,0,25,0)|color(.21,.44,.35)
KnotR=e(38,10,8,2.4,2,2.4)|color(1,.79,.37)
RibbonR=q(6,-39,46,9,4,3,0,43,0)|color(1,.84,.4)
RibbonEndR=q(6,-38,39,2.5,2,10,0,24,0)|color(.97,.72,.3)
TopLockR=q(14,-25,154,13,11,17,-25,30,0)|color(.98,.96,.95)
LoopGemR=e(66,-11,13,1.9,1.6,1.9)|color(.96,.72,.3)
KneeR=q(24,1,21,8,26,13,0,20,28)|color(.34,.65,.47)
Back0=q(-30,16,135,10,10,34,0,12,0)|color(.96,.93,.93)
Back1=q(-20,26,135,10,10,34,0,8,0)|color(.96,.93,.93)
Back2=q(-10,32,135,10,10,34,0,4,0)|color(.96,.93,.93)
Back3=q(0,34,135,10,10,34,0,0,0)|color(.96,.93,.93)
Back4=q(10,32,135,10,10,34,0,-4,0)|color(.96,.93,.93)
Back5=q(20,26,135,10,10,34,0,-8,0)|color(.96,.93,.93)
Back6=q(30,16,135,10,10,34,0,-12,0)|color(.96,.93,.93)
Cap=q(0,-25,155,24,13,16,-18,0,0)|color(.99,.98,.97)`.split('\n');
const warm=['1,.53,.42','.95,.29,.29'],gold=['1,.92,.57','1,.66,.2'];
for(const [id,x,y,z,r,palette] of [
  ['Rose',38,-31,151,13,warm],['Jade',23,-33,161,11,['.75,.98,.84','.4,.81,.7']],
  ['Coral',-23,-52,67,13,warm],['Lily',-12,-54,51,7,gold],['Sun',-33,-50,52,7,gold],
  ['Bud',-8,-51,75,6,gold],['Icy',-3,-54,63,6,['.57,.86,1']]
]){
  for(let i=0;i<(palette.length===1?6:10);i++){
    const inner=i>=6;
    lines.push(id+i+'=pet('+[x,inner?y-4:y,z,inner?Number((r*.56).toFixed(2)):r,inner?(i-6)*90+8:i*60].join(',')+')|color('+palette[+inner]+')');
  }
}

const source=lines.map(line=>{
  if(line.startsWith('def '))return line;
  const id=line.split('=')[0],side=id.endsWith('L')?-1:1;
  let group='衣装';
  if(/^(Leg|Foot|Knee|Shoe|Knot)/.test(id))group='双腿';
  if(/^(Arm|Sleeve|Cuff|Hand|RibbonEnd|Ribbon[LR])/.test(id))group='手臂';
  if(/^(Bud|Coral|Lily|Sun|Icy|Leaves|Stem)/.test(id))group='花束';
  if(/^(Face|Smile|Tongue|White|Rim|Iris|Glow|Pupil|Glimmer|Dot|Lash|Wing|Brow|Blush)/.test(id))group='面部';
  if(/^(Rose|Jade|Bow|LeafTop|Ribbon$)/.test(id))group='发饰';
  if(/^(Crown|Fringe|Curl|Tuft|Horn|Lock|Temple|Side|Loop|Plait|Tie|Tail|TopLock|Back|Cap)/.test(id))group='发型';
  if(/^(Tie|Tail|LoopGem)/.test(id))line+='|move('+side+'*({{swing}}-33),0,0)';
  if(/^(White|Rim|Iris|Glow|Pupil|Glimmer|Dot|Lash|Wing|Brow)/.test(id)){
    line+='|move('+(-side*14)+',0,-113)|scale({{eye}}/100,1,{{eye}}/100)|move('+side+'*{{spacing}},.43*({{spacing}}-14)-.49*{{eyeLift}},113+{{eyeLift}})';
  }
  if(/^(Smile|Tongue)$/.test(id))line+='|move(0,-.99*{{lipLift}},{{lipLift}})';
  if(['面部','发型','发饰'].includes(group))line+='|move(0,0,-128)|rot(0,{{tilt}},{{turn}})|move(0,0,128)';
  if(group==='花束')line+='|move(0,0,{{lift}})';
  return line+'|group("'+group+'")';
}).join('\n');

module.exports={name:'花语精灵',color:'#21868d',metallic:.06,roughness:.51,source,params:[
  ['turn','转头角度',0,-18,18],['tilt','歪头角度',0,-8,8],['lift','花束高度',0,-5,5],
  ['width','脸部宽度',37,35,39],['eye','眼睛大小',100,90,110],['spacing','眼距半径',14,12,16],['eyeLift','眼睛高度',0,-2,3],
  ['smile','笑容宽度',5,4,7],['lipLift','嘴部高度',0,-1.5,1.5],
  ['bang','刘海厚度',12,9,14],['swing','发辫外展',33,22,44],['weave','编织密度',41,34,43],
  ['hem','裙摆半径',36,32,42],['fold','裙褶深度',1.5,0,3]
]};
