// Shared portrait beauty schema, presets, temporal filter, and 2D UV displacement compiler.
const MAX_DISP = 0.16;

const beautyGroups = {
  skin: {
    label: '美肤',
    fields: {
      smooth: ['磨皮', 0, 0, 100, 1, 'face'],
      skinTexture: ['肤质保留', 65, 0, 100, 1, 'face'],
      brighten: ['美白提亮', 0, 0, 100, 1, 'face'],
      skinTone: ['肤色冷暖', 0, -100, 100, 1, 'face'],
      rosy: ['自然红润', 0, 0, 100, 1, 'face'],
      darkCircle: ['淡化黑眼圈', 0, 0, 100, 1, 'face'],
      nasolabial: ['淡化法令纹', 0, 0, 100, 1, 'face'],
      brightEye: ['亮眼', 0, 0, 100, 1, 'face'],
      whitenTeeth: ['牙齿美白', 0, 0, 100, 1, 'face'],
      contour: ['立体修容', 0, 0, 100, 1, 'face'],
    },
  },
  face: {
    label: '美型',
    fields: {
      slimFace: ['瘦脸', 0, 0, 100, 1, 'face'],
      cheekbone: ['瘦颧骨', 0, 0, 100, 1, 'face'],
      chinLength: ['下巴长短', 0, -100, 100, 1, 'face'],
      chinShape: ['下巴收尖', 0, 0, 100, 1, 'face'],
      forehead: ['额头', 0, -100, 100, 1, 'face'],
      smallHead: ['小头', 0, 0, 100, 1, 'face'],
      enlargeEye: ['大眼', 0, 0, 100, 1, 'face'],
      eyeDistance: ['眼距', 0, -100, 100, 1, 'face'],
      slimNose: ['瘦鼻', 0, 0, 100, 1, 'face'],
      mouthSize: ['嘴型大小', 0, -100, 100, 1, 'face'],
      smile: ['微笑', 0, 0, 100, 1, 'face'],
    },
  },
  body: {
    label: '美体',
    fields: {
      slimBody: ['一键瘦身', 0, 0, 100, 1, 'pose'],
      longLegs: ['长腿', 0, 0, 100, 1, 'pose'],
      slimWaist: ['瘦腰', 0, 0, 100, 1, 'pose'],
      slimThigh: ['瘦大腿', 0, 0, 100, 1, 'pose'],
      slimCalf: ['瘦小腿', 0, 0, 100, 1, 'pose'],
      slimArm: ['瘦手臂', 0, 0, 100, 1, 'pose'],
      shoulder: ['直角肩', 0, -100, 100, 1, 'pose'],
    },
  },
  makeup: {
    label: '轻妆',
    fields: {
      lipstick: ['自然口红', 0, 0, 100, 1, 'face'],
      blush: ['自然腮红', 0, 0, 100, 1, 'face'],
      eyebrow: ['眉毛加深', 0, 0, 100, 1, 'face'],
    },
  },
};

const numericFields = Object.assign({}, ...Object.values(beautyGroups).map(g => g.fields));

const presets = {
  none: { label: '原片', values: {} },
  natural: {
    label: '自然原肤',
    values: { smooth: 35, skinTexture: 70, brighten: 12, darkCircle: 25, brightEye: 15, slimFace: 12 },
  },
  radiant: {
    label: '通透上镜',
    values: { smooth: 50, skinTexture: 55, brighten: 25, rosy: 15, darkCircle: 40, nasolabial: 30, contour: 20, slimFace: 22, enlargeEye: 15, slimNose: 12 },
  },
  sculpt: {
    label: '轻瘦塑形',
    values: { smooth: 35, skinTexture: 70, brighten: 12, darkCircle: 20, slimFace: 18, smallHead: 12, slimBody: 25, longLegs: 20, slimWaist: 25 },
  },
};

const hexColor = /^#[0-9a-fA-F]{6}$/;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function defaults() {
  const out = {
    enabled: true,
    preset: 'none',
    intensity: 100,
    protectBackground: true,
    inpaintBackground: false,
    lipstickColor: '#c95863',
    blushColor: '#e07a7a',
  };
  for (const [k, [, def]] of Object.entries(numericFields)) out[k] = def;
  return out;
}

