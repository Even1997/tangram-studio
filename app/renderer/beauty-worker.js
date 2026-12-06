// Classic Web Worker running offline MediaPipe FaceLandmarker (478+iris+blendshapes) and PoseLandmarker.
import { FACE_RINGS } from '../core/beauty.cjs';

let runtimeLoaded = false;
function ensureVisionRuntime() {
  if (runtimeLoaded) return self.exports;
  self.exports = {};
  self.importScripts('tugou-media://beauty/runtime/vision.js');
  runtimeLoaded = true;
  return self.exports;
}

let filesetPromise, facePromise, posePromise, multiclassPromise, multiclassChecked = false;
function getFileset() {
  const { FilesetResolver } = ensureVisionRuntime();
  filesetPromise ??= FilesetResolver.forVisionTasks('tugou-media://beauty/runtime').catch(e => {
    filesetPromise = null;
    throw e;
  });
  return filesetPromise;
}

function getFaceModel() {
  const { FaceLandmarker } = ensureVisionRuntime();
  facePromise ??= getFileset().then(files => FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: 'tugou-media://beauty/face_landmarker.task', delegate: 'CPU' },
    runningMode: 'IMAGE',
    numFaces: 4,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  })).catch(e => { facePromise = null; throw e; });
  return facePromise;
}

function getPoseModel() {
  const { PoseLandmarker } = ensureVisionRuntime();
  posePromise ??= getFileset().then(async files => {
    let asset = 'tugou-media://beauty/pose_landmarker_lite.task';
    try {
      const probe = await fetch('tugou-media://beauty/pose_landmarker_full.task', { method: 'HEAD' });
      if (probe.ok) asset = 'tugou-media://beauty/pose_landmarker_full.task';
    } catch {}
    return PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: asset, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numPoses: 4,
      outputSegmentationMasks: true,
    });
  }).catch(e => { posePromise = null; throw e; });
  return posePromise;
}

// Optional 6-class semantic segmenter (0=bg, 1=hair, 2=bodySkin, 3=faceSkin, 4=clothes, 5=others).
function getMulticlassModel() {
  if (multiclassChecked && !multiclassPromise) return Promise.resolve(null);
  const { ImageSegmenter } = ensureVisionRuntime();
  if (!ImageSegmenter) { multiclassChecked = true; return Promise.resolve(null); }
  multiclassPromise ??= getFileset().then(async files => {
    multiclassChecked = true;
    const res = await fetch('tugou-media://beauty/selfie_multiclass_256x256.tflite', { method: 'HEAD' }).catch(() => null);
    if (!res?.ok) { multiclassPromise = null; return null; }
    return ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: 'tugou-media://beauty/selfie_multiclass_256x256.tflite', delegate: 'CPU' },
      runningMode: 'IMAGE',
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });
  }).catch(() => { multiclassPromise = null; return null; });
  return multiclassPromise;
}

const canvas = new OffscreenCanvas(1, 1);
const ctx = canvas.getContext('2d', { willReadFrequently: true });

// Adaptive forehead hairline tracing guided by local skin tone so lighting/smoothing follow fringes cleanly.
function traceForeheadOutline(oval, pixels, width, height) {
  const [top, chin] = [oval[0], oval[18]];
  const up = [top[0] - chin[0], top[1] - chin[1]];
  const facePixels = Math.hypot(up[0] * width, up[1] * height);
  const sample = (x, y) => {
    const ix = Math.floor(x * width), iy = Math.floor(y * height);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return null;
    const off = (iy * width + ix) * 4;
    return pixels.subarray(off, off + 4);
  };
  const luma = p => (p[0] + 2 * p[1] + p[2]) * 0.25;
  const out = [];
  for (let i = 0; i < oval.length; i++) {
    const a = oval[i], b = oval[(i + 1) % oval.length];
    if (i >= 6 && i < oval.length - 6) { out.push(a); continue; }
    for (let j = 0; j < 3; j++) {
      const t = j / 3, k = i + t;
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
      const weight = Math.max(0, 1 - (Math.min(k, oval.length - k) / 6) ** 2);
      const reach = 0.14 * weight;
      const ref = sample(x - up[0] * 0.055 + (top[0] - x) * 0.06, y - up[1] * 0.055 + (top[1] - y) * 0.06);
      let end = 0;
      if (ref && ref[3] > 200) {
        const base = luma(ref), steps = Math.max(2, Math.ceil(reach * facePixels));
        for (let s = 0; s <= steps; s++) {
          const d = (s / steps) * reach, p = sample(x + up[0] * d, y + up[1] * d);
          if (!p) { end = reach; break; }
          const v = luma(p);
          if (p[3] < 128 || v < base * 0.66 || v > base * 1.48 + 12 || Math.abs((p[0] - p[2]) - (ref[0] - ref[2])) > 36) break;
          end = d;
        }
      }
      out.push([x + up[0] * end, y + up[1] * end]);
    }
  }
  return out;
}

