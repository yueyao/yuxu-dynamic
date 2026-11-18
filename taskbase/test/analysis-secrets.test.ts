import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inspect } from 'node:util';
import { DeepSeekClient } from '../src/analysis/deepseek.ts';
import { analysisConfig } from '../src/analysis/config.ts';

const fixture = 'fixture-analysis-secret-not-a-real-key';

test('模型凭据不会被 JSON 或调试打印暴露，也不进入生成配置', () => {
  const client = new DeepSeekClient(fixture);
  assert.equal(JSON.stringify(client).includes(fixture), false);
  assert.equal(inspect(client, { showHidden: true }).includes(fixture), false);
  assert.deepEqual(analysisConfig({ DEEPSEEK_API_KEY: fixture }), analysisConfig({}));
});

test('分析启动脚本加载本地私密环境文件，已有环境变量优先，诊断脱敏', t => {
  const dir = mkdtempSync(join(tmpdir(), 'analysis-secret-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, '.env.analysis.local'), `DEEPSEEK_API_KEY=${fixture}\n`, { mode: 0o600 });
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const args = String(pkg.scripts['worker:analysis']).split(' ');
  assert.equal(args.shift(), 'node');
  assert.equal(args.pop(), 'src/analysis/worker.ts');
  const redactionModule = new URL('../src/redact.ts', import.meta.url).href;
  const probe = `
    import { diagnosticMessage } from ${JSON.stringify(redactionModule)};
    const expected = process.env.FIXTURE_EXPECTED_SECRET;
    if (process.env.DEEPSEEK_API_KEY !== expected) process.exit(2);
    if (diagnosticMessage(new Error('upstream ' + expected)).includes(expected)) process.exit(3);
    console.log('credentials loaded and diagnostics redacted');
  `;
  const environment: NodeJS.ProcessEnv = { ...process.env, FIXTURE_EXPECTED_SECRET: fixture };
  delete environment.DEEPSEEK_API_KEY;
  const fromFile = spawnSync(process.execPath, [...args, '--input-type=module', '-e', probe], { cwd: dir, env: environment, encoding: 'utf8' });
  assert.equal(fromFile.status, 0, '启动脚本应从私密文件加载凭据');
  assert.equal((fromFile.stdout + fromFile.stderr).includes(fixture), false);
  const override = 'fixture-environment-precedence';
  const fromEnvironment = spawnSync(process.execPath, [...args, '--input-type=module', '-e', probe], {
    cwd: dir, env: { ...environment, DEEPSEEK_API_KEY: override, FIXTURE_EXPECTED_SECRET: override }, encoding: 'utf8',
  });
  assert.equal(fromEnvironment.status, 0, '部署环境凭据应优先于本地文件');
  rmSync(join(dir, '.env.analysis.local'));
  const missing = spawnSync(process.execPath, [...args, '-e', 'console.log("missing local file is optional")'], { cwd: dir, env: environment, encoding: 'utf8' });
  assert.equal(missing.status, 0, '没有本地文件的生产环境应继续使用环境变量');
});