function applyPreset(name, current) {
  if (!presets[name]) throw new Error('未知的美颜预设：' + name);
  const base = defaults();
  if (current && typeof current === 'object') {
    base.lipstickColor = hexColor.test(current.lipstickColor) ? current.lipstickColor : base.lipstickColor;
    base.blushColor = hexColor.test(current.blushColor) ? current.blushColor : base.blushColor;
    base.protectBackground = current.protectBackground !== false;
    base.inpaintBackground = Boolean(current.inpaintBackground);
    if (Array.isArray(current.targets)) base.targets = current.targets;
  }
  return { ...base, preset: name, ...presets[name].values, enabled: name !== 'none' };
}

function normalizeBeauty(input, base) {
  const merged = { ...(base ? normalizeBeauty(base) : defaults()) };
  if (input?.preset && presets[input.preset] && input.applyPreset) {
    Object.assign(merged, applyPreset(input.preset, merged));
  }
  for (const [k, v] of Object.entries(input || {})) {
    if (k === 'applyPreset' || v === undefined) continue;
    merged[k] = v;
  }
  validateBeauty(merged);
  return merged;
}

function validateBeauty(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('美颜参数格式无效');
  const allowed = new Set(['enabled', 'preset', 'intensity', 'protectBackground', 'inpaintBackground', 'lipstickColor', 'blushColor', 'targets', ...Object.keys(numericFields)]);
  for (const k of Object.keys(b)) if (!allowed.has(k)) throw new Error('不支持的美颜参数：' + k);
  if (typeof b.enabled !== 'boolean') throw new Error('美颜启用标志无效');
  if (b.preset !== undefined && !presets[b.preset]) throw new Error('美颜预设无效');
  if (b.intensity !== undefined && (!Number.isFinite(b.intensity) || b.intensity < 0 || b.intensity > 150)) throw new Error('美颜总强度需在 0–150 之间');
  if (b.protectBackground !== undefined && typeof b.protectBackground !== 'boolean') throw new Error('背景保护标志无效');
  if (b.inpaintBackground !== undefined && typeof b.inpaintBackground !== 'boolean') throw new Error('无痕背景修补标志无效');
  for (const key of ['lipstickColor', 'blushColor']) {
    if (b[key] !== undefined && !hexColor.test(b[key])) throw new Error('妆容颜色格式无效');
  }
  for (const [k, [, , min, max]] of Object.entries(numericFields)) {
    if (b[k] !== undefined && (!Number.isFinite(b[k]) || b[k] < min || b[k] > max)) {
      throw new Error(`美颜参数超出范围：${k}`);
    }
  }
  if (b.targets !== undefined) {
    if (!Array.isArray(b.targets) || b.targets.length > 4) throw new Error('美颜人物列表最多支持 4 人');
    for (const t of b.targets) {
      if (!t || typeof t !== 'object' || typeof t.enabled !== 'boolean' || !Number.isFinite(t.intensity) || t.intensity < 0 || t.intensity > 150) {
        throw new Error('美颜单人控制参数无效');
      }
    }
  }
  return b;
}

function activeKeys(b) {
  if (!b || !b.enabled || (b.intensity ?? 100) <= 0) return [];
  if (Array.isArray(b.targets) && b.targets.length && b.targets.every(t => !t.enabled || t.intensity <= 0)) return [];
  return Object.keys(numericFields).filter(k => k !== 'skinTexture' && Number(b[k] || 0) !== 0);
}

function hasActiveBeauty(b) {
  return activeKeys(b).length > 0;
}

function needsFace(b) {
  return activeKeys(b).some(k => numericFields[k][5] === 'face' || k === 'smallHead' || k === 'slimBody');
}

function needsPose(b) {
  return Boolean(b?.inpaintBackground && hasActiveBeauty(b)) || activeKeys(b).some(k => numericFields[k][5] === 'pose' || k === 'smallHead' || k === 'brighten' || k === 'skinTone');
}

