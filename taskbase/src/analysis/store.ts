/** 解读领域持久化。调用前占用预算；未收到响应的调用不自动重复计费。 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AnalysisError, hash, validateArticle, type Article, type Snapshot } from './contract.ts';
import { configHash, type AnalysisConfig } from './config.ts';
import { ANALYSIS_APP_ID } from './manifest.ts';
export type AnalysisStatus='queued'|'running'|'recovering'|'checking'|'saving'|'canceling'|'succeeded'|'review'|'failed'|'canceled';
export type AnalysisRecord={id:string;revision:number;transcript_id:string;episode_id:string|null;source_hash:string;config_hash:string;
  title:string;version:number;status:AnalysisStatus;phase:string;completed:number;total:number;task_id:string|null;attempt_id:string|null;
  error:string|null;artifact_id:string|null;parent_id:string|null;created_at:string;updated_at:string;
  config:AnalysisConfig;snapshot:Snapshot;article:Article|null;draft:unknown;issues:string[]};
export type AnalysisSummary=Omit<AnalysisRecord,'config'|'snapshot'|'article'|'draft'>;
export const ACTIVE=['queued','running','recovering','checking','saving','canceling'];
export class AnalysisStore{
  private readonly db:DatabaseSync;
  constructor(path:string){
    mkdirSync(dirname(path),{recursive:true,mode:0o700});this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS analysis_snapshots(hash TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS analysis_records(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,transcript_id TEXT NOT NULL,
        episode_id TEXT,source_hash TEXT NOT NULL,config_hash TEXT NOT NULL,title TEXT NOT NULL,version INTEGER NOT NULL,
        config TEXT NOT NULL,status TEXT NOT NULL,phase TEXT NOT NULL DEFAULT '排队中',completed INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL DEFAULT 0,
        task_id TEXT UNIQUE,attempt_id TEXT,error TEXT,artifact_id TEXT,parent_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
        article TEXT,draft TEXT,issues TEXT NOT NULL DEFAULT '[]');
      CREATE UNIQUE INDEX IF NOT EXISTS analysis_revision ON analysis_records(transcript_id,revision);
      CREATE INDEX IF NOT EXISTS analysis_source ON analysis_records(source_hash,revision DESC);
      CREATE TABLE IF NOT EXISTS analysis_requests(key TEXT PRIMARY KEY,intent TEXT NOT NULL,record_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS analysis_steps(record_id TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(record_id,key));
      CREATE TABLE IF NOT EXISTS analysis_calls(record_id TEXT NOT NULL,key TEXT NOT NULL,state TEXT NOT NULL,reserved INTEGER NOT NULL,
        input_tokens INTEGER,output_tokens INTEGER,response TEXT,PRIMARY KEY(record_id,key));`);
  }
  close():void{this.db.close();}
  private transaction<T>(work:()=>T):T{this.db.exec('BEGIN IMMEDIATE');try{const value=work();this.db.exec('COMMIT');return value;}catch(e){this.db.exec('ROLLBACK');throw e;}}
  private decode(row:Record<string,unknown>):AnalysisRecord{
    const snapshot=this.db.prepare('SELECT value FROM analysis_snapshots WHERE hash=?').get(row.source_hash as string) as {value:string}|undefined;
    if(!snapshot) throw new AnalysisError('SOURCE_MISSING','原文快照丢失',409);
    return {...row,config:JSON.parse(row.config as string),snapshot:JSON.parse(snapshot.value),article:row.article?JSON.parse(row.article as string):null,
      draft:row.draft?JSON.parse(row.draft as string):null,issues:JSON.parse(row.issues as string)} as AnalysisRecord;
  }
  get(id:string):AnalysisRecord{
    const row=this.db.prepare('SELECT * FROM analysis_records WHERE id=?').get(id);
    if(!row) throw new AnalysisError('ANALYSIS_NOT_FOUND','解读记录不存在',404);return this.decode(row);
  }
  private update(id:string,values:Record<string,unknown>):void{
    const fields={...values,updated_at:new Date().toISOString()};
    this.db.prepare(`UPDATE analysis_records SET ${Object.keys(fields).map(k=>`${k}=?`).join(',')} WHERE id=?`)
      .run(...Object.values(fields) as (string|number|null)[],id);
  }
  create(snapshot:Snapshot,config:AnalysisConfig,key:string,force=false,parentId:string|null=null,allowNew=true):AnalysisRecord{
    if(!/^[a-zA-Z0-9:_-]{8,200}$/.test(key)) throw new AnalysisError('INVALID_REQUEST','请求标识格式无效',400);
    return this.transaction(()=>{
      const identity=hash({source:snapshot.hash,config:configHash(config),force,parentId});
      const previous=this.db.prepare('SELECT intent,record_id FROM analysis_requests WHERE key=?').get(key) as {intent:string;record_id:string}|undefined;
      if(previous){if(previous.intent!==identity) throw new AnalysisError('REQUEST_CONFLICT','同一请求标识不能使用不同来源或操作',409);return this.get(previous.record_id);}
      const active=this.db.prepare(`SELECT id FROM analysis_records WHERE source_hash=? AND status IN (${ACTIVE.map(()=>'?').join(',')}) ORDER BY revision DESC LIMIT 1`)
        .get(snapshot.hash,...ACTIVE) as {id:string}|undefined;
      let chosen=active?.id;
      if(!chosen&&!force) chosen=(this.db.prepare("SELECT id FROM analysis_records WHERE source_hash=? AND config_hash=? AND status='succeeded' ORDER BY revision DESC LIMIT 1")
        .get(snapshot.hash,configHash(config)) as {id:string}|undefined)?.id;
      if(!chosen){
        if(!allowNew)throw new AnalysisError('WORKER_OFFLINE','解读 Worker 尚未在线，无法创建新任务',409);
        const revision=(this.db.prepare('SELECT COALESCE(MAX(revision),0)+1 AS n FROM analysis_records WHERE transcript_id=?').get(snapshot.transcript_id) as {n:number}).n;
        const id=`analysis-${randomUUID()}`;const now=new Date().toISOString();
        this.db.prepare('INSERT OR IGNORE INTO analysis_snapshots(hash,value) VALUES (?,?)').run(snapshot.hash,JSON.stringify(snapshot));
        this.db.prepare(`INSERT INTO analysis_records(id,revision,transcript_id,episode_id,source_hash,config_hash,title,version,config,status,parent_id,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,'queued',?,?,?)`).run(id,revision,snapshot.transcript_id,snapshot.episode_id,snapshot.hash,configHash(config),snapshot.title,snapshot.version,JSON.stringify(config),parentId,now,now);
        chosen=id;
        if(parentId){
          const parent=this.get(parentId);
          if(parent.source_hash!==snapshot.hash)throw new AnalysisError('SOURCE_CHANGED','重试来源不一致',409);
          if(parent.config_hash===configHash(config))this.db.prepare(`INSERT INTO analysis_steps SELECT ?,key,value FROM analysis_steps WHERE record_id=? AND (key LIKE 'extract:%' OR key LIKE 'outline:%' OR key LIKE 'reduce:%')`).run(id,parentId);
        }
      }
      this.db.prepare('INSERT INTO analysis_requests VALUES (?,?,?)').run(key,identity,chosen);return this.get(chosen);
    });
  }
  latest(sourceHash:string):AnalysisRecord|null{
    const row=this.db.prepare("SELECT id FROM analysis_records WHERE source_hash=? AND status='succeeded' ORDER BY revision DESC LIMIT 1").get(sourceHash) as {id:string}|undefined;
    return row?this.get(row.id):null;
  }
  list(options:{transcriptId?:string;episodeId?:string;query?:string;status?:string;limit?:number;offset?:number}={}):{items:AnalysisSummary[];total:number}{
    const clauses:string[]=[];const params:(string|number)[]=[];
    if(options.transcriptId){clauses.push('transcript_id=?');params.push(options.transcriptId);}
    if(options.episodeId){clauses.push('episode_id=?');params.push(options.episodeId);}
    if(options.query){clauses.push('title LIKE ?');params.push(`%${options.query}%`);}
    if(options.status){clauses.push('status=?');params.push(options.status);}
    const where=clauses.length?'WHERE '+clauses.join(' AND '):'';
    const total=(this.db.prepare(`SELECT COUNT(*) AS n FROM analysis_records ${where}`).get(...params) as {n:number}).n;
    const rows=this.db.prepare(`SELECT id,revision,transcript_id,episode_id,source_hash,config_hash,title,version,status,phase,completed,total,task_id,attempt_id,error,artifact_id,parent_id,created_at,updated_at,issues FROM analysis_records ${where} ORDER BY created_at DESC,revision DESC LIMIT ? OFFSET ?`)
      .all(...params,Math.min(100,Math.max(1,options.limit??20)),Math.max(0,options.offset??0));
    return {items:rows.map(row=>({...row,issues:JSON.parse(row.issues as string)})) as AnalysisSummary[],total};
  }
  active():Pick<AnalysisSummary,'id'|'status'|'task_id'>[]{
    return this.db.prepare(`SELECT id,status,task_id FROM analysis_records WHERE status IN (${ACTIVE.map(()=>'?').join(',')}) ORDER BY created_at`)
      .all(...ACTIVE) as Pick<AnalysisSummary,'id'|'status'|'task_id'>[];
  }
  attachTask(id:string,taskId:string):void{this.transaction(()=>{const r=this.get(id);if(r.task_id&&r.task_id!==taskId)throw new AnalysisError('TASK_CONFLICT','平台任务关联冲突');this.update(id,{task_id:taskId});});}
  private assertPlatformLease(record:AnalysisRecord,taskId:string,attempt:string):void{
    // Worker 与平台共享此 SQLite；在当前事务锁内校验，不能用较早的 HTTP 心跳代替。
    // 纯领域单元测试可在没有平台表的独立临时数据库中运行。
    if(!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tasks'").get())return;
    const task=this.db.prepare('SELECT app_id,task_key,status,current_attempt_id,lease_expires_at,deadline_at,input_json FROM tasks WHERE id=?').get(taskId);
    const now=Date.now();
    if(!task||task.app_id!==ANALYSIS_APP_ID||task.task_key!=='episode/analyze'||task.status!=='running'||task.current_attempt_id!==attempt||
      Number(task.lease_expires_at)<=now||Number(task.deadline_at)<=now)
      throw new AnalysisError('STALE_ANALYSIS','平台租约已失效，停止旧执行');
    const input=JSON.parse(task.input_json as string);
    if(input.analysis_id!==record.id||input.source_hash!==record.source_hash||input.config_hash!==record.config_hash)
      throw new AnalysisError('INPUT_CONFLICT','平台任务与固定来源不一致');
  }
  acquire(id:string,taskId:string,attempt:string):AnalysisRecord{
    return this.transaction(()=>{
      const r=this.get(id);if(r.task_id&&r.task_id!==taskId||!ACTIVE.includes(r.status)||r.status==='canceling') throw new AnalysisError('STALE_ANALYSIS','任务已取消或终止');
      this.assertPlatformLease(r,taskId,attempt);
      // 调用者须先续租验证；可信租约可先于 Web 的提交响应到达。
      this.update(id,{task_id:taskId,attempt_id:attempt,status:'running',phase:'准备原文',error:null});
      this.db.prepare("UPDATE analysis_calls SET state='unknown' WHERE record_id=? AND state='reserved'").run(id);return this.get(id);
    });
  }
  assertAttempt(id:string,attempt:string):void{const r=this.get(id);if(r.attempt_id!==attempt)throw new AnalysisError('STALE_ANALYSIS','执行 Attempt 已失效');if(!ACTIVE.includes(r.status)||r.status==='canceling')throw new AnalysisError('STALE_ANALYSIS','任务已取消或终止');this.assertPlatformLease(r,r.task_id!,attempt);}
  progress(id:string,attempt:string,phase:string,completed=0,total=0):void{this.transaction(()=>{this.assertAttempt(id,attempt);this.update(id,{phase,completed,total,status:phase==='核对来源'?'checking':'running'});});}
  recovering(id:string,attempt:string):void{this.transaction(()=>{this.assertAttempt(id,attempt);this.update(id,{status:'recovering',phase:'模型限流，等待重试'});});}
  stage(id:string,attempt:string,article:unknown,issues:string[]=[]):void{
    this.transaction(()=>{this.assertAttempt(id,attempt);const r=this.get(id);
      let validated:Article|null=null;try{validated=validateArticle(article,r.snapshot);}catch(e){if(!issues.length)throw e;}
      this.update(id,{draft:JSON.stringify(validated??article),issues:JSON.stringify(issues),status:'saving',phase:'保存中'});
    });
  }
  publish(id:string,taskId:string,artifactId:string|null=null,completedBeforeCancel=false):AnalysisRecord{
    return this.transaction(()=>{const r=this.get(id);
      if(r.task_id!==taskId)throw new AnalysisError('TASK_CONFLICT','平台任务关联冲突');
      if(r.status==='succeeded'||r.status==='review')return r;
      if(r.status==='canceled'||r.status==='canceling'&&!completedBeforeCancel||r.status==='failed')throw new AnalysisError('TERMINAL_ANALYSIS','任务已取消或终止');
      if(r.task_id!==taskId||!r.draft)throw new AnalysisError('RESULT_MISSING','生成结果尚未暂存',409);
      const article=validateArticle(r.draft,r.snapshot);
      this.update(id,{status:r.issues.length?'review':'succeeded',phase:r.issues.length?'待审':'已完成',article:JSON.stringify(article),artifact_id:artifactId,error:null});return this.get(id);
    });
  }
  fail(id:string,message:string,status:AnalysisStatus='failed'):void{this.transaction(()=>{const r=this.get(id);if(!ACTIVE.includes(r.status))return;this.update(id,{status,phase:status==='canceled'?'已取消':'失败',error:message.slice(0,2000)});});}
  error(id:string,message:string):void{this.update(id,{error:message.slice(0,2000)});}
  attemptError(id:string,attempt:string,message:string):void{this.transaction(()=>{this.assertAttempt(id,attempt);this.error(id,message);});}
  cancel(id:string):void{this.transaction(()=>{const r=this.get(id);if(ACTIVE.includes(r.status))this.update(id,{status:'canceled',phase:'已取消'});});}
  requestCancel(id:string):void{this.transaction(()=>{const r=this.get(id);if(ACTIVE.includes(r.status))this.update(id,{status:'canceling',phase:'取消中'});});}
  step<T>(id:string,key:string):T|undefined{const row=this.db.prepare('SELECT value FROM analysis_steps WHERE record_id=? AND key=?').get(id,key) as {value:string}|undefined;return row?JSON.parse(row.value):undefined;}
  saveStep(id:string,attempt:string,key:string,value:unknown):void{this.transaction(()=>{this.assertAttempt(id,attempt);const json=JSON.stringify(value);if(Buffer.byteLength(json)>2_000_000)throw new AnalysisError('STEP_TOO_LARGE','步骤结果过大');this.db.prepare('INSERT OR IGNORE INTO analysis_steps VALUES (?,?,?)').run(id,key,json);});}
  usage(id:string):{calls:number;reserved_tokens:number;input_tokens:number;output_tokens:number;unknown_calls:number}{
    return this.db.prepare(`SELECT COUNT(*) AS calls,COALESCE(SUM(CASE WHEN state IN ('reserved','unknown') THEN reserved ELSE COALESCE(input_tokens,0)+COALESCE(output_tokens,0) END),0) AS reserved_tokens,
      COALESCE(SUM(input_tokens),0) AS input_tokens,COALESCE(SUM(output_tokens),0) AS output_tokens,
      COALESCE(SUM(CASE WHEN state IN ('reserved','unknown') THEN 1 ELSE 0 END),0) AS unknown_calls FROM analysis_calls WHERE record_id=?`).get(id) as ReturnType<AnalysisStore['usage']>;
  }
  call(id:string,key:string):{state:string;response:unknown}|null{const row=this.db.prepare('SELECT state,response FROM analysis_calls WHERE record_id=? AND key=?').get(id,key) as {state:string;response:string|null}|undefined;return row?{state:row.state,response:row.response?JSON.parse(row.response):null}:null;}
  reserveCall(id:string,attempt:string,key:string,tokens:number):void{
    this.transaction(()=>{this.assertAttempt(id,attempt);const r=this.get(id);const existing=this.call(id,key);
      if(existing)throw new AnalysisError('CALL_UNKNOWN','此调用已执行或用量未知，不自动重复');
      const usage=this.usage(id);if(usage.calls>=r.config.max_calls||usage.reserved_tokens+tokens>r.config.max_tokens)throw new AnalysisError('BUDGET_EXCEEDED','本任务调用或 token 预算已耗尽');
      this.db.prepare("INSERT INTO analysis_calls(record_id,key,state,reserved) VALUES (?,?,'reserved',?)").run(id,key,tokens);
    });
  }
  finishCall(id:string,key:string,response:unknown,input:number|null,output:number|null):void{
    this.db.prepare("UPDATE analysis_calls SET state=?,response=?,input_tokens=?,output_tokens=? WHERE record_id=? AND key=?").run(input===null||output===null?'unknown':'done',JSON.stringify(response),input,output,id,key);
  }
  unknownCall(id:string,key:string):void{this.db.prepare("UPDATE analysis_calls SET state='unknown' WHERE record_id=? AND key=? AND state='reserved'").run(id,key);}
}
