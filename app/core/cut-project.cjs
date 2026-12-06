const fs = require('node:fs/promises');
const path = require('node:path');
const disk = require('./disk-directory.cjs');
const {createHash} = require('node:crypto');
const {resourcePattern, safePath, atomicWrite} = require('./storage.cjs');

const publishing = new Map();
const contentStamp = stat => disk.identity(stat) + ':' + stat.size + ':' + stat.mtimeNs;
const mediaKinds = new Set(['image','video','audio']);
const visibleMediaPath = relative => !relative.split('/').some(part => part.startsWith('.')) &&
  !['剪辑/projects','剪辑/media','剪辑/content'].some(internal=>disk.within(relative,internal));

async function listTimelines(directory) {
  const base = await safePath(directory,'剪辑');
  const marker = await disk.optional(await safePath(base,'.freecut-workspace.json'));
  if (!marker?.isFile()) return [];
  const projects = await safePath(base,'projects');
  const folders = await fs.readdir(projects,{withFileTypes:true}).catch(error=>{
    if(error.code==='ENOENT')return [];
    throw error;
  });
  let index = [];
  const indexFile = await safePath(base,'index.json');
  try { index = JSON.parse(await disk.readBounded(indexFile,8*1024*1024)).projects || []; }
  catch(error){if(error.code!=='ENOENT' && !(error instanceof SyntaxError))throw error;}
  const summary = new Map((Array.isArray(index)?index:[]).filter(row=>row?.id).map(row=>[row.id,row]));
  const timelines = [];
  for(const folder of folders){
    const id=folder.name;
    if(!folder.isDirectory() || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))continue;
    const pathFor=name=>safePath(projects,id,name);
    if(await disk.optional(await pathFor('.freecut-trashed.json')))continue;
    const file=await pathFor('project.json'),stat=await disk.optional(file);
    if(!stat?.isFile())continue;
    let info=summary.get(id);
    if(stat.size<=8n*1024n*1024n){
      try {info=JSON.parse(await disk.readBounded(file,8*1024*1024));}
      catch(error){if(!(error instanceof SyntaxError)&&error.code!=='ENOENT')throw error;}
    }
    if(info?.id===id)timelines.push({id,name:typeof info.name==='string'?info.name:id,updatedAt:info.updatedAt || Number(stat.mtimeMs),
      width:info.metadata?.width,height:info.metadata?.height,fps:info.metadata?.fps});
  }
  return timelines.sort((a,b)=>b.updatedAt-a.updatedAt);
}

