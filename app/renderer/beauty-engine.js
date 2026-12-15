// Non-destructive portrait beauty engine: cached Worker landmarking + 3-pass WebGL pipeline.
import {
  FACE_RINGS,
  hasActiveBeauty,
  needsFace,
  needsPose,
  effectiveBeauty,
  matchPersons,
  compileDisplacement,
} from '../core/beauty.cjs';

const analysisCache = new Map(); // key -> { faceDone, poseDone, faces, poses, bodyMask, maskSize, semanticMask, semanticSize }
const pendingJobs = new Map();
const inflightRenders = new Map();
const renderedCache = new Map(); // renderKey -> HTMLCanvasElement
const listeners = new Set();
let worker = null, fillWorker = null, fillQueue = Promise.resolve(), jobSeq = 0, glCtx = null, glWarned = false;

function compactSourceKey(raw) {
  if (!raw || raw.length <= 200) return raw || 'inline-bitmap';
  let h1 = 0x811c9dc5, h2 = 5381;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = (Math.imul(h2, 33) ^ c) >>> 0;
  }
  return `inline:${raw.length}:${h1.toString(16)}:${h2.toString(16)}`;
}

export function onBeautyAnalysis(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function detectedPersonCount(sourceKey) {
  if (!sourceKey) return 0;
  const hit = analysisCache.get(compactSourceKey(sourceKey));
  return hit ? matchPersons(hit.faces, hit.poses).length : 0;
}

function notifyListeners() {
  for (const fn of listeners) { try { fn(); } catch {} }
}

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./beauty-worker.js', document.baseURI));
  worker.onmessage = ({ data }) => {
    const job = pendingJobs.get(data.id);
    if (!job) return;
    pendingJobs.delete(data.id);
    data.error ? job.reject(new Error(data.error)) : job.resolve(data.analysis);
  };
  worker.onerror = event => {
    event.preventDefault();
    const err = new Error('人像美颜分析线程异常');
    for (const job of pendingJobs.values()) job.reject(err);
    pendingJobs.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function imageDimensions(img) {
  return {
    width: img.naturalWidth || img.videoWidth || img.width || 1,
    height: img.naturalHeight || img.videoHeight || img.height || 1,
  };
}

export async function analyzeImage(img, key, wantFace, wantPose) {
  const existing = analysisCache.get(key);
  if (existing && (!wantFace || existing.faceDone) && (!wantPose || existing.poseDone)) {
    return existing;
  }
  const inflightKey = `${key}|${wantFace ? 1 : 0}|${wantPose ? 1 : 0}`;
  if (pendingJobs.has(inflightKey)) return pendingJobs.get(inflightKey);

  const task = (async () => {
    const { width: srcW, height: srcH } = imageDimensions(img);
    const maxSide = 512;
    const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
    const w = Math.max(8, Math.round(srcW * scale));
    const h = Math.max(8, Math.round(srcH * scale));
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = w;
    sampleCanvas.height = h;
    const sctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(img, 0, 0, w, h);
    const pixels = sctx.getImageData(0, 0, w, h).data;
    sampleCanvas.width = sampleCanvas.height = 1;

    const id = ++jobSeq;
    const wkr = ensureWorker();
    const fresh = await new Promise((resolve, reject) => {
      pendingJobs.set(id, { resolve, reject });
      const copy = new Uint8ClampedArray(pixels).buffer;
      wkr.postMessage({
        id,
        width: w,
        height: h,
        buffer: copy,
        needFace: wantFace && !existing?.faceDone,
        needPose: wantPose && !existing?.poseDone,
      }, [copy]);
    });

    const latest = analysisCache.get(key) || existing;
    const merged = {
      faceDone: Boolean(latest?.faceDone || wantFace),
      poseDone: Boolean(latest?.poseDone || wantPose),
      faces: wantFace && !existing?.faceDone ? fresh.faces : (latest?.faces || []),
      poses: wantPose && !existing?.poseDone ? fresh.poses : (latest?.poses || []),
      bodyMask: wantPose && !existing?.poseDone ? fresh.bodyMask : (latest?.bodyMask || null),
      maskSize: wantPose && !existing?.poseDone ? fresh.maskSize : (latest?.maskSize || 0),
      semanticMask: fresh.semanticMask || latest?.semanticMask || null,
      semanticSize: fresh.semanticSize || latest?.semanticSize || 0,
    };
    if (analysisCache.size >= 24 && !analysisCache.has(key)) {
      analysisCache.delete(analysisCache.keys().next().value);
    }
    analysisCache.set(key, merged);
    notifyListeners();
    return merged;
  })().finally(() => pendingJobs.delete(inflightKey));

  pendingJobs.set(inflightKey, task);
  return task;
}

function hexToRgb01(hex) {
  const n = parseInt((hex || '#c95863').slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function drawRing(ctx, pts, size) {
  if (!pts?.length) return;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * size, y * size) : ctx.moveTo(x * size, y * size)));
  ctx.closePath();
}

function attenuatePersonBodyMask(gNeck, slot, S, eraseAlpha) {
  if (eraseAlpha <= 0.01) return;
  let x0 = 1, x1 = 0, y0 = 1, y1 = 0, count = 0;
  if (slot.pose?.landmarks) {
    for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
      const pt = slot.pose.landmarks[i];
      if (!pt || (pt[3] ?? 1) < 0.35) continue;
      if (pt[0] < x0) x0 = pt[0];
      if (pt[0] > x1) x1 = pt[0];
      if (pt[1] < y0) y0 = pt[1];
      if (pt[1] > y1) y1 = pt[1];
      count++;
    }
  }
  if (count < 2 && slot.face?.points) {
    for (const i of FACE_RINGS.oval) {
      const pt = slot.face.points[i];
      if (!pt) continue;
      if (pt[0] < x0) x0 = pt[0];
      if (pt[0] > x1) x1 = pt[0];
      if (pt[1] < y0) y0 = pt[1];
      if (pt[1] > y1) y1 = pt[1];
      count++;
    }
    if (count >= 2) y1 = Math.min(1, y1 + (y1 - y0) * 0.95);
  }
  if (count < 2) return;
  const padX = Math.max(0.05, (x1 - x0) * 0.42), padY = Math.max(0.05, (y1 - y0) * 0.15);
  gNeck.save();
  gNeck.globalCompositeOperation = 'destination-out';
  gNeck.filter = 'blur(8px)';
  gNeck.fillStyle = `rgba(255,255,255,${Math.min(1, eraseAlpha)})`;
  gNeck.fillRect((x0 - padX) * S, (y0 - padY) * S, (x1 - x0 + padX * 2) * S, (y1 - y0 + padY * 2) * S);
  gNeck.restore();
}

