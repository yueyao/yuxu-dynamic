import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Store } from '../src/store.ts';
import { AnalysisStore } from '../src/analysis/store.ts';
import { makeSnapshot } from '../src/analysis/contract.ts';
import { analysisConfig } from '../src/analysis/config.ts';
import { analysisManifest, ANALYSIS_APP_ID } from '../src/analysis/manifest.ts';
import { WorkerClient, type WorkerLease } from '../src/worker-sdk.ts';
import { executeAnalysisLease } from '../src/analysis/worker.ts';
import { DeepSeekClient } from '../src/analysis/deepseek.ts';

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'analysis-recovery-')); const path = join(dir, 'db');
  const platform = new Store(path); platform.upsertApp(analysisManifest);
  const store = new AnalysisStore(path);
  const snapshot = makeSnapshot({ transcript_id: 't', task_id: 'source', version: 1, text: '原文论述有条件的观点。',
    segments: [], episode_id: null, show_id: null, title: '恢复', created_at: '2026-11-18', duration_seconds: null,
    artifact_id: null, language: 'zh', provider: 'whisper', model: 'small', diarization: null });
  const record = store.create(snapshot, analysisConfig({}), 'recovery-job');
  const task = platform.createTask('owner', ANALYSIS_APP_ID, 'episode/analyze', {
    analysis_id: record.id, source_hash: record.source_hash, config_hash: record.config_hash,
  }).task;
  store.attachTask(record.id, task.task_id);
  t.after(() => { store.close(); platform.closeDb(); rmSync(dir, { recursive: true, force: true }); });
  return { dir, path, platform, store, record, task };
}

test('旧 Worker 延迟 acquire 或继续写入不能抢回平台的新 Attempt', t => {
  const { platform, store, record } = setup(t);
  const old = platform.lease(ANALYSIS_APP_ID)!;
  platform.heartbeat(old.task_id, old.attempt_id, ANALYSIS_APP_ID);
  store.acquire(record.id, old.task_id, old.attempt_id);
  platform.sweep(Date.now() + 61_000);
  const current = platform.lease(ANALYSIS_APP_ID)!;
  store.acquire(record.id, current.task_id, current.attempt_id);
  assert.throws(() => store.acquire(record.id, old.task_id, old.attempt_id), /租约|失效/);
  assert.equal(store.get(record.id).attempt_id, current.attempt_id);
  assert.throws(() => store.reserveCall(record.id, old.attempt_id, 'stale-call', 100), /租约|失效/);
  platform.close(current.task_id, 'owner', 'cancel');
  assert.throws(() => store.reserveCall(record.id, current.attempt_id, 'closed-call', 100), /租约|失效/);
});

test('上传成功但 complete 前中断，恢复复用模型结果并重新上传当前 Attempt 产物', async t => {
  const { platform, store, record } = setup(t); let calls = 0; let loseComplete = true;
  const provider = new DeepSeekClient('fake', async (_url, init) => {
    calls++; const u = JSON.parse(JSON.parse(String(init!.body)).messages[1].content);
    const p = { kind: 'source', text: '原文论述有条件的观点。', refs: ['s000001'] };
    const content = u.stage === 'extract' ? { covered: u.chunk.parts.map(({ segment_id, from, to }: any) => ({ segment_id, from, to })), materials: [{ claim: p.text, reason: '原文提到条件', refs: p.refs }] }
      : u.stage === 'outline' ? { themes: [{ title: '条件', refs: p.refs }], limits: ['未外部核验'] }
      : u.stage === 'theme' ? { title: '条件', paragraphs: [p] }
      : u.stage === 'check' ? { issues: [] } : { summary: [p], quotes: [], limits: ['未外部核验'] };
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } });
  });
  // 只替换传输层；租约、产物所有权和完成校验使用真实平台 Store。
  class LocalClient extends WorkerClient {
    constructor() { super({ baseUrl: 'http://127.0.0.1', token: 'fixture' }); }
    override async heartbeat(lease: WorkerLease) { platform.heartbeat(lease.task_id, lease.attempt_id, ANALYSIS_APP_ID); }
    override async uploadArtifact(lease: WorkerLease, name: string, data: Uint8Array | Buffer, contentType = 'text/markdown') {
      const id = randomUUID(); platform.createArtifact(lease.task_id, lease.attempt_id, ANALYSIS_APP_ID, id, name, contentType, data.byteLength, 'fixture-sha'); return id;
    }
    override async complete(lease: WorkerLease, output: unknown) {
      if (loseComplete) { loseComplete = false; throw new Error('模拟上传后进程中断'); }
      platform.complete(lease.task_id, lease.attempt_id, ANALYSIS_APP_ID, output);
    }
  }
  const client = new LocalClient(); const first = platform.lease(ANALYSIS_APP_ID)!;
  await assert.rejects(() => executeAnalysisLease(client, first, store, provider), /进程中断/);
  assert.equal(calls, 5);
  platform.sweep(Date.now() + 61_000); const next = platform.lease(ANALYSIS_APP_ID)!;
  await executeAnalysisLease(client, next, store, provider);
  assert.equal(calls, 5); assert.equal(platform.getTask(first.task_id).status, 'succeeded');
  assert.equal(store.get(record.id).status, 'saving');
});

test('另一进程在 progress 读写间取消，不能被旧进度恢复为 running', async t => {
  const { dir, path, platform, store, record } = setup(t);
  const lease = platform.lease(ANALYSIS_APP_ID)!; store.acquire(record.id, lease.task_id, lease.attempt_id);
  const ready = join(dir, 'ready'); const done = join(dir, 'done'); let childResult: Promise<number | null> | undefined;
  const original = store.assertAttempt.bind(store);
  store.assertAttempt = (...args) => {
    original(...args);
    // 在真实读/写边界暂停父进程，让独立进程争用同一 SQLite。
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import { writeFileSync } from 'node:fs';
      import { AnalysisStore } from ${JSON.stringify(pathToFileURL(join(process.cwd(), 'src/analysis/store.ts')).href)};
      writeFileSync(process.argv[3],'ready');const s=new AnalysisStore(process.argv[1]);
      s.cancel(process.argv[2]);writeFileSync(process.argv[4],'done');s.close();
    `, path, record.id, ready, done], { stdio: 'ignore' });
    childResult = new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    const limit = Date.now() + 3000; const wait = new Int32Array(new SharedArrayBuffer(4));
    while (!existsSync(ready) && Date.now() < limit) Atomics.wait(wait, 0, 0, 10);
    assert.ok(existsSync(ready), '子进程应启动');
    const pause = Date.now() + 200;
    while (!existsSync(done) && Date.now() < pause) Atomics.wait(wait, 0, 0, 5);
  };
  store.progress(record.id, lease.attempt_id, '梳理内容');
  assert.equal(await childResult, 0);
  assert.equal(store.get(record.id).status, 'canceled');
});
