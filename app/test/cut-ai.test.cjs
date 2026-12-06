const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { ConnectionStore } = require('../core/connection.cjs');
const { createCutAiService } = require('../core/cut-ai.cjs');
const { cutProjectFiles } = require('../core/cut-project.cjs');

function makeSilentWav(sampleRate = 16000, samples = 1600) {
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples * 2, 40);
  return buf;
}

function makeTinyPng() {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DAwMAAAAYBAQDs7Z6KAAAAAElFTkSuQmCC',
    'base64',
  );
}

test('CutAiService transcribes with caching, captures PNG frames, and publishes AI videos', async t => {
  const tmpRoot = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'cut-ai-test-'));
  t.after(() => fs.rm(tmpRoot, { recursive: true, force: true }));

  const workspaceRoot = path.join(tmpRoot, 'workspace');
  const projectDir = path.join(tmpRoot, 'project');
  await fs.mkdir(path.join(workspaceRoot, 'resources'), { recursive: true });
  await fs.mkdir(path.join(workspaceRoot, 'results'), { recursive: true });
  await fs.mkdir(projectDir, { recursive: true });

  const wav = makeSilentWav();
  await fs.writeFile(path.join(projectDir, '口播.wav'), wav);

  let transcribeHits = 0;
  const server = http.createServer(async (req, res) => {
    if (req.url === '/v1/audio/transcriptions' && req.method === 'POST') {
      transcribeHits++;
      for await (const _chunk of req) {
        // drain request body
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          language: 'zh',
          text: '大家好 欢迎来到七巧',
          segments: [
            {
              start: 0.1,
              end: 1.4,
              text: '大家好 欢迎来到七巧',
              words: [
                { word: '大家好', start: 0.1, end: 0.6 },
                { word: '欢迎来到七巧', start: 0.65, end: 1.4 },
              ],
            },
          ],
        }),
      );
      return;
    }
    if (req.url === '/v1/audio/speech' && req.method === 'POST') {
      for await (const _chunk of req) {
        // drain request body
      }
      res.setHeader('Content-Type', 'audio/wav');
      res.end(wav);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  const connections = new ConnectionStore(workspaceRoot, {
    isEncryptionAvailable: () => true,
    encryptString: s => Buffer.from(s),
    decryptString: b => b.toString(),
  });
  await connections.save({
    name: 'Local Whisper',
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    apiKey: 'test-key',
    textModel: 'gpt-test',
  });

  const fakeProjects = {
    root: workspaceRoot,
    folders: {
      state: async () => ({ links: {} }),
      root: async () => projectDir,
    },
    readSnapshot: async () => ({ record: { document: { assets: [] } } }),
  };

  const taskRecords = [];
  const fakeTasks = { list: () => taskRecords };
  let submittedWorkflow = null;
  let submitCount = 0;
  const fakeWorkflow = {
    submit: async payload => {
      submitCount++;
      submittedWorkflow = payload;
      const mp4Hash = 'a'.repeat(64);
      const mp4Resource = `${mp4Hash}.mp4`;
      await fs.writeFile(path.join(workspaceRoot, 'resources', mp4Resource), Buffer.from('fake-mp4-bytes'));
      const id = 'task-video-1';
      await fs.writeFile(
        path.join(workspaceRoot, 'results', `${id}.json`),
        JSON.stringify({
          id,
          assets: [{ id: `${id}-0`, kind: 'video', resource: mp4Resource }],
        }),
      );
      taskRecords.push({
        id,
        title: payload.label,
        status: 'completed',
        progress: 100,
        context: { projectId: payload.projectId, kind: 'workflow' },
      });
      return { id };
    },
  };

  const ai = createCutAiService({
    projects: fakeProjects,
    connections,
    tasks: fakeTasks,
    workflow: fakeWorkflow,
    inspectImage: () => ({ width: 2, height: 2 }),
  });

  const files = cutProjectFiles(fakeProjects, 'proj-1', projectDir);
  const project = { id: 'proj-1', directory: projectDir, files, projects: fakeProjects };

  // 1. Speech transcription + deterministic cache hit
  const firstTranscript = await ai.transcribe(project, {
    mediaId: 'disk:口播.wav',
    language: 'zh',
    chunks: [{ offsetSeconds: 0, durationSeconds: 2, wavBase64: wav.toString('base64') }],
  });
  assert.equal(firstTranscript.cached, false);
  assert.equal(firstTranscript.segments.length, 1);
  assert.equal(firstTranscript.segments[0].words.length, 2);
  assert.equal(transcribeHits, 1);

  const cachedTranscript = await ai.transcribe(project, {
    mediaId: 'disk:口播.wav',
    language: 'zh',
    chunks: [{ offsetSeconds: 0, durationSeconds: 2, wavBase64: wav.toString('base64') }],
  });
  assert.equal(cachedTranscript.cached, true);
  assert.equal(transcribeHits, 1);

  // 2. Capture frame into project folder
  const pngBase64 = makeTinyPng().toString('base64');
  const captured = await ai.captureFrame(project, { name: '镜头A尾帧', pngBase64 });
  assert.equal(captured.mediaId, 'disk:剪辑帧/镜头A尾帧.png');
  assert.equal(captured.width, 2);
  assert.equal(captured.height, 2);
  const catalogItems = await files.list();
  assert.ok(catalogItems.some(i => i.id === 'disk:剪辑帧/镜头A尾帧.png'));

  // 3. First+last frame AI video generation + replay + publish
  const gen = await ai.generateVideo(project, {
    requestId: 'transition-1',
    name: '转场过渡',
    prompt: '平滑镜头推进过渡',
    seconds: 4,
    width: 1920,
    height: 1080,
    firstFrameBase64: pngBase64,
    lastFrameBase64: pngBase64,
  });
  assert.equal(gen.taskId, 'task-video-1');
  assert.equal(gen.replayed, false);
  assert.equal(submittedWorkflow.compiled.videoMode, 'frames');
  assert.equal(submittedWorkflow.compiled.videoRatio, '16:9');
  assert.equal(submittedWorkflow.compiled.references.length, 2);

  const replay = await ai.generateVideo(project, {
    requestId: 'transition-1',
    name: '转场过渡',
    prompt: '平滑镜头推进过渡',
    seconds: 4,
    width: 1920,
    height: 1080,
    firstFrameBase64: pngBase64,
    lastFrameBase64: pngBase64,
  });
  assert.equal(replay.replayed, true);

  await assert.rejects(
    ai.generateVideo(project, {
      requestId: 'transition-1',
      prompt: '不同的提示词',
      seconds: 4,
      width: 1920,
      height: 1080,
    }),
    /requestId/,
  );

  // Different frame content under same requestId + same prompt must also reject
  const altPngBase64 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
    'base64',
  ).toString('base64');
  await assert.rejects(
    ai.generateVideo(project, {
      requestId: 'transition-1',
      name: '转场过渡',
      prompt: '平滑镜头推进过渡',
      seconds: 4,
      width: 1920,
      height: 1080,
      firstFrameBase64: altPngBase64,
      lastFrameBase64: pngBase64,
    }),
    /requestId/,
  );

  // Concurrent identical requestId calls deduplicate into a single paid submission
  const [c1, c2] = await Promise.all([
    ai.generateVideo(project, {
      requestId: 'transition-concurrent',
      prompt: '并发幂等测试',
      seconds: 4,
      width: 1920,
      height: 1080,
    }),
    ai.generateVideo(project, {
      requestId: 'transition-concurrent',
      prompt: '并发幂等测试',
      seconds: 4,
      width: 1920,
      height: 1080,
    }),
  ]);
  assert.equal(submitCount, 2);
  assert.equal(c1.replayed, false);
  assert.equal(c2.replayed, true);

  const status = await ai.videoStatus(project, { taskId: gen.taskId });
  assert.equal(status.status, 'completed');
  assert.equal(status.mediaId, 'disk:AI镜头/转场过渡.mp4');
  const afterItems = await files.list();
  assert.ok(afterItems.some(i => i.id === 'disk:AI镜头/转场过渡.mp4'));

  // 4. External desktop file archiving into project folder + SRT subtitle export
  const imported = await ai.importExternalFile(project, {
    name: '转场音效.wav',
    folder: '素材',
    base64: wav.toString('base64'),
  });
  assert.equal(imported.mediaId, 'disk:素材/转场音效.wav');
  assert.equal(imported.kind, 'audio');
  assert.ok((await files.list()).some(i => i.id === 'disk:素材/转场音效.wav'));

  const sub = await ai.exportSubtitle(project, {
    name: '初剪字幕',
    format: 'srt',
    content: '1\n00:00:00,100 --> 00:00:01,400\n大家好 欢迎来到七巧\n',
  });
  assert.equal(sub.relative, '成片/初剪字幕.srt');
  assert.ok((await fs.stat(path.join(projectDir, sub.relative))).size > 10);

  // 5. AI speech (TTS) generation archived into project folder
  const speech = await ai.generateSpeech(project, {
    name: '开场旁白',
    text: '欢迎来到七巧剪辑工作室',
    voice: 'nova',
    speed: 1.1,
    format: 'wav',
  });
  assert.equal(speech.mediaId, 'disk:AI配音/开场旁白.wav');
  assert.equal(speech.relative, 'AI配音/开场旁白.wav');
  assert.equal(speech.voice, 'nova');
  assert.ok((await files.list()).some(i => i.id === 'disk:AI配音/开场旁白.wav'));
});
