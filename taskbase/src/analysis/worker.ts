#!/usr/bin/env node
/** 同机分析 Worker：通过平台租约执行，正式稿由 Web Runner 发布。 */
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { config } from '../config.ts';
import { WorkerClient, RemoteError, sleep, type WorkerLease } from '../worker-sdk.ts';
import { AnalysisStore } from './store.ts';
import { DeepSeekClient } from './deepseek.ts';
import { generateAnalysis } from './engine.ts';
import { AnalysisError } from './contract.ts';
import { analysisConfig } from './config.ts';
import { ANALYSIS_APP_ID } from './manifest.ts';
import { renderAnalysisMarkdown } from './markdown.ts';
export async function executeAnalysisLease(client:WorkerClient,lease:WorkerLease,store:AnalysisStore,provider:DeepSeekClient,parentSignal?:AbortSignal):Promise<void>{
  if(lease.app_id!==ANALYSIS_APP_ID||lease.task_key!=='episode/analyze')throw new AnalysisError('INVALID_TASK','不是解读任务');
  const input=lease.input as {analysis_id:string;source_hash:string;config_hash:string};const r=store.get(input.analysis_id);
  if(r.source_hash!==input.source_hash||r.config_hash!==input.config_hash)throw new AnalysisError('INPUT_CONFLICT','任务来源/配置身份不匹配');
  await client.heartbeat(lease);
  store.acquire(r.id,lease.task_id,lease.attempt_id);
  await client.withHeartbeat(lease,async(active,signal)=>{
    const deadline=AbortSignal.timeout(r.config.execution_timeout_ms);const workSignal=AbortSignal.any([signal,deadline]);
    const progress=setInterval(()=>{const current=store.get(r.id);void active.progress(lease,Math.min(95,Math.round(current.total?current.completed/current.total*80:5)),current.phase).catch(()=>{});},5000);
    try{
      await generateAnalysis(store,r.id,lease.attempt_id,provider,workSignal);
      const staged=store.get(r.id);const markdown=renderAnalysisMarkdown(staged.snapshot,staged.draft as any,{revision:staged.revision,created_at:staged.created_at,status:staged.issues.length?'review':'succeeded',issues:staged.issues});
      const artifactKey=`artifact:${lease.attempt_id}`;
      let artifact=store.step<string>(r.id,artifactKey);
      if(!artifact){artifact=await active.uploadArtifact(lease,`analysis-${r.id}.md`,Buffer.from(markdown),'text/markdown; charset=utf-8');store.saveStep(r.id,lease.attempt_id,artifactKey,artifact);}
      await active.heartbeat(lease);store.assertAttempt(r.id,lease.attempt_id);
      await active.complete(lease,{analysis_id:r.id,source_hash:r.source_hash,artifact_id:artifact});
    }finally{clearInterval(progress);}
  },parentSignal);
}
export async function runAnalysisOnce(client:WorkerClient,store:AnalysisStore,provider:DeepSeekClient,signal?:AbortSignal):Promise<boolean>{
  const lease=await client.lease();if(!lease)return false;
  try{await executeAnalysisLease(client,lease,store,provider,signal);}
  catch(e){
    if(signal?.aborted||e instanceof RemoteError&&e.code==='STALE_ATTEMPT')return true;
    const message=e instanceof AnalysisError?e.message:'解读执行中断，请检查配置后重试';
    try{store.attemptError((lease.input as {analysis_id:string}).analysis_id,lease.attempt_id,message);}catch{}
    await client.fail(lease,message).catch(()=>{});
  }
  return true;
}
async function main():Promise<void>{
  if(!process.env.DEEPSEEK_API_KEY)throw new Error('请配置 DEEPSEEK_API_KEY');
  const token=process.env.YUXUN_ANALYSIS_WORKER_TOKEN;if(!token)throw new Error('请配置 YUXUN_ANALYSIS_WORKER_TOKEN');
  analysisConfig();const store=new AnalysisStore(config.dbPath);const provider=new DeepSeekClient(process.env.DEEPSEEK_API_KEY);
  const client=new WorkerClient({baseUrl:config.platformUrl,token});const controller=new AbortController();
  process.on('SIGTERM',()=>controller.abort());process.on('SIGINT',()=>controller.abort());
  console.log('播客解读 Worker 已启动：DeepSeek Flash（V4.1 Flash）');
  try{while(!controller.signal.aborted){try{const worked=await runAnalysisOnce(client,store,provider,controller.signal);if(!worked)await sleep(2000,controller.signal);}catch{if(!controller.signal.aborted)await sleep(3000,controller.signal).catch(()=>{});}}}
  finally{store.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main().catch(()=>{console.error('解读 Worker 无法启动，请检查模型密钥、任务凭据和配置');process.exitCode=1;});