// Rasterize per-region soft semantic masks into three compact 256x256 RGBA8 textures.
function buildSemanticMasks(analysis, beauty, aspect) {
  const S = 256;
  const makeLayer = () => {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    return [c, c.getContext('2d', { willReadFrequently: true })];
  };
  const slots = matchPersons(analysis.faces, analysis.poses);
  const skinOut = new Uint8Array(S * S * 4);
  const makeupOut = new Uint8Array(S * S * 4);
  const eyeOut = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) skinOut[i * 4 + 3] = 128; // neutral 0.5 contour

  const [cFace, gFace] = makeLayer();
  const [cNeck, gNeck] = makeLayer();
  const [cBlem, gBlem] = makeLayer();
  const [cCont, gCont] = makeLayer();
  gCont.fillStyle = 'rgb(128,128,128)';
  gCont.fillRect(0, 0, S, S);
  const [cLip, gLip] = makeLayer();
  const [cTeeth, gTeeth] = makeLayer();
  const [cBlush, gBlush] = makeLayer();
  const [cBrow, gBrow] = makeLayer();
  const [cIris, gIris] = makeLayer();
  const [cCatch, gCatch] = makeLayer();

  // Body segmentation & optional 6-class semantic segmentation (1=hair, 2=bodySkin, 3=faceSkin).
  let gHairMask = null;
  if (analysis.semanticMask && analysis.semanticSize) {
    const sS = analysis.semanticSize;
    const tmpSkin = document.createElement('canvas');
    const tmpHair = document.createElement('canvas');
    tmpSkin.width = tmpSkin.height = tmpHair.width = tmpHair.height = sS;
    const sCtx = tmpSkin.getContext('2d'), hCtx = tmpHair.getContext('2d');
    const sImg = sCtx.createImageData(sS, sS), hImg = hCtx.createImageData(sS, sS);
    for (let i = 0; i < sS * sS; i++) {
      const cat = analysis.semanticMask[i];
      if (cat === 2) {
        sImg.data[i * 4] = sImg.data[i * 4 + 1] = sImg.data[i * 4 + 2] = 255;
        sImg.data[i * 4 + 3] = 225;
      }
      if (cat === 1) {
        hImg.data[i * 4] = hImg.data[i * 4 + 1] = hImg.data[i * 4 + 2] = 255;
        hImg.data[i * 4 + 3] = 255;
      }
    }
    sCtx.putImageData(sImg, 0, 0);
    hCtx.putImageData(hImg, 0, 0);
    gNeck.filter = 'blur(3px)';
    gNeck.drawImage(tmpSkin, 0, 0, S, S);
    gNeck.filter = 'none';
    const [cHair, gHair] = makeLayer();
    gHair.filter = 'blur(2px)';
    gHair.drawImage(tmpHair, 0, 0, S, S);
    gHair.filter = 'none';
    gHairMask = cHair;
    tmpSkin.width = tmpSkin.height = tmpHair.width = tmpHair.height = 1;
  } else if (analysis.bodyMask && analysis.maskSize) {
    const mS = analysis.maskSize;
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = mS;
    const tctx = tmp.getContext('2d');
    const img = tctx.createImageData(mS, mS);
    for (let i = 0; i < mS * mS; i++) {
      img.data[i * 4] = 255;
      img.data[i * 4 + 1] = 255;
      img.data[i * 4 + 2] = 255;
      img.data[i * 4 + 3] = Math.round(analysis.bodyMask[i] * 0.65);
    }
    tctx.putImageData(img, 0, 0);
    gNeck.filter = 'blur(4px)';
    gNeck.drawImage(tmp, 0, 0, S, S);
    gNeck.filter = 'none';
    tmp.width = tmp.height = 1;
  }

  slots.forEach((slot, idx) => {
    const cfg = effectiveBeauty(beauty, idx);
    const targetScale = Math.min(1, Math.max(0, (beauty.targets?.[idx]?.intensity ?? 100) / 100));
    if (!cfg) {
      attenuatePersonBodyMask(gNeck, slot, S, 1);
      return;
    }
    if (targetScale < 0.99) attenuatePersonBodyMask(gNeck, slot, S, 1 - targetScale);
    const face = slot.face;
    if (!face) return;
    const p = face.points;
    const faceConf = face.confidence ?? 1;
    const regionConf = Math.min(1, faceConf * targetScale);
    if (!p || regionConf < 0.05) return;
    const faceSpan = Math.hypot((p[10][0] - p[152][0]) * S, (p[10][1] - p[152][1]) * S);
    const soft = Math.max(1.5, faceSpan * 0.03);

    // 1. Face skin mask (forehead-extended oval minus eyes & outer lips).
    const [tmp, tctx] = makeLayer();
    tctx.filter = `blur(${soft.toFixed(1)}px)`;
    tctx.fillStyle = `rgba(255,255,255,${regionConf})`;
    drawRing(tctx, face.forehead?.length ? face.forehead : FACE_RINGS.oval.map(i => p[i]), S);
    tctx.fill();
    tctx.globalCompositeOperation = 'destination-out';
    tctx.filter = `blur(${Math.max(1, soft * 0.45).toFixed(1)}px)`;
    tctx.fillStyle = '#fff';
    for (const ring of [FACE_RINGS.leftEye, FACE_RINGS.rightEye, FACE_RINGS.outerLip]) {
      drawRing(tctx, ring.map(i => p[i]), S);
      tctx.fill();
    }
    if (gHairMask) {
      tctx.filter = 'none';
      tctx.drawImage(gHairMask, 0, 0);
    }
    gFace.drawImage(tmp, 0, 0);
    tmp.width = tmp.height = 1;

    // Neck bridge below chin so skin brightening fades smoothly into the neck.
    if (cfg.brighten > 0 || Math.abs(cfg.skinTone) > 0 || cfg.smooth > 0) {
      const chin = p[152], jawL = p[172], jawR = p[397];
      const nw = Math.hypot(jawR[0] - jawL[0], jawR[1] - jawL[1]);
      const grad = gNeck.createRadialGradient(
        chin[0] * S, (chin[1] + nw * 0.35) * S, nw * S * 0.1,
        chin[0] * S, (chin[1] + nw * 0.45) * S, nw * S * 0.85,
      );
      grad.addColorStop(0, `rgba(255,255,255,${0.72 * regionConf})`);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      gNeck.fillStyle = grad;
      gNeck.fillRect(0, 0, S, S);
    }

    // 2. Dark-circle crescents + nasolabial fold bands (cfg already includes global & target intensity).
    if (cfg.darkCircle > 0) {
      gBlem.save();
      gBlem.filter = `blur(${Math.max(1.5, faceSpan * 0.025).toFixed(1)}px)`;
      gBlem.strokeStyle = `rgba(255,255,255,${Math.min(1, (cfg.darkCircle / 100) * faceConf)})`;
      gBlem.lineWidth = Math.max(2, faceSpan * 0.042);
      gBlem.lineCap = 'round';
      for (const arc of [FACE_RINGS.leftUnderEye, FACE_RINGS.rightUnderEye]) {
        gBlem.beginPath();
        arc.forEach((ptIdx, k) => {
          const x = p[ptIdx][0] * S, y = p[ptIdx][1] * S + faceSpan * 0.022;
          k ? gBlem.lineTo(x, y) : gBlem.moveTo(x, y);
        });
        gBlem.stroke();
      }
      gBlem.restore();
    }
    if (cfg.nasolabial > 0) {
      gBlem.save();
      gBlem.filter = `blur(${Math.max(1.5, faceSpan * 0.022).toFixed(1)}px)`;
      gBlem.strokeStyle = `rgba(255,255,255,${Math.min(1, (cfg.nasolabial / 100) * faceConf)})`;
      gBlem.lineWidth = Math.max(2, faceSpan * 0.036);
      gBlem.lineCap = 'round';
      for (const fold of [[98, 206, 216], [327, 426, 436]]) {
        gBlem.beginPath();
        fold.forEach((ptIdx, k) => {
          const x = p[ptIdx][0] * S, y = p[ptIdx][1] * S;
          k ? gBlem.lineTo(x, y) : gBlem.moveTo(x, y);
        });
        gBlem.stroke();
      }
      gBlem.restore();
    }

    // 3. 3D facial contour (T-zone highlight > 128, nose-side & jawline shadow < 128).
    if (cfg.contour > 0) {
      const cAmt = Math.min(1.25, (cfg.contour / 100) * faceConf);
      gCont.save();
      gCont.filter = `blur(${Math.max(2.5, faceSpan * 0.045).toFixed(1)}px)`;
      gCont.strokeStyle = `rgba(255,255,255,${Math.min(1, 0.65 * cAmt)})`;
      gCont.lineWidth = Math.max(2, faceSpan * 0.035);
      gCont.lineCap = 'round';
      gCont.beginPath();
      [10, 151, 168, 6, 197, 4].forEach((ptIdx, k) => {
        const x = p[ptIdx][0] * S, y = p[ptIdx][1] * S;
        k ? gCont.lineTo(x, y) : gCont.moveTo(x, y);
      });
      gCont.stroke();

      gCont.strokeStyle = `rgba(0,0,0,${Math.min(1, 0.52 * cAmt)})`;
      gCont.lineWidth = Math.max(2, faceSpan * 0.032);
      for (const side of [[193, 122, 196, 3], [417, 351, 419, 248], [234, 132, 172], [454, 361, 397]]) {
        gCont.beginPath();
        side.forEach((ptIdx, k) => {
          const x = p[ptIdx][0] * S, y = p[ptIdx][1] * S;
          k ? gCont.lineTo(x, y) : gCont.moveTo(x, y);
        });
        gCont.stroke();
      }
      gCont.restore();
    }

    // 4. Lipstick & Teeth whitening.
    if (cfg.lipstick > 0) {
      const [lt, lctx] = makeLayer();
      lctx.filter = `blur(${Math.max(1, faceSpan * 0.012).toFixed(1)}px)`;
      lctx.fillStyle = `rgba(255,255,255,${Math.min(1, (cfg.lipstick / 100) * faceConf)})`;
      drawRing(lctx, FACE_RINGS.outerLip.map(i => p[i]), S);
      lctx.fill();
      if ((face.jawOpen || 0) > 0.03) {
        lctx.globalCompositeOperation = 'destination-out';
        lctx.fillStyle = '#fff';
        drawRing(lctx, FACE_RINGS.innerLip.map(i => p[i]), S);
        lctx.fill();
      }
      gLip.drawImage(lt, 0, 0);
      lt.width = lt.height = 1;
    }
    if (cfg.whitenTeeth > 0 && (face.jawOpen || 0) > 0.035) {
      const openWeight = Math.min(1, ((face.jawOpen || 0) - 0.035) / 0.12);
      gTeeth.save();
      gTeeth.filter = `blur(${Math.max(0.8, faceSpan * 0.01).toFixed(1)}px)`;
      gTeeth.fillStyle = `rgba(255,255,255,${Math.min(1, (cfg.whitenTeeth / 100) * openWeight * faceConf)})`;
      drawRing(gTeeth, FACE_RINGS.innerLip.map(i => p[i]), S);
      gTeeth.fill();
      gTeeth.restore();
    }

    // 5. Apple-cheek blush.
    if (cfg.blush > 0) {
      const bAmt = Math.min(1, (cfg.blush / 100) * faceConf);
      const r = faceSpan * 0.14;
      for (const ptIdx of [50, 280]) {
        const cx = p[ptIdx][0] * S, cy = p[ptIdx][1] * S;
        const grad = gBlush.createRadialGradient(cx, cy, r * 0.08, cx, cy, r);
        grad.addColorStop(0, `rgba(255,255,255,${0.75 * bAmt})`);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        gBlush.fillStyle = grad;
        gBlush.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
    }

    // 6. Eyebrows (used both to protect dark brow hairs during smoothing and for eyebrow enhancement).
    gBrow.save();
    gBrow.filter = `blur(${Math.max(1, faceSpan * 0.012).toFixed(1)}px)`;
    gBrow.fillStyle = `rgba(255,255,255,${regionConf})`;
    for (const ring of [FACE_RINGS.leftBrow, FACE_RINGS.rightBrow]) {
      drawRing(gBrow, ring.map(i => p[i]), S);
      gBrow.fill();
    }
    gBrow.restore();

    // 7. Iris eye brightening & catchlight.
    if (cfg.brightEye > 0) {
      const eAmt = Math.min(1, (cfg.brightEye / 100) * faceConf);
      for (const [cIdx, edgeIdx] of [[468, 469], [473, 474]]) {
        if (!p[cIdx] || !p[edgeIdx]) continue;
        const cx = p[cIdx][0] * S, cy = p[cIdx][1] * S;
        const ir = Math.max(2, Math.hypot((p[edgeIdx][0] - p[cIdx][0]) * S, (p[edgeIdx][1] - p[cIdx][1]) * S * aspect));
        const grad = gIris.createRadialGradient(cx, cy, ir * 0.1, cx, cy, ir * 1.15);
        grad.addColorStop(0, `rgba(255,255,255,${eAmt})`);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        gIris.fillStyle = grad;
        gIris.fillRect(cx - ir * 1.3, cy - ir * 1.3, ir * 2.6, ir * 2.6);

        const hx = cx - ir * 0.28, hy = cy - ir * 0.28, hr = Math.max(1.2, ir * 0.28);
        const cg = gCatch.createRadialGradient(hx, hy, 0, hx, hy, hr);
        cg.addColorStop(0, `rgba(255,255,255,${0.55 * eAmt})`);
        cg.addColorStop(1, 'rgba(255,255,255,0)');
        gCatch.fillStyle = cg;
        gCatch.fillRect(hx - hr * 1.5, hy - hr * 1.5, hr * 3, hr * 3);
      }
    }
  });

  const dFace = gFace.getImageData(0, 0, S, S).data;
  const dNeck = gNeck.getImageData(0, 0, S, S).data;
  const dBlem = gBlem.getImageData(0, 0, S, S).data;
  const dCont = gCont.getImageData(0, 0, S, S).data;
  const dLip = gLip.getImageData(0, 0, S, S).data;
  const dTeeth = gTeeth.getImageData(0, 0, S, S).data;
  const dBlush = gBlush.getImageData(0, 0, S, S).data;
  const dBrow = gBrow.getImageData(0, 0, S, S).data;
  const dIris = gIris.getImageData(0, 0, S, S).data;
  const dCatch = gCatch.getImageData(0, 0, S, S).data;

  for (let i = 0; i < S * S; i++) {
    const k = i * 4;
    skinOut[k] = dFace[k + 3];
    skinOut[k + 1] = dNeck[k + 3];
    skinOut[k + 2] = dBlem[k + 3];
    skinOut[k + 3] = dCont[k];

    makeupOut[k] = dLip[k + 3];
    makeupOut[k + 1] = dTeeth[k + 3];
    makeupOut[k + 2] = dBlush[k + 3];
    makeupOut[k + 3] = dBrow[k + 3];

    eyeOut[k] = dIris[k + 3];
    eyeOut[k + 1] = dCatch[k + 3];
    eyeOut[k + 2] = 0;
    eyeOut[k + 3] = 255;
  }

  for (const c of [cFace, cNeck, cBlem, cCont, cLip, cTeeth, cBlush, cBrow, cIris, cCatch, gHairMask]) {
    if (c) c.width = c.height = 1;
  }
  return { size: S, skinOut, makeupOut, eyeOut };
}

