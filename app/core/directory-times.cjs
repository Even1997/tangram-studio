const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const pages = require('./pages.cjs');

// Build from the saved page index; unopened page bodies stay on disk.
function sources(doc) {
  const result = new Map();
  if (!doc) return result;
  for (const [type,key] of [['prompt','modules'],['recipe','recipes'],['ppt','presentations'],['model3d','models3d'],['word','wordDocuments'],['excel','workbooks'],['asset','assets']]) {
    for (const obj of doc[key] || []) result.set((type==='asset' ? obj.kind || 'image' : type)+':'+obj.id, obj);
  }
  for (const kind of pages.kinds) for (const page of pages.group(doc,kind).items) {
    result.set(kind+':'+page.id, {name:page.name,content:page.ref?.hash || pages.content(doc,kind,page.id)});
  }
  return result;
}
const digest = value => typeof value==='string' ? value : createHash('sha256').update(JSON.stringify(value)).digest('hex');
function changed(id, a, b) {
  if ((id.startsWith('canvas:') || id.startsWith('layers:')) && typeof a.content!==typeof b.content) {
    return a.name!==b.name || digest(a.content)!==digest(b.content);
  }
  return !isDeepStrictEqual(a,b);
}
function trackTimes(doc, previous, now, importing) {
  const result = Object.create(null), prior = sources(previous?.document);
  for (const [id,obj] of sources(doc)) {
    const old = prior.get(id), saved = previous?.directoryTimes?.[id];
    // For existing projects without a history, leave unknown dates blank.
    const createdAt = saved?.createdAt || obj.createdAt || (!old && !importing ? now : undefined);
    const updatedAt = old && changed(id,old,obj) ? now : saved?.updatedAt || obj.updatedAt || createdAt;
    if (createdAt || updatedAt) result[id]={createdAt,updatedAt};
  }
  return result;
}
module.exports = { trackTimes };