// Measure background straight-line gradient outside silhouette to suppress doorframe bending.
function measureEdgeClearance(pixels, width, height, cx, cy, sx, sy, span) {
  let strong = 0, count = 0;
  for (let s = 1; s <= 6; s++) {
    const d = span * (0.12 + s * 0.08);
    const ix = Math.round((cx + sx * d) * width), iy = Math.round((cy + sy * d) * height);
    if (ix < 2 || ix >= width - 2 || iy < 2 || iy >= height - 2) continue;
    let verticalCoh = 0;
    for (let dy = -2; dy <= 2; dy++) {
      const oL = ((iy + dy) * width + (ix - 1)) * 4, oR = ((iy + dy) * width + (ix + 1)) * 4;
      const gx = Math.abs(pixels[oR] - pixels[oL]) + Math.abs(pixels[oR + 1] - pixels[oL + 1]) + Math.abs(pixels[oR + 2] - pixels[oL + 2]);
      if (gx > 78) verticalCoh++;
    }
    count++;
    if (verticalCoh >= 4) strong++;
  }
  return count && strong >= 2 ? 0.65 : 1.0;
}

function analyzePoseEntry(pts, mask, pixels, width, height) {
  const aspect = height / width;
  const vis = i => (pts[i]?.visibility ?? 0) >= 0.58;
  const serialized = pts.map(p => [p.x, p.y, p.z || 0, p.visibility ?? 1]);
  const entry = { landmarks: serialized, waistHandles: [], limbWidths: {}, edgeClearance: 1 };
  if (!mask || ![11, 12, 23, 24].every(vis)) return entry;

  const mW = mask.width, mH = mask.height;
  const values = mask.getAsFloat32Array();
  const cov = (x, yAspect) => {
    const ny = yAspect / aspect;
    if (x < 0 || x >= 1 || ny < 0 || ny >= 1) return 0;
    return values[Math.floor(ny * mH) * mW + Math.floor(x * mW)];
  };

  const pt = i => [pts[i].x, pts[i].y * aspect];
  const shoulder = [(pt(11)[0] + pt(12)[0]) * 0.5, (pt(11)[1] + pt(12)[1]) * 0.5];
  const hip = [(pt(23)[0] + pt(24)[0]) * 0.5, (pt(23)[1] + pt(24)[1]) * 0.5];
  const dx = hip[0] - shoulder[0], dy = hip[1] - shoulder[1];
  const length = Math.hypot(dx, dy);
  if (length < 0.04) return entry;
  const axis = [dy / length, -dx / length];
  const hipWidth = Math.abs((pts[23].x - pts[24].x) * axis[0] + (pts[23].y - pts[24].y) * aspect * axis[1]);
  if (hipWidth < length * 0.25) return entry;

  let minClearance = 1;
  for (const sign of [-1, 1]) {
    const sx = axis[0] * sign, sy = axis[1] * sign;
    const distances = [];
    for (const t of [0.56, 0.64, 0.72]) {
      const x = shoulder[0] + dx * t, y = shoulder[1] + dy * t;
      if (cov(x, y) < 0.72) continue;
      const step = 1 / Math.max(mW, 128);
      let d = step;
      while (d < hipWidth * 1.15 && cov(x + sx * d, y + sy * d) > 0.5) d += step;
      if (d >= hipWidth * 0.28 && d < hipWidth * 1.15) distances.push(d);
    }
    if (distances.length >= 2) {
      const d = distances.sort((a, b) => a - b)[Math.floor(distances.length / 2)];
      for (const [t, weight] of [[0.54, 0.65], [0.66, 1.0], [0.76, 0.60]]) {
        const x = shoulder[0] + dx * t + sx * d;
        const y = shoulder[1] + dy * t + sy * d;
        let protection = 1;
        for (const [a, b] of [[11, 13], [13, 15], [12, 14], [14, 16]]) {
          if (!vis(a) || !vis(b)) continue;
          const [ax, ay] = pt(a), [bx, by] = pt(b);
          const vx = bx - ax, vy = by - ay;
          const proj = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1)));
          const sep = Math.hypot(x - ax - proj * vx, y - ay - proj * vy);
          protection = Math.min(protection, Math.max(0, (sep / length - 0.11) / 0.18));
        }
        if (protection > 0.02) {
          entry.waistHandles.push([x, y / aspect, sx, sy, d * 0.64, length * 0.34, d * 0.135 * weight * protection]);
        }
      }
      minClearance = Math.min(minClearance, measureEdgeClearance(pixels, width, height, shoulder[0] + dx * 0.66 + sx * d, (shoulder[1] + dy * 0.66 + sy * d) / aspect, sx, sy / aspect, d));
    }
  }
  entry.edgeClearance = minClearance;

  for (const [iA, iB, maxRatio] of [[23, 25, 0.42], [24, 26, 0.42], [25, 27, 0.32], [26, 28, 0.32], [11, 13, 0.34], [12, 14, 0.34]]) {
    if (!vis(iA) || !vis(iB)) continue;
    const a = pt(iA), b = pt(iB);
    const vx = b[0] - a[0], vy = b[1] - a[1], segLen = Math.hypot(vx, vy);
    if (segLen < 0.025) continue;
    const nx = vy / segLen, ny = -vx / segLen;
    const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5;
    if (cov(mx, my) < 0.6) continue;
    const step = 1 / Math.max(mW, 128);
    let sum = 0, valid = 0;
    for (const sign of [-1, 1]) {
      let d = step;
      while (d < segLen * maxRatio && cov(mx + nx * sign * d, my + ny * sign * d) > 0.5) d += step;
      if (d > step * 2 && d < segLen * maxRatio) { sum += d; valid++; }
    }
    if (valid === 2) entry.limbWidths[`${iA}_${iB}`] = sum * 0.5;
  }
  return entry;
}

