const test = require('node:test');
const assert = require('node:assert/strict');
const beauty = require('../core/beauty.cjs');
const boards = require('../core/artboards.cjs');
const layers = require('../core/layers.cjs');
const { batch, validate } = require('./ppt-command-fixture.cjs');

test('beauty presets, intensity scaling, slimBody linkage and multi-person targets validate cleanly', () => {
  const def = beauty.defaults();
  assert.equal(beauty.hasActiveBeauty(def), false);

  const radiant = beauty.applyPreset('radiant');
  assert.equal(radiant.preset, 'radiant');
  assert.equal(beauty.hasActiveBeauty(radiant), true);
  assert.equal(beauty.needsFace(radiant), true);
  assert.equal(beauty.needsPose(radiant), true);

  const sculpt = beauty.normalizeBeauty({
    preset: 'sculpt',
    applyPreset: true,
    targets: [{ enabled: false, intensity: 100 }, { enabled: true, intensity: 120 }],
  });
  assert.equal(beauty.effectiveBeauty(sculpt, 0), null);
  const p1 = beauty.effectiveBeauty(sculpt, 1);
  assert.ok(p1.slimWaist > sculpt.slimWaist);
  assert.ok(p1.slimThigh > 0);
  assert.ok(p1.longLegs > sculpt.longLegs);

  const none = beauty.applyPreset('none', radiant);
  assert.equal(none.enabled, false);
  assert.equal(beauty.hasActiveBeauty(none), false);

  // Spatial pairing keeps left face+pose at slot 0 and right pose-only person at slot 1.
  const leftPose = { landmarks: Array.from({ length: 33 }, () => [0.28, 0.5, 0, 0.95]) };
  leftPose.landmarks[0] = [0.28, 0.28, 0, 0.95];
  leftPose.landmarks[11] = [0.34, 0.45, 0, 0.95];
  leftPose.landmarks[12] = [0.22, 0.45, 0, 0.95];
  const rightPose = { landmarks: Array.from({ length: 33 }, () => [0.74, 0.52, 0, 0.95]) };
  rightPose.landmarks[0] = [0.74, 0.30, 0, 0.95];
  rightPose.landmarks[11] = [0.80, 0.46, 0, 0.95];
  rightPose.landmarks[12] = [0.68, 0.46, 0, 0.95];
  const slots = beauty.matchPersons([{ center: [0.28, 0.29], points: [] }], [rightPose, leftPose]);
  assert.equal(slots.length, 2);
  assert.ok(slots[0].face && slots[0].pose === leftPose);
  assert.ok(!slots[1].face && slots[1].pose === rightPose);

  assert.throws(() => beauty.validateBeauty({ ...def, smooth: 120 }), /超出范围/);
  assert.throws(() => beauty.validateBeauty({ ...def, lipstickColor: 'red' }), /颜色/);
});

test('One-Euro landmark smoother dampens jitter and resets across scene cuts', () => {
  const smoother = new beauty.LandmarkSmoother();
  const a = smoother.smoothPoints('face0', [[0.500, 0.500, 0]], 0.00);
  const b = smoother.smoothPoints('face0', [[0.502, 0.498, 0]], 0.033);
  assert.deepEqual(a[0].slice(0, 2), [0.5, 0.5]);
  assert.ok(b[0][0] > 0.5 && b[0][0] < 0.502);
  // Abrupt cut (> 8.5% jump) resets instead of lagging across frames.
  const cut = smoother.smoothPoints('face0', [[0.80, 0.20, 0]], 0.066);
  assert.deepEqual(cut[0].slice(0, 2), [0.80, 0.20]);
});

