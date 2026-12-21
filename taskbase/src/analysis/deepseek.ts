/** 官方 Chat Completions，返回受限错误文本，不输出请求正文或服务商响应。 */
import { AnalysisError } from './contract.ts';
import type { AnalysisConfig } from './config.ts';
export type Message={role:'system'|'user';content:string};
export type Completion={content:string;finish_reason:string;input_tokens:number|null;output_tokens:number|null;model:string};
export class DeepSeekClient{
  readonly #key:string;
  private readonly fetchImpl:typeof fetch;
  constructor(key:string,fetchImpl:typeof fetch=fetch){this.#key=key;this.fetchImpl=fetchImpl;}
  async complete(config:AnalysisConfig,messages:Message[],signal:AbortSignal):Promise<Completion>{
    if(!this.#key)throw new AnalysisError('MODEL_NOT_CONFIGURED','请在解读 Worker 环境配置 DEEPSEEK_API_KEY',503);
    let response:Response;
    try{response=await this.fetchImpl(config.endpoint,{method:'POST',headers:{authorization:`Bearer ${this.#key}`,'content-type':'application/json'},
      body:JSON.stringify({model:config.model,messages,thinking:{type:'disabled'},response_format:{type:'json_object'},
        stream:false,max_tokens:config.max_output_tokens}),redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(config.request_timeout_ms)])});}
    catch{signal.throwIfAborted();throw new AnalysisError('MODEL_RESPONSE_UNKNOWN','模型响应中断，本次调用用量未知，未自动重新调用',503);}
    if(!response.ok){await response.body?.cancel();throw new AnalysisError(`MODEL_HTTP_${response.status}`,
      response.status===401?'模型认证失败，请检查 Worker 配置':response.status===429?'模型限流，请稍后重试':`模型服务返回错误（HTTP ${response.status}）`,503);}
    let text='';const reader=response.body?.getReader();let size=0;
    try{if(!reader)throw new Error();const decoder=new TextDecoder();while(true){const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>4_000_000){await reader.cancel();throw new Error();}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
    catch{throw new AnalysisError('MODEL_RESPONSE_UNKNOWN','模型响应读取失败，本次调用用量未知',503);}
    let json:any;try{json=JSON.parse(text);}catch{throw new AnalysisError('MODEL_RESPONSE_UNKNOWN','模型响应格式错误，本次调用用量未知',503);}
    const choice=json.choices?.[0];
    const count=(n:unknown)=>Number.isInteger(n)&&Number(n)>=0?Number(n):null;
    return {content:typeof choice?.message?.content==='string'?choice.message.content:'',finish_reason:String(choice?.finish_reason??'unknown'),
      input_tokens:count(json.usage?.prompt_tokens),output_tokens:count(json.usage?.completion_tokens),model:typeof json.model==='string'?json.model:config.model};
  }
}
