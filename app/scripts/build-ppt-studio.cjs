// Build the independently versioned, signed PPT Studio release asset.
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash, sign} = require('node:crypto');
const esbuild = require('esbuild');
const JSZip = require('jszip');
const appRoot = path.resolve(__dirname, '..');
const descriptor = require('../studios/ppt/component.json');
const hostModules = new Set(['react','react-dom','./components.jsx','./context-menu.jsx','./removal-dialog.jsx','./select.jsx','./shape-tools.jsx','./number-field.jsx','./canvas-text-input.jsx','./text-format-tools.jsx','./font-face.js','./element-effects.jsx','./ui-view.js','./use-image-import.js','./image-clipboard.js']);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function buildPptStudio({output, privateKey, version = descriptor.version, mcpEntry = path.join(appRoot,'studios/ppt/mcp.cjs')}) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('组件版本无效');
  const base = {absWorkingDir:appRoot, bundle:true, write:false, minify:true, metafile:true, legalComments:'inline'};
  const editor = await esbuild.build({...base, entryPoints:['renderer/presentations.jsx'], outfile:'editor.js',
    platform:'browser',format:'iife',globalName:'TugouPptStudio',
    banner:{js:'(() => {'},footer:{js:'globalThis.TugouPptStudio = TugouPptStudio; })();'},define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'studio-host-abi',setup(build){
      build.onResolve({filter:/.*/}, args => hostModules.has(args.path) ? {path:args.path,namespace:'host'} : null);
      build.onLoad({filter:/.*/,namespace:'host'}, args=>({contents:'module.exports=globalThis.tugouPptHostV1['+JSON.stringify(args.path)+'];'}));
    }}]});
  const exporter = await esbuild.build({...base, entryPoints:['core/presentation-export.cjs'], outfile:'exporter.cjs',
    platform:'node',format:'cjs',target:'node22',
    banner:{js:'module.exports = function loadExporter(services) { const module = {exports:{}}; const exports = module.exports;'},
    footer:{js:'return module.exports.exportPresentation; };'},
    plugins:[{name:'native-host-services',setup(build){
      build.onResolve({filter:/^(sharp|\.\/storage\.cjs)$/},args=>({path:args.path,namespace:'host'}));
      build.onLoad({filter:/.*/,namespace:'host'},args=>({contents:'module.exports=services.'+(args.path==='sharp'?'sharp':'storage')+';'}));
    }}]});
  const mcpBuild = await esbuild.build({...base, entryPoints:[mcpEntry], outfile:'mcp.cjs',platform:'node',format:'cjs',target:'node22'});
  const mcp = [];
  require(mcpEntry).register({...require('../core/automation-commands.cjs'), define:(name,description,_properties,_required,effect)=>mcp.push({name,description,effect})});
  const files = new Map([...editor.outputFiles,...exporter.outputFiles,...mcpBuild.outputFiles].map(f=>[path.basename(f.path),Buffer.from(f.contents)]));
  const notices = [await fs.readFile(path.join(appRoot,'LICENSE'),'utf8'),await fs.readFile(path.join(appRoot,'NOTICE'),'utf8')];
  const packages = new Set();
  for (const input of [...Object.keys(editor.metafile.inputs),...Object.keys(exporter.metafile.inputs),...Object.keys(mcpBuild.metafile.inputs)]) {
    const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if(match)packages.add(match[1].slice(match[1].indexOf('node_modules/')));
  }
  for (const pkg of [...packages].sort()) {
    const dir=path.join(appRoot,pkg), names=await fs.readdir(dir);
    const license=names.filter(n=>/^(license|licence|copying|notice)(\.|$)/i.test(n));
    if (!license.length && pkg.endsWith('/isarray')) {
      const readme=await fs.readFile(path.join(dir,'README.md'),'utf8'), start=readme.indexOf('## License');
      if(start>=0){notices.push(pkg+'\n'+readme.slice(start));continue;}
    }
    if (!license.length) throw Error('组件依赖缺少许可正文 '+pkg);
    for (const name of license) notices.push(pkg+'\n'+await fs.readFile(path.join(dir,name),'utf8'));
  }
  files.set('NOTICE.txt',Buffer.from(notices.join('\n\n').replace(/\r\n/g,'\n')));
  const manifest=Buffer.from(JSON.stringify({...descriptor,version,mcp,files:Object.fromEntries([...files].map(([n,b])=>[n,sha256(b)]))}));
  files.set('manifest.json',manifest);
  files.set('manifest.sig',sign(null,manifest,privateKey));
  const zip=new JSZip();
  for(const [name,bytes] of files) zip.file(name,bytes,{date:new Date('2000-01-01T00:00:00Z')});
  const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:8}});
  const name='tangram-studio-ppt-api2-'+version+'.zip';
  await fs.mkdir(output,{recursive:true});
  await fs.writeFile(path.join(output,name),bytes);
  const offer = {name,version,sha256:sha256(bytes),bytes:bytes.length,mcp};
  const catalog = Buffer.from(JSON.stringify(offer));
  await fs.writeFile(path.join(output,name.replace('.zip','.catalog.json')),JSON.stringify({payload:catalog.toString('base64'),signature:sign(null,catalog,privateKey).toString('base64')}));
  return offer;
}
module.exports={buildPptStudio};
if(require.main===module)(async()=>{
  const privateKey=await fs.readFile(process.env.TUGOU_STUDIO_SIGNING_KEY);
  console.log(JSON.stringify(await buildPptStudio({output:path.resolve(process.argv[2]||'studio-release'),privateKey})));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