const VERT_FBO = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos;
  gl_Position = vec4(2.0 * aPos.x - 1.0, 2.0 * aPos.y - 1.0, 0.0, 1.0);
}`;

const VERT_SCREEN = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos;
  gl_Position = vec4(2.0 * aPos.x - 1.0, 1.0 - 2.0 * aPos.y, 0.0, 1.0);
}`;

const DISP_GLSL = `
uniform sampler2D uDisp;
uniform vec2 uDispSize;
uniform float uDispActive;

vec2 decodeCell(vec2 ij) {
  vec2 uv = (clamp(ij, vec2(0.0), uDispSize - 1.0) + 0.5) / uDispSize;
  vec4 c = texture2D(uDisp, uv);
  float qu = floor(c.r * 255.0 + 0.5) * 256.0 + floor(c.g * 255.0 + 0.5);
  float qv = floor(c.b * 255.0 + 0.5) * 256.0 + floor(c.a * 255.0 + 0.5);
  return vec2((qu - 32768.0) / 32767.0, (qv - 32768.0) / 32767.0) * 0.16;
}

vec2 warpedUv(vec2 uv) {
  if (uDispActive < 0.5) return uv;
  vec2 g = uv * (uDispSize - 1.0);
  vec2 i0 = floor(g);
  vec2 f = g - i0;
  vec2 d00 = decodeCell(i0);
  vec2 d10 = decodeCell(i0 + vec2(1.0, 0.0));
  vec2 d01 = decodeCell(i0 + vec2(0.0, 1.0));
  vec2 d11 = decodeCell(i0 + vec2(1.0, 1.0));
  vec2 disp = mix(mix(d00, d10, f.x), mix(d01, d11, f.x), f.y);
  return clamp(uv + disp, vec2(0.0005), vec2(0.9995));
}
`;