function effectiveBeauty(b, personIndex = 0) {
  const target = Array.isArray(b?.targets) ? b.targets[personIndex] : null;
  if (!b?.enabled || (target && !target.enabled)) return null;
  const scale = ((b.intensity ?? 100) / 100) * ((target?.intensity ?? 100) / 100);
  if (scale <= 0) return null;
  const out = {
    protectBackground: b.protectBackground !== false,
    lipstickColor: b.lipstickColor || '#c95863',
    blushColor: b.blushColor || '#e07a7a',
    skinTexture: clamp(Number(b.skinTexture ?? 65), 0, 100) / 100,
  };
  for (const [k, [, , min, max]] of Object.entries(numericFields)) {
    if (k === 'skinTexture') continue;
    out[k] = clamp(Number(b[k] || 0) * scale, min * 1.25, max * 1.25);
  }
  const bodyBoost = out.slimBody || 0;
  if (bodyBoost > 0) {
    out.slimWaist = clamp(out.slimWaist + bodyBoost * 0.72, 0, 100);
    out.slimThigh = clamp(out.slimThigh + bodyBoost * 0.68, 0, 100);
    out.slimCalf = clamp(out.slimCalf + bodyBoost * 0.52, 0, 100);
    out.slimArm = clamp(out.slimArm + bodyBoost * 0.60, 0, 100);
    out.smallHead = clamp(out.smallHead + bodyBoost * 0.35, 0, 100);
  }
  return out;
}

// Adaptive One-Euro low-pass filter for video frame-to-frame stabilization.
class OneEuroFilter {
  constructor(minCutoff = 1.4, beta = 18.0, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
    this.t = null;
  }
  reset() { this.x = null; this.dx = 0; this.t = null; }
  alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / Math.max(dt, 1 / 240));
  }
  filter(value, timestampSec) {
    if (this.x === null || this.t === null || timestampSec <= this.t || timestampSec - this.t > 0.25) {
      this.x = value; this.dx = 0; this.t = timestampSec; return value;
    }
    const dt = timestampSec - this.t;
    const edx = (value - this.x) / dt;
    this.dx += this.alpha(this.dCutoff, dt) * (edx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += this.alpha(cutoff, dt) * (value - this.x);
    this.t = timestampSec;
    return this.x;
  }
}

class LandmarkSmoother {
  constructor() { this.tracks = new Map(); }
  reset() { this.tracks.clear(); }
  smoothPoints(trackKey, points, timeSec) {
    let entry = this.tracks.get(trackKey);
    if (!points?.length) { this.tracks.delete(trackKey); return points; }
    const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
    const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
    if (!entry || entry.filters.length !== points.length || Math.hypot(cx - entry.cx, cy - entry.cy) > 0.085) {
      entry = { cx, cy, filters: points.map(() => [new OneEuroFilter(), new OneEuroFilter()]) };
      this.tracks.set(trackKey, entry);
    }
    entry.cx = cx; entry.cy = cy;
    return points.map((p, i) => [
      entry.filters[i][0].filter(p[0], timeSec),
      entry.filters[i][1].filter(p[1], timeSec),
      p[2] ?? 0,
    ]);
  }
}

// Closed landmark index rings for MediaPipe 478-point FaceLandmarker.
const FACE_RINGS = {
  oval: [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109],
  leftEye: [33,160,158,133,153,144],
  rightEye: [362,385,387,263,373,380],
  leftUnderEye: [33,7,163,144,145,153,154,155,133],
  rightUnderEye: [362,382,381,380,374,373,390,249,263],
  leftBrow: [70,63,105,66,107,55,65,52,53,46],
  rightBrow: [336,296,334,293,300,276,283,282,295,285],
  outerLip: [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146],
  innerLip: [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95],
};

function meanPoint(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}