self.onmessage = async ({ data: { id, width, height, buffer, needFace = true, needPose = false } }) => {
  try {
    if (!buffer || width < 4 || height < 4) {
      self.postMessage({ id, analysis: { faces: [], poses: [], bodyMask: null } });
      return;
    }
    const [faceModel, poseModel, segModel] = await Promise.all([
      needFace ? getFaceModel() : null,
      needPose ? getPoseModel() : null,
      (needFace || needPose) ? getMulticlassModel() : null,
    ]);
    canvas.width = width;
    canvas.height = height;
    const pixels = new Uint8ClampedArray(buffer);
    ctx.putImageData(new ImageData(pixels, width, height), 0, 0);

    const faces = [];
    if (faceModel) {
      const res = faceModel.detect(canvas);
      const landmarks = res.faceLandmarks || [];
      const blends = res.faceBlendshapes || [];
      const mats = res.facialTransformationMatrixes || [];
      for (let i = 0; i < landmarks.length; i++) {
        const pts = landmarks[i].map(p => [p.x, p.y, p.z || 0]);
        const oval = FACE_RINGS.oval.map(idx => [pts[idx][0], pts[idx][1]]);
        const forehead = traceForeheadOutline(oval, pixels, width, height);
        const jawOpen = blends[i]?.categories?.find(c => c.categoryName === 'jawOpen')?.score ?? 0;
        const matData = mats[i]?.data;
        const forwardCos = matData && matData.length >= 11 ? Math.abs(matData[10]) : 1;
        const confidence = Math.max(0, Math.min(1, (forwardCos - 0.32) / 0.35));
        const cx = (pts[234][0] + pts[454][0]) * 0.5, cy = (pts[10][1] + pts[152][1]) * 0.5;
        faces.push({ points: pts, forehead, jawOpen, confidence, center: [cx, cy] });
      }
      faces.sort((a, b) => a.center[0] - b.center[0]);
    }

    const poses = [];
    let bodyMask = null;
    if (poseModel) {
      poseModel.detect(canvas, result => {
        const list = result.landmarks || [];
        const masks = result.segmentationMasks || [];
        const maskGrid = 128;
        let combined = masks.length ? new Uint8Array(maskGrid * maskGrid) : null;
        try {
          for (let i = 0; i < list.length; i++) {
            const m = masks[i];
            poses.push(analyzePoseEntry(list[i], m, pixels, width, height));
            if (m && combined) {
              const arr = m.getAsFloat32Array();
              for (let gy = 0; gy < maskGrid; gy++) {
                const sy = Math.min(m.height - 1, Math.floor((gy / maskGrid) * m.height));
                for (let gx = 0; gx < maskGrid; gx++) {
                  const sx = Math.min(m.width - 1, Math.floor((gx / maskGrid) * m.width));
                  const val = Math.round(Math.max(0, Math.min(1, arr[sy * m.width + sx])) * 255);
                  const idx = gy * maskGrid + gx;
                  if (val > combined[idx]) combined[idx] = val;
                }
              }
            }
          }
          const midX = p => ((p.landmarks[11]?.[0] ?? 0.5) + (p.landmarks[12]?.[0] ?? 0.5)) * 0.5;
          poses.sort((a, b) => midX(a) - midX(b));
          bodyMask = combined;
        } finally {
          for (const m of masks) { try { m.close?.(); } catch {} }
        }
      });
    }

    let semanticMask = null;
    if (segModel) {
      segModel.segment(canvas, segRes => {
        const cat = segRes.categoryMask;
        if (!cat) return;
        try {
          const raw = cat.getAsUint8Array();
          const sG = 128;
          semanticMask = new Uint8Array(sG * sG);
          for (let gy = 0; gy < sG; gy++) {
            const sy = Math.min(cat.height - 1, Math.floor((gy / sG) * cat.height));
            for (let gx = 0; gx < sG; gx++) {
              const sx = Math.min(cat.width - 1, Math.floor((gx / sG) * cat.width));
              semanticMask[gy * sG + gx] = raw[sy * cat.width + sx];
            }
          }
        } finally {
          try { cat.close?.(); } catch {}
        }
      });
    }

    const transfer = [];
    if (bodyMask) transfer.push(bodyMask.buffer);
    if (semanticMask) transfer.push(semanticMask.buffer);
    self.postMessage({
      id,
      analysis: {
        faces,
        poses,
        bodyMask,
        maskSize: bodyMask ? 128 : 0,
        semanticMask,
        semanticSize: semanticMask ? 128 : 0,
      },
    }, transfer);
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) });
  }
};
