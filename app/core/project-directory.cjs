const pages = require('./pages.cjs');
const { contentText } = require('./presentation-content.cjs');

const { paragraphText, cellInput } = require('./office.cjs');

const categories = [
  ['canvas', '画布', 'canvas'], ['layers', '图层页', 'layers'], ['ppt', '演示文稿', 'ppt'],
  ['model3d', '3D 建模', 'layers'], ['word', 'Word 文档', 'word'], ['excel', 'Excel 工作簿', 'excel'],
  ['image', '图片', 'assets'], ['video', '视频', 'video'], ['audio', '音频', 'audio'],
  ['text', '文本', 'text'],
];
const types = { module: '提示词', recipe: '配方', asset: '素材', text: '文字', group: '分组', image: '图片', shape: '形状', artboard: '画板' };

function mediaUrl(asset, original = false) {
  const file = asset?.resource || asset?.dataUrl?.match(/^\/api\/studio\/resource\/(.+)$/)?.[1];
  if (file) return `tugou-media://${original ? 'original' : 'resource'}/${file}`;
  return asset?.dataUrl?.startsWith('data:') ? asset.dataUrl : undefined;
}

function directoryGroups(doc, failedPages = new Set()) {
  const groups = categories.map(([id, label, icon]) => ({ id, label, icon, items: [] }));
  if (!doc) return groups;
  const byType = new Map(groups.map(group => [group.id, group.items]));
  const assets = new Map((doc.assets || []).map(asset => [asset.id, asset]));
  const references = new Map();
  function item(type, object, extra = {}) {
    const row = { type, id: type + ':' + object.id, entityId: object.id, name: object.name || '未命名', createdAt: object.createdAt, updatedAt: object.updatedAt, bytes: Number.isFinite(object.bytes) ? object.bytes : undefined, ...extra };
    byType.get(type).push(row);
    return row;
  }
  function link(ids, target, label) {
    const key = target.id + (target.slideId || '');
    for (const id of ids.filter(Boolean)) {
      if (!references.has(id)) references.set(id, new Map());
      references.get(id).set(key, { id: key, label, target });
    }
  }
  function firstImage(ids) {
    const a = ids.map(id => assets.get(id)).find(a => a && (!a.kind || a.kind === 'image'));
    return mediaUrl(a);
  }
  for (const kind of pages.kinds) {
    for (const page of pages.group(doc, kind).items) {
      const row = item(kind, page, { preview: [] });
      if (page.ref) {
        row.meta = failedPages.has(row.id) ? '页面读取失败' : '正在读取页面…';
        continue;
      }
      const content = pages.content(doc, kind, page.id);
      const entries = kind === 'canvas' ? content?.tugouCanvas?.nodes : content?.layers;
      for (const entry of entries || []) {
        const d = entry.data || entry, binding = d.binding;
        const ids = [d.assetId, d.outputAssetId, ...(d.outputAssetIds || []), d.localEdit?.assetId, d.localEdit?.maskId, d.bitmap?.id, d.mask?.bitmap?.id];
        link(ids, { type: kind, id: row.id, entityId: page.id }, page.name);
        const label = d.name || binding?.snapshot?.name || d.snapshot?.name || assets.get(d.assetId)?.name || types[entry.type || entry.kind] || '节点';
        row.preview.push({ id: entry.id, label, text: d.text || d.prompt || binding?.overrideText || binding?.snapshot?.text || '', src: firstImage(ids) });
      }
      row.meta = row.preview.length + (kind === 'canvas' ? ' 个节点' : ' 个图层');
    }
  }
  for (const model of doc.models3d || []) {
    const design=model.data.design;
    item('model3d',model,{meta:design?design.size.join(' × ')+' mm':'3D 建模',preview:[]});
  }
  for (const word of doc.wordDocuments || []) {
    item('word', word, {meta:word.body.content.length+' 段', preview:[{id:word.id,label:word.name,text:word.body.content.slice(0,40).map(paragraphText).join('\n').slice(0,6000)}]});
  }
  for (const book of doc.workbooks || []) {
    item('excel', book, {meta:book.sheets.length+' 张工作表', preview:book.sheets.map(sheet => ({
      id:sheet.name, label:sheet.name, text:Object.keys(sheet.cells).slice(0,30).map(a => a+'  '+cellInput(sheet.cells[a])).join('\n').slice(0,6000),
    }))});
  }
  for (const deck of doc.presentations || []) {
    const row = item('ppt', deck, { meta: `${deck.slides.length} 页 · ${deck.ratio}`, preview: [] });
    for (const [index, slide] of deck.slides.entries()) {
      const ids = slide.elements.map(el => el.assetId);
      const label = '第 ' + (index + 1) + ' 页';
      link(ids, { type: 'ppt', id: row.id, entityId: deck.id, slideId: slide.id }, deck.name + ' · ' + label);
      const text = [contentText(slide), slide.notes && '讲稿\n' + slide.notes].filter(Boolean).join('\n\n');
      row.preview.push({ id: slide.id, label, text, src: firstImage(ids) });
    }
  }
  for (const recipe of doc.recipes || []) {
    link((recipe.references || []).map(ref => ref.assetId), { type: 'recipe', id: 'recipe:' + recipe.id, entityId: recipe.id }, recipe.name);
  }
  for (const a of assets.values()) {
    const kind = a.kind || 'image';
    if (!byType.has(kind)) continue;
    item(kind, a, {
      src: mediaUrl(a, kind !== 'image'), thumbnail: kind === 'image' ? mediaUrl(a) : undefined,
      text: a.text, meta: [a.width && a.height && `${a.width} × ${a.height}`, a.mimeType || a.mime].filter(Boolean).join(' · '),
      uses: Array.from(references.get(a.id)?.values() || []),
    });
  }
  return groups;
}
module.exports = { directoryGroups };
