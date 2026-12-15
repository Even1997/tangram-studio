const test=require('node:test');
const assert=require('node:assert/strict');
const {partsOf,editParts,groupOf}=require('../core/model-parts.cjs');
const {presets,finishes,recipeOf,modelLimits}=require('../core/modeling.cjs');
const {build}=require('../core/modeling-service.cjs');

test('editing one function call preserves declarations, comments, parameters and sibling geometry',async()=>{
  const lines=['# test','def bead(r)=sphere(r)','A=bead({{r}}) # first','  | move(1,0,0)','width=2','B=bead(width)'];
  const recipe={name:'测试',source:lines.join('\r\n'),params:[{key:'r',label:'半径',min:1,max:4,value:3}]};
  const next=editParts(recipe,[{op:'group',part:'A',group:'珠子/一'},{op:'move',part:'A',xyz:[1,0,0]}]);
  assert.ok(next.source.includes('# first')&&next.source.endsWith('width=2\r\nB=bead(width)'));
  assert.equal(groupOf(partsOf(next.source).get('A')),'珠子/一');
  const {parts}=await build('.',next,'glb',{bounds:true});
  assert.deepEqual(parts.map(p=>[p.id,p.min[0]]),[['A',-1],['B',-2]]);
  const ungroup=editParts(next,[{op:'group',part:'A',group:''}]);
  assert.ok(!ungroup.source.includes('group('));
  assert.deepEqual(ungroup.params,recipe.params);
});

test('invalid groups and ambiguous assignments cannot overwrite source',()=>{
  const recipe={name:'测试',source:'A=sphere(1)'};
  for(const group of ['a//b','a"b','x\nX=sphere(1)','a'.repeat(81),null])
    assert.throws(()=>editParts(recipe,[{op:'group',part:'A',group}]),/分组/);
  assert.equal(partsOf('A=box(1,2,3)\nA=sphere(2)'),null);
  assert.throws(()=>recipeOf({...recipe,source:'x'.repeat(modelLimits.characters+1)}),/指令过长/);
});

test('geometry errors identify the calling part, not another instance',async()=>{
  await assert.rejects(build('.',{name:'测试',source:'def bead(r)=sphere(r)\nA=bead(3)\nB=bead(-1)\nC=bead(1)'}),/第 3 行 · B.*bead.*第 1 行/);
});

test('part and triangle ceilings are independent',async()=>{
  const scene=(n,expr)=>({name:'测试',source:Array.from({length:n},(_,i)=>'P'+i+'='+expr+' | move('+i*10+',0,0)').join('\n')});
  assert.equal((await build('.',scene(400,'box(1,1,1)'),'glb',{bounds:true})).parts.length,400);
  await assert.rejects(build('.',scene(401,'box(1,1,1)')),/401\/400/);
  await assert.rejects(build('.',scene(344,'sphere(2)')),/330240\/330000/);
});

test('curved petals remain closed across the template slider range',async()=>{
  const flower=presets.find(p=>p.name==='重瓣花');
  for(const w of ['min','max'])for(const h of ['min','max']){
    const params=flower.params.map((p,i)=>({...p,value:p[i?h:w]}));
    const {parts}=await build('.',{...flower,params},'glb',{bounds:true});
    assert.equal(parts.length,15);
    assert.ok(parts.every(p=>p.watertight));
  }
});

test('braid geometry stays closed at opposite bends and extreme lengths',async()=>{
  const braid=presets.find(p=>p.name==='三股发辫');
  for(const end of ['min','max'])for(const bend of [-45,45]){
    const params=braid.params.map(p=>({...p,value:p.key==='bend'?bend:p[end]}));
    const {parts}=await build('.',{...braid,params},'glb',{bounds:true});
    assert.ok(parts.length===6&&parts.every(p=>p.watertight));
    const tie=parts.find(p=>p.id==='tie');
    assert.ok(Math.abs((tie.min[0]+tie.max[0])/2-bend)<.01);
  }
});