test('16-bit RGBA8 displacement compiler preserves exact zero neutral and warps face/body contours', () => {
  const neutral = beauty.compileDisplacement(null, beauty.defaults(), 800, 1000, 64, 64);
  assert.equal(neutral.active, false);
  assert.equal(neutral.data[0], 128);
  assert.equal(neutral.data[1], 0);

  // Synthetic 478-point face & 33-point pose fixture.
  const points = Array.from({ length: 478 }, () => [0.5, 0.35, 0]);
  points[10] = [0.5, 0.20, 0];
  points[152] = [0.5, 0.46, 0];
  points[234] = [0.38, 0.32, 0];
  points[454] = [0.62, 0.32, 0];
  points[132] = [0.39, 0.38, 0];
  points[361] = [0.61, 0.38, 0];
  points[58] = [0.40, 0.41, 0];
  points[288] = [0.60, 0.41, 0];
  points[172] = [0.42, 0.43, 0];
  points[397] = [0.58, 0.43, 0];
  points[468] = [0.44, 0.30, 0];
  points[473] = [0.56, 0.30, 0];
  points[129] = [0.47, 0.36, 0];
  points[358] = [0.53, 0.36, 0];
  points[61] = [0.46, 0.41, 0];
  points[291] = [0.54, 0.41, 0];

  const posePts = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.95]);
  posePts[11] = [0.60, 0.48, 0, 0.95];
  posePts[12] = [0.40, 0.48, 0, 0.95];
  posePts[23] = [0.57, 0.68, 0, 0.95];
  posePts[24] = [0.43, 0.68, 0, 0.95];
  posePts[25] = [0.57, 0.82, 0, 0.95];
  posePts[26] = [0.43, 0.82, 0, 0.95];
  posePts[27] = [0.57, 0.94, 0, 0.95];
  posePts[28] = [0.43, 0.94, 0, 0.95];

  const cfg = beauty.normalizeBeauty({ slimFace: 80, enlargeEye: 60, slimWaist: 70, longLegs: 60 });
  const field = beauty.compileDisplacement(
    { faces: [{ points, center: [0.5, 0.33], confidence: 1 }], poses: [{ landmarks: posePts, waistHandles: [], limbWidths: {} }] },
    cfg,
    800,
    1000,
    64,
    64,
  );
  assert.equal(field.active, true);
  // Left jaw at u ~ 0.40, v ~ 0.41 should sample outward (negative du -> qu < 32768).
  const gx = Math.round(0.40 * 63), gy = Math.round(0.41 * 63);
  const off = (gy * 64 + gx) * 4;
  const qu = (field.data[off] << 8) | field.data[off + 1];
  assert.ok(qu < 32768, `Expected left jaw sample to shift outward (<32768), got ${qu}`);
});

test('MCP layer.beauty and layer.update validate, apply presets, merge fields and reset cleanly', () => {
  const created = boards.create({ width: 800, height: 1000, layers: [] }, { width: 800, height: 1000, name: '人像画板' });
  const imgLayer = layers.createLayer('image', { id: 'photo1', parentId: created.id, assetId: 'a1', width: 600, height: 800 });
  const txtLayer = layers.createLayer('text', { id: 'title1', parentId: created.id, text: '标题', width: 200, height: 60 });
  const doc = {
    id: 'p1', name: '美颜测试', width: 800, height: 1000, background: '#ffffff',
    modules: [], recipes: [], jobs: [],
    assets: [{ id: 'a1', kind: 'image', width: 600, height: 800 }],
    layers: [...created.document.layers, imgLayer, txtLayer],
  };

  validate('layer.beauty', { id: 'photo1', preset: 'radiant', longLegs: 30, slimWaist: 25, inpaintBackground: true });
  assert.throws(() => batch(doc, [{ name: 'badTarget', command: 'layer.beauty', args: { id: 'title1', smooth: 40 } }]), e => e.code === 'INVALID_TARGET');

  const applied = batch(doc, [
    { name: 'preset', command: 'layer.beauty', args: { id: 'photo1', preset: 'radiant', longLegs: 30, inpaintBackground: true } },
    { name: 'tweak', command: 'layer.beauty', args: { id: 'photo1', whitenTeeth: 45, lipstick: 35, lipstickColor: '#d14b5a' } },
  ]);
  const updatedPhoto = applied.document.layers.find(l => l.id === 'photo1');
  assert.equal(updatedPhoto.beauty.enabled, true);
  assert.equal(updatedPhoto.beauty.smooth, 50);
  assert.equal(updatedPhoto.beauty.longLegs, 30);
  assert.equal(updatedPhoto.beauty.inpaintBackground, true);
  assert.equal(updatedPhoto.beauty.whitenTeeth, 45);
  assert.equal(updatedPhoto.beauty.lipstickColor, '#d14b5a');

  const previewNone = batch(applied.document, [{ name: 'none', command: 'layer.beauty', args: { id: 'photo1', preset: 'none' } }]);
  assert.equal(previewNone.document.layers.find(l => l.id === 'photo1').beauty.enabled, false);

  const cleared = batch(previewNone.document, [{ name: 'clear', command: 'layer.beauty', args: { id: 'photo1', reset: true } }]);
  assert.equal(cleared.document.layers.find(l => l.id === 'photo1').beauty, undefined);
});
