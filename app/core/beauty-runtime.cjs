// Serves offline MediaPipe WASM and landmark models extracted on demand from the verified cut bundle.
const fs = require('node:fs/promises');
const path = require('node:path');
const tar = require('tar');
const { safePath } = require('./storage.cjs');
const { hashFile } = require('./runtime-files.cjs');

const ALLOWED_FILES = new Map([
  ['face_landmarker.task', 'application/octet-stream'],
  ['pose_landmarker_lite.task', 'application/octet-stream'],
  ['pose_landmarker_full.task', 'application/octet-stream'],
  ['selfie_multiclass_256x256.tflite', 'application/octet-stream'],
  ['runtime/vision.js', 'text/javascript; charset=utf-8'],
  ['runtime/vision_wasm_internal.js', 'text/javascript; charset=utf-8'],
  ['runtime/vision_wasm_internal.wasm', 'application/wasm'],
  ['runtime/vision_wasm_nosimd_internal.js', 'text/javascript; charset=utf-8'],
  ['runtime/vision_wasm_nosimd_internal.wasm', 'application/wasm'],
]);
const OPTIONAL_MODELS = new Set(['pose_landmarker_full.task', 'selfie_multiclass_256x256.tflite']);

class BeautyRuntime {
  constructor({ workspaceRoot, userData, bundleDir, bundledCatalog }) {
    this.workspaceRoot = workspaceRoot;
    this.userData = userData;
    this.bundleDir = bundleDir || path.join(__dirname, '..', 'studios', 'cut');
    this.bundledCatalog = bundledCatalog || path.join(__dirname, 'cut-channel.json');
    this.preparing = null;
  }

  async ensureDirectory() {
    if (this.preparing) return this.preparing;
    this.preparing = this.prepare().finally(() => { this.preparing = null; });
    return this.preparing;
  }

  async prepare() {
    const { offer } = JSON.parse(await fs.readFile(this.bundledCatalog, 'utf8'));
    if (!offer || !/^[a-f0-9]{64}$/.test(offer.sha256) || typeof offer.version !== 'string') {
      throw new Error('内置美颜运行环境清单无效');
    }
    // Reuse already-unpacked cut builtin directory if present, without triggering full cut extraction.
    const existingCut = await safePath(this.userData, 'studio-components', 'cut', 'builtin', offer.sha256, 'beauty');
    try {
      if ((await fs.stat(path.join(existingCut, 'face_landmarker.task'))).size > 0) return existingCut;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }

    const parent = await safePath(this.workspaceRoot, 'beauty-runtime');
    const target = await safePath(parent, offer.sha256);
    try {
      if ((await fs.stat(path.join(target, 'face_landmarker.task'))).size > 0 &&
          (await fs.stat(path.join(target, 'runtime', 'vision_wasm_internal.wasm'))).size > 0) {
        return target;
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }

    const archive = path.join(this.bundleDir, `cut-${offer.version}.tar.gz`);
    if ((await hashFile(archive)) !== offer.sha256) throw new Error('内置美颜模型包校验失败');
    await fs.mkdir(parent, { recursive: true });
    const stage = await fs.mkdtemp(path.join(parent, '.unpack-'));
    try {
      await tar.x({
        file: archive,
        cwd: stage,
        strict: true,
        filter: entryPath => entryPath === 'beauty' || entryPath === 'beauty/' || entryPath.startsWith('beauty/'),
      });
      const extracted = await safePath(stage, 'beauty');
      await fs.rm(target, { recursive: true, force: true });
      await fs.rename(extracted, target);
      return target;
    } finally {
      await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }

  async response(url, method = 'GET') {
    if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405 });
    const rel = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const contentType = ALLOWED_FILES.get(rel);
    if (!contentType) return new Response(null, { status: 404 });
    const serve = async (filePath, cacheControl) => {
      if (method === 'HEAD') {
        const info = await fs.stat(filePath);
        return new Response(null, {
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Content-Type': contentType,
            'Content-Length': String(info.size),
            'Cache-Control': cacheControl,
          },
        });
      }
      const bytes = await fs.readFile(filePath);
      return new Response(bytes, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Content-Type': contentType,
          'Content-Length': String(bytes.length),
          'Cache-Control': cacheControl,
        },
      });
    };
    if (OPTIONAL_MODELS.has(rel)) {
      const customDir = process.env.TUGOU_BEAUTY_MODELS_DIR
        ? path.resolve(process.env.TUGOU_BEAUTY_MODELS_DIR)
        : await safePath(this.workspaceRoot, 'beauty-models');
      try {
        const optionalFile = process.env.TUGOU_BEAUTY_MODELS_DIR
          ? path.join(customDir, rel)
          : await safePath(customDir, rel);
        return await serve(optionalFile, 'private, max-age=3600');
      } catch (e) {
        if (e.code === 'ENOENT') return new Response(null, { status: 404 });
        throw e;
      }
    }
    const dir = await this.ensureDirectory();
    const file = await safePath(dir, ...rel.split('/'));
    return serve(file, 'private, max-age=31536000');
  }
}

module.exports = { BeautyRuntime };