test('one connected terrace moves and a single rim loses exactly a triangular prism',async()=>{
  const shape='box(60,20,10)|add(box(20,20,15)|move(-20,0,7.5))|add(box(20,20,15)|move(20,0,7.5))';
  const buildPart=async(expr,step)=>{
    const q=editParts({name:'试件',source:'body='+expr+' | group("测试")'},[{part:'body',...step}]);
    assert.equal(groupOf(partsOf(q.source).get('body')),'测试');
    const {parts}=JSON.parse(await build('.',q,'check'));
    assert.ok(parts.body.watertight&&parts.body.components===1);
    return parts.body.volume;
  };
  const face={op:'face',xyz:[-20,0,15],normal:[0,0,1],depth:7};
  assert.ok(Math.abs(await buildPart(shape,face)-22800)<.01);
  const edge={op:'edge',xyz:[-30,-20,15],end:[30,-20,15],bevel:3};
  assert.ok(Math.abs(await buildPart('box(60,40,30)',edge)-71730)<.01);
  await assert.rejects(buildPart('box(60,40,30)',{...edge,bevel:50}),/倒角/);
  await assert.rejects(buildPart(shape,{...face,inset:11}),/内缩/);
  await assert.rejects(buildPart('box(60,40,30)',{...face,depth:-35}),/翻转/);
  await assert.rejects(buildPart(shape,{...face,normal:[0,0,0]}),/外法线/);
});

test('a fillet at two four-way vertices clips against every adjacent face and stays closed',()=>{
  const {editFace}=require('../core/model-face.cjs');
  const pts=[[10,0,0],[0,10,0],[-10,0,0],[0,-10,0],[0,0,10],[0,0,-10]],faces=[];
  for(let i=0;i<4;i++)faces.push([i,(i+1)%4,4],[(i+1)%4,i,5]);
  const result=editFace({pts,faces},{op:'edge',xyz:pts[0],end:pts[1],bevel:1,segments:4});
  const edges=new Set(),planes=new Set();
  for(const f of result.faces){
    for(const [i,a] of f.entries()){
      const b=f[(i+1)%3];
      assert.ok(!edges.has(a+':'+b));
      edges.add(a+':'+b);
      if(result.pts[a][0]+result.pts[a][1]>8)planes.add(result.pts[a][2].toFixed(3));
    }
  }
  for(const edge of edges)assert.ok(edges.has(edge.split(':').reverse().join(':')));
  assert.ok(planes.size>=5);
});

test('concave and perforated faces retain their borders, hole walls and exact volume',async()=>{
  const face={op:'face',part:'shellA',xyz:[5,5,8],normal:[0,0,1],inset:2,depth:-3};
  const inspect=async(source,step)=>{
    const q=editParts({name:'测试',source:'shellA='+source},[step]);
    const body=JSON.parse(await build('.',q,'check')).parts.shellA;
    assert.ok(body.watertight&&body.components===1);
    return body.volume;
  };
  const concave='extrude2d([(0,0),(30,0),(30,10),(10,10),(10,30),(0,30)],0,8)';
  const holes='extrude2d([(0,0),(50,0),(50,40),(0,40)],0,8,holes=[[(10,10),(10,15),(15,15),(15,10)],[(30,20),(30,25),(35,25),(35,20)]])';
  assert.ok(Math.abs(await inspect(concave,face)-(500*8-(26*6+20*6)*3))<.01);
  assert.ok(Math.abs(await inspect(holes,face)-(1950*8-(46*36-2*81)*3))<.01);
  assert.ok(Math.abs(await inspect(holes,{...face,xyz:[5,5,0],normal:[0,0,-1],depth:3})-(1950*8+(46*36-2*81)*3))<.01);
  await assert.rejects(inspect(holes,{...face,inset:6}),/内缩/);
  await assert.rejects(inspect(holes,{...face,depth:-8}),/槽深/);
});

test('a narrow connection separates two floors without opening the original solid',async()=>{
  const recipe={name:'窄颈',source:'a=extrude2d([(0,0),(20,0),(20,9),(30,9),(30,0),(50,0),(50,20),(30,20),(30,11),(20,11),(20,20),(0,20)],0,8)'};
  const step={op:'face',xyz:[5,6,8],normal:[0,0,1],part:'a',depth:-2,inset:2};
  const {parts:{a}}=JSON.parse(await build('.',editParts(recipe,[step]),'check'));
  assert.ok(a.watertight&&a.consistent_winding&&a.components===1&&a.boundary_edges===0);
  assert.ok(Math.abs(a.volume-(820*8-2*16*16*2))<.002);
});

