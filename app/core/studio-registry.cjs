const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID, verify, createHash} = require('node:crypto');
const semver = require('semver');
const {atomicWrite, safePath} = require('./storage.cjs');
const {verifiedDownload, extractArchive, hashFile} = require('./runtime-files.cjs');
const channel = require('./ppt-channel.json');

const releases = 'https://api.github.com/repos/Even1997/tangram-studio/releases';
const zipName = version => 'tangram-studio-ppt-api2-'+version+'.zip';
const zipUrl = version => 'https://github.com/Even1997/tangram-studio/releases/download/studio-ppt-v'+version+'/'+zipName(version);
const legacyFiles = ['editor.js','editor.css','exporter.cjs','NOTICE.txt'];
const validVersion = value => typeof value==='string' && /^\d+\.\d+\.\d+$/.test(value) && semver.valid(value)===value;
function validMcp(commands) {
  return Array.isArray(commands) && commands.length <= 256 && commands.every(c => c && typeof c.name === 'string' &&
    /^ppt\.[a-zA-Z0-9.]+$/.test(c.name) && typeof c.description === 'string' && ['read','document','view','file'].includes(c.effect)) &&
    new Set(commands.map(c=>c.name)).size === commands.length;
}
function filesFor(manifest) {return manifest.apiVersion === 1 ? legacyFiles : [...legacyFiles,'mcp.cjs'];}
function offerValid(item) {
  return item && validVersion(item.version) && /^[0-9a-f]{64}$/.test(item.sha256) &&
    Number.isSafeInteger(item.bytes) && item.bytes>0 && item.bytes<=64*1024*1024;
}
async function jsonFile(file, fallback) {
  try { return JSON.parse(await fs.readFile(file,'utf8')); }
  catch(error){ if(error.code==='ENOENT')return fallback;throw error; }
}
async function catalogError(response) {
  if (![403, 429].includes(response.status)) return Error('无法检查工作室更新（GitHub ' + response.status + '），请稍后重试。');
  const after = response.headers.get('retry-after');
  const exhausted = response.headers.get('x-ratelimit-remaining') === '0';
  const body = await response.json().catch(() => ({}));
  if (response.status === 403 && !exhausted && !after && !/rate limit/i.test(body?.message || '')) {
    return Error('GitHub 拒绝访问组件更新目录（403）。请检查网络或代理设置后重试。');
  }
  const now = Date.now();
  const afterTime = !after ? 0 : /^\d+$/.test(after) ? now + Number(after) * 1000 : Date.parse(after);
  const resetTime = exhausted ? Number(response.headers.get('x-ratelimit-reset')) * 1000 : 0;
  const until = Math.max(Number.isFinite(afterTime) ? afterTime : 0, Number.isFinite(resetTime) ? resetTime : 0);
  const retryAt = until > now && until <= 8640000000000000 ? until : now + 60000;
  const retryTime = new Date(retryAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  return Object.assign(Error('GitHub 暂时限制了更新检查，请在 ' + retryTime + ' 后重试。已安装的工作室仍可使用。'), { retryAt });
}

async function latestOffer(current) {
  // Releases are newest first. Continue beyond pages of host releases until a compatible studio release is found.
  for(let page=1;;page++){
    const response=await fetch(releases+'?per_page=100&page='+page,{signal:AbortSignal.timeout(15000),headers:{Accept:'application/vnd.github+json'}});
    if (!response.ok) throw await catalogError(response);
    const entries=await response.json();
    if(!Array.isArray(entries))throw Error('组件发行目录无效');
    const compatible=[];
    for(const release of entries){
      if(release.draft||release.prerelease||!release.tag_name?.startsWith('studio-ppt-v'))continue;
      const version=release.tag_name.slice('studio-ppt-v'.length);
      if(!validVersion(version))continue;
      const asset=release.assets.find(a=>a.name===zipName(version)&&a.state==='uploaded');
      const offer={version,bytes:asset?.size,sha256:asset?.digest?.replace(/^sha256:/,'')};
      if(offerValid(offer))compatible.push(offer);
    }
    if (compatible.length) {
      const best = [current,...compatible].sort((a,b)=>semver.rcompare(a.version,b.version))[0];
      if (best === current) return current;
      const metadata = await fetch(zipUrl(best.version).replace('.zip','.catalog.json'),{signal:AbortSignal.timeout(15000)});
      if (!metadata.ok) throw Error('无法读取组件的 MCP 能力目录，请稍后重试');
      const envelope = await metadata.json();
      const payload = Buffer.from(envelope.payload,'base64');
      if (payload.length > 256*1024 || !verify(null,payload,channel.publicKey,Buffer.from(envelope.signature,'base64'))) throw Error('组件目录签名校验失败');
      const offer = JSON.parse(payload);
      if (offer.name !== zipName(best.version) || offer.version !== best.version || offer.sha256 !== best.sha256 || offer.bytes !== best.bytes || !validMcp(offer.mcp)) throw Error('组件目录与发布附件不一致');
      return offer;
    }
    if(entries.length<100)return current;
  }
}

class StudioRegistry {
  constructor(profile, {initial=channel, publicKey=channel.publicKey, downloadUrl=zipUrl, discover=latestOffer}={}) {
    this.root=path.join(profile,'studio-components','ppt');
    this.initial={version:initial.version,sha256:initial.sha256,bytes:initial.bytes,mcp:initial.mcp || []};
    this.publicKey=publicKey;this.downloadUrl=downloadUrl;this.discover=discover;
    this.pending=Promise.resolve();
    this.initialized=false;
  }

  serial(action) {
    const run=this.pending.then(async()=>{
      if(!this.initialized){
        await this.tidy(await this.active());
        this.initialized=true;
      }
      return action();
    });
    this.pending=run.catch(()=>{});
    return run;
  }

  async active() {
    const state=await jsonFile(await safePath(this.root,'active.json'),null);
    if(!state)return null;
    if(!validVersion(state.version))throw Error('工作室安装记录无效');
    return state.version;
  }

  async available() {
    const saved=await jsonFile(await safePath(this.root,'available.json'),null);
    return offerValid(saved)&&semver.gte(saved.version,this.initial.version)?saved:this.initial;
  }

  async snapshot() {
    const version=await this.active(), offer=await this.available();
    const installed = version ? await this.manifest(await safePath(this.root,'releases',version),version) : null;
    return [{id:'ppt',mcp:installed?.mcp || [],availableMcp:offer.mcp || [],name:'PPT 工作室',version:version||offer.version,installedVersion:version,
      availableVersion:offer.version,updateAvailable:!!version&&semver.gt(offer.version,version),
      bytes:offer.bytes,registered:!!version,publisher:'七巧',source:'官方独立组件',
      description:'在画布上编排演示文稿，编辑文字和图片，放映或导出可编辑的 PowerPoint 文件。',
      features:['画布排版','富文本编辑','幻灯片放映','PPTX 导出']}];
  }

  list() { return this.serial(()=>this.snapshot()); }

  refresh() {
    if (this.cooldown?.retryAt > Date.now()) return Promise.reject(this.cooldown);
    if (!this.checking) {
      this.checking = this.checkCatalog().catch(error => {
        this.cooldown = error.retryAt ? error : null;
        throw error;
      }).finally(() => { this.checking = null; });
    }
    return this.checking;
  }

  async checkCatalog() {
    const offer=await this.discover(await this.available());
    if(!offerValid(offer))throw Error('组件发行目录无效');
    return this.serial(async()=>{
      if(semver.gt(offer.version,(await this.available()).version)){
        await atomicWrite(await safePath(this.root,'available.json'),JSON.stringify(offer));
      }
      return this.snapshot();
    });
  }

  async tidy(active) {
    // Each operation owns its version/staging directory. Recover abandoned work after a crash.
    for(const sub of ['releases','staging']){
      const base=await safePath(this.root,sub);
      const entries=await fs.readdir(base,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
      for(const entry of entries){
        if(sub==='releases'&&entry.name===active)continue;
        if(!entry.isDirectory() || !(sub==='releases'?validVersion(entry.name):/^[a-f0-9-]{36}$/.test(entry.name)))continue;
        await fs.rm(await safePath(base,entry.name),{recursive:true,force:true});
      }
    }
  }

  async manifest(dir,version) {
    const raw=await fs.readFile(await safePath(dir,'manifest.json'));
    const sig=await fs.readFile(await safePath(dir,'manifest.sig'));
    if(!verify(null,raw,this.publicKey,sig))throw Error('PPT 组件签名校验失败');
    const m=JSON.parse(raw);
    const packageFiles=filesFor(m);
    if(m.id!=='ppt'||![1,2].includes(m.apiVersion)||m.apiVersion===2&&!validMcp(m.mcp)||m.version!==version||!m.files||
       Object.keys(m.files).length!==packageFiles.length||packageFiles.some(n=>!/^[0-9a-f]{64}$/.test(m.files[n])))throw Error('PPT 组件版本或接口不兼容');
    return m;
  }

  change(id,action) {
    if(id!=='ppt'||!['install','update','uninstall'].includes(action))return Promise.reject(Error('无效的工作室操作'));
    return this.serial(async()=>{
      const active=await this.active(), pointer=await safePath(this.root,'active.json');
      if(action==='uninstall'){
        await fs.rm(pointer,{force:true});
        this.loadedMcp=null;
        await this.tidy(null);
        return this.snapshot();
      }
      const offer=await this.available();
      if(action==='update'&&!active)throw Error('请先安装 PPT 工作室');
      if(active && (action==='install'||!semver.gt(offer.version,active)))return this.snapshot();
      const stage=await safePath(this.root,'staging',randomUUID()),unpacked=path.join(stage,'unpacked');
      const signal=new AbortController().signal;
      try {
        const archive=await verifiedDownload({...offer,url:this.downloadUrl(offer.version)},stage,signal);
        await extractArchive(archive,unpacked,{format:'zip'},signal);
        const manifest=await this.manifest(unpacked,offer.version);
        const packageFiles=filesFor(manifest);
        const names=await fs.readdir(unpacked);
        if(names.length!==packageFiles.length+2)throw Error('组件包含未声明文件');
        for(const name of packageFiles){
          if(await hashFile(await safePath(unpacked,name))!==manifest.files[name])throw Error('组件文件校验失败');
        }
        if (manifest.apiVersion === 2) {
          if (offer.mcp && JSON.stringify(offer.mcp) !== JSON.stringify(manifest.mcp)) throw Error('组件与市场 MCP 清单不一致');
          await this.loadCommands(unpacked,manifest);
        }
        const release=await safePath(this.root,'releases',offer.version);
        await fs.mkdir(path.dirname(release),{recursive:true});
        // Only an uncommitted version directory can exist at this destination.
        await fs.rm(release,{recursive:true,force:true});
        await fs.rename(unpacked,release);
        await atomicWrite(pointer,JSON.stringify({version:offer.version}));
      } finally {await fs.rm(stage,{recursive:true,force:true});}
      await this.tidy(offer.version);
      return this.snapshot();
    });
  }

  ownsCommand(name) { return typeof name === 'string' && name.startsWith('ppt.'); }

  async loadCommands(dir,manifest) {
    const file = await safePath(dir,'mcp.cjs');
    if (await hashFile(file) !== manifest.files['mcp.cjs']) throw Error('组件 MCP 文件校验失败');
    const {register} = require(file);
    delete require.cache[require.resolve(file)];
    const commands = require('./automation-commands.cjs').studioCommands(manifest.id,register);
    if (JSON.stringify(commands.declared) !== JSON.stringify(manifest.mcp)) throw Error('MCP 命令与签名清单不一致');
    return commands;
  }

  withMcp(action) {
    // Keep the exact installed version alive until the command or atomic batch finishes.
    return this.serial(async () => {
      const version = await this.active();
      if (version && this.loadedMcp?.version !== version) {
        const dir = await safePath(this.root,'releases',version);
        const manifest = await this.manifest(dir,version);
        this.loadedMcp = {version,commands:manifest.apiVersion === 2 ? await this.loadCommands(dir,manifest) : null};
      }
      return action({id:'ppt',version,commands:version ? this.loadedMcp.commands : null,
        exportPresentation:(...args)=>this.exportVersion(version,args)});
    });
  }

  async requireRegistered(id) {
    await this.pending;
    if(id==='ppt' && await this.active())return;
    const error=new Error('请先在「工作室」下载安装 PPT 工作室');
    error.code='STUDIO_NOT_REGISTERED';throw error;
  }

  async asset(version,name) {
    if(!['editor.js','editor.css','exporter.cjs'].includes(name)||version!==await this.active()||!validVersion(version))throw Error('组件未安装或版本已变更');
    const dir=await safePath(this.root,'releases',version);
    const manifest=await this.manifest(dir,version);
    const file=await safePath(dir,name),bytes=await fs.readFile(file);
    if(createHash('sha256').update(bytes).digest('hex')!==manifest.files[name])throw Error('组件文件校验失败，请重新安装');
    return {file,bytes};
  }

  rendererAsset(version,name) {
    if(!['editor.js','editor.css'].includes(name))return Promise.reject(Error('资源无效'));
    return this.asset(version,name).then(asset=>asset.bytes);
  }

  exportPresentation(...args) {
    return this.serial(async()=>this.exportVersion(await this.active(),args));
  }

  async exportVersion(version,args) {
    const {file}=await this.asset(version,'exporter.cjs');
    const factory=require(file);
    delete require.cache[require.resolve(file)];
    return factory({storage:require('./storage.cjs'),sharp:require('sharp')})(...args);
  }
}

module.exports={StudioRegistry};