function faceOperations(face, cfg, aspect) {
  const ops = [];
  const p = face.points;
  if (!p || p.length < 468) return ops;
  const conf = face.confidence ?? 1;
  if (conf < 0.15) return ops;
  const pt = i => [p[i][0], p[i][1] * aspect];
  const top = pt(10), chin = pt(152);
  const up = [top[0] - chin[0], top[1] - chin[1]];
  const faceH = Math.hypot(up[0], up[1]);
  if (faceH < 0.015) return ops;
  const uy = [up[0] / faceH, up[1] / faceH]; // chin -> forehead unit vector
  const leftCheek = pt(234), rightCheek = pt(454);
  const across = [rightCheek[0] - leftCheek[0], rightCheek[1] - leftCheek[1]];
  const faceW = Math.hypot(across[0], across[1]);
  if (faceW < 0.012) return ops;
  const ux = [across[0] / faceW, across[1] / faceW]; // left -> right unit vector
  const center = [(top[0] + chin[0]) * 0.5, (top[1] + chin[1]) * 0.5];

  // Push helper: sample shifts along (dx, dy) so apparent pixels move opposite (-dx, -dy).
  // To pull an outer contour INWARD, sample direction points OUTWARD.
  const push = (c, outDir, rx, ry, amount) => {
    if (Math.abs(amount) < 1e-5) return;
    ops.push({ kind: 'push', cx: c[0], cy: c[1], ax: outDir[0], ay: outDir[1], rx, ry, amount: amount * conf });
  };
  // Radial helper: amount > 0 enlarges around center (samples inward), amount < 0 shrinks (samples outward).
  const radial = (c, r, amount) => {
    if (Math.abs(amount) < 1e-5) return;
    ops.push({ kind: 'radial', cx: c[0], cy: c[1], r, amount: amount * conf });
  };

  if (cfg.slimFace > 0) {
    const s = (cfg.slimFace / 100) * faceW * 0.068;
    for (const [li, ri, w] of [[132, 361, 0.72], [58, 288, 1.0], [172, 397, 0.82]]) {
      push(pt(li), [-ux[0], -ux[1]], faceW * 0.42, faceH * 0.36, s * w * 0.52);
      push(pt(ri), [ux[0], ux[1]], faceW * 0.42, faceH * 0.36, s * w * 0.52);
    }
  }
  if (cfg.cheekbone > 0) {
    const s = (cfg.cheekbone / 100) * faceW * 0.052;
    push(pt(234), [-ux[0], -ux[1]], faceW * 0.34, faceH * 0.24, s);
    push(pt(454), [ux[0], ux[1]], faceW * 0.34, faceH * 0.24, s);
  }
  if (cfg.chinShape > 0) {
    const s = (cfg.chinShape / 100) * faceW * 0.048;
    push(pt(149), [-ux[0], -ux[1]], faceW * 0.28, faceH * 0.20, s);
    push(pt(378), [ux[0], ux[1]], faceW * 0.28, faceH * 0.20, s);
  }
  if (Math.abs(cfg.chinLength) > 0) {
    // chinLength > 0 lengthens chin downward (toward -uy), so sample shifts toward +uy.
    const s = (cfg.chinLength / 100) * faceH * 0.055;
    push(chin, [uy[0], uy[1]], faceW * 0.46, faceH * 0.28, s);
  }
  if (Math.abs(cfg.forehead) > 0) {
    // forehead > 0 lowers hairline / compacts forehead, forehead < 0 raises forehead.
    const s = (cfg.forehead / 100) * faceH * 0.052;
    push(top, [uy[0], uy[1]], faceW * 0.56, faceH * 0.30, s);
  }
  if (cfg.smallHead > 0) {
    const headCenter = [center[0] + uy[0] * faceH * 0.14, center[1] + uy[1] * faceH * 0.14];
    radial(headCenter, Math.max(faceW, faceH) * 0.95, -(cfg.smallHead / 100) * 0.095);
  }

  const lEye = p[468] ? pt(468) : meanPoint(FACE_RINGS.leftEye.map(pt));
  const rEye = p[473] ? pt(473) : meanPoint(FACE_RINGS.rightEye.map(pt));
  const eyeSpan = Math.hypot(rEye[0] - lEye[0], rEye[1] - lEye[1]);
  if (cfg.enlargeEye > 0 && eyeSpan > 0.008) {
    const k = (cfg.enlargeEye / 100) * 0.20;
    radial(lEye, eyeSpan * 0.36, k);
    radial(rEye, eyeSpan * 0.36, k);
  }
  if (Math.abs(cfg.eyeDistance) > 0 && eyeSpan > 0.008) {
    // eyeDistance > 0 widens eye spacing (left eye moves -ux, right eye moves +ux).
    const s = (cfg.eyeDistance / 100) * eyeSpan * 0.075;
    push(lEye, [ux[0], ux[1]], eyeSpan * 0.34, eyeSpan * 0.28, s);
    push(rEye, [-ux[0], -ux[1]], eyeSpan * 0.34, eyeSpan * 0.28, s);
  }
  if (cfg.slimNose > 0) {
    const lWing = pt(129), rWing = pt(358);
    const noseW = Math.hypot(rWing[0] - lWing[0], rWing[1] - lWing[1]);
    if (noseW > 0.004) {
      const s = (cfg.slimNose / 100) * noseW * 0.14;
      push(lWing, [-ux[0], -ux[1]], noseW * 0.65, faceH * 0.18, s);
      push(rWing, [ux[0], ux[1]], noseW * 0.65, faceH * 0.18, s);
    }
  }
  const lMouth = pt(61), rMouth = pt(291);
  const mouthC = [(lMouth[0] + rMouth[0]) * 0.5, (lMouth[1] + rMouth[1]) * 0.5];
  const mouthW = Math.hypot(rMouth[0] - lMouth[0], rMouth[1] - lMouth[1]);
  if (Math.abs(cfg.mouthSize) > 0 && mouthW > 0.005) {
    radial(mouthC, mouthW * 0.78, (cfg.mouthSize / 100) * 0.16);
  }
  if (cfg.smile > 0 && mouthW > 0.005) {
    // Lift mouth corners toward forehead (+uy) and slightly outward; sample shifts -uy.
    const s = (cfg.smile / 100) * mouthW * 0.095;
    push(lMouth, [-uy[0] + ux[0] * 0.25, -uy[1] + ux[1] * 0.25], mouthW * 0.42, mouthW * 0.42, s);
    push(rMouth, [-uy[0] - ux[0] * 0.25, -uy[1] - ux[1] * 0.25], mouthW * 0.42, mouthW * 0.42, s);
  }
  return ops;
}