test('the thinnest wall inside a pocket limits its depth even away from the pick',async()=>{
  const pocket={part:'block',op:'face',xyz:[-14,0,5],normal:[0,0,1],inset:3,depth:-3};
  const source='box(40,30,10)|cut(box(8,8,12)|move(9,0,-3))';
  const trial=async(expr,changes)=>{
    const recipe=editParts({name:'暗腔',source:'block='+expr},[{...pocket,...changes}]);
    return JSON.parse(await build('.',recipe,'check')).parts.block;
  };
  for(const depth of [-2,-3])await assert.rejects(trial(source,{depth}),/选区最薄处约 2 mm/);
  await assert.rejects(trial(source+'|rot(90,0,0)',{xyz:[-14,-5,0],normal:[0,-1,0]}),/选区最薄处约 2 mm/);
  const shallow=await trial(source,{depth:-1});
  assert.ok(shallow.watertight&&Math.abs(shallow.volume-10672)<.01);
  const rim=await trial('box(40,30,10)|cut(box(4,8,12)|move(16,0,-3))',{inset:7});
  assert.ok(rim.watertight&&Math.abs(rim.volume-10496)<.01);
});

test('rounding one edge follows the inscribed arc and stays closed in either direction',async()=>{
  const step={part:'body',op:'edge',xyz:[-30,-20,15],end:[30,-20,15],bevel:3};
  const q={source:'body=box(60,40,30)',name:'单棱'};
  for(const segments of [2,8,32]){
    const s=segments===8?{...step,xyz:step.end,end:step.xyz}:step;
    const body=JSON.parse(await build('.',editParts(q,[{...s,segments}]),'check')).parts.body;
    const loss=60*9*(1-segments*Math.sin(Math.PI/2/segments)/2);
    assert.ok(body.watertight&&Math.abs(body.volume-(72000-loss))<.02);
  }
  for(const segments of [0,2.5,33])assert.throws(()=>editParts(q,[{...step,segments}]),/分段/);
});

test('bound picks follow a resized top face but reject a missing one',async()=>{
  const face={part:'body',op:'face',xyz:[0,0,5],normal:[0,0,1],depth:-2,inset:2,bounds:[[-10,-10,-5],[10,10,5]]};
  const q={name:'底座',source:'body=box(30,20,14)|move(5,6,4)'};
  const body=JSON.parse(await build('.',editParts(q,[face]),'check')).parts.body;
  assert.ok(body.watertight&&Math.abs(body.volume-(30*20*14-26*16*2))<.01);
  await assert.rejects(build('.',editParts({...q,source:'body=sphere(10)'},[face])),/重新选择/);
  assert.throws(()=>editParts(q,[{...face,bounds:[[0,0,0],[0,0,1]]}]),/基准/);
});

test('instance bounds include rotation and scaling and invalid measurements cannot edit a recipe',async()=>{
  const recipe={name:'实例',source:'a=box(10,20,6)'};
  const step={op:'instance',part:'a',positions:[[30,0,0]],rotations:[[0,0,90]],scale:2};
  const q=editParts(recipe,[step]);
  const result=await build('.',q,'glb',{bounds:true});
  assert.deepEqual(result.size,[55,20,12]);
  assert.equal(result.triangles,24);
  const json=JSON.parse(result.bytes.subarray(20,20+result.bytes.readUInt32LE(12)));
  assert.equal(json.nodes.filter(n=>n.mesh===0).length,2);
  assert.equal(editParts(q,[{op:'remove',part:'copies_a'}]).source,recipe.source);
  for(const extra of [{rotations:[[1,2,3],[4,5,6]]},{scale:0},{positions:[]},{positions:[[NaN,1,1]]}])
    assert.throws(()=>editParts(recipe,[{...step,...extra}]),/实例/);
  for(const measure of [{target:'a'},{target:'a)\nb=box(1,1,1)'},{z:NaN},{z:0,target:'b'},{}])
    await assert.rejects(build('.',q,'check',{part:'a',measure}),/间隙/);
});

