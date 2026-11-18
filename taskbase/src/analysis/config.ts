import { AnalysisError, hash } from './contract.ts';
export type AnalysisConfig={model:string;endpoint:string;prompt_version:string;max_tokens:number;max_calls:number;
  max_output_tokens:number;chunk_bytes:number;request_timeout_ms:number;execution_timeout_ms:number;repair_attempts:number};
function integer(env:NodeJS.ProcessEnv,key:string,value:number,min:number,max:number):number{
  const n=Number(env[key]??value);
  if(!Number.isInteger(n)||n<min||n>max) throw new AnalysisError('INVALID_CONFIG',`${key} 配置无效`,503);
  return n;
}
export function analysisConfig(env:NodeJS.ProcessEnv=process.env):AnalysisConfig{
  const endpoint=env.YUXUN_ANALYSIS_ENDPOINT??'https://api.deepseek.com/chat/completions';
  const url=new URL(endpoint);
  if(url.protocol!=='https:'||url.hostname!=='api.deepseek.com'||url.port||url.pathname!=='/chat/completions'||url.username||url.password||url.search||url.hash)
    throw new AnalysisError('INVALID_CONFIG','解读服务只接受 DeepSeek 官方 HTTPS API',503);
  return {model:'deepseek-flash',endpoint,prompt_version:'podcast-analysis-2.0.2',
    max_tokens:integer(env,'YUXUN_ANALYSIS_MAX_TOKENS',400000,2000,2000000),
    max_calls:integer(env,'YUXUN_ANALYSIS_MAX_CALLS',80,1,200),
    max_output_tokens:integer(env,'YUXUN_ANALYSIS_OUTPUT_TOKENS',8000,512,32768),
    chunk_bytes:integer(env,'YUXUN_ANALYSIS_CHUNK_BYTES',24000,1000,100000),
    request_timeout_ms:integer(env,'YUXUN_ANALYSIS_REQUEST_TIMEOUT_MS',180000,1000,600000),
    execution_timeout_ms:integer(env,'YUXUN_ANALYSIS_TIMEOUT_MS',7200000,10000,21600000),
    repair_attempts:integer(env,'YUXUN_ANALYSIS_REPAIR_ATTEMPTS',2,0,2)};
}
export function configHash(config:AnalysisConfig):string{return hash(config);}
