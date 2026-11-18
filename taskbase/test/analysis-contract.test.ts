import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeSnapshot, chunkSnapshot, validateArticle, references } from '../src/analysis/contract.ts';
import { renderAnalysisMarkdown } from '../src/analysis/markdown.ts';
import type { TranscriptRecord } from '../src/transcription/store.ts';
export function transcript(overrides: Partial<TranscriptRecord> = {}): TranscriptRecord {
  return { transcript_id: 't1', task_id: 'task1', episode_id: 'ep1', show_id: null, title: '一期节目',
    version: 2, diarization: null, text: '观点一。观点二。', segments: [
      { start: 1, end: 3, text: '观点一。', speaker_id: 'speaker_1' },
      { start: 4, end: 6, text: '观点二。', speaker_id: 'speaker_2' }],
    language: 'zh', provider: 'whisper', model: 'small', duration_seconds: 6, artifact_id: null,
    created_at: '2026-11-17T00:00:00Z', ...overrides };
}
export function article() {
  return { summary: [{ kind: 'source', text: '讨论了两个观点。', refs: ['s000001','s000002'] }],
    themes: [{ title: '两种观点的差别', paragraphs: [
      { kind: 'source', text: '说话者 1 讨论了第一个观点。', refs: ['s000001'] },
      { kind: 'interpretation', text: '两种观点仍需区分适用条件。', refs: ['s000001','s000002'] }] }],
    quotes: ['s000002'], limits: ['未另行核验节目中的事实性声称。'] };
}
test('快照固定来源/标签，全文不一致时保全正文并降级时间', () => {
  const source=transcript(); const snapshot=makeSnapshot(source);
  source.segments[0].text='篡改'; assert.equal(snapshot.segments[0].text,'观点一。');
  assert.equal(snapshot.segments[0].speaker,'说话者 1');
  assert.notEqual(snapshot.hash,makeSnapshot(source).hash);
  const fallback=makeSnapshot(transcript({version:1,text:'完整正文\n\n缺失部分',segments:[]}));
  assert.equal(fallback.segments[0].start,null); assert.ok(fallback.notices.length);
  assert.equal(fallback.segments.map(s=>s.text).join('\n\n'),'完整正文\n\n缺失部分');
});
test('超长原段连续拆分与分块全覆盖，不推算拆分段时间', () => {
  const text='甲'.repeat(10000); const source=makeSnapshot(transcript({text,segments:[{start:0,end:10,text}]}));
  const chunks=chunkSnapshot(source,1000);
  assert.ok(chunks.length>1); assert.equal(chunks.flatMap(c=>c.parts).map(s=>s.text).join(''),text);
  assert.ok(chunks.every(c=>Buffer.byteLength(JSON.stringify(c.parts))<2000));
  assert.equal(source.segments.length,5);assert.ok(source.segments.every(s=>s.start===null));
  const ids=new Set(source.segments.map(s=>s.id));
  assert.ok(chunks.every(c=>c.parts.every(p=>ids.has(p.segment_id))));
});
test('内容拒绝非法引用/无源摘要/猜测的引文文本', () => {
  const snapshot=makeSnapshot(transcript()); const valid=validateArticle(article(),snapshot);
  assert.equal(valid.themes.length,1);
  assert.throws(()=>validateArticle({...article(),quotes:['not-exist']},snapshot),/引用/);
  assert.throws(()=>validateArticle({...article(),summary:[{kind:'source',text:'结论',refs:[]}]},snapshot),/引用/);
  assert.throws(()=>validateArticle({...article(),quotes:[{text:'编造'}]},snapshot));
  assert.throws(()=>references(Array(31).fill('s000001'),snapshot),/每段最多 30/);
});
test('Markdown 引文程序提取，不猜姓名；草稿与来源保留', () => {
  const snapshot=makeSnapshot(transcript()); const content=validateArticle(article(),snapshot);
  const md=renderAnalysisMarkdown(snapshot,content,{revision:2,created_at:'2026-11-17',status:'review',issues:['引用待核']});
  assert.match(md,/待审草稿/); assert.match(md,/基于原稿 v2/); assert.match(md,/> 观点二。/);
  assert.match(md,/AI 解读：/); assert.match(md,/说话者 2/); assert.match(md,/\[\^s000002\]:/);
  assert.doesNotMatch(md,/主持人|嘉宾/);
});