test('a mirrored cheek edit remains symmetric and follows the head after a pose change',async()=>{
  const doll=presets.find(p=>p.name==='花芽人偶'),{headFrame}=require('../core/model-character.cjs');
  const frame=headFrame(doll);
  const p=frame.world([26,-12,-10]),origin=frame.world([0,0,0]);
  const delta=frame.world([-4,0,0]).map((n,i)=>n-origin[i]);
  const grab={op:'sculpt',part:'face',brush:'grab',xyz:p,delta,radius:19,strength:.85,mirrorX:true};
  const neutral=[{op:'parameter',key:'turn',value:0},{op:'parameter',key:'tilt',value:0}];
  const measure=async steps=>{
    const {parts}=await build('.',editParts(doll,[...steps,...neutral]),'glb',{bounds:true});
    const face=parts.find(p=>p.id==='face');
    assert.ok(face.watertight);
    return face;
  };
  const before=await measure([]),both=await measure([grab]),one=await measure([{...grab,mirrorX:false}]);
  assert.ok(both.max[0]<before.max[0]-.1&&Math.abs(both.max[0]+both.min[0])<.001);
  assert.ok(Math.abs(one.min[0]-before.min[0])<.001&&Math.abs(one.max[0]-both.max[0])<.001);
  for(const delta of [[0,0,0],[40,0,0],null])assert.throws(()=>editParts(doll,[{...grab,delta}]),/抓取/);
});

test('native tool library evaluates every shape and modifier on a suitable part',async()=>{
  const {shapes,modifiers}=await import('../renderer/model-tools.js');
  const {profileOf,profileExpr}=await import('../renderer/model-profiles.js');
  const solid='box(40,30,60)';
  for(const [name,,expr] of shapes){
    const profile=profileOf(expr);
    const recipe={name,source:'piece='+(profile?profileExpr(profile):expr)};
    const {parts}=await build('.',recipe,'glb',{bounds:true});
    assert.ok(parts[0]?.watertight&&parts[0].triangles>0,name);
  }
  for(const [name,expr] of Object.entries(modifiers)){
    const base=({'并集':'box(65,32,24)','差集':'box(65,50,30)','镜像':'box(10,20,30)|move(20,0,0)','减面':'sphere(15)','沿曲线变形':'box(6,5,50)'})[name]||solid;
    const source='base=box(200,200,4)|move(0,0,-42)\npiece='+base+' | '+expr;
    const {parts}=await build('.',{name,source},'glb',{bounds:true});
    const part=parts.find(p=>p.id==='piece');
    assert.ok(part?.triangles&&part.watertight,name);
  }
});