function bodyOperations(pose, allPoses, cfg, aspect, hasFaceHead) {
  const ops = [];
  const pts = pose.landmarks;
  if (!pts || pts.length < 29) return ops;
  const vis = i => (pts[i]?.[3] ?? 1) >= 0.58;
  if (![11, 12, 23, 24].every(vis)) return ops;
  const pt = i => [pts[i][0], pts[i][1] * aspect];
  const mid = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
  const shoulder = mid(pt(11), pt(12));
  const hip = mid(pt(23), pt(24));
  const dx = hip[0] - shoulder[0], dy = hip[1] - shoulder[1];
  const torsoLen = Math.hypot(dx, dy);
  if (torsoLen < 0.04) return ops;
  const sideAxis = [dy / torsoLen, -dx / torsoLen];
  const hipSpan = Math.abs((pts[23][0] - pts[24][0]) * sideAxis[0] + (pts[23][1] - pts[24][1]) * aspect * sideAxis[1]);
  if (hipSpan < torsoLen * 0.24) return ops;

  // Multi-person proximity attenuation so adjacent people don't warp each other.
  let crowdFactor = 1;
  for (const other of allPoses) {
    if (other === pose || !other.landmarks) continue;
    const oc = mid([other.landmarks[11][0], other.landmarks[11][1] * aspect], [other.landmarks[23][0], other.landmarks[23][1] * aspect]);
    const dist = Math.hypot(oc[0] - (shoulder[0] + hip[0]) * 0.5, oc[1] - (shoulder[1] + hip[1]) * 0.5);
    crowdFactor = Math.min(crowdFactor, clamp((dist / torsoLen - 0.55) / 0.55, 0.25, 1));
  }
  const bgScale = cfg.protectBackground ? (pose.edgeClearance ?? 1) : 1;
  const push = (c, outDir, rx, ry, amount) => {
    if (Math.abs(amount) < 1e-5) return;
    ops.push({ kind: 'push', cx: c[0], cy: c[1], ax: outDir[0], ay: outDir[1], rx: rx * bgScale, ry, amount: amount * crowdFactor });
  };

  if (cfg.smallHead > 0 && !hasFaceHead && vis(0)) {
    const nose = pt(0);
    ops.push({ kind: 'radial', cx: nose[0], cy: nose[1], r: torsoLen * 0.44, amount: -(cfg.smallHead / 100) * 0.085 * crowdFactor });
  }

  // Waist handles (pre-sampled along segmentation silhouette in worker when available, with geometric fallback).
  if (cfg.slimWaist > 0) {
    const handles = pose.waistHandles?.length ? pose.waistHandles : [-1, 1].map(sign => {
      const sx = sideAxis[0] * sign, sy = sideAxis[1] * sign;
      const d = hipSpan * 0.52;
      return [shoulder[0] + dx * 0.64 + sx * d, (shoulder[1] + dy * 0.64 + sy * d) / aspect, sx, sy, d * 0.62, torsoLen * 0.42, d * 0.14];
    });
    for (const h of handles) {
      push([h[0], h[1] * aspect], [h[2], h[3]], h[4], h[5], h[6] * (cfg.slimWaist / 100));
    }
  }

  // Segment-based limb slimming (thighs, calves, upper arms).
  const slimSegment = (iA, iB, strength, widthRatio, innerGuardPt) => {
    if (strength <= 0 || !vis(iA) || !vis(iB)) return;
    const a = pt(iA), b = pt(iB);
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const len = Math.hypot(vx, vy);
    if (len < 0.025) return;
    const nx = vy / len, ny = -vx / len;
    const halfW = pose.limbWidths?.[`${iA}_${iB}`] || len * widthRatio;
    for (const t of [0.36, 0.64]) {
      const cx = a[0] + vx * t, cy = a[1] + vy * t;
      for (const sign of [-1, 1]) {
        const px = cx + nx * sign * halfW, py = cy + ny * sign * halfW;
        let guard = 1;
        if (innerGuardPt) {
          const d = Math.hypot(px - innerGuardPt[0], py - innerGuardPt[1]);
          guard = clamp((d / halfW - 0.55) / 0.85, 0.25, 1);
        }
        push([px, py], [nx * sign, ny * sign], halfW * 0.78, len * 0.42, halfW * 0.16 * (strength / 100) * guard);
      }
    }
  };

  const kneesMid = vis(25) && vis(26) ? mid(pt(25), pt(26)) : null;
  const anklesMid = vis(27) && vis(28) ? mid(pt(27), pt(28)) : null;
  slimSegment(23, 25, cfg.slimThigh, 0.23, kneesMid);
  slimSegment(24, 26, cfg.slimThigh, 0.23, kneesMid);
  slimSegment(25, 27, cfg.slimCalf, 0.16, anklesMid);
  slimSegment(26, 28, cfg.slimCalf, 0.16, anklesMid);
  slimSegment(11, 13, cfg.slimArm, 0.17, hip);
  slimSegment(12, 14, cfg.slimArm, 0.17, hip);

  if (Math.abs(cfg.shoulder) > 0) {
    // shoulder > 0 flattens / narrows trapezius & refines shoulder line; < 0 broadens slightly.
    const s = (cfg.shoulder / 100) * torsoLen * 0.048;
    for (const [idx, sign] of [[11, 1], [12, -1]]) {
      const sp = pt(idx);
      const trap = [(sp[0] + shoulder[0]) * 0.5, (sp[1] + shoulder[1]) * 0.5];
      push(trap, [-dx / torsoLen, -dy / torsoLen], hipSpan * 0.35, torsoLen * 0.22, s * 0.85);
      push(sp, [sideAxis[0] * sign, sideAxis[1] * sign], hipSpan * 0.32, torsoLen * 0.25, s * 0.55);
    }
  }

  if (cfg.longLegs > 0 && (vis(25) || vis(26))) {
    const yHip = hip[1] / aspect;
    const ankleCandidates = [27, 28, 25, 26].filter(vis).map(i => pts[i][1]);
    const yEnd = Math.min(0.98, Math.max(...ankleCandidates, yHip + 0.18));
    if (yEnd - yHip > 0.10) {
      const xs = [11, 12, 23, 24, 25, 26, 27, 28].filter(vis).map(i => pts[i][0]);
      const xMin = Math.min(...xs) - hipSpan * 0.65, xMax = Math.max(...xs) + hipSpan * 0.65;
      ops.push({
        kind: 'legs',
        yStart: Math.max(0.05, yHip - 0.03),
        yEnd,
        xMin,
        xMax,
        featherX: Math.max(0.08, hipSpan * 0.75),
        amount: (cfg.longLegs / 100) * 0.065 * crowdFactor * bgScale,
      });
    }
  }
  return ops;
}

