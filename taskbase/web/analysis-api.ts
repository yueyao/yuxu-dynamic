/** 经过 Web 会话及 CSRF 校验后调用；不持有模型 Key。 */
import { AnalysisStore, ACTIVE } from '../src/analysis/store.ts';
import { AnalysisRunner } from '../src/analysis/runner.ts';
import { AnalysisError, makeSnapshot, chunkSnapshot, hash, type Snapshot } from '../src/analysis/contract.ts';
import { analysisConfig, configHash, type AnalysisConfig } from '../src/analysis/config.ts';
import { ANALYSIS_APP_ID, analysisManifest } from '../src/analysis/manifest.ts';
import { renderAnalysisMarkdown } from '../src/analysis/markdown.ts';
import type { TranscriptionStore } from '../src/transcription/store.ts';
import type { PodcastStore } from '../src/podcast/store.ts';
import type { PlatformRequest } from '../src/transcription/runner.ts';
export type AnalysisApiOptions={store:AnalysisStore;runner:AnalysisRunner;transcripts:TranscriptionStore;podcasts:PodcastStore;
  request:PlatformRequest;config?:AnalysisConfig};
export class AnalysisApi{
  private readonly options:AnalysisApiOptions;
  constructor(options:AnalysisApiOptions){this.options=options;}
  private snapshot(transcriptId:string):Snapshot{
    const t=this.options.transcripts.getById(transcriptId);if(!t)throw new AnalysisError('SOURCE_MISSING','原稿不存在，请先完成转写',404);
    let show:string|null=null;if(t.show_id){try{show=this.options.podcasts.getShow(t.show_id).title;}catch{}}
    return makeSnapshot(t,show);
  }
  async preflight(transcriptId:string,parentId?:string):Promise<Record<string,unknown>>{
    const parent=parentId?this.options.store.get(parentId):null;
    if(parent&&parent.transcript_id!==transcriptId)throw new AnalysisError('SOURCE_CHANGED','前序记录与原稿不一致',409);
    const snapshot=parent?.snapshot??this.snapshot(transcriptId);const config=this.options.config??analysisConfig();
    let platformAvailable=true;
    let apps:{apps:Array<{app_id:string;worker_online?:boolean}>}={apps:[]};
    try{apps=await this.options.request<typeof apps>('/v1/apps');}catch{platformAvailable=false;}
    const app=apps.apps.find(a=>a.app_id===ANALYSIS_APP_ID);
    const records=this.options.store.list({transcriptId,limit:100}).items;
    const chunks=chunkSnapshot(snapshot,config.chunk_bytes);
    const rough=Buffer.byteLength(JSON.stringify(snapshot));
    return {source:{transcript_id:transcriptId,hash:snapshot.hash,version:snapshot.version,title:snapshot.title,characters:snapshot.text.length,
      created_at:snapshot.created_at,notices:snapshot.notices},config,preflight_hash:hash({source:snapshot.hash,config:configHash(config)}),
      provider:'DeepSeek 官方云端 API（原文会发送至该服务）',model_version:'DeepSeek V4.1 Flash；API deepseek-flash',
      registered:platformAvailable?Boolean(app):null,worker_online:app?.worker_online??false,can_submit:Boolean(app?.worker_online),
      reason:!platformAvailable?'平台连接或服务端凭据暂不可用，可继续阅读已保存解读':!app?'请先注册解读应用并配置独立 Worker':!app.worker_online?'解读 Worker 尚未在线，请先检查配置':null,
      estimate:{input_token_upper_hint:rough,method:'UTF-8 字节数保守估算，非实际 token；含额外阶段与重试的总费用尚不确定',chunks:chunks.length,
        max_tokens:config.max_tokens,max_calls:config.max_calls,cost_usd_ceiling_estimate:config.max_tokens*1.2/1000000,
        price_note:'按 2026-11-17 官方峰值最高单价 $1.20/百万 token 作保守预算参考，非货币硬上限；以实际账单为准'},
      latest:this.options.store.latest(snapshot.hash)?.id??null,active:records.find(r=>r.source_hash===snapshot.hash&&ACTIVE.includes(r.status))?.id??null,history:records};
  }
  async register():Promise<unknown>{
    const apps=await this.options.request<{apps:Array<{app_id:string}>}>('/v1/apps');
    if(apps.apps.some(a=>a.app_id===ANALYSIS_APP_ID))return {registered:true};
    return this.options.request('/v1/apps',{method:'POST',body:analysisManifest});
  }
  async handle(method:string,path:string,url:URL,body:Record<string,unknown>):Promise<{status:number;json?:unknown;markdown?:string;filename?:string}>{
    const o=this.options;
    if(path==='/api/analysis/register'&&method==='POST')return {status:200,json:await this.register()};
    if(path==='/api/analysis/preflight'&&method==='GET')return {status:200,json:await this.preflight(url.searchParams.get('transcript_id')??'',url.searchParams.get('parent_id')??undefined)};
    if(path==='/api/analysis/records'&&method==='GET')return {status:200,json:o.store.list({
      transcriptId:url.searchParams.get('transcript_id')??undefined,episodeId:url.searchParams.get('episode_id')??undefined,
      query:url.searchParams.get('q')??undefined,status:url.searchParams.get('status')??undefined,
      limit:Math.min(100,Math.max(1,Number(url.searchParams.get('limit'))||20)),offset:Math.max(0,Number(url.searchParams.get('offset'))||0)})};
    if(path==='/api/analysis/records'&&method==='POST'){
      if(typeof body.transcript_id!=='string'||typeof body.request_key!=='string'||typeof body.preflight_hash!=='string')throw new AnalysisError('INVALID_REQUEST','缺少来源、预检或请求标识',400);
      if(body.force!==undefined&&typeof body.force!=='boolean')throw new AnalysisError('INVALID_REQUEST','force 必须为 boolean',400);
      const parent=typeof body.parent_id==='string'?o.store.get(body.parent_id):null;
      if(parent&&parent.transcript_id!==body.transcript_id)throw new AnalysisError('SOURCE_CHANGED','前序记录与原稿不一致',409);
      const snapshot=parent?.snapshot??this.snapshot(body.transcript_id);const config=o.config??analysisConfig();
      if(body.preflight_hash!==hash({source:snapshot.hash,config:configHash(config)}))throw new AnalysisError('SOURCE_CHANGED','原文或模型配置已变化，请刷新后重新确认',409);
      const preflight=await this.preflight(body.transcript_id,parent?.id);
      const record=o.store.create(snapshot,config,body.request_key,body.force===true,parent?.id??null,preflight.can_submit===true);
      void o.runner.tick().catch(()=>{});return {status:202,json:{record_id:record.id}};
    }
    const match=path.match(/^\/api\/analysis\/records\/([^/]+)(?:\/(cancel|markdown|references\/([^/]+)))?$/);
    if(match){
      const id=decodeURIComponent(match[1]);const r=o.store.get(id);
      if(match[2]==='cancel'&&method==='POST')return {status:200,json:{canceled:await o.runner.cancel(id),record:o.store.get(id)}};
      if(match[2]==='markdown'&&method==='GET'){
        if(!r.article)throw new AnalysisError('RESULT_NOT_READY','解读尚未生成可读取正文',409);
        return {status:200,markdown:renderAnalysisMarkdown(r.snapshot,r.article,{revision:r.revision,created_at:r.created_at,status:r.status,issues:r.issues},url.searchParams.get('summary')==='1'),filename:`analysis-v${r.version}-r${r.revision}-${r.id}.md`};
      }
      if(match[3]&&method==='GET'){
        const ref=decodeURIComponent(match[3]);
        const used=new Set([...(r.article?.summary??[]).flatMap(p=>p.refs),...(r.article?.themes??[]).flatMap(t=>t.paragraphs.flatMap(p=>p.refs)),...(r.article?.quotes??[])]);
        if(!used.has(ref))throw new AnalysisError('REFERENCE_NOT_FOUND','引用不属于当前解读',404);
        const index=r.snapshot.segments.findIndex(s=>s.id===ref);if(index<0)throw new AnalysisError('REFERENCE_NOT_FOUND','原文片段不存在',404);
        return {status:200,json:{source_hash:r.source_hash,transcript_id:r.transcript_id,segment:r.snapshot.segments[index],context:r.snapshot.segments.slice(Math.max(0,index-1),index+2)}};
      }
      if(!match[2]&&method==='GET')return {status:200,json:{record:r,usage:o.store.usage(id)}};
    }
    throw new AnalysisError('NOT_FOUND','解读接口不存在',404);
  }
}
