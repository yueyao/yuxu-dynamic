import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeSnapshot } from '../src/analysis/contract.ts';
import { analysisConfig } from '../src/analysis/config.ts';
import { AnalysisStore } from '../src/analysis/store.ts';
import { DeepSeekClient } from '../src/analysis/deepseek.ts';
import { generateAnalysis } from '../src/analysis/engine.ts';
const source=()=>makeSnapshot({transcript_id:'t',task_id:'p',episode_id:'ep',show_id:null,version:1,diarization:null,
  text:'这是一段关于结构与条件的真实原文。',segments:[],title:'主题',created_at:'2026-11-17',duration_seconds:null,
  artifact_id:null,language:'zh',provider:'whisper',model:'small'});
export const providerFixture:typeof fetch=async (_url,init)=>{
  const body=JSON.parse(String(init?.body));assert.equal(body.model,'deepseek-flash');assert.deepEqual(body.thinking,{type:'disabled'});
  assert.deepEqual(body.response_format,{type:'json_object'});assert.match(JSON.stringify(body.messages),/JSON/);
  const user=JSON.parse(body.messages[1].content);let content:unknown;
  if(user.stage==='extract')content={covered:user.chunk.parts.map((p:{segment_id:string;from:number;to:number})=>({segment_id:p.segment_id,from:p.from,to:p.to})),
    materials:[{claim:'原文讨论结构与条件',reason:'原文明确提到两者',refs:['s000001']}],skipped:[]};
  else if(user.stage==='outline')content={themes:[{title:'结构和条件的关系',refs:['s000001']}],limits:['本期未展开普遍验证。']};
  else if(user.stage==='theme')content={title:'结构和条件的关系',paragraphs:[{kind:'source',text:'原文讨论结构与条件。',refs:['s000001']},
    {kind:'interpretation',text:'可以从条件理解结构，但本段并未证明普遍关系。',refs:['s000001']}]};
  else if(user.stage==='check')content={issues:[]};
  else {
    assert.ok(user.themes.every((t:any)=>t.paragraphs.every((p:any)=>p.kind==='source')));
    content={summary:[{kind:'source',text:'本期讨论结构与条件。',refs:['s000001']}],quotes:['s000001'],limits:['本期未展开普遍验证。']};
  }
  return Response.json({model:'deepseek-flash',choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}],
    usage:{prompt_tokens:120,completion_tokens:80}});
};
test('DeepSeek 正确参数、分块抽取至保存草稿；恢复不重复调用',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'analysis-engine-'));const store=new AnalysisStore(join(dir,'db.sqlite'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const record=store.create(source(),analysisConfig({}),'engine-run');store.attachTask(record.id,'p');store.acquire(record.id,'p','a');
  let calls=0;const fetchImpl:typeof fetch=async(...args)=>{calls++;return providerFixture(...args);};
  const provider=new DeepSeekClient('secret-key',fetchImpl);
  await generateAnalysis(store,record.id,'a',provider,new AbortController().signal);
  assert.equal(calls,5);assert.equal(store.get(record.id).status,'saving');assert.equal(store.usage(record.id).input_tokens,600);
  store.acquire(record.id,'p','b');await generateAnalysis(store,record.id,'b',provider,new AbortController().signal);assert.equal(calls,5);
  assert.equal(store.publish(record.id,'p').status,'succeeded');
});
test('限流有限重试并计入调用数；语义核对疑点保存待审而不替换可用稿',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'analysis-review-'));const store=new AnalysisStore(join(dir,'db'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const record=store.create(source(),analysisConfig({}),'review-test');store.attachTask(record.id,'p');store.acquire(record.id,'p','a');let calls=0;
  const provider=new DeepSeekClient('fake',async(...args)=>{
    calls++;if(calls===1)return new Response('',{status:429});
    const input=JSON.parse(JSON.parse(String(args[1]!.body)).messages[1].content);
    if(input.stage==='check')return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({issues:['主题推断超出原文证据']})}}],usage:{prompt_tokens:10,completion_tokens:10}});
    return providerFixture(...args);
  });
  await generateAnalysis(store,record.id,'a',provider,new AbortController().signal);
  assert.equal(calls,6);assert.equal(store.usage(record.id).unknown_calls,0);
  assert.equal(store.publish(record.id,'p').status,'review');assert.equal(store.latest(record.source_hash),null);
});
test('截断输出不当作合法 JSON；异常不泄漏服务商响应',async()=>{
  const provider=new DeepSeekClient('secret',async()=>Response.json({choices:[{finish_reason:'length',message:{content:'{}'}}],usage:{prompt_tokens:1,completion_tokens:2}}));
  const result=await provider.complete(analysisConfig({}),[{role:'system',content:'JSON'},{role:'user',content:'{}'}],new AbortController().signal);
  assert.equal(result.finish_reason,'length');
  const bad=new DeepSeekClient('secret',async()=>new Response('secret complete user transcript',{status:401}));
  await assert.rejects(()=>bad.complete(analysisConfig({}),[],new AbortController().signal),e=>!String(e).includes('transcript')&&/认证/.test(String(e)));
});
test('响应丢失用量未知，恢复不会重新请求；取消后迟到用量可记录但不发布',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'analysis-unknown-'));const store=new AnalysisStore(join(dir,'db'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const record=store.create(source(),analysisConfig({}),'unknown-test');store.attachTask(record.id,'p');store.acquire(record.id,'p','a');let calls=0;
  const lost=new DeepSeekClient('fake',async()=>{calls++;throw new Error('lost');});
  await assert.rejects(()=>generateAnalysis(store,record.id,'a',lost,new AbortController().signal),/用量未知/);
  store.acquire(record.id,'p','b');
  await assert.rejects(()=>generateAnalysis(store,record.id,'b',lost,new AbortController().signal),/未知/);
  assert.equal(calls,1);assert.equal(store.usage(record.id).unknown_calls,1);assert.ok(store.usage(record.id).reserved_tokens>0);
  store.cancel(record.id);
  const next=store.create(source(),analysisConfig({}),'late-test',true);store.attachTask(next.id,'p2');store.acquire(next.id,'p2','c');
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let sent!:()=>void;const sending=new Promise<void>(resolve=>{sent=resolve;});
  const late=new DeepSeekClient('fake',async(...args)=>{sent();await gate;return providerFixture(...args);});
  const generation=generateAnalysis(store,next.id,'c',late,new AbortController().signal);await sending;
  store.cancel(next.id);release();await assert.rejects(()=>generation,/取消|终止/);
  assert.equal(store.get(next.id).article,null);assert.equal(store.get(next.id).status,'canceled');
  assert.equal(store.usage(next.id).input_tokens,120);
});
test('短稿提纲过度拆分时有限合并，摘要仅接收原文转述',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'analysis-short-'));const store=new AnalysisStore(join(dir,'db'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const record=store.create(source(),analysisConfig({}),'short-outline');store.attachTask(record.id,'p');store.acquire(record.id,'p','a');
  let outlineCalls=0;let sawRepair=false;
  const provider=new DeepSeekClient('fake',async(...args)=>{
    const input=JSON.parse(JSON.parse(String(args[1]!.body)).messages[1].content);
    if(input.stage==='outline'){
      assert.equal(input.max_themes,3);outlineCalls++;
      if(outlineCalls===1)return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({themes:Array.from({length:4},(_,i)=>({title:'重复主题'+i,refs:['s000001']})),limits:['未经外部核验']})}}],usage:{prompt_tokens:100,completion_tokens:50}});
      sawRepair=/1～3|合并/.test(input.repair??'');
    }
    return providerFixture(...args);
  });
  await generateAnalysis(store,record.id,'a',provider,new AbortController().signal);
  assert.equal(outlineCalls,2);assert.equal(sawRepair,true);
  assert.equal(store.publish(record.id,'p').status,'succeeded');
});