function poseHeadAnchor(pose) {
  const pts = pose?.landmarks;
  if (!pts) return { x: 0.5, hx: 0.5, hy: 0.25, span: 0.22 };
  const sL = pts[11], sR = pts[12], nose = pts[0];
  const hasShoulders = sL && sR && (sL[3] ?? 1) >= 0.35 && (sR[3] ?? 1) >= 0.35;
  const x = hasShoulders ? (sL[0] + sR[0]) * 0.5 : (nose?.[0] ?? sL?.[0] ?? 0.5);
  const sw = hasShoulders ? Math.hypot(sL[0] - sR[0], sL[1] - sR[1]) : 0.16;
  const span = Math.max(0.12, sw * 1.35);
  if (nose && (nose[3] ?? 1) >= 0.4) return { x, hx: nose[0], hy: nose[1], span };
  if (hasShoulders) return { x, hx: x, hy: Math.min(sL[1], sR[1]) - sw * 0.45, span };
  return { x, hx: x, hy: 0.25, span };
}

// Pair detected faces and poses into unified left-to-right person slots (0..3) so targets[i]
// consistently addresses the same person even when another person only has face or pose detected.
function matchPersons(faces = [], poses = []) {
  const fList = (faces || []).slice();
  const pList = (poses || []).slice();
  const anchors = pList.map(poseHeadAnchor);
  const candidates = [];
  for (let fi = 0; fi < fList.length; fi++) {
    const [fx, fy] = fList[fi].center || [0.5, 0.35];
    for (let pi = 0; pi < pList.length; pi++) {
      const a = anchors[pi];
      const dx = Math.abs(fx - a.hx), dist = Math.hypot(fx - a.hx, fy - a.hy);
      if (dx <= a.span && dist <= a.span * 1.45) candidates.push([dist, fi, pi]);
    }
  }
  candidates.sort((a, b) => a[0] - b[0]);
  const usedF = new Set(), usedP = new Set(), slots = [];
  for (const [, fi, pi] of candidates) {
    if (usedF.has(fi) || usedP.has(pi)) continue;
    usedF.add(fi);
    usedP.add(pi);
    slots.push({ face: fList[fi], pose: pList[pi], x: (fList[fi].center[0] + anchors[pi].x) * 0.5 });
  }
  for (let fi = 0; fi < fList.length; fi++) {
    if (!usedF.has(fi)) slots.push({ face: fList[fi], pose: null, x: fList[fi].center?.[0] ?? 0.5 });
  }
  for (let pi = 0; pi < pList.length; pi++) {
    if (!usedP.has(pi)) slots.push({ face: null, pose: pList[pi], x: anchors[pi].x });
  }
  return slots.sort((a, b) => a.x - b.x).slice(0, 4);
}

