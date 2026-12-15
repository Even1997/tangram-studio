// Keep facial features in head coordinates and the arm in shoulder coordinates.
module.exports=[
  'def oval(x,y,z,w,d,h)=sphere(1,segs=28)|scale(w,d,h)|move(x,y,z)',
  'def lock(p,r)=sweep([(r*cos(i*pi/10),r*sin(i*pi/10)) for i in range(20)],bezier(p),scale_end=.07)|smooth()',
  ...[
    'face=oval(0,0,0,32,28,30) | color(1,.82,.69)',
    'hair=oval(0,6,5,35,30,34) | color(.24,.41,.45)',
    'fringe=lock([(-4,-16,24),(-7,-31,20),(-6,-32,11),(3,-31,4)],9) | color(.32,.58,.59)',
    'smile=tube(bezier([(-4,-24,-14),(0,-25,-17),(4,-24,-14)]),r=.8) | scale({{smile}}/4,1,1) | move(0,-.53*{{lipLift}},{{lipLift}}) | color(.5,.16,.15)',
    'sprout=lock([(0,0,34),(0,0,46),(4,0,49),(9,0,49)],2) | color(.29,.56,.26)',
    ...[-1,1].flatMap((s,j)=>[
      `ear${j?'R':'L'}=oval(${s*30},-3,-6,5,5,7) | color(1,.77,.64)`,
      `bun${j?'R':'L'}=oval(${s*26},9,26,15,15,15) | color(.25,.46,.49)`,
      `bob${j?'R':'L'}=lock([(${s*18},-9,23),(${s*35},-13,17),(${s*37},-14,-9),(${s*24},-16,-21)],10) | color(.28,.52,.54)`,
      `bang${j?'R':'L'}=lock([(${s*3},-16,24),(${s*12},-28,21),(${s*24},-24,16),(${s*26},-18,1)],10) | color(.31,.55,.57)`,
      `eye${j?'R':'L'}=oval(${s*12},-25.5,-5,4.4,3.5,6) | color(.19,.11,.16)`,
      `glint${j?'R':'L'}=oval(${s*12}-1,-28.75,-3,1.25,1,1.25) | color(1,1,.95)`,
      `cheek${j?'R':'L'}=oval(${s*18},-22,-12,4,2.3,1.8) | color(1,.54,.49)`,
      `leaf${j?'R':'L'}=sphere(1)|scale(10,3,4)|rot(0,${s*-29},0)|move(${s*8},0,45) | color(.48,.75,.32)`
    ]),
    ...Array.from({length:6},(_,i)=>'petal'+i+'=oval(0,0,5,3.8,3.4,5)|rot(0,'+i*60+',0)|move(26,-18,23) | color(1,.68,.28)'),
    'pollen=oval(26,-21,23,4,3,4)|color(1,.89,.48)'
  ].map(s=>{
    if(/^(eye|glint)/.test(s)){
      const sign=s.split('=')[0].endsWith('R')?1:-1;
      s+=' | move('+(-sign*12)+',0,5) | scale({{eye}}/100,1,{{eye}}/100) | move('+sign+'*{{spacing}},.36*({{spacing}}-12)-.17*{{eyeLift}},-5+{{eyeLift}})';
    }
    return s+' | rot(0,{{tilt}},{{turn}}) | move(0,0,100) | group("头部")';
  }),
  'neck=oval(0,0,70,9,9,10) | color(1,.82,.69)',
  'def skirt(n,rim)=loft([(28+2*j+rim,[((13+rim+({{hem}}-13)*(1-(j+rim/2)/19)*(1-(j+rim/2)/19)+1.7*cos(10*i*pi/32)*(1-(j+rim/2)/19))*cos(i*pi/32),(12+rim+({{hem}}-15)*(1-(j+rim/2)/19)*(1-(j+rim/2)/19)+1.7*cos(10*i*pi/32)*(1-(j+rim/2)/19))*sin(i*pi/32)) for i in range(64)]) for j in range(n)]) | smooth()',
  'dress=skirt(20,0) | {{material}} | group("服装")',
  'trim=skirt(3,.7) | color(1,.92,.74) | group("服装")',
  'cape=cone(20,10,10,segs=48)|move(0,0,63)|color(1,.92,.74)|group("服装")',
  'gem=oval(0,-18,59,4,3,4)|color(1,.76,.24)|group("服装")',
  ...[-1,1].flatMap((s,j)=>{
    const suffix=(j?'R':'L')+' = ';
    const arm=' | rot(0,'+(j?'-{{arm}}':'25')+',0) | move('+(s*14)+',0,61) | group("手臂")';
    const wrist=j?' | move(0,0,13) | rot(0,-{{elbow}},0) | move(0,0,-13)'+arm:arm;
    return [
      'sleeve'+suffix+'oval(0,0,-7,7,8,12) | {{material}}'+arm,
      'cuff'+suffix+'cyl(7,10)|move(0,0,-17)|color(1,.91,.73)'+wrist,
      'hand'+suffix+'oval(0,0,-25,5.8,6,7)|color(1,.82,.69)'+wrist,
      'leg'+suffix+'oval('+s*10+',0,22,7,7,17)|color(1,.95,.84)|group("双腿")',
      'shoe'+suffix+'oval('+s*10+',-3,7,9,13,7)|color(.17,.35,.39)|group("双腿")'
    ];
  })
].join('\n');
