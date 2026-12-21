import assert from 'node:assert/strict';
import { test } from 'node:test';

test('HTTP浏览器缺少randomUUID时仍能生成安全且格式合法的幂等键', async () => {
  // @ts-expect-error 浏览器原生 ES 模块由 Node 在没有 DOM 时载入验证纯函数。
  const { makeAnalysisRequestKey } = await import('../web/public/analysis.js');
  let filled = false;
  const key = makeAnalysisRequestKey({ getRandomValues(bytes: Uint8Array) {
    filled = true; bytes.forEach((_, index) => { bytes[index] = index + 1; }); return bytes;
  } });
  assert.equal(filled, true);
  assert.match(key, /^[a-zA-Z0-9:_-]{8,200}$/);
  assert.equal(key, 'analysis-0102030405060708090a0b0c0d0e0f10');
});