// Pass 1: Decode 16-bit RGBA8 UV displacement with manual bilinear interpolation (zero float-texture dependency).
const FRAG_WARP = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uImage;
${DISP_GLSL}
void main() {
  gl_FragColor = texture2D(uImage, warpedUv(vUv));
}`;

// Pass 2: Horizontal edge-preserving bilateral filter on warped image.
const FRAG_BLUR_H = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uWarped;
uniform sampler2D uSkinMask;
uniform vec2 uTexel;
uniform float uRadius;
${DISP_GLSL}
void main() {
  vec4 center = texture2D(uWarped, vUv);
  vec4 mask = texture2D(uSkinMask, warpedUv(vUv));
  if (center.a < 0.004 || max(mask.r, max(mask.g * 0.5, mask.b)) < 0.005 || uRadius <= 0.01) {
    gl_FragColor = center;
    return;
  }
  vec3 sum = center.rgb;
  float total = 1.0;
  for (int i = -5; i <= 5; i++) {
    if (i == 0) continue;
    float fi = float(i);
    vec2 off = vec2(fi * uTexel.x * uRadius, 0.0);
    vec4 s = texture2D(uWarped, clamp(vUv + off, vec2(0.0), vec2(1.0)));
    vec3 diff = s.rgb - center.rgb;
    float spatial = exp(-0.09 * fi * fi);
    float rangeW = exp(-dot(diff, diff) * 68.0);
    float w = spatial * rangeW * s.a;
    sum += s.rgb * w;
    total += w;
  }
  gl_FragColor = vec4(sum / total, center.a);
}`;

// Pass 3: Vertical bilateral filter + frequency-separated texture restore + blemish/tone/contour/makeup.
const FRAG_COMPOSITE = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uWarped;
uniform sampler2D uBlurH;
uniform sampler2D uSkinMask;
uniform sampler2D uMakeupMask;
uniform sampler2D uEyeMask;
uniform vec2 uTexel;
uniform float uRadius;
uniform vec4 uSkinA; // smooth, skinTexture, brighten, skinTone
uniform vec4 uSkinB; // rosy, blemish, eyebrow, whitenTeeth
uniform vec3 uLipColor;
uniform vec3 uBlushColor;
${DISP_GLSL}

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Soft skin-chromaticity probability so body/neck mask never tints clothes or hair.
float skinLikelihood(vec3 c) {
  float r = c.r, g = c.g, b = c.b;
  float cb = -0.1687 * r - 0.3313 * g + 0.5 * b + 0.5;
  float cr = 0.5 * r - 0.4187 * g - 0.0813 * b + 0.5;
  float dCb = (cb - 0.43) / 0.11;
  float dCr = (cr - 0.58) / 0.12;
  return clamp(exp(-0.5 * (dCb * dCb + dCr * dCr)), 0.0, 1.0);
}

