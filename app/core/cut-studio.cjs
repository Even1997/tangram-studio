const fs = require('node:fs/promises');
const path = require('node:path');
const { verify } = require('node:crypto');
const semver = require('semver');
const { atomicWrite, safePath } = require('./storage.cjs');
const { hashFile, verifiedDownload, extractArchive } = require('./runtime-files.cjs');

const releases = 'https://github.com/Even1997/tangram-studio/releases/download';
const phases = ['update', 'open', 'append', 'browse', 'list', 'create', 'select', 'duplicate', 'import'];

async function readJson(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

class CutStudio {
  constructor({ profile, channel, viewer, projectContext, publicKey, bundledCatalog, bundleDir, devDir, onPrepare }) {
    this.root = path.join(profile, 'studio-components', 'cut');
    this.channel = channel;
    this.viewer = viewer;
    this.projectContext = projectContext;
    this.publicKey = publicKey || path.join(__dirname, 'cut-public.pem');
    this.bundledCatalog = bundledCatalog || path.join(__dirname, 'cut-channel.json');
    this.bundleDir = bundleDir || path.join(__dirname,'..','studios','cut');
    this.devDir = devDir ? path.resolve(devDir) : null;
    this.onPrepare = onPrepare;
    this.queue = Promise.resolve();
    this.preparing = new Map();
  }
  async devManifest() {
    if (!this.devDir) return null;
    const manifest =
      (await readJson(path.join(this.devDir, 'component.json'))) ||
      (await readJson(path.join(path.dirname(this.devDir), 'component.json')));
    if (!manifest || manifest.id !== 'cut' || !semver.valid(manifest.version)) {
      throw Error('本地剪辑开发目录缺少有效的 component.json');
    }
    return manifest;
  }
  async offer(envelope) {
    const { offer, signature } = envelope || {};
    const publicKey = await fs.readFile(this.publicKey);
    if (!offer || !verify(null, Buffer.from(JSON.stringify(offer)), publicKey, Buffer.from(signature || '', 'base64')) ||
        offer.id !== 'cut' || offer.apiVersion !== 1 || !semver.valid(offer.version) ||
        !/^[a-f0-9]{64}$/.test(offer.sha256) || !Number.isSafeInteger(offer.bytes) ||
        offer.bytes <= 0 || offer.bytes > 1024 ** 3) throw Error('剪辑组件签名或版本无效');
    return offer;
  }
  async latestEnvelope() {
    const offers = await Promise.all([
      readJson(this.bundledCatalog),
      readJson(path.join(this.channel, 'catalog.json')),
      readJson(path.join(this.root, 'catalog.json')),
    ]);
    const candidates = offers.filter(Boolean);
    await Promise.all(candidates.map(value => this.offer(value)));
    if (!candidates.length) throw Error('剪辑组件目录尚未配置');
    return candidates.sort((a,b) => semver.rcompare(a.offer.version,b.offer.version))[0];
  }
  async latest() { return (await this.latestEnvelope()).offer; }
  async builtin() {
    if (!this.baseline) this.baseline = await this.offer(await readJson(this.bundledCatalog));
    return this.baseline;
  }
  async directory(version, notify = true) {
    if (this.devDir) {
      await fs.access(path.join(this.devDir, 'index.html'));
      if (notify) this.onPrepare?.({ message: '本地剪辑开发目录已就绪，正在启动…', percent: 55 });
      return this.devDir;
    }
    const base = await this.builtin();
    if (version !== base.version) return safePath(this.root,'versions',version);
    const existingJob = this.preparing.get(version);
    if (existingJob) {
      const listener = notify ? this.onPrepare : null;
      if (listener) {
        existingJob.listeners.add(listener);
        if (existingJob.latest) listener(existingJob.latest);
      }
      try { return await existingJob.promise; }
      finally { if (listener) existingJob.listeners.delete(listener); }
    }
    const job = { latest: null, listeners: new Set(notify && this.onPrepare ? [this.onPrepare] : []) };
    const report = (message, percent) => {
      job.latest = typeof percent === 'number' ? { message, percent } : { message };
      for (const fn of job.listeners) fn(job.latest);
    };
    job.promise = (async () => {
      const parent = await safePath(this.root,'builtin');
      const target = await safePath(parent,base.sha256);
      let exists = false;
      try {
        await fs.access(target);
        exists = true;
        if (base.startupHashes) {
          const checks = await Promise.all(Object.entries(base.startupHashes).map(async ([file, digest]) =>
            await hashFile(await safePath(target,file)) === digest));
          if (checks.every(Boolean)) {
            report('剪辑器已就绪，正在启动…', 55);
            return target;
          }
        } else {
          const manifest = await readJson(path.join(target,'component.json'));
          if (manifest?.id === 'cut' && manifest.version === version && (await fs.stat(await safePath(target,'index.html'))).size) {
            report('剪辑器已就绪，正在启动…', 55);
            return target;
          }
        }
      } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
      const label = exists ? '正在修复剪辑器…' : '首次准备剪辑器…';
      report(label, 5);
      await fs.mkdir(parent,{recursive:true});
      const stage = await fs.mkdtemp(path.join(parent,'.unpack-'));
      try {
        const archive=path.join(this.bundleDir,'cut-'+version+'.tar.gz');
        const content = path.join(stage,'content');
        await this.extract(archive,content,base,AbortSignal.timeout(900000),(read,total)=>{
          report(label, 5 + Math.round((read / Math.max(1, total)) * 50));
        });
        if (exists) await fs.rename(target,path.join(stage,'previous'));
        try { await fs.rename(content,target); }
        catch (error) {
          if (exists) await fs.rename(path.join(stage,'previous'),target);
          throw error;
        }
        report('剪辑器已就绪，正在启动…', 56);
        return target;
      } finally { await fs.rm(stage,{recursive:true,force:true}); }
    })();
    this.preparing.set(version, job);
    try { return await job.promise; }
    finally { this.preparing.delete(version); }
  }
  async extract(archive,content,offer,signal,onProgress) {
    if ((await fs.stat(archive)).size !== offer.bytes) throw Error('剪辑组件包校验失败');
    await extractArchive(archive,content,{format:'tar.gz',expectedSha256:offer.sha256,totalBytes:offer.bytes,onProgress},signal);
    const manifest = await readJson(path.join(content,'component.json'));
    if (manifest?.id !== 'cut' || manifest.version !== offer.version || manifest.apiVersion !== 1 ||
        JSON.stringify(manifest.mcp) !== JSON.stringify(offer.mcp)) throw Error('剪辑组件与签名清单不一致');
    await fs.access(path.join(content,'index.html'));
  }
  commands(manifest) {
    if (!manifest.mcp?.length) return null;
    return require('./automation-commands.cjs').studioCommands('cut', ({define}) => {
      for (const {name,description,properties,required,effect} of manifest.mcp) {
        if (!['read','file'].includes(effect)) throw Error('无效的剪辑命令类型');
        define(name,description,properties,required,effect,async (ctx,input) => {
          ctx.project(ctx.state);
          const project = await this.projectContext(ctx.state.projectId);
          const action={'cut.timeline.list':'list','cut.timeline.create':'create','cut.timeline.open':'select','cut.timeline.duplicate':'duplicate'}[name];
          if(action){
            if(effect!=='read')await ctx.checkRevision();
            return this.apply(action,{...project,input});
          }
          await this.viewer.open(await this.directory(manifest.version),project,false,true);
          if (effect !== 'read') await ctx.checkRevision();
          const result=this.viewer.command(name,input,project.id);
          return name==='cut.clip.append'?ctx.importResult(project.id,name,result):result;
        });
      }
    });
  }
  async installedCommands(version) {
    if (!version) return null;
    if (this.devDir) {
      const manifest = await this.devManifest();
      if (this.loaded?.version !== 'dev:' + manifest.version) {
        this.loaded = { version: 'dev:' + manifest.version, commands: this.commands(manifest) };
      }
      return this.loaded.commands;
    }
    if (this.loaded?.version !== version) {
      const base=await this.builtin();
      if (version===base.version) {
        this.loaded={version,commands:this.commands(base)};
        return this.loaded.commands;
      }
      const dir = await safePath(this.root,'versions',version);
      const manifest = await readJson(path.join(dir,'component.json'));
      if (!manifest || manifest.version !== version) throw Error('剪辑组件清单与安装版本不一致');
      const signed = await readJson(await safePath(dir,'.installed-catalog.json'));
      const offer = signed ? await this.offer(signed) : null;
      if ((offer && offer.version !== version) || JSON.stringify(manifest.mcp) !== JSON.stringify(offer?.mcp)) {
        throw Error('已安装组件的 MCP 声明与签名目录不符，请重新安装');
      }
      this.loaded = {version,commands:offer ? this.commands(offer) : null};
    }
    return this.loaded.commands;
  }
  async active() {
    if (this.devDir) return (await this.devManifest()).version;
    const state = await readJson(path.join(this.root, 'active.json'));
    if (state && !semver.valid(state.version)) throw Error('剪辑组件安装记录无效');
    const base=await this.builtin();
    return state && semver.gt(state.version,base.version) ? state.version : base.version;
  }
  async list() {
    const [offer, version] = await Promise.all([this.latest(), this.active()]);
    return [{ id: 'cut', name: '剪辑工作室', version: version || offer.version, availableVersion: offer.version,
      installedVersion: version, registered: !!version, updateAvailable: !this.devDir && !!version && semver.gt(offer.version,version),
      builtin:true, bytes: offer.bytes, publisher: '七巧', source: this.devDir ? '本地开发目录' : '内置剪辑', mcp: (await this.installedCommands(version))?.declared || [],
      availableMcp: (offer.mcp || []).map(({name,description,effect}) => ({name,description,effect})),
      description: '在多轨时间线上剪辑视频、制作字幕、混合配乐，导出成片。',
      features: ['多轨剪辑', '代理预览', '字幕与关键帧', '视频导出'] }];
  }
  async refresh() {
    try {
      const res = await fetch(releases + '/cut-channel/catalog.json', {signal: AbortSignal.timeout(12000), cache:'no-store'});
      if (!res.ok) throw Error('HTTP ' + res.status);
      const envelope = await res.json();
      await this.offer(envelope);
      await atomicWrite(path.join(this.root, 'catalog.json'), JSON.stringify(envelope));
    } catch (error) {
      throw Error('暂时无法检查剪辑更新，当前版本仍可使用。' + (error.message || ''));
    }
    return this.list();
  }
  withMcp(use) {
    return this.serial(async () => {
      const version = await this.active();
      return use({id:'cut',version,commands:await this.installedCommands(version)});
    });
  }
  serial(operation) {
    const next = this.queue.then(operation);
    this.queue = next.catch(() => {});
    return next;
  }
  change(id, action, project) {
    if (id !== 'cut' || !phases.includes(action)) throw Error('无效的剪辑组件操作');
    return this.serial(() => this.apply(action, project));
  }
  async apply(action, project) {
    const active = await this.active();
    if(action==='browse'){
      await require('./cut-window.cjs').workspaceDirectory(project);
      // Warm up the bundled cut archive in the background while the user picks/creates a timeline.
      this.directory(active, false).catch(()=>{});
      return true;
    }
    if(action==='list')return {timelines:await require('./cut-project.cjs').listTimelines(project.directory)};
    if(['create','select','duplicate','import'].includes(action)){
      const input=project.input || {};
      if(action==='create' && (typeof input.name!=='string' || !input.name.trim() || input.name.length>100 ||
          ![input.width,input.height].every(n=>Number.isInteger(n)&&n>=16&&n<=8192) || ![24,25,30,50,60].includes(input.fps)))throw Error('请检查时间线名称、尺寸和帧率');
      if(action==='duplicate'){
        if(input.name!==undefined && (typeof input.name!=='string' || !input.name.trim() || input.name.length>100))throw Error('请填写有效的新时间线名称');
        if((input.width!==undefined || input.height!==undefined) && ![input.width,input.height].every(n=>Number.isInteger(n)&&n>=16&&n<=8192))throw Error('重设画幅须同时传入有效的整数宽高');
        const timelines=await require('./cut-project.cjs').listTimelines(project.directory);
        if(!timelines.length || (input.timelineId && !timelines.some(row=>row.id===input.timelineId)))throw Error('当前项目中找不到待复制的源时间线');
      }
      if(action==='select' && !(await require('./cut-project.cjs').listTimelines(project.directory)).some(row=>row.id===input.timelineId))throw Error('当前项目中找不到该时间线');
      const reportProgress = payload => this.onPrepare?.(payload);
      await this.viewer.open(await this.directory(active),project,true,false,action==='select'?'/editor/'+input.timelineId:'/tangram-start',reportProgress);
      const fields=action==='create'?{name:input.name.trim(),width:input.width,height:input.height,fps:input.fps}:action==='duplicate'?{...(input.timelineId?{timelineId:input.timelineId}:{}),...(input.name?{name:input.name.trim()}:{}),...(input.width&&input.height?{width:input.width,height:input.height}:{})}:input;
      return this.viewer.manageTimeline(action==='select'?'open':action,fields,project.id,reportProgress);
    }
    if (action === 'append') {
      await project.files.resolve(project.assetId, true);
      if(project.input?.timelineId)await this.apply('select',project);
      else await this.viewer.open(await this.directory(active),project,true,true,undefined,payload => this.onPrepare?.(payload));
      return this.viewer.append(project.assetId,project.id);
    }
    if (action === 'open') {
      return this.viewer.open(await this.directory(active), project, true, true, undefined, payload => this.onPrepare?.(payload));
    }
    if (this.viewer.isOpen()) throw Error('请先保存并关闭剪辑窗口');
    const pointer = path.join(this.root, 'active.json');
    const versions = await safePath(this.root, 'versions');
    const envelope = await this.latestEnvelope(), offer = envelope.offer;
    if (!semver.gt(offer.version, active)) return;
    await fs.mkdir(versions, {recursive:true});
    const stage = await fs.mkdtemp(path.join(versions, '.install-'));
    const signal = AbortSignal.timeout(900000);
    try {
      const name = 'cut-' + offer.version + '.tar.gz';
      const local = path.join(this.channel, name);
      let archive = path.join(stage, name);
      try { await fs.copyFile(local, archive); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        archive = await verifiedDownload({...offer, url: releases + '/cut-v' + offer.version + '/' + name}, stage, signal);
      }
      const content = path.join(stage, 'content');
      await this.extract(archive,content,offer,signal);
      this.commands(offer);
      await fs.writeFile(path.join(content,'.installed-catalog.json'),JSON.stringify(envelope),{flag:'wx'});
      const target = await safePath(versions, offer.version);
      // A failed activation can leave an inactive directory at this version.
      await fs.rm(target, {recursive:true,force:true});
      await fs.rename(content, target);
      await atomicWrite(pointer, JSON.stringify({version:offer.version}));
      if (active) await fs.rm(await safePath(versions, active), {recursive:true,force:true});
    } finally { await fs.rm(stage, {recursive:true,force:true}); }
  }
}
module.exports = { CutStudio };
