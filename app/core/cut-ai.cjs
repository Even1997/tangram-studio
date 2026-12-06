const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const disk = require('./disk-directory.cjs');
const { safePath, atomicWrite } = require('./storage.cjs');
const { saveImage, boundedBytes } = require('./generation.cjs');

const fail = message => Object.assign(Error(message), { safeMessage: message });
const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function decodePng(base64, maxBytes = 48 * 1024 * 1024) {
  if (typeof base64 !== 'string' || !base64 || base64.length > Math.ceil((maxBytes * 4) / 3) + 64) {
    throw fail('PNG 图像数据无效或超出大小限制');
  }
  const clean = base64.replace(/^data:image\/png;base64,/, '');
  const bytes = Buffer.from(clean, 'base64');
  if (
    bytes.length < 24 ||
    bytes.length > maxBytes ||
    !bytes.subarray(0, 8).equals(PNG_MAGIC)
  ) {
    throw fail('仅支持有效的 PNG 图像');
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width * height > 100_000_000) {
    throw fail('图片尺寸无效或超过一亿像素');
  }
  return { bytes, width, height };
}

function decodeWav(base64, maxBytes = 24 * 1024 * 1024) {
  if (typeof base64 !== 'string' || !base64 || base64.length > Math.ceil((maxBytes * 4) / 3) + 64) {
    throw fail('音频分段数据无效或超出 24 MiB 上限');
  }
  const bytes = Buffer.from(base64, 'base64');
  if (
    bytes.length < 44 ||
    bytes.length > maxBytes ||
    bytes.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    bytes.subarray(8, 12).toString('ascii') !== 'WAVE'
  ) {
    throw fail('语音转写仅接受有效的 WAV 音频分段');
  }
  return bytes;
}

function inferRatio(width, height) {
  const r = width / height;
  const candidates = [
    ['16:9', 16 / 9],
    ['9:16', 9 / 16],
    ['1:1', 1],
    ['4:3', 4 / 3],
    ['3:4', 3 / 4],
    ['21:9', 21 / 9],
  ];
  return candidates.sort((a, b) => Math.abs(r - a[1]) - Math.abs(r - b[1]))[0][0];
}

async function resolveRoot(project) {
  const current = await project.projects.folders.root(
    await project.projects.folders.state(project.id),
    project.id,
  );
  if (require('node:path').relative(project.directory, current)) {
    throw fail('项目目录已变更，请重新打开剪辑工作室');
  }
  return current;
}

async function pickTranscriptionConnection(connections, connectionId) {
  const db = await connections.readDatabase();
  const preferredId = connectionId || db.routes?.text || db.activeId;
  const candidate =
    (preferredId && db.connections.find(c => c.id === preferredId && c.baseUrl && c.apiKey)) ||
    db.connections.find(c => c.baseUrl && c.apiKey);
  if (!candidate?.baseUrl || !candidate?.apiKey) {
    throw fail('请先在七巧「模型连接」配置供应商 API 地址和密钥后再使用语音转文字');
  }
  return candidate;
}