// Bake all geometric operations onto a smooth, Jacobian-clamped 2D RGBA8 16-bit UV displacement texture.
function compileDisplacement(analysis, beauty, width, height, gridW = 128, gridH = 128) {
  const data = new Uint8Array(gridW * gridH * 4);
  for (let i = 0; i < gridW * gridH; i++) {
    data[i * 4] = 128; data[i * 4 + 1] = 0; data[i * 4 + 2] = 128; data[i * 4 + 3] = 0;
  }
  if (!analysis || !hasActiveBeauty(beauty) || width < 2 || height < 2) {
    return { width: gridW, height: gridH, data, active: false };
  }
  const aspect = height / width;
  const slots = matchPersons(analysis.faces, analysis.poses);
  const allPoses = slots.map(s => s.pose).filter(Boolean);

  const ops = [];
  slots.forEach((slot, idx) => {
    const cfg = effectiveBeauty(beauty, idx);
    if (!cfg) return;
    if (slot.face) ops.push(...faceOperations(slot.face, cfg, aspect));
    if (slot.pose) ops.push(...bodyOperations(slot.pose, allPoses, cfg, aspect, Boolean(slot.face)));
  });
  if (!ops.length) return { width: gridW, height: gridH, data, active: false };

  const du = new Float32Array(gridW * gridH);
  const dv = new Float32Array(gridW * gridH);
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / Math.max(1e-6, b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };

  for (let gy = 0; gy < gridH; gy++) {
    const v = gy / (gridH - 1);
    const py = v * aspect;
    for (let gx = 0; gx < gridW; gx++) {
      const u = gx / (gridW - 1);
      let ox = 0, oy = 0;
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (op.kind === 'push') {
          const dx = u - op.cx, dy = py - op.cy;
          const lx = (dx * op.ax + dy * op.ay) / op.rx;
          const ly = (-dx * op.ay + dy * op.ax) / op.ry;
          const r2 = lx * lx + ly * ly;
          if (r2 < 1) {
            const w = (1 - r2) * (1 - r2);
            ox += op.ax * op.amount * w;
            oy += (op.ay / aspect) * op.amount * w;
          }
        } else if (op.kind === 'radial') {
          const dx = u - op.cx, dy = py - op.cy;
          const r2 = (dx * dx + dy * dy) / (op.r * op.r);
          if (r2 < 1) {
            const w = (1 - r2) * (1 - r2);
            ox -= dx * op.amount * w;
            oy -= (dy / aspect) * op.amount * w;
          }
        } else if (op.kind === 'legs') {
          if (v > op.yStart) {
            const hx = smoothstep(op.xMin - op.featherX, op.xMin, u) * (1 - smoothstep(op.xMax, op.xMax + op.featherX, u));
            if (hx > 0.001) {
              const span = op.yEnd - op.yStart;
              const t = clamp((v - op.yStart) / span, 0, 1);
              // Smoothly compress source v across the leg band so legs appear elongated downward.
              const profile = t < 1 ? Math.sin(Math.PI * t * 0.85) : Math.sin(Math.PI * 0.85) * Math.max(0, 1 - (v - op.yEnd) / Math.max(0.06, 1 - op.yEnd));
              oy -= op.amount * profile * hx;
            }
          }
        }
      }
      const idx = gy * gridW + gx;
      du[idx] = clamp(ox, -MAX_DISP * 0.95, MAX_DISP * 0.95);
      dv[idx] = clamp(oy, -MAX_DISP * 0.95, MAX_DISP * 0.95);
    }
  }

  // Light 3x3 smoothing + local fold guard so stacked sliders never invert UV coordinates.
  const su = new Float32Array(du.length), sv = new Float32Array(dv.length);
  const maxStepU = 0.72 / (gridW - 1), maxStepV = 0.72 / (gridH - 1);
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      let accU = 0, accV = 0, wSum = 0;
      for (let ky = -1; ky <= 1; ky++) {
        const ny = clamp(y + ky, 0, gridH - 1);
        for (let kx = -1; kx <= 1; kx++) {
          const nx = clamp(x + kx, 0, gridW - 1);
          const w = (kx === 0 ? 2 : 1) * (ky === 0 ? 2 : 1);
          const j = ny * gridW + nx;
          accU += du[j] * w; accV += dv[j] * w; wSum += w;
        }
      }
      const i = y * gridW + x;
      su[i] = accU / wSum;
      sv[i] = accV / wSum;
      if (x > 0) su[i] = clamp(su[i], su[i - 1] - maxStepU, su[i - 1] + maxStepU);
      if (y > 0) sv[i] = clamp(sv[i], sv[i - gridW] - maxStepV, sv[i - gridW] + maxStepV);
    }
  }

  for (let i = 0; i < su.length; i++) {
    const qu = clamp(Math.round(32768 + (su[i] / MAX_DISP) * 32767), 0, 65535);
    const qv = clamp(Math.round(32768 + (sv[i] / MAX_DISP) * 32767), 0, 65535);
    data[i * 4] = qu >> 8;
    data[i * 4 + 1] = qu & 255;
    data[i * 4 + 2] = qv >> 8;
    data[i * 4 + 3] = qv & 255;
  }
  return { width: gridW, height: gridH, data, active: true };
}

module.exports = {
  MAX_DISP,
  beautyGroups,
  numericFields,
  presets,
  FACE_RINGS,
  defaults,
  applyPreset,
  normalizeBeauty,
  validateBeauty,
  hasActiveBeauty,
  needsFace,
  needsPose,
  effectiveBeauty,
  OneEuroFilter,
  LandmarkSmoother,
  matchPersons,
  compileDisplacement,
};