test('nested steps can be reordered and muted without destroying parameters or comments',async()=>{
  const {stages}=require('../core/model-steps.cjs');
  const recipe={name:'零件',source:'block=box(20,20,20) | cut(cyl({{r}},40) | move(1,0,0))\n  | move(2,0,0) | scale(2,1,1) | group("零件") # note',
    params:[{key:'r',label:'孔半径',value:3,min:1,max:4}]};
  const step=(q,index,action,extra={})=>editParts(q,[{op:'stage',part:'block',index,action,...extra}]);
  const muted=step(recipe,1,'toggle'),moved=step(muted,3,'move',{to:2});
  const r=JSON.parse(await build('.',moved,'check')).parts.block;
  assert.equal(r.volume,16000);
  assert.equal(r.bbox_max[0],22);
  assert.match(moved.source,/# note/);
  assert.deepEqual(moved.params,recipe.params);
  assert.equal(groupOf(partsOf(moved.source).get('block')),'零件');
  const restored=step(moved,1,'toggle');
  assert.ok(JSON.parse(await build('.',restored,'check')).parts.block.volume<16000);
  assert.equal(stages('text3d("a|b",height=1,depth=1)|cut(box(3,3,3)|move(1,2,3))').length,2);
  assert.throws(()=>step(recipe,0,'remove'),/原形/);
  assert.throws(()=>step(recipe,1,'move',{to:9}),/范围/);
  assert.throws(()=>step(recipe,1,'replace',{expression:'flat() | move(0,0,1)'}),/单个步骤/);
});

test('advanced settings leave the other editable dimensions bound to the right values',async()=>{
  const {literalFields}=await import('../renderer/model-tools.js');
  for(const [expr,field,after] of [
    ['gear(18,m=3,h=12,pressure_angle=22,bore=8)','孔径','gear(18,m=3,h=12,pressure_angle=22,bore=7)'],
    ['cyl(3,9,segs=32)','高度','cyl(3,7,segs=32)'],
    ['solidify(.5,offset=-1)','厚度','solidify(7,offset=-1)'],
    ['bevel("sharp:35",.5,segs=3)','分段','bevel("sharp:35",.5,segs=7)']
  ]){
    const {index,value}=literalFields(expr).find(f=>f.label===field);
    assert.equal(expr.slice(0,index)+'7'+expr.slice(index+value.length),after);
  }
});

test('multi-material recess regenerates UVs and preserves optical material properties in GLB',async()=>{
  const recipe={name:'玻璃盒',source:'caseA=box(20,20,20)|mat("glass",color=(.6,.8,1),ior=1.38,transmission=.8,emissive=(.1,.3,.7),emissive_strength=2)|color(.8,.2,.3,faces=top)|unwrap(angle=45)'};
  const step={part:'caseA',op:'face',xyz:[0,0,10],normal:[0,0,1],depth:-3,inset:2};
  const {bytes,parts}=await build('.',editParts(recipe,[step]),'glb',{bounds:true});
  const doc=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
  const primitives=doc.meshes[0].primitives;
  assert.equal(primitives.length,2);
  assert.ok(parts[0].watertight&&primitives.every(p=>p.attributes.TEXCOORD_0!==undefined));
  assert.ok(['KHR_materials_transmission','KHR_materials_emissive_strength','KHR_materials_ior'].every(ext=>doc.extensionsUsed.includes(ext)));
});

test('sculpting rejects invalid dimensions and incomplete cages',()=>{
  const recipe={name:'贴合',source:'tag=box(4,4,4)\nbase=sphere(12)'};
  const edit=step=>editParts(recipe,[{part:'tag',target:'base',...step}]);
  assert.throws(()=>edit({op:'fuse',voxel:-1}),/体素/);
  assert.throws(()=>edit({op:'conform',thickness:0}),/厚度/);
  assert.throws(()=>edit({op:'conform',target:'tag',thickness:1}),/目标/);
  for(const corners of [Array(7).fill([0,0,0]),Array(8).fill([0,0,NaN]),Array(8).fill([0,0])])
    assert.throws(()=>edit({op:'lattice',corners}),/控制笼/);
});

test('a single front stroke has the same depth across sparse, dense and repeated samples',async()=>{
  const recipe={name:'薄片',source:'disc=sphere(10,segs=48) | scale(1,1,.05) | group("衣饰")'};
  const step={op:'sculpt',part:'disc',brush:'inflate',xyz:[-5,0,.5],radius:3,strength:.8,facing:[0,0,1]};
  for(const extra of [{trail:Array(128).fill([0,0,0])},{trail:[[0,NaN,0]]},{facing:[0,0,0]},{trail:[null]}])
    assert.throws(()=>editParts(recipe,[{...step,...extra}]),/笔迹|朝向/);
  const sample=async trail=>{
    const next=editParts(recipe,[{...step,trail}]);
    assert.equal(groupOf(partsOf(next.source).get('disc')),'衣饰');
    const {parts}=await build('.',next,'glb',{bounds:true});
    assert.ok(parts[0].watertight);
    assert.ok(Math.abs(parts[0].min[2]+.5)<.001);
    return parts[0].max[2];
  };
  const sparse=await sample([[5,0,.5]]);
  assert.ok(Math.abs(sparse-1.1)<.001);
  assert.equal(sparse,await sample([[-2,0,.5],[0,0,.5],[0,0,.5],[5,0,.5],[-5,0,.5]]));
});

test('a fitted badge follows the skirt across poses while the support and groups survive',async()=>{
  const doll=presets.find(p=>p.name==='花芽人偶');
  const badge=editParts(doll,[
    {op:'add',part:'badge',expression:'cyl(4,24) | rot(90,0,0) | move(0,-19,42) | group("饰品")'},
    {op:'conform',part:'badge',target:'dress',thickness:.6}
  ]);
  const lines=partsOf(badge.source);
  assert.equal(lines.get('dress'),partsOf(doll.source).get('dress'));
  assert.equal(groupOf(lines.get('badge')),'饰品');
  let lastY=0,lastWidth=0;
  for(const end of ['min','value','max']){
    const params=badge.params.map(p=>({...p,value:p[end]}));
    const {parts}=await build('.',{...badge,params},'glb',{bounds:true});
    assert.ok(parts.every(p=>p.watertight));
    const trim=parts.find(p=>p.id==='trim'),patch=parts.find(p=>p.id==='badge');
    assert.ok(trim.size[0]>lastWidth&&patch.min[1]<lastY&&patch.size[1]<6);
    lastY=patch.min[1];lastWidth=trim.size[0];
  }
});

test('reference matching only accepts in-range parameter updates, never model source',async()=>{
  const {matchCharacter}=require('../core/model-reference.cjs');
  const doll=presets.find(p=>p.name==='花芽人偶');
  const mock={readPrivate:async()=>({textModel:'test',baseUrl:'mock',apiKey:'mock'})};
  const image=await require('sharp')({create:{width:20,height:20,channels:3,background:'white'}}).png().toBuffer();
  const run=response=>matchCharacter(doll,image,image,mock,async(_,content)=>{
    assert.equal(content.filter(c=>c.type==='image_url').length,2);
    return JSON.stringify(response);
  });
  await assert.rejects(run({source:123}),/参数/);
  await assert.rejects(run({turn:500}),/超出范围/);
  const updated=await run({arm:80});
  assert.equal(updated.params.find(p=>p.key==='arm').value,80);
  assert.equal(updated.source,doll.source);
});

test('rigged export moves head accessories and hands independently and preserves face target',async()=>{
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const {Vector3}=await import('three');
  const bytes=await build('.',presets.find(p=>p.name==='花语精灵'),'glb',{rig:true});
  const {scene}=await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'');
  const point=name=>{
    scene.updateMatrixWorld(true);
    const mesh=scene.getObjectByName(name);
    return mesh.applyBoneTransform(0,new Vector3().fromBufferAttribute(mesh.geometry.attributes.position,0));
  };
  const rose=point('Rose0'),hand=point('HandR'),head=scene.getObjectByName('Rig_Head');
  assert.equal(scene.getObjectByName('Face').morphTargetDictionary.FaceWidth,0);
  head.rotation.y=.5;
  assert.ok(point('Rose0').distanceTo(rose)>.005);
  assert.ok(point('HandR').distanceTo(hand)<1e-6);
  scene.getObjectByName('Rig_Forearm_R').rotation.x=.6;
  assert.ok(point('HandR').distanceTo(hand)>.005);
});

