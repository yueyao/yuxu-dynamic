import assert from 'node:assert/strict';
import { test } from 'node:test';
import { messages } from '../src/analysis/prompts.ts';

test('摘要与复核分别约束输出，摘要不能复制主题中的推论', () => {
  const input = { themes: [{ title: '主题', paragraphs: [{ kind: 'interpretation', text: 'AI 推论', refs: ['s000001'] }] }] };
  const raw = JSON.parse(messages('summary', input, { summary: [{ kind: 'source', text: '摘要', refs: ['s000001'] }], quotes: [], limits: ['边界'] })[1].content);
  assert.match(raw.instruction, /summary.*kind.*source/);
  assert.match(raw.instruction, /不.*interpretation/);
  assert.match(raw.instruction, /每段.*30/);
  assert.match(raw.instruction, /摘要.*压缩|压缩.*摘要/);
  assert.deepEqual(raw.themes, input.themes);
  const check = JSON.parse(messages('check', { sources: [] }, { issues: [] })[1].content);
  assert.match(check.instruction, /issues/);
  assert.doesNotMatch(check.instruction, /summary.*kind.*source/);
});

test('提纲遵守来源规模上限，修订包含明确错误与正确结构', () => {
  const raw = JSON.parse(messages('outline', { max_themes: 3, materials: [] }, { themes: [], limits: [] }, '每段最多 30 个引用')[1].content);
  assert.match(raw.instruction, /max_themes/);
  assert.match(raw.instruction, /合并/);
  assert.match(raw.repair, /每段最多 30/);
  assert.deepEqual(raw.example, { themes: [], limits: [] });
});
