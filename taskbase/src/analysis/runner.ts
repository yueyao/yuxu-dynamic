import { AnalysisStore } from './store.ts';
import { AnalysisError } from './contract.ts';
import { ANALYSIS_APP_ID } from './manifest.ts';
import type { PlatformRequest } from '../transcription/runner.ts';
export class AnalysisRunner{
  private readonly store:AnalysisStore;
  private readonly request:PlatformRequest;
  private pending:Promise<unknown>=Promise.resolve();private ticking=false;private stopped=false;
  constructor(store:AnalysisStore,request:PlatformRequest){this.store=store;this.request=request;}
  private exclusive<T>(work:()=>Promise<T>):Promise<T>{const p=this.pending.then(work);this.pending=p.catch(()=>{});return p;}
  async stop():Promise<void>{this.stopped=true;await this.pending;}
  private async submit(id:string):Promise<void>{
    const r=this.store.get(id);if(r.task_id)return;
    const created=await this.request<{task:{task_id:string}}>('/v1/tasks',{method:'POST',idempotencyKey:`analysis:${id}`,body:{
      task:`${ANALYSIS_APP_ID}/episode/analyze`,input:{analysis_id:id,source_hash:r.source_hash,config_hash:r.config_hash}}});
    this.store.attachTask(id,created.task.task_id);
  }
  private async save(id:string,completedBeforeCancel=false):Promise<void>{
    const r=this.store.get(id);const result=await this.request<{output?:{analysis_id?:string;source_hash?:string;artifact_id?:string}}>(`/v1/tasks/${r.task_id}/result`);
    if(result.output?.analysis_id!==id||result.output.source_hash!==r.source_hash)throw new AnalysisError('RESULT_MISMATCH','平台结果与原稿快照不一致');
    this.store.publish(id,r.task_id!,result.output.artifact_id??null,completedBeforeCancel);
  }
  async tick():Promise<void>{
    if(this.stopped||this.ticking)return;this.ticking=true;
    try{await this.exclusive(async()=>{
      for(const item of this.store.active()){
        if(this.stopped)return;
        try{
          if(item.status==='canceling'){await this.cancelInside(item.id);continue;}
          if(!item.task_id){await this.submit(item.id);continue;}
          const task=await this.request<{status:string;error?:string}>(`/v1/tasks/${item.task_id}`);
          if(task.status==='succeeded')await this.save(item.id);
          else if(task.status==='failed'||task.status==='closed')this.store.fail(item.id,this.store.get(item.id).error??'平台任务未完成，请查看执行配置后重试');
        }catch(e){
          if(e instanceof AnalysisError&&['RESULT_MISMATCH','INVALID_CONTENT','INVALID_REFERENCE'].includes(e.code))this.store.fail(item.id,e.message);
          else this.store.error(item.id,e instanceof AnalysisError?e.message:'平台连接或结果保存中断，等待恢复');
        }
      }
    });}finally{this.ticking=false;}
  }
  private async cancelInside(id:string):Promise<boolean>{
    let r=this.store.get(id);if(['succeeded','review','failed','canceled'].includes(r.status))return false;
    // 同键找回可能已提交但响应丢失的平台任务，再关闭，避免遗留无人跟踪的调用。
    if(!r.task_id){await this.submit(id);r=this.store.get(id);}
    let task:{status:string};
    try{task=await this.request<{status:string}>(`/v1/tasks/${r.task_id}/close`,{method:'POST',body:{reason:'用户取消解读'}});}
    catch(e){
      if((e as {status?:number})?.status!==409)throw e;
      task=await this.request<{status:string}>(`/v1/tasks/${r.task_id}`);
    }
    if(task.status==='succeeded'){
      // 平台完成先于取消时发布已确认结果；此处不预先进入 canceling。
      await this.save(id,true);return false;
    }
    if(!['closed','failed'].includes(task.status))throw new AnalysisError('CANCEL_PENDING','平台尚未确认取消',409);
    this.store.cancel(id);return true;
  }
  cancel(id:string):Promise<boolean>{return this.exclusive(async()=>{
    try{return await this.cancelInside(id);}catch(e){this.store.requestCancel(id);throw e;}
  });}
}