test('a scalar feeding a function invalidates the old local pick without confusing box() with a part',async()=>{
  const recipe={name:'引用',source:'def sample(t)=box(20,20,10) | rot(0,0,t)\na=0\nbox=box(10,10,10)\nC=sample(a)'};
  const q=editParts(recipe,[{op:'face',part:'C',normal:[0,0,1],xyz:[0,0,5],depth:1}]);
  await build('.',{...q,source:q.source.replace('10,10,10','12,10,10')});
  await assert.rejects(build('.',{...q,source:q.source.replace('a=0','a=90')}),/上游/);
});

test('a rotated cube never silently transfers its selected face to a different side',async()=>{
  const recipe={name:'旋转选面',source:'cube=box(20,20,20) | rot(0,0,90)'};
  const selected=editParts(recipe,[{op:'face',part:'cube',xyz:[10,0,0],normal:[1,0,0],depth:2}]);
  assert.ok(JSON.parse(await build('.',selected,'check')).parts.cube.watertight);
  const changed=editParts(selected,[{op:'stage',part:'cube',index:1,action:'replace',expression:'rot(0,0,180)'}]);
  await assert.rejects(build('.',changed),/重新选择/);
});

test('three-edge corner, whole rim and multi-point moves stay closed',async()=>{
  const xyz=[10,10,10],end=[10,-10,10],opposite=[-10,-10,10],last=[-10,10,10];
  const base={name:'试块',source:'cube=box(20,20,20)'};
  const edge={part:'cube',op:'edge',xyz,end,bevel:2,segments:8};
  const corner={...edge,extra:[[xyz,last],[xyz,[10,10,-10]]]};
  for(const step of [corner,{...edge,extra:[[end,opposite],[opposite,last],[last,xyz]]},
    {op:'vertex',part:'cube',xyz,extra:[[end],[opposite],[last]],delta:[0,0,2]}]){
    const {parts:{cube}}=JSON.parse(await build('.',editParts(base,[step]),'check'));
    assert.ok(cube.watertight&&cube.consistent_winding&&!cube.degenerate_faces&&!cube.non_manifold_edges);
    if(step.bevel)assert.ok(cube.volume<8000&&cube.volume>7900&&cube.tris>100);
    else assert.ok(Math.abs(cube.volume-8800)<.01);
  }
  assert.throws(()=>editParts(base,[{...edge,extra:[[xyz]]}]),/选区/);
  await assert.rejects(build('.',editParts(base,[{...corner,bevel:24}])),/宽度/);
});

