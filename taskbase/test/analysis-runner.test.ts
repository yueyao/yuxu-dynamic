import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnalysisStore } from '../src/analysis/store.ts';
import { makeSnapshot } from '../src/analysis/contract.ts';
import { analysisConfig } from '../src/analysis/config.ts';
import { AnalysisRunner } from '../src/analysis/runner.ts';
const source=()=>makeSnapshot({transcript_id:'t',task_id:'p',episode_id:'e',show_id:null,version:1,diarization:null,text:'原文',segments:[],title:'测试',created_at:'2026-11-17',duration_seconds:null,artifact_id:null,language:'zh',provider:'whisper',model:'small'});
const draft={summary:[{kind:'source',text:'摘要',refs:['s000001']}],themes:[{title:'主题',paragraphs:[{kind:'source',text:'原文',refs:['s000001']}]}],quotes:[],limits:['未核验']};
test('Runner 同键恢复提交、平台成功后发布、取消迟到结果不发布',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'analysis-runner-'));const store=new AnalysisStore(join(dir,'db'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const record=store.create(source(),analysisConfig({}),'runner-1');let calls=0;let status='queued';const keys:string[]=[];
  const request=async(path:string,init:any={})=>{
    if(path==='/v1/tasks'){keys.push(init.idempotencyKey);if(calls++===0)throw new Error('response lost');return {task:{task_id:'p'}};}
    if(path.endsWith('/result'))return {output:{analysis_id:record.id,source_hash:record.source_hash}};
    if(path.endsWith('/close')){status='closed';return {status};}
    return {status};
  };
  const runner=new AnalysisRunner(store,request as any);
  await runner.tick();await runner.tick();assert.equal(keys[0],keys[1]);
  store.acquire(record.id,'p','attempt');store.stage(record.id,'attempt',draft);status='succeeded';
  await runner.tick();assert.equal(store.get(record.id).status,'succeeded');
  const newer=store.create(source(),analysisConfig({}),'runner-2',true);store.attachTask(newer.id,'p2');
  await runner.cancel(newer.id);assert.equal(store.get(newer.id).status,'canceled');
  status='succeeded';await runner.tick();assert.equal(store.get(newer.id).status,'canceled');
});
test('取消响应丢失后，平台先完成的结果可对账为已完成',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'analysis-cancel-'));const store=new AnalysisStore(join(dir,'db'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const record=store.create(source(),analysisConfig({}),'cancel-race');store.attachTask(record.id,'p');
  store.acquire(record.id,'p','a');store.stage(record.id,'a',draft);let lost=true;
  const request=async(path:string)=>{
    if(path.endsWith('/close')){if(lost){lost=false;throw new Error('lost');}return {status:'succeeded'};}
    return {output:{analysis_id:record.id,source_hash:record.source_hash}};
  };
  const runner=new AnalysisRunner(store,request as any);
  await assert.rejects(()=>runner.cancel(record.id));assert.equal(store.get(record.id).status,'canceling');
  await runner.tick();assert.equal(store.get(record.id).status,'succeeded');
});
test('真实平台关闭终态返回 409 时重新读取终态完成对账',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'analysis-terminal-'));const store=new AnalysisStore(join(dir,'db'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const r=store.create(source(),analysisConfig({}),'terminal-test');store.attachTask(r.id,'p');store.acquire(r.id,'p','a');store.stage(r.id,'a',draft);
  const runner=new AnalysisRunner(store,(async(path:string)=>{
    if(path.endsWith('/close'))throw Object.assign(new Error('terminal'),{status:409});
    if(path.endsWith('/result'))return {output:{analysis_id:r.id,source_hash:r.source_hash}};
    return {status:'succeeded'};
  }) as any);
  assert.equal(await runner.cancel(r.id),false);assert.equal(store.get(r.id).status,'succeeded');
});