function cutProjectFiles(projects, id, directory) {
  // Check the binding again on each request. The project can be moved while a window is open.
  async function root() {
    const current = await projects.folders.root(await projects.folders.state(id), id);
    if (path.relative(directory, current)) throw Error('项目目录已变更，请重新打开剪辑工作室');
    return current;
  }
  async function assets(withSources = false) {
    const {record} = await projects.readSnapshot(id);
    const scopes = withSources ? require('./materials.cjs').materialWorkspaces(record.document) : null;
    return record.document.assets.flatMap(asset => {
      const resource = asset.resource || (asset.dataUrl?.startsWith('/api/studio/resource/') && asset.dataUrl.slice('/api/studio/resource/'.length));
      return resourcePattern.test(resource) && mediaKinds.has(disk.typeOf(resource)) ?
        [{...asset,resource,source:scopes?.get(asset.id)?.includes('canvas') ? 'canvas' : 'folder'}] : [];
    });
  }
  async function catalog() {
    const [entries, resources, state] = await Promise.all([root().then(dir => disk.scan(dir,id,visibleMediaPath)),assets(true),projects.folders.state(id)]);
    const linked = new Map(Object.values(state.links || {}).filter(link => !link.absent).map(link => [link.relative,link]));
    const names = new Map();
    const resourceIds = new Set(resources.map(asset => asset.id));
    const independent = entries.filter(entry => {
      const link = linked.get(entry.relative);
      if (link && link.stamp === entry.stamp && resourceIds.has(link.entityId)) {
        names.set(link.entityId,entry.relative);
        return false;
      }
      return mediaKinds.has(entry.type);
    });
    return {folders:entries.filter(e=>e.type==='folder').map(e=>e.relative).sort(),items:[
      ...independent.map(e => ({id:e.id, name:e.name, kind:e.type, source:'folder', relative:e.relative, diskRelative:e.relative})),
      ...resources.map(a => ({id:a.id, name:a.name || a.resource, kind:disk.typeOf(a.resource),
        source:a.source, relative:names.get(a.id) || a.name || '', diskRelative:names.get(a.id)})),
    ]};
  }
  return {
    catalog,
    async list() { return (await catalog()).items; },
    async resolve(mediaId, videoOnly = false) {
      const dir = await root();
      let file;
      if (typeof mediaId !== 'string') throw Error('请选择当前项目的素材');
      if (mediaId.startsWith('disk:')) {
        const rel = disk.fromId(mediaId);
        if (!visibleMediaPath(rel)) throw Error('此文件不在项目素材目录');
        file = await disk.resolveFile(dir, rel);
      } else {
        const asset = (await assets()).find(a => a.id === mediaId);
        if (!asset) throw Error('项目中找不到该素材，请先保存画布');
        file = await safePath(projects.root, 'resources', asset.resource);
        const state = await projects.folders.state(id);
        const link = state.links?.[disk.typeOf(asset.resource)+':'+mediaId];
        if (link && !link.absent && visibleMediaPath(link.relative)) {
          const named = await disk.resolveFile(dir,link.relative);
          const stat = await disk.optional(named);
          if (stat?.isFile() && disk.stamp(stat) === link.stamp) file = named;
        }
      }
      const kind = disk.typeOf(file);
      if (!mediaKinds.has(kind) || (videoOnly && kind !== 'video') || !(await fs.stat(file)).isFile()) {
        throw Error('该文件无法作为剪辑素材');
      }
      return file;
    },
    async publish(timelineId, fileName) {
      if (typeof timelineId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(timelineId) ||
          !/\.(?:mp4|wav|mp3|aac)$/i.test(disk.validName(fileName,'win32'))) throw Error('请选择已完成的视频或音频导出');
      const dir = await root();
      const source = await safePath(dir, '剪辑','projects',timelineId,'exports',fileName);
      const stat = await fs.stat(source,{bigint:true});
      if (!stat.isFile() || !stat.size) throw Error('成片文件尚未生成');
      const key = createHash('sha256').update(JSON.stringify([timelineId,fileName,disk.stamp(stat)])).digest('hex');
      const receipt = await disk.privateFile(dir,'cut-exports',key+'.json');
      if (publishing.has(receipt)) return publishing.get(receipt);
      const job = (async () => {
        const prior = await fs.readFile(receipt,'utf8').then(JSON.parse).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (prior && disk.parentOf(prior.relative) === '成片') {
          const existing = await disk.optional(await disk.resolveFile(dir,prior.relative));
          if (existing?.isFile() && (prior.stamp ? disk.stamp(existing) === prior.stamp
              : disk.identity(existing) && contentStamp(existing) === prior.pending)) return {relative:prior.relative};
        }
        await fs.mkdir(await safePath(dir,'成片'), {recursive:true});
        for (;;) {
          const relative = await disk.available(dir,'成片',fileName);
          const target = await disk.resolveFile(dir,relative);
          try {
            const saved = await disk.publish(target, async temp => {
              await fs.copyFile(source,temp,fs.constants.COPYFILE_FICLONE);
              const pending = contentStamp(await fs.stat(temp,{bigint:true}));
              await atomicWrite(receipt,JSON.stringify({relative,pending}));
            });
            await atomicWrite(receipt,JSON.stringify({relative,stamp:disk.stamp(saved)}));
            return {relative};
          } catch (error) { if (error.code !== 'EEXIST') throw error; }
        }
      })();
      publishing.set(receipt,job);
      try { return await job; } finally { publishing.delete(receipt); }
    },
  };
}
module.exports = {cutProjectFiles,listTimelines};
