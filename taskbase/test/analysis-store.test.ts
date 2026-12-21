import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnalysisStore } from '../src/analysis/store.ts';
import { analysisConfig } from '../src/analysis/config.ts';
import { makeSnapshot } from '../src/analysis/contract.ts';
const snapshot=makeSnapshot({transcript_id:'t1',version:1,text:'有用的正文',segments:[],title:'示例',episode_id:'ep1',show_id:null,
  task_id:'transcribe',created_at:'2026-11-17',duration_seconds:null,artifact_id:null,language:'zh',provider:'whisper',model:'small',diarization:null});
const content={summary:[{kind:'source',text:'摘要',refs:['s000001']}],themes:[{title:'主题',paragraphs:[{kind:'source',text:'正文',refs:['s000001']}]}],quotes:[],limits:['未核实']};
function setup(t:TestContext) {
  const dir=mkdtempSync(join(tmpdir(),'analysis-store-')); const db=new AnalysisStore(join(dir,'db.sqlite'));
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});return db;
}
test('请求幂等、活动去重、旧结果保存及来源分离',t=>{
  const db=setup(t);const cfg=analysisConfig({});
  const a=db.create(snapshot,cfg,'request-1'); assert.equal(db.create(snapshot,cfg,'request-1').id,a.id);
  assert.equal(db.create(snapshot,cfg,'request-2').id,a.id);
  assert.throws(()=>db.create(snapshot,cfg,'request-1',true),/不同/);
  db.attachTask(a.id,'platform-1');db.acquire(a.id,'platform-1','attempt-1');
  db.stage(a.id,'attempt-1',content);db.publish(a.id,'platform-1');
  assert.equal(db.create(snapshot,cfg,'request-3').id,a.id);
  const b=db.create(snapshot,cfg,'request-4',true);
  assert.equal(b.revision,2);db.fail(b.id,'失败');assert.equal(db.latest(snapshot.hash)?.id,a.id);
  const changed={...snapshot,hash:'different-source'};assert.equal(db.latest(changed.hash),null);
});
test('取消和过期 Attempt 不得暂存或发布，旧稿保持不变',t=>{
  const db=setup(t);const r=db.create(snapshot,analysisConfig({}),'cancel-1');db.attachTask(r.id,'p');db.acquire(r.id,'p','old');
  db.acquire(r.id,'p','new');assert.throws(()=>db.stage(r.id,'old',content),/失效/);
  db.cancel(r.id);assert.throws(()=>db.stage(r.id,'new',content),/取消|终止/);
  assert.throws(()=>db.publish(r.id,'p'),/取消|终止/);
});
test('调用先预留、恢复不再调用、未知用量不按零计算',t=>{
  const db=setup(t);const r=db.create(snapshot,{...analysisConfig({}),max_tokens:2000},'budget-1');db.attachTask(r.id,'p');db.acquire(r.id,'p','a');
  db.reserveCall(r.id,'a','call-1',1200);db.unknownCall(r.id,'call-1');
  assert.equal(db.usage(r.id).reserved_tokens,1200);assert.equal(db.usage(r.id).unknown_calls,1);
  assert.throws(()=>db.reserveCall(r.id,'a','call-2',1000),/预算/);
  assert.throws(()=>db.reserveCall(r.id,'a','call-1',1200),/未知/);
});
test('活动任务不被历史分页遮挡；Worker 可在提交响应到达前绑定可信租约',t=>{
  const db=setup(t);const cfg=analysisConfig({});
  const first=db.create(snapshot,cfg,'first-job');
  for(let i=0;i<105;i++){
    const r=db.create({...snapshot,transcript_id:'other-'+i,hash:'other-'+i},cfg,'history-'+i);db.fail(r.id,'历史');
  }
  assert.ok(db.active().some(r=>r.id===first.id));
  db.acquire(first.id,'early-lease','a');db.attachTask(first.id,'early-lease');
  assert.equal(db.get(first.id).task_id,'early-lease');
});
test('发布始终校验平台任务；取消中只有平台确认先完成才能发布',t=>{
  const db=setup(t);const r=db.create(snapshot,analysisConfig({}),'publish-test');db.attachTask(r.id,'p');db.acquire(r.id,'p','a');
  db.stage(r.id,'a',content);db.requestCancel(r.id);
  assert.throws(()=>db.publish(r.id,'p'),/取消|终止/);
  db.publish(r.id,'p',null,true);
  assert.throws(()=>db.publish(r.id,'unrelated'),/关联|任务/);
});
