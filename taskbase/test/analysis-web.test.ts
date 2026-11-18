import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Store } from '../src/store.ts';
import { createPlatformServer } from '../src/server.ts';
import { createWebServer } from '../web/server.ts';
import { TranscriptionStore } from '../src/transcription/store.ts';
import { AnalysisStore } from '../src/analysis/store.ts';
import { WorkerClient } from '../src/worker-sdk.ts';
import { runAnalysisOnce } from '../src/analysis/worker.ts';
import { DeepSeekClient } from '../src/analysis/deepseek.ts';

test('解读 HTTP 闭环：授权、预检、实际平台租约、入库、引用与导出', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'analysis-web-'));
  const dbPath = join(directory, 'db');
  const platform = new Store(dbPath);
  platform.bootstrap('owner', 'a-long-test-password');
  const server = createPlatformServer(platform, { artifactDir: join(directory, 'artifacts'), requestLog: () => {} });
  await new Promise<void>((resolve, reject) => {server.once('error', reject);server.listen(0, '127.0.0.1', resolve);});
  const platformUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const web = createWebServer({ platformUrl, dbPath, publicDir: fileURLToPath(new URL('../web/public', import.meta.url)),
    platformOwnerUsername: 'owner', platformOwnerPassword: 'a-long-test-password', requestLog: () => {} });
  await new Promise<void>((resolve, reject) => {web.once('error', reject);web.listen(0, '127.0.0.1', resolve);});
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  const transcripts = new TranscriptionStore(dbPath);
  const analyses = new AnalysisStore(dbPath);
  t.after(async () => {
    await new Promise<void>(resolve => web.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
    transcripts.close(); analyses.close(); platform.closeDb();
    await rm(directory, { recursive: true, force: true });
  });
  const source = transcripts.save({ taskId: 'source', version: 1, title: 'HTTP 集成样本', text: '原文讨论结构与条件。',
    segments: [], language: 'zh', provider: 'whisper', model: 'small', durationSeconds: null, artifactId: null });
  assert.equal((await fetch(`${base}/api/analysis/records`)).status, 401);
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'owner', password: 'a-long-test-password' }) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const csrf = (await login.json() as any).csrf_token;
  const request = async (path: string, body?: unknown) => {
    const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json() as any;
    assert.ok(response.ok, JSON.stringify(data)); return data;
  };
  assert.equal((await fetch(`${base}/api/analysis/register`, { method: 'POST', headers: { cookie }, body: '{}' })).status, 403);
  const registration = await request('/api/analysis/register', {});
  assert.equal(typeof registration.worker_token, 'string');
  const client = new WorkerClient({ baseUrl: platformUrl, token: registration.worker_token });
  assert.equal(await client.lease(), null);
  const preflight = await request(`/api/analysis/preflight?transcript_id=${source.transcript_id}`);
  assert.equal(preflight.can_submit, true);
  let calls = 0;
  const provider = new DeepSeekClient('fake-key', async (_url, init) => {
    calls++;
    const user = JSON.parse(JSON.parse(String(init!.body)).messages[1].content);
    const paragraph = { kind: 'source', text: '原文讨论结构与条件。', refs: ['s000001'] };
    const content = user.stage === 'extract' ? { covered: user.chunk.parts.map(({ segment_id, from, to }: any) => ({ segment_id, from, to })),
      materials: [{ claim: paragraph.text, reason: '原文提到两者', refs: paragraph.refs }] }
      : user.stage === 'outline' ? { themes: [{ title: '结构与条件', refs: paragraph.refs }], limits: ['未作外部核验'] }
      : user.stage === 'theme' ? { title: '结构与条件', paragraphs: [paragraph] }
      : user.stage === 'check' ? { issues: [] } : { summary: [paragraph], quotes: paragraph.refs, limits: ['未作外部核验'] };
    return Response.json({ model: 'deepseek-flash', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }],
      usage: { prompt_tokens: 100, completion_tokens: 50 } });
  });
  const input = { transcript_id: source.transcript_id, request_key: 'http-analysis-1', preflight_hash: preflight.preflight_hash };
  const created = await request('/api/analysis/records', input);
  assert.equal((await request('/api/analysis/records', input)).record_id, created.record_id);
  for (let i = 0; i < 40 && !analyses.get(created.record_id).task_id; i++) await new Promise(r => setTimeout(r, 25));
  assert.ok(analyses.get(created.record_id).task_id);
  assert.equal(await runAnalysisOnce(client, analyses, provider), true);
  for (let i = 0; i < 100 && analyses.get(created.record_id).status !== 'succeeded'; i++) await new Promise(r => setTimeout(r, 30));
  const result = await request(`/api/analysis/records/${created.record_id}`);
  assert.equal(result.record.status, 'succeeded'); assert.equal(calls, 5);
  const reference = await request(`/api/analysis/records/${created.record_id}/references/s000001`);
  assert.equal(reference.segment.text, source.text);
  const download = await fetch(`${base}/api/analysis/records/${created.record_id}/markdown`, { headers: { cookie } });
  assert.equal(download.status, 200); assert.match(await download.text(), /综合摘要/);
  assert.equal(transcripts.getById(source.transcript_id)!.text, source.text);
  assert.equal((await fetch(`${base}/api/analysis/records/${created.record_id}/references/other`, { headers: { cookie } })).status, 404);
  assert.equal((await fetch(`${base}/api/analysis/records/${created.record_id}/markdown`)).status, 401);
});