test('a GLB imported as a single mesh keeps its UV seams on a rigid move',async()=>{
  const {NodeIO}=require('@gltf-transform/core'),io=new NodeIO();
  const fs=require('node:fs/promises'),path=require('node:path');
  const root=await fs.mkdtemp(path.join(await fs.realpath(require('node:os').tmpdir()),'uv-test-'));
  try{
    const bytes=await build('.',{name:'盒',source:'a=box(20,20,20)|unwrap(angle=45)'});
    const file=path.join(root,'box.glb');
    await fs.writeFile(file,bytes);
    const asset=await require('../core/modeling-service.cjs').importMesh(root,file);
    const mesh=require('../core/modeling.cjs').withMesh(null,asset);
    const moved=await build(root,editParts(mesh,[{op:'move',part:'mesh1',xyz:[10,20,30]}]));
    const uv=async b=>(await io.readBinary(b)).getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('TEXCOORD_0').getArray();
    assert.deepEqual(await uv(moved),await uv(bytes));
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('vertex colours stay attached through rotation, scaling and translation',async()=>{
  const io=new(require('@gltf-transform/core').NodeIO)();
  const fs=require('node:fs/promises'),path=require('node:path');
  const root=await fs.mkdtemp(path.join(await fs.realpath(require('node:os').tmpdir()),'colour-test-'));
  try{
    const doc=await io.readBinary(await build('.',{name:'双色',source:'a=box(20,20,20)'}));
    const first=d=>d.getRoot().listMeshes()[0].listPrimitives()[0];
    const p=first(doc),pos=p.getAttribute('POSITION'),rgb=[];
    for(let i=0;i<pos.getCount();i++)rgb.push(...(pos.getElement(i,[])[0]>0?[1,0,0]:[0,0,1]));
    p.setAttribute('COLOR_0',doc.createAccessor().setBuffer(doc.getRoot().listBuffers()[0]).setType('VEC3').setArray(Float32Array.from(rgb)));
    const file=path.join(root,'paint.glb');
    await fs.writeFile(file,await io.writeBinary(doc));
    const key=await require('../core/modeling-service.cjs').importMesh(root,file);
    for(const op of ['rotate','rot']){
      const bytes=await build(root,{name:'旋转',assets:[key],source:'a=load("'+key+'") | '+op+'(0,0,90) | scale(1,2,1) | move(0,40,0)'});
      const out=first(await io.readBinary(bytes)),pts=out.getAttribute('POSITION');
      for(let i=0;i<pts.getCount();i++)assert.deepEqual(out.getAttribute('COLOR_0').getElement(i,[]),pts.getElement(i,[])[2]<-.04?[1,0,0]:[0,0,1]);
    }
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('refinement follows a sparse stroke through intermediate triangles and avoids distant faces',()=>{
  const {refinePatch}=require('../core/model-stroke.cjs');
  const points=[],indices=[];
  for(const x of [0,5,10,20]){
    const i=points.length;
    points.push([x*.001,0,0],[(x+1)*.001,0,0],[x*.001,.001,0]);
    indices.push(i,i+1,i+2);
  }
  const {groups}=refinePatch(points,indices,[0,1,2,3],{xyz:[0,0,0],trail:[[10,0,0]],radius:1.5,facing:[0,-1,0]});
  assert.deepEqual([0,1,2,3].map(i=>groups.filter(g=>g===i).length),[4,4,4,1]);
});

test('depth masking protects a second front-facing layer; pressure follows the tip',()=>{
  const {brushMesh,validateStroke}=require('../core/model-stroke.cjs');
  const opts={xyz:[0,0,2],facing:[0,0,1],brush:'inflate',radius:4,strength:1};
  assert.throws(()=>validateStroke({...opts,pressure:[1,0]}),/压感/);
  const grid=[[0,0],[1,0],[0,1],[-1,0],[0,-1]];
  const patch=[0,1,2,0,2,3,0,3,4,0,4,1];
  const mesh=brushMesh(10,i=>[grid[i%5][0]/1000,i<5?.002:.001,-grid[i%5][1]/1000],[...patch,...patch.map(i=>i+5)]);
  const stroke=mesh.begin(opts);
  stroke.add(opts.xyz,.25);stroke.add([1,0,2],1);stroke.finish();
  assert.equal(mesh.pts[0][2],2.25);
  assert.equal(mesh.pts[1][2],3);
  assert.equal(mesh.pts[5][2],1);
});

test('posed wrists and ankles preserve bone length, resets stay local and pleats clear a raised thigh',async()=>{
  const {figure,schema,generate}=require('../core/model-figure.cjs');
  const r=presets.find(p=>p.name==='云杉 · 人体');
  const goals=[[310,-295,1260],[-360,-180,1170],[140,165,213],[-123,-113,137]];
  const changes=goals.flatMap((point,i)=>point.map((value,j)=>({op:'parameter',key:'ik'+i+'XYZ'[j],value})));
  const posed=editParts(r,changes),values=posed.params.map(p=>p.value);
  const a=figure(schema.map(p=>p.value)),b=figure(values);
  const dist=(x,y)=>Math.hypot(...x.map((n,i)=>n-y[i]));
  const length=(s,i)=>dist(s.bones[i].point,s.bones[s.bones[i].parent].point);
  goals.forEach((goal,i)=>assert.ok(dist(b.handles.limbs[i],goal)<.01));
  for(const j of [7,8,14,15,10,11,17,18])assert.ok(Math.abs(length(a,j)-length(b,j))<.00001);
  const reset=figure(editParts(posed,[{op:'parameter',key:'raiseL',value:0}]).params.map(p=>p.value));
  assert.ok(dist(a.handles.limbs[0],reset.handles.limbs[0])<.01&&dist(goals[1],reset.handles.limbs[1])<.01);
  const skirt=async values=>{
    const mesh=(await generate(values)).files[26];
    return (await new(require('@gltf-transform/core').NodeIO)().readBinary(mesh)).getRoot().listAccessors()[0].getMax([])[2];
  };
  assert.ok(await skirt(values)>await skirt(schema.map(p=>p.value))+.025);
});

test('body and expressions keep a single closed surface across body types and poses',async()=>{
  const figure=presets.find(p=>p.name==='云杉 · 人体');
  for(const [weight,shape] of [[-64,-70],[0,0],[64,70]]){
    const params={build:weight,contour:shape,blinkL:100,mouth:28,smile:52,raiseR:48,bendR:36,kneeL:55};
    const current=editParts(figure,Object.entries(params).map(([key,value])=>({op:'parameter',key,value})));
    const {parts:{body,skirt,sash,collar}}=JSON.parse(await build('.',current,'check'));
    assert.ok([skirt,sash,collar].every(p=>p.watertight&&p.consistent_winding&&p.signed_volume>0));
    assert.ok(body.watertight&&body.components===1&&body.tris===26756);
  }
  const rig=await build('.',figure,'glb',{rig:true});
  const root=(await new(require('@gltf-transform/core').NodeIO)().registerExtensions(require('@gltf-transform/extensions').ALL_EXTENSIONS).readBinary(rig)).getRoot();
  assert.ok(root.listMaterials().find(m=>m.getName()==='hair').getExtension('KHR_materials_anisotropy').getAnisotropyStrength()>.6);
  assert.ok(root.listMeshes().find(m=>m.getName()==='hair1').listPrimitives()[0].getAttribute('TANGENT'));
  const skin=root.listSkins()[0],body=root.listMeshes().find(m=>m.getName()==='body');
  assert.ok(skin.listJoints().some(n=>n.getName()==='Rig_Elbow_L'));
  let blended=0;
  for(const p of body.listPrimitives()){
    assert.deepEqual(p.listTargets().map(t=>t.getName()),['blinkL','blinkR','mouth','smile']);
    const weights=p.getAttribute('WEIGHTS_0');
    for(let i=0;i<weights.getCount();i++){
      const w=weights.getElement(i,[]);
      assert.ok(Math.abs(w.reduce((a,b)=>a+b,0)-1)<1e-5);
      if(w[1]>.05)blended++;
    }
  }
  assert.ok(blended>200);
});

test('switching finishes repeatedly leaves a single override on the grouped mesh',async()=>{
  let recipe=presets.find(p=>p.name==='三股发辫');
  for(const finish of finishes)recipe=editParts(recipe,[{op:'material',part:'weaveA',color:'#ff0000',...finish}]);
  assert.equal(recipe.source.match(/weaveA_surface/g).length,1);
  const bytes=await build('.',recipe);
  const gltf=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
  const node=gltf.nodes.find(n=>n.name==='weaveA');
  const material=gltf.materials[gltf.meshes[node.mesh].primitives[0].material].pbrMetallicRoughness;
  assert.deepEqual(material.baseColorFactor,[1,0,0,1]);
  assert.equal(material.metallicFactor,1);
  assert.ok(Math.abs(material.roughnessFactor-.13)<.001);
  assert.ok(gltf.nodes.some(n=>n.name==='发辫'&&n.children.includes(gltf.nodes.indexOf(node))));
});
