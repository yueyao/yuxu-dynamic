import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnalysisApi } from '../web/analysis-api.ts';
import { AnalysisStore } from '../src/analysis/store.ts';
import { AnalysisRunner } from '../src/analysis/runner.ts';
import { analysisConfig } from '../src/analysis/config.ts';
import { makeSnapshot } from '../src/analysis/contract.ts';
import { TranscriptionStore } from '../src/transcription/store.ts';
import { PodcastStore } from '../src/podcast/store.ts';

test('平台暂不可用仍能从原稿默认入口查询已有可用解读，禁止新调用', async t => {
  const dir=mkdtempSync(join(tmpdir(),'analysis-preflight-'));const path=join(dir,'db');
  const store=new AnalysisStore(path);const transcripts=new TranscriptionStore(path);const podcasts=new PodcastStore(path);
  t.after(()=>{store.close();transcripts.close();podcasts.close();rmSync(dir,{recursive:true,force:true});});
  const source=transcripts.save({taskId:'p',language:'zh',provider:'whisper',model:'small',durationSeconds:null,text:'原文',segments:[],artifactId:null});
  const r=store.create(makeSnapshot(source),analysisConfig({}),'preflight-record');store.attachTask(r.id,'p');store.acquire(r.id,'p','a');
  store.stage(r.id,'a',{summary:[{kind:'source',text:'摘要',refs:['s000001']}],themes:[{title:'主题',paragraphs:[{kind:'source',text:'内容',refs:['s000001']}]}],quotes:[],limits:['未经外部核验']});
  store.publish(r.id,'p');
  const request=async<T>():Promise<T>=>{throw new Error('platform down');};
  const api=new AnalysisApi({store,transcripts,podcasts,request,runner:new AnalysisRunner(store,request),config:analysisConfig({})});
  const check=await api.preflight(source.transcript_id);
  assert.equal(check.latest,r.id);assert.equal(check.can_submit,false);assert.match(String(check.reason),/可继续阅读/);
});
