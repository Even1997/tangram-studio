const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {ProjectStore} = require('../core/storage.cjs');
const {cutProjectFiles} = require('../core/cut-project.cjs');

test('剪辑只引用当前工程的媒体，成片重试与同名文件互不覆盖', async t => {
  const dir = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'cut-files-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const store = new ProjectStore(path.join(dir,'profile','workspace'),[dir]);
  await store.init();
  const record = await store.create('剪辑验收');
  const root = record.diskFolder;
  const bytes = Buffer.from('video-fixture');
  const resource = createHash('sha256').update(bytes).digest('hex') + '.mp4';
  await fs.writeFile(path.join(store.root,'resources',resource),bytes);
  record.document.assets.push({id:'clip',name:'画面.mp4',kind:'video',resource});
  await store.save(record.id,record.document,record.revision);
  await fs.writeFile(path.join(root,'旁白.wav'),'voice');
  const render = path.join(root,'剪辑','projects','abc','exports');
  await fs.mkdir(render,{recursive:true});
  await fs.writeFile(path.join(render,'输出.mp4'),bytes);
  const files = cutProjectFiles(store,record.id,root);
  const list = await files.list();
  assert.deepEqual(list.map(item=>item.id).sort(),['clip','disk:旁白.wav']);
  assert.equal(await files.resolve('disk:旁白.wav'),path.join(root,'旁白.wav'));
  assert.deepEqual(await fs.readFile(await files.resolve('clip',true)),bytes);
  for (const id of ['other','disk:../旁白.wav','disk:.tugou-project/owner','disk:剪辑/projects/abc/exports/输出.mp4']) {
    await assert.rejects(files.resolve(id));
  }
  await assert.rejects(files.resolve('disk:旁白.wav',true));
  await assert.rejects(files.publish('../outside','输出.mp4'));
  await assert.rejects(files.publish('abc','../输出.mp4'));
  await fs.mkdir(path.join(root,'成片'));
  await fs.writeFile(path.join(root,'成片','输出.mp4'),'user-original');
  const published = await Promise.all([files.publish('abc','输出.mp4'),cutProjectFiles(store,record.id,root).publish('abc','输出.mp4')]);
  assert.deepEqual(published,[{relative:'成片/输出 (2).mp4'},{relative:'成片/输出 (2).mp4'}]);
  assert.equal(await fs.readFile(path.join(root,'成片','输出.mp4'),'utf8'),'user-original');
  assert.deepEqual(await fs.readFile(path.join(root,published[0].relative)),bytes);
  assert.deepEqual(await cutProjectFiles(store,record.id,root).publish('abc','输出.mp4'),published[0]);
  await fs.writeFile(path.join(root,'成片','输出 (2).mp4'),'manual-change');
  assert.equal((await files.publish('abc','输出.mp4')).relative,'成片/输出 (3).mp4');
});