void main() {
  vec4 orig = texture2D(uWarped, vUv);
  if (orig.a < 0.004) { gl_FragColor = orig; return; }

  vec2 maskUv = warpedUv(vUv);
  vec4 skinM = texture2D(uSkinMask, maskUv);
  vec4 makeM = texture2D(uMakeupMask, maskUv);
  vec4 eyeM = texture2D(uEyeMask, maskUv);

  // Vertical pass of separable bilateral filter -> low-frequency clean skin base.
  vec3 lowFreq = orig.rgb;
  if (uRadius > 0.01 && max(skinM.r, max(skinM.g * 0.5, skinM.b)) > 0.005) {
    vec3 centerH = texture2D(uBlurH, vUv).rgb;
    vec3 sum = centerH;
    float total = 1.0;
    for (int i = -5; i <= 5; i++) {
      if (i == 0) continue;
      float fi = float(i);
      vec2 off = vec2(0.0, fi * uTexel.y * uRadius);
      vec4 s = texture2D(uBlurH, clamp(vUv + off, vec2(0.0), vec2(1.0)));
      vec3 diff = s.rgb - orig.rgb;
      float w = exp(-0.09 * fi * fi) * exp(-dot(diff, diff) * 68.0) * s.a;
      sum += s.rgb * w;
      total += w;
    }
    lowFreq = sum / total;
  }

  // Micro-blur for fine pore texture extraction (frequency separation).
  vec3 fineBlur = (
    orig.rgb * 2.0 +
    texture2D(uWarped, clamp(vUv + vec2(uTexel.x, 0.0), vec2(0.0), vec2(1.0))).rgb +
    texture2D(uWarped, clamp(vUv - vec2(uTexel.x, 0.0), vec2(0.0), vec2(1.0))).rgb +
    texture2D(uWarped, clamp(vUv + vec2(0.0, uTexel.y), vec2(0.0), vec2(1.0))).rgb +
    texture2D(uWarped, clamp(vUv - vec2(0.0, uTexel.y), vec2(0.0), vec2(1.0))).rgb
  ) / 6.0;
  vec3 highFreq = clamp(orig.rgb - fineBlur, vec3(-0.045), vec3(0.045));

  // Protect dark eyebrow hairs from being blurred or whitened.
  float browRegion = makeM.a;
  float yOrig = luma(orig.rgb);
  float yLow = max(luma(lowFreq), 0.02);
  float darkHair = browRegion * (1.0 - smoothstep(0.55, 0.88, yOrig / yLow));
  float faceSkin = skinM.r * (1.0 - darkHair);
  float bodySkin = skinM.g * skinLikelihood(orig.rgb) * (1.0 - skinM.r);
  float unifiedSkin = clamp(faceSkin + bodySkin * 0.72, 0.0, 1.0);

  // 1. Frequency-separated skin smoothing with controllable pore texture retention.
  float smoothAmt = clamp(uSkinA.x, 0.0, 1.25) * 0.86;
  vec3 smoothed = lowFreq + highFreq * (0.25 + 0.75 * uSkinA.y);
  vec3 col = mix(orig.rgb, smoothed, clamp(faceSkin + bodySkin * 0.45, 0.0, 1.0) * clamp(smoothAmt, 0.0, 1.0));

  // 2. Targeted dark-circle & nasolabial fold softening (skinM.b already carries per-face linear strength).
  if (skinM.b > 0.005 && uSkinB.y > 0.0) {
    vec3 lifted = max(col, mix(col, lowFreq + vec3(0.035, 0.032, 0.026), 0.78));
    col = mix(col, lifted, skinM.b * (1.0 - darkHair));
  }

  // 3. Skin brightening (face + neck/arm unified), cool/warm tone & natural rosiness.
  if (uSkinA.z > 0.0 && unifiedSkin > 0.002) {
    col += col * (vec3(1.0) - col) * unifiedSkin * uSkinA.z * 0.48;
  }
  if (abs(uSkinA.w) > 0.002 && unifiedSkin > 0.002) {
    // uSkinA.w > 0: warm honey, < 0: cool porcelain.
    vec3 shift = vec3(0.035, 0.006, -0.038) * uSkinA.w;
    col = clamp(col + shift * unifiedSkin * (0.4 + 0.6 * luma(col)), 0.0, 1.0);
  }
  if (uSkinB.x > 0.0 && faceSkin > 0.002) {
    float lum = luma(col);
    vec3 rosyTarget = clamp(col + vec3(0.045, -0.008, 0.006), 0.0, 1.0);
    col = mix(col, rosyTarget, faceSkin * uSkinB.x * 0.55 * (1.0 - abs(lum - 0.6)));
  }

  // 4. 3D facial contour (encoded around 0.5 in skinM.a).
  float contourDelta = (skinM.a - 128.0 / 255.0) * 2.0;
  if (abs(contourDelta) > 0.01) {
    col = clamp(col + col * (vec3(1.0) - col) * contourDelta * 0.36, 0.0, 1.0);
  }

  // 5. Eyebrow enhancement (deepens existing brow hair fibers without painting flat blocks).
  if (uSkinB.z > 0.0 && browRegion > 0.01) {
    float fiber = clamp((0.68 - yOrig) * 2.2, 0.0, 1.0);
    col = mix(col, col * 0.72, browRegion * fiber * uSkinB.z * 0.65);
  }

  // 6. Blush (soft-light blend over apple cheeks).
  if (makeM.b > 0.004) {
    vec3 softLight = (1.0 - 2.0 * uBlushColor) * col * col + 2.0 * uBlushColor * col;
    col = mix(col, softLight, makeM.b * 0.52);
  }

  // 7. Lipstick (preserves natural lip texture & specular highlights).
  if (makeM.r > 0.004) {
    float lipLum = luma(col);
    float highlight = smoothstep(0.68, 0.92, lipLum);
    vec3 tinted = mix(uLipColor * (0.55 + 0.75 * lipLum), col, highlight * 0.55);
    col = mix(col, clamp(tinted, 0.0, 1.0), makeM.r * 0.62);
  }

  // 8. Teeth whitening (makeM.g already carries per-face linear strength).
  if (makeM.g > 0.004 && uSkinB.w > 0.0) {
    float redness = col.r - 0.5 * (col.g + col.b);
    float isTooth = (1.0 - smoothstep(0.08, 0.22, redness)) * smoothstep(0.22, 0.45, luma(col));
    float gray = luma(col);
    vec3 whitened = mix(col, vec3(gray), 0.52) + vec3(0.11);
    col = mix(col, clamp(whitened, 0.0, 1.0), makeM.g * isTooth * 0.75);
  }

  // 9. Iris brightening & subtle catchlight.
  if (eyeM.r > 0.004) {
    vec3 detail = orig.rgb - fineBlur;
    vec3 crisp = clamp((col - 0.35) * 1.14 + 0.37 + detail * 0.65, 0.0, 1.0);
    col = mix(col, crisp, eyeM.r * 0.65);
  }
  if (eyeM.g > 0.004) {
    col = clamp(col + vec3(eyeM.g * 0.18), 0.0, 1.0);
  }

  gl_FragColor = vec4(col, orig.a);
}`;

function createGlPipeline() {
  if (glCtx && !glCtx.gl.isContextLost()) return glCtx;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const gl = canvas.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    antialias: false,
  });
  if (!gl) throw new Error('当前设备不支持美颜 WebGL 渲染');
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error('美颜着色器编译失败：' + gl.getShaderInfoLog(s));
    }
    return s;
  };
  const link = (vs, fs) => {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('美颜程序链接失败：' + gl.getProgramInfoLog(p));
    }
    return p;
  };

  const progWarp = link(VERT_FBO, FRAG_WARP);
  const progBlurH = link(VERT_FBO, FRAG_BLUR_H);
  const progComp = link(VERT_SCREEN, FRAG_COMPOSITE);

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);

  const makeTex = filter => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    return t;
  };

  const makeFbo = tex => {
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return fbo;
  };

  const texImage = makeTex(gl.LINEAR);
  const texDisp = makeTex(gl.NEAREST);
  const texWarped = makeTex(gl.LINEAR);
  const texBlurH = makeTex(gl.LINEAR);
  const texSkin = makeTex(gl.LINEAR);
  const texMakeup = makeTex(gl.LINEAR);
  const texEye = makeTex(gl.LINEAR);
  const fboWarp = makeFbo(texWarped);
  const fboBlurH = makeFbo(texBlurH);
  const maxTexSize = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096);

  glCtx = {
    canvas, gl, quad, maxTexSize,
    progWarp, progBlurH, progComp,
    texImage, texDisp, texWarped, texBlurH, texSkin, texMakeup, texEye,
    fboWarp, fboBlurH,
    fboW: 0, fboH: 0,
  };
  return glCtx;
}

function bindQuad(gl, prog) {
  gl.useProgram(prog);
  const loc = gl.getAttribLocation(prog, 'aPos');
  gl.bindBuffer(gl.ARRAY_BUFFER, glCtx.quad);
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
}

function uploadRgbaTex(gl, unit, tex, w, h, data) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
}

function runContentFillJob(payload) {
  return new Promise((resolve, reject) => {
    const wkr = fillWorker ||= new Worker(new URL('./content-fill-worker.js', document.baseURI));
    const cleanup = () => { wkr.onmessage = null; wkr.onerror = null; };
    wkr.onmessage = ({ data }) => {
      if (data.progress !== undefined) return;
      cleanup();
      data.error ? reject(new Error(data.error)) : resolve(data.rgba);
    };
    wkr.onerror = e => {
      e.preventDefault();
      cleanup();
      fillWorker?.terminate();
      fillWorker = null;
      reject(new Error('背景修补线程异常'));
    };
    const rgbaCopy = new Uint8ClampedArray(payload.rgba);
    const maskCopy = new Uint8Array(payload.mask);
    wkr.postMessage(
      { rgba: rgbaCopy, mask: maskCopy, width: payload.width, height: payload.height },
      [rgbaCopy.buffer, maskCopy.buffer],
    );
  });
}

function runContentFillWorker(payload) {
  const next = fillQueue.then(() => runContentFillJob(payload), () => runContentFillJob(payload));
  fillQueue = next.catch(() => {});
  return next;
}

function sampleDispAt(disp, u, v) {
  const gx = Math.max(0, Math.min(disp.width - 1.001, u * (disp.width - 1)));
  const gy = Math.max(0, Math.min(disp.height - 1.001, v * (disp.height - 1)));
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const fx = gx - x0, fy = gy - y0;
  const read = (ix, iy) => {
    const off = (iy * disp.width + ix) * 4;
    const qu = (disp.data[off] << 8) | disp.data[off + 1];
    const qv = (disp.data[off + 2] << 8) | disp.data[off + 3];
    return [((qu - 32768) / 32767) * 0.16, ((qv - 32768) / 32767) * 0.16];
  };
  const d00 = read(x0, y0), d10 = read(x0 + 1, y0), d01 = read(x0, y0 + 1), d11 = read(x0 + 1, y0 + 1);
  return [
    (d00[0] * (1 - fx) + d10[0] * fx) * (1 - fy) + (d01[0] * (1 - fx) + d11[0] * fx) * fy,
    (d00[1] * (1 - fx) + d10[1] * fx) * (1 - fy) + (d01[1] * (1 - fx) + d11[1] * fx) * fy,
  ];
}

// Foreground-separated slimming: inpaint background bands newly exposed by inward body/face warping
// so straight background lines (doorframes, tiles) remain 100% undistorted on static photos.
async function compositeInpaintedBackground(origImg, warpedCanvas, analysis, disp, w, h) {
  const hasSeg = (analysis.semanticMask && analysis.semanticSize) || (analysis.bodyMask && analysis.maskSize);
  if (!hasSeg || !disp.active) return warpedCanvas;

  const M = 256;
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = maskCanvas.height = M;
  const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (analysis.semanticMask && analysis.semanticSize) {
    const sS = analysis.semanticSize;
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = sS;
    const tctx = tmp.getContext('2d');
    const img = tctx.createImageData(sS, sS);
    for (let i = 0; i < sS * sS; i++) {
      const fg = analysis.semanticMask[i] > 0 ? 255 : 0;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
      img.data[i * 4 + 3] = fg;
    }
    tctx.putImageData(img, 0, 0);
    mctx.filter = 'blur(2.5px)';
    mctx.drawImage(tmp, 0, 0, M, M);
    mctx.filter = 'none';
    tmp.width = tmp.height = 1;
  } else {
    const bS = analysis.maskSize;
    const tmp = document.createElement('canvas');
    tmp.width = tmp.height = bS;
    const tctx = tmp.getContext('2d');
    const img = tctx.createImageData(bS, bS);
    for (let i = 0; i < bS * bS; i++) {
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
      img.data[i * 4 + 3] = analysis.bodyMask[i];
    }
    tctx.putImageData(img, 0, 0);
    mctx.filter = 'blur(3px)';
    mctx.drawImage(tmp, 0, 0, M, M);
    for (const f of analysis.faces || []) {
      mctx.fillStyle = '#fff';
      drawRing(mctx, f.forehead?.length ? f.forehead : FACE_RINGS.oval.map(i => f.points[i]), M);
      mctx.fill();
    }
    mctx.filter = 'none';
    tmp.width = tmp.height = 1;
  }

  const workScale = Math.min(1, 960 / Math.max(w, h));
  const ww = Math.max(16, Math.round(w * workScale));
  const wh = Math.max(16, Math.round(h * workScale));

  const origMaskCanvas = document.createElement('canvas');
  origMaskCanvas.width = ww; origMaskCanvas.height = wh;
  const omCtx = origMaskCanvas.getContext('2d', { willReadFrequently: true });
  omCtx.drawImage(maskCanvas, 0, 0, ww, wh);
  const origMaskData = omCtx.getImageData(0, 0, ww, wh).data;
  maskCanvas.width = maskCanvas.height = 1;

  const warpedAlpha = new Uint8ClampedArray(ww * wh);
  const holeMask = new Uint8Array(ww * wh);
  let minX = ww, minY = wh, maxX = -1, maxY = -1, holeCount = 0;

  for (let y = 0; y < wh; y++) {
    const v = y / Math.max(1, wh - 1);
    for (let x = 0; x < ww; x++) {
      const u = x / Math.max(1, ww - 1);
      const [du, dv] = sampleDispAt(disp, u, v);
      const sx = Math.max(0, Math.min(ww - 1, Math.round((u + du) * (ww - 1))));
      const sy = Math.max(0, Math.min(wh - 1, Math.round((v + dv) * (wh - 1))));
      const oa = origMaskData[(y * ww + x) * 4 + 3];
      const wa = origMaskData[(sy * ww + sx) * 4 + 3];
      warpedAlpha[y * ww + x] = Math.round(Math.max(0, Math.min(1, (wa - 135) / 100)) * 255);
      if (oa >= 88 && wa < 215) {
        holeMask[y * ww + x] = 255;
        holeCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  origMaskCanvas.width = origMaskCanvas.height = 1;
  if (holeCount < 12) return warpedCanvas;

  const pad = 40;
  const bx = Math.max(0, minX - pad), by = Math.max(0, minY - pad);
  const bw = Math.min(ww, maxX + pad + 1) - bx, bh = Math.min(wh, maxY + pad + 1) - by;
  if (bw < 8 || bh < 8 || bw * bh > 2000000) return warpedCanvas;

  const workOrig = document.createElement('canvas');
  workOrig.width = ww; workOrig.height = wh;
  const woCtx = workOrig.getContext('2d', { willReadFrequently: true });
  woCtx.drawImage(origImg, 0, 0, ww, wh);
  const subImg = woCtx.getImageData(bx, by, bw, bh);
  const subMask = new Uint8Array(bw * bh);
  let maskedPixels = 0;
  for (let sy = 0; sy < bh; sy++) {
    for (let sx = 0; sx < bw; sx++) {
      const gi = (by + sy) * ww + (bx + sx);
      const oa = origMaskData[gi * 4 + 3];
      // Exclude original foreground interior near holes so donor texture comes strictly from clean background.
      if (holeMask[gi] || oa >= 110) {
        subMask[sy * bw + sx] = 255;
        maskedPixels++;
      }
    }
  }
  if (maskedPixels === 0 || maskedPixels >= bw * bh * 0.92) {
    workOrig.width = workOrig.height = 1;
    return warpedCanvas;
  }

  let filledRgba;
  try {
    filledRgba = await runContentFillWorker({ rgba: subImg.data, mask: subMask, width: bw, height: bh });
  } catch {
    workOrig.width = workOrig.height = 1;
    return warpedCanvas;
  }

  woCtx.putImageData(new ImageData(new Uint8ClampedArray(filledRgba), bw, bh), bx, by);

  // Composite clean unwarped+inpainted background beneath warped+beautified foreground.
  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = w; finalCanvas.height = h;
  const fctx = finalCanvas.getContext('2d');
  fctx.drawImage(origImg, 0, 0, w, h);
  // Patch only the inpainted sub-rectangle scaled back to full resolution.
  fctx.drawImage(
    workOrig,
    bx, by, bw, bh,
    (bx / ww) * w, (by / wh) * h, (bw / ww) * w, (bh / wh) * h,
  );
  workOrig.width = workOrig.height = 1;

  const fgMask = document.createElement('canvas');
  fgMask.width = ww; fgMask.height = wh;
  const fmCtx = fgMask.getContext('2d');
  const fgImg = fmCtx.createImageData(ww, wh);
  for (let i = 0; i < ww * wh; i++) {
    fgImg.data[i * 4] = fgImg.data[i * 4 + 1] = fgImg.data[i * 4 + 2] = 255;
    fgImg.data[i * 4 + 3] = warpedAlpha[i];
  }
  fmCtx.putImageData(fgImg, 0, 0);

  const fgLayer = document.createElement('canvas');
  fgLayer.width = w; fgLayer.height = h;
  const flCtx = fgLayer.getContext('2d');
  flCtx.drawImage(warpedCanvas, 0, 0, w, h);
  flCtx.globalCompositeOperation = 'destination-in';
  flCtx.filter = 'blur(1.5px)';
  flCtx.drawImage(fgMask, 0, 0, w, h);
  flCtx.filter = 'none';

  fctx.drawImage(fgLayer, 0, 0);
  fgMask.width = fgMask.height = 1;
  fgLayer.width = fgLayer.height = 1;
  warpedCanvas.width = warpedCanvas.height = 1;
  return finalCanvas;
}

export async function applyLayerBeauty(img, beauty, sourceKey, options = {}) {
  if (!img || !hasActiveBeauty(beauty)) return img;
  const { width: srcW, height: srcH } = imageDimensions(img);
  if (srcW < 4 || srcH < 4) return img;
  const interactive = Boolean(options.interactive);
  const wantInpaint = Boolean(beauty.inpaintBackground) && !interactive;
  const key = compactSourceKey(sourceKey || img.src);
  const renderKey = `${key}::${wantInpaint ? 'inpaint' : 'fast'}::${JSON.stringify(beauty)}`;
  if (renderedCache.has(renderKey)) return renderedCache.get(renderKey);
  if (inflightRenders.has(renderKey)) return inflightRenders.get(renderKey);

  const job = (async () => {
    const wantFace = needsFace(beauty);
    const wantPose = needsPose(beauty);
    const analysis = await analyzeImage(img, key, wantFace, wantPose);
    if (!analysis.faces.length && !analysis.poses.length) return img;

    let pipe;
    try {
      pipe = createGlPipeline();
    } catch (err) {
      if (!glWarned) { glWarned = true; console.warn(err); }
      return img;
    }
    const { gl } = pipe;
    const scale = Math.min(1, pipe.maxTexSize / Math.max(srcW, srcH));
    const w = Math.max(2, Math.round(srcW * scale));
    const h = Math.max(2, Math.round(srcH * scale));

    if (pipe.fboW !== w || pipe.fboH !== h) {
      for (const tex of [pipe.texWarped, pipe.texBlurH]) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      pipe.canvas.width = w;
      pipe.canvas.height = h;
      pipe.fboW = w;
      pipe.fboH = h;
    }

    const disp = compileDisplacement(analysis, beauty, w, h, 128, 128);
    const masks = buildSemanticMasks(analysis, beauty, h / w);
    const primary = effectiveBeauty({ ...beauty, targets: undefined }, 0) || {
      smooth: 0, skinTexture: 0.65, brighten: 0, skinTone: 0, rosy: 0,
      darkCircle: 0, nasolabial: 0, eyebrow: 0, whitenTeeth: 0,
      lipstickColor: '#c95863', blushColor: '#e07a7a',
    };

    // Upload source image (scale cleanly if exceeding maxTexSize) and shared semantic/displacement textures.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, pipe.texImage);
    if (scale < 1) {
      const tmp = document.createElement('canvas');
      tmp.width = w; tmp.height = h;
      tmp.getContext('2d').drawImage(img, 0, 0, w, h);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tmp);
      tmp.width = tmp.height = 1;
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    }
    uploadRgbaTex(gl, 2, pipe.texSkin, masks.size, masks.size, masks.skinOut);
    uploadRgbaTex(gl, 3, pipe.texMakeup, masks.size, masks.size, masks.makeupOut);
    uploadRgbaTex(gl, 4, pipe.texEye, masks.size, masks.size, masks.eyeOut);
    uploadRgbaTex(gl, 5, pipe.texDisp, disp.width, disp.height, disp.data);

    gl.disable(gl.BLEND);
    gl.viewport(0, 0, w, h);
    const bindDispUniforms = prog => {
      gl.uniform1i(gl.getUniformLocation(prog, 'uDisp'), 5);
      gl.uniform2f(gl.getUniformLocation(prog, 'uDispSize'), disp.width, disp.height);
      gl.uniform1f(gl.getUniformLocation(prog, 'uDispActive'), disp.active ? 1.0 : 0.0);
    };

    // Pass 1 -> fboWarp
    gl.bindFramebuffer(gl.FRAMEBUFFER, pipe.fboWarp);
    bindQuad(gl, pipe.progWarp);
    gl.uniform1i(gl.getUniformLocation(pipe.progWarp, 'uImage'), 0);
    bindDispUniforms(pipe.progWarp);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Compute adaptive bilateral step radius relative to image resolution.
    const smoothRatio = Math.max(0, primary.smooth) / 100;
    const blemishRatio = Math.max(primary.darkCircle || 0, primary.nasolabial || 0) / 100;
    const radius = (smoothRatio > 0 || blemishRatio > 0) ? Math.max(0.8, Math.min(w, h) / 420) : 0;

    // Pass 2 -> fboBlurH
    gl.bindFramebuffer(gl.FRAMEBUFFER, pipe.fboBlurH);
    bindQuad(gl, pipe.progBlurH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, pipe.texWarped);
    gl.uniform1i(gl.getUniformLocation(pipe.progBlurH, 'uWarped'), 0);
    gl.uniform1i(gl.getUniformLocation(pipe.progBlurH, 'uSkinMask'), 2);
    gl.uniform2f(gl.getUniformLocation(pipe.progBlurH, 'uTexel'), 1 / w, 1 / h);
    gl.uniform1f(gl.getUniformLocation(pipe.progBlurH, 'uRadius'), radius);
    bindDispUniforms(pipe.progBlurH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 3 -> Screen canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    bindQuad(gl, pipe.progComp);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, pipe.texWarped);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pipe.texBlurH);
    gl.uniform1i(gl.getUniformLocation(pipe.progComp, 'uWarped'), 0);
    gl.uniform1i(gl.getUniformLocation(pipe.progComp, 'uBlurH'), 1);
    gl.uniform1i(gl.getUniformLocation(pipe.progComp, 'uSkinMask'), 2);
    gl.uniform1i(gl.getUniformLocation(pipe.progComp, 'uMakeupMask'), 3);
    gl.uniform1i(gl.getUniformLocation(pipe.progComp, 'uEyeMask'), 4);
    gl.uniform2f(gl.getUniformLocation(pipe.progComp, 'uTexel'), 1 / w, 1 / h);
    gl.uniform1f(gl.getUniformLocation(pipe.progComp, 'uRadius'), radius);
    bindDispUniforms(pipe.progComp);
    gl.uniform4f(
      gl.getUniformLocation(pipe.progComp, 'uSkinA'),
      smoothRatio,
      primary.skinTexture ?? 0.65,
      Math.max(0, primary.brighten) / 100,
      (primary.skinTone || 0) / 100,
    );
    gl.uniform4f(
      gl.getUniformLocation(pipe.progComp, 'uSkinB'),
      Math.max(0, primary.rosy) / 100,
      blemishRatio,
      Math.max(0, primary.eyebrow) / 100,
      Math.max(0, primary.whitenTeeth) / 100,
    );
    gl.uniform3fv(gl.getUniformLocation(pipe.progComp, 'uLipColor'), hexToRgb01(primary.lipstickColor));
    gl.uniform3fv(gl.getUniformLocation(pipe.progComp, 'uBlushColor'), hexToRgb01(primary.blushColor));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    let out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    out.getContext('2d').drawImage(pipe.canvas, 0, 0);

    if (wantInpaint && disp.active) {
      out = await compositeInpaintedBackground(img, out, analysis, disp, w, h);
    }

    if (renderedCache.size >= 8 && !renderedCache.has(renderKey)) {
      const oldest = renderedCache.keys().next().value;
      const oldCanvas = renderedCache.get(oldest);
      if (oldCanvas) oldCanvas.width = oldCanvas.height = 1;
      renderedCache.delete(oldest);
    }
    renderedCache.set(renderKey, out);
    return out;
  })().finally(() => inflightRenders.delete(renderKey));

  inflightRenders.set(renderKey, job);
  return job;
}