async function callWhisperChunk(connection, wavBytes, options, signal) {
  const base = connection.baseUrl.replace(/\/+$/, '');
  const endpoint = base + (base.endsWith('/v1') ? '' : '/v1') + '/audio/transcriptions';
  const model = options.model || connection.audioModel || 'whisper-1';

  const send = async verbose => {
    const form = new FormData();
    form.set('file', new Blob([wavBytes], { type: 'audio/wav' }), 'chunk.wav');
    form.set('model', model);
    form.set('response_format', verbose ? 'verbose_json' : 'json');
    if (options.language && options.language !== 'auto') form.set('language', options.language);
    if (options.prompt) form.set('prompt', options.prompt);
    if (verbose) {
      form.append('timestamp_granularities[]', 'word');
      form.append('timestamp_granularities[]', 'segment');
    }
    return fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${connection.apiKey}` },
      body: form,
      redirect: 'error',
      signal,
    });
  };

  let response = await send(true);
  if (response.status === 400) {
    await response.body?.cancel().catch(() => {});
    response = await send(false);
  }
  if (!response.ok) {
    const raw = await boundedBytes(response, 8192).catch(() => null);
    let detail = '';
    if (raw) {
      try {
        const parsed = JSON.parse(raw.toString('utf8'));
        detail = parsed?.error?.message || parsed?.message || '';
      } catch {
        detail = raw.toString('utf8').slice(0, 160).trim();
      }
    }
    throw fail(`语音转写请求失败（HTTP ${response.status}）${detail ? '：' + detail : ''}`);
  }
  const bytes = await boundedBytes(response, 16 * 1024 * 1024);
  try {
    return { model, payload: JSON.parse(bytes.toString('utf8')) };
  } catch {
    throw fail('语音转写服务未返回有效 JSON');
  }
}

function createCutAiService({ projects, connections, tasks, workflow, inspectImage }) {
  const publishing = new Map();
  const generating = new Map();

  return {
    async transcribe(project, input = {}) {
      const dir = await resolveRoot(project);
      const language = typeof input.language === 'string' ? input.language.trim().slice(0, 24) : '';
      const requestedModel = typeof input.model === 'string' ? input.model.trim().slice(0, 120) : '';
      const prompt = typeof input.prompt === 'string' ? input.prompt.trim().slice(0, 500) : '';
      const mediaId = typeof input.mediaId === 'string' && input.mediaId.length <= 512 ? input.mediaId : '';

      let receiptFile = null;
      if (mediaId) {
        const mediaPath = await project.files.resolve(mediaId);
        const stat = await fs.stat(mediaPath, { bigint: true });
        const cacheKey = createHash('sha256')
          .update(JSON.stringify([mediaId, disk.stamp(stat), language, requestedModel]))
          .digest('hex');
        receiptFile = await disk.privateFile(dir, 'cut-transcripts', cacheKey + '.json');
        if (!input.force) {
          const cached = await fs.readFile(receiptFile, 'utf8').then(JSON.parse).catch(e => {
            if (e.code !== 'ENOENT') throw e;
            return null;
          });
          if (cached && Array.isArray(cached.segments)) {
            return { ...cached, cached: true };
          }
        }
      }

      const rawChunks = Array.isArray(input.chunks) && input.chunks.length > 0
        ? input.chunks
        : input.wavBase64
          ? [{ offsetSeconds: Number(input.offsetSeconds) || 0, durationSeconds: Number(input.durationSeconds) || 0, wavBase64: input.wavBase64 }]
          : [];
      if (!rawChunks.length || rawChunks.length > 48) {
        throw fail('请提供 1–48 个待转写 WAV 音频分段');
      }

      const connection = await pickTranscriptionConnection(connections, input.connectionId);
      const signal = AbortSignal.timeout(300_000);
      const segments = [];
      const texts = [];
      let usedModel = requestedModel || connection.audioModel || 'whisper-1';
      let detectedLanguage = language || 'auto';

      for (const chunk of rawChunks) {
        const offset = Math.max(0, Number(chunk?.offsetSeconds) || 0);
        const fallbackEnd = offset + Math.max(0.2, Number(chunk?.durationSeconds) || 10);
        const wavBytes = decodeWav(chunk?.wavBase64);
        const { model, payload } = await callWhisperChunk(
          connection,
          wavBytes,
          { model: requestedModel, language, prompt },
          signal,
        );
        usedModel = model;
        if (typeof payload?.language === 'string' && payload.language.trim()) {
          detectedLanguage = payload.language.trim();
        }
        const chunkText = typeof payload?.text === 'string' ? payload.text.trim() : '';
        if (chunkText) texts.push(chunkText);

        const rawWords = Array.isArray(payload?.words)
          ? payload.words
              .map(w => ({
                text: String(w?.word ?? w?.text ?? '').trim(),
                start: offset + Math.max(0, Number(w?.start) || 0),
                end: offset + Math.max(0, Number(w?.end) || 0),
              }))
              .filter(w => w.text && w.end > w.start)
          : [];

        if (Array.isArray(payload?.segments) && payload.segments.length > 0) {
          for (const seg of payload.segments) {
            const text = String(seg?.text ?? '').trim();
            if (!text) continue;
            const start = offset + Math.max(0, Number(seg?.start) || 0);
            const end = Math.max(start + 0.05, offset + (Number(seg?.end) || 0));
            const segWords = Array.isArray(seg?.words)
              ? seg.words
                  .map(w => ({
                    text: String(w?.word ?? w?.text ?? '').trim(),
                    start: offset + Math.max(0, Number(w?.start) || 0),
                    end: offset + Math.max(0, Number(w?.end) || 0),
                  }))
                  .filter(w => w.text && w.end > w.start)
              : rawWords.filter(w => w.start >= start - 0.05 && w.end <= end + 0.05);
            segments.push({
              text,
              start,
              end,
              ...(segWords.length ? { words: segWords } : {}),
            });
          }
        } else if (chunkText) {
          segments.push({
            text: chunkText,
            start: offset,
            end: rawWords.at(-1)?.end || fallbackEnd,
            ...(rawWords.length ? { words: rawWords } : {}),
          });
        }
      }

      const result = {
        ...(mediaId ? { mediaId } : {}),
        model: usedModel,
        language: detectedLanguage,
        text: texts.join(' ').trim(),
        segments,
        updatedAt: Date.now(),
      };
      if (receiptFile) {
        await atomicWrite(receiptFile, JSON.stringify(result));
      }
      return { ...result, cached: false };
    },

    async captureFrame(project, input = {}) {
      const dir = await resolveRoot(project);
      const { bytes, width, height } = decodePng(input.pngBase64);
      const stem = disk.safeLabel(String(input.name || '时间线抽帧').replace(/\.png$/i, ''));
      await fs.mkdir(await safePath(dir, '剪辑帧'), { recursive: true });
      for (;;) {
        const relative = await disk.available(dir, '剪辑帧', stem + '.png');
        const target = await disk.resolveFile(dir, relative);
        try {
          await disk.publish(target, temp => fs.writeFile(temp, bytes));
          return {
            mediaId: disk.diskId(relative),
            relative,
            width,
            height,
            bytes: bytes.length,
          };
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
    },

    async generateVideo(project, input = {}) {
      const dir = await resolveRoot(project);
      const requestId = String(input.requestId || '');
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(requestId)) {
        throw fail('requestId 格式无效');
      }
      const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
      if (!prompt || prompt.length > 4000) {
        throw fail('请填写 1–4000 字的视频生成提示词');
      }
      const seconds = Math.max(1, Math.min(30, Math.round(Number(input.seconds) || 5)));
      const width = Math.max(16, Math.min(4096, Math.round(Number(input.width) || 1920)));
      const height = Math.max(16, Math.min(4096, Math.round(Number(input.height) || 1080)));
      const labelStem = disk.safeLabel(String(input.name || prompt.slice(0, 18) || 'AI补镜'));
      const frameDigest = b64 =>
        b64
          ? createHash('sha256')
              .update(String(b64).replace(/^data:image\/png;base64,/, ''))
              .digest('hex')
          : '';
      const fingerprint = createHash('sha256')
        .update(
          JSON.stringify([
            prompt,
            seconds,
            width,
            height,
            input.model || '',
            frameDigest(input.firstFrameBase64),
            frameDigest(input.lastFrameBase64),
          ]),
        )
        .digest('hex');

      const receiptFile = await disk.privateFile(dir, 'cut-ai-videos', requestId + '.json');
      if (generating.has(receiptFile)) {
        const settled = await generating.get(receiptFile);
        if (settled.fingerprint !== fingerprint) {
          throw fail('requestId 已用于另一组视频生成参数');
        }
        return { taskId: settled.taskId, replayed: true };
      }

      let isReplay = false;
      const job = (async () => {
        const prior = await fs.readFile(receiptFile, 'utf8').then(JSON.parse).catch(e => {
          if (e.code !== 'ENOENT') throw e;
          return null;
        });
        if (prior) {
          isReplay = true;
          return prior;
        }

        const assets = [];
        const references = [];
        if (input.firstFrameBase64) {
          const { bytes } = decodePng(input.firstFrameBase64);
          const saved = await saveImage(projects.root, bytes, inspectImage);
          const id = `cut-frame-first-${requestId}`;
          assets.push({ id, name: '首帧', kind: 'image', mimeType: 'image/png', ...saved });
          references.push({ assetId: id, nodeId: id, kind: 'image', role: '首帧' });
        }
        if (input.lastFrameBase64) {
          const { bytes } = decodePng(input.lastFrameBase64);
          const saved = await saveImage(projects.root, bytes, inspectImage);
          const id = `cut-frame-last-${requestId}`;
          assets.push({ id, name: '尾帧', kind: 'image', mimeType: 'image/png', ...saved });
          references.push({ assetId: id, nodeId: id, kind: 'image', role: '尾帧' });
        }

        const videoMode =
          references.length === 2 ? 'frames' : references.length === 1 ? 'first' : 'text';
        const evenW = 2 * Math.round(width / 2);
        const evenH = 2 * Math.round(height / 2);
        const compiled = {
          mode: 'video',
          model: typeof input.model === 'string' ? input.model.trim() : '',
          prompt,
          seconds,
          count: 1,
          quality: 'auto',
          videoMode,
          videoRatio: inferRatio(evenW, evenH),
          videoResolution: Math.min(evenW, evenH) >= 1080 ? '1080p' : '720p',
          size: `${evenW}x${evenH}`,
          references,
        };

        const submitted = await workflow.submit({
          projectId: project.id,
          nodeId: 'cut-ai-' + requestId,
          label: '剪辑补镜 · ' + labelStem,
          assets,
          compiled,
        });
        const record = { taskId: submitted.id, fingerprint, name: labelStem };
        await atomicWrite(receiptFile, JSON.stringify(record));
        return record;
      })();
      generating.set(receiptFile, job);
      let settled;
      try {
        settled = await job;
      } finally {
        generating.delete(receiptFile);
      }
      if (settled.fingerprint !== fingerprint) {
        throw fail('requestId 已用于另一组视频生成参数');
      }
      return { taskId: settled.taskId, replayed: isReplay };
    },

    async videoStatus(project, input = {}) {
      const dir = await resolveRoot(project);
      const taskId = String(input.taskId || '');
      const task = tasks
        .list()
        .find(t => t.id === taskId && t.context?.projectId === project.id);
      if (!task) throw fail('当前项目中找不到该视频生成任务');
      if (task.status !== 'completed') {
        return {
          taskId: task.id,
          status: task.status,
          stage: task.stage,
          progress: task.progress ?? 0,
          ...(task.status === 'failed' ? { error: task.message } : {}),
        };
      }

      const receipt = await disk.privateFile(dir, 'cut-ai-published', task.id + '.json');
      if (publishing.has(receipt)) return publishing.get(receipt);
      const job = (async () => {
        const prior = await fs.readFile(receipt, 'utf8').then(JSON.parse).catch(e => {
          if (e.code !== 'ENOENT') throw e;
          return null;
        });
        if (prior?.relative) {
          const existing = await disk.optional(await disk.resolveFile(dir, prior.relative));
          if (existing?.isFile() && disk.stamp(existing) === prior.stamp) {
            return {
              taskId: task.id,
              status: 'completed',
              progress: 100,
              mediaId: disk.diskId(prior.relative),
              relative: prior.relative,
            };
          }
        }

        const result = JSON.parse(
          await fs.readFile(await safePath(projects.root, 'results', task.id + '.json'), 'utf8'),
        );
        const videoAsset = result.assets?.find(a => a.kind === 'video' && a.resource);
        if (!videoAsset) throw fail('视频生成结果尚未就绪');
        const source = await safePath(projects.root, 'resources', videoAsset.resource);
        const ext = videoAsset.resource.endsWith('.webm') ? '.webm' : '.mp4';
        const stem = disk.safeLabel(
          String(task.title || 'AI补镜').replace(/^剪辑补镜\s*·\s*/, ''),
        );
        await fs.mkdir(await safePath(dir, 'AI镜头'), { recursive: true });
        for (;;) {
          const relative = await disk.available(dir, 'AI镜头', stem + ext);
          const target = await disk.resolveFile(dir, relative);
          try {
            const saved = await disk.publish(target, temp =>
              fs.copyFile(source, temp, fs.constants.COPYFILE_FICLONE),
            );
            await atomicWrite(receipt, JSON.stringify({ relative, stamp: disk.stamp(saved) }));
            return {
              taskId: task.id,
              status: 'completed',
              progress: 100,
              mediaId: disk.diskId(relative),
              relative,
            };
          } catch (error) {
            if (error.code !== 'EEXIST') throw error;
          }
        }
      })();
      publishing.set(receipt, job);
      try {
        return await job;
      } finally {
        publishing.delete(receipt);
      }
    },

    async importExternalFile(project, input = {}) {
      const dir = await resolveRoot(project);
      const rawName = String(input.name || '');
      const ext = require('node:path').extname(rawName).toLowerCase();
      const kind = disk.typeOf('file' + ext);
      if (!['video', 'image', 'audio'].includes(kind)) {
        throw fail('仅支持导入常见视频、音频或图片文件');
      }
      const stem = disk.safeLabel(rawName.slice(0, rawName.length - ext.length) || '导入素材');
      const rawFolder = typeof input.folder === 'string' && input.folder.trim() ? input.folder.trim() : '素材';
      const folderParts = disk.parts(rawFolder);
      if (
        folderParts.some(p => p.startsWith('.')) ||
        ['剪辑/projects', '剪辑/media', '剪辑/content'].some(internal => disk.within(rawFolder, internal))
      ) {
        throw fail('不能导入到剪辑内部目录');
      }
      await fs.mkdir(await safePath(dir, ...folderParts), { recursive: true });

      const maxBytes = 2 * 1024 * 1024 * 1024;
      for (;;) {
        const relative = await disk.available(dir, rawFolder, stem + ext);
        const target = await disk.resolveFile(dir, relative);
        let written = 0;
        try {
          await disk.publish(target, async temp => {
            if (input.stream) {
              const handle = await fs.open(temp, 'wx');
              try {
                for await (const chunk of input.stream) {
                  written += chunk.byteLength;
                  if (written > maxBytes) throw fail('单次拖入素材大小不能超过 2 GiB');
                  await handle.writeFile(chunk);
                }
              } finally {
                await handle.close();
              }
            } else {
              const clean = String(input.base64 || '').replace(/^data:[^;]+;base64,/, '');
              const buf = Buffer.from(clean, 'base64');
              written = buf.length;
              if (!written || written > maxBytes) throw fail('文件内容为空或超出限制');
              await fs.writeFile(temp, buf);
            }
            if (!written) throw fail('导入的文件内容为空');
          });
          return {
            mediaId: disk.diskId(relative),
            relative,
            name: disk.leaf(relative),
            kind,
            bytes: written,
          };
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
    },

    async exportSubtitle(project, input = {}) {
      const dir = await resolveRoot(project);
      const format = input.format === 'vtt' ? 'vtt' : 'srt';
      const content = typeof input.content === 'string' ? input.content : '';
      if (!content.trim() || content.length > 5_000_000) {
        throw fail('字幕内容为空或超出长度上限');
      }
      const stem = disk.safeLabel(String(input.name || '时间线字幕').replace(/\.(?:srt|vtt)$/i, ''));
      const bytes = Buffer.from(content, 'utf8');
      await fs.mkdir(await safePath(dir, '成片'), { recursive: true });
      for (;;) {
        const relative = await disk.available(dir, '成片', `${stem}.${format}`);
        const target = await disk.resolveFile(dir, relative);
        try {
          await disk.publish(target, temp => fs.writeFile(temp, bytes));
          return {
            relative,
            format,
            bytes: bytes.length,
          };
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
    },

    async generateSpeech(project, input = {}) {
      const dir = await resolveRoot(project);
      const text = typeof input.text === 'string' ? input.text.trim() : '';
      if (!text || text.length > 4096) {
        throw fail('请输入 1–4096 字的配音文案');
      }
      const voice =
        typeof input.voice === 'string' && input.voice.trim()
          ? input.voice.trim().slice(0, 80)
          : 'alloy';
      const speed = Math.max(0.25, Math.min(4, Number(input.speed) || 1));
      const format = ['mp3', 'wav', 'aac'].includes(input.format) ? input.format : 'mp3';
      const mimeType =
        format === 'wav' ? 'audio/wav' : format === 'aac' ? 'audio/aac' : 'audio/mpeg';

      const connection = await pickTranscriptionConnection(connections, input.connectionId);
      const base = connection.baseUrl.replace(/\/+$/, '');
      const endpoint = base + (base.endsWith('/v1') ? '' : '/v1') + '/audio/speech';
      const model =
        (typeof input.model === 'string' && input.model.trim().slice(0, 120)) ||
        connection.ttsModel ||
        connection.audioModel ||
        'tts-1';

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${connection.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          input: text,
          voice,
          speed,
          response_format: format,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(180_000),
      });
      if (!response.ok) {
        const raw = await boundedBytes(response, 8192).catch(() => null);
        let detail = '';
        if (raw) {
          try {
            const parsed = JSON.parse(raw.toString('utf8'));
            detail = parsed?.error?.message || parsed?.message || '';
          } catch {
            detail = raw.toString('utf8').slice(0, 160).trim();
          }
        }
        throw fail(`AI 配音生成失败（HTTP ${response.status}）${detail ? '：' + detail : ''}`);
      }
      const bytes = await boundedBytes(response, 32 * 1024 * 1024);
      if (bytes.length < 64) {
        throw fail('模型服务未返回有效的音频数据');
      }

      const stem = disk.safeLabel(
        String(input.name || text.slice(0, 18) || 'AI配音').replace(/\.(?:mp3|wav|aac)$/i, ''),
      );
      await fs.mkdir(await safePath(dir, 'AI配音'), { recursive: true });
      for (;;) {
        const relative = await disk.available(dir, 'AI配音', `${stem}.${format}`);
        const target = await disk.resolveFile(dir, relative);
        try {
          await disk.publish(target, temp => fs.writeFile(temp, bytes));
          return {
            mediaId: disk.diskId(relative),
            relative,
            name: disk.leaf(relative),
            format,
            mimeType,
            bytes: bytes.length,
            model,
            voice,
          };
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
    },
  };
}

module.exports = { createCutAiService, decodePng, decodeWav };
