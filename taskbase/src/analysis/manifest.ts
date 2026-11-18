export const ANALYSIS_APP_ID='podcast-analysis';
export const analysisManifest={app_id:ANALYSIS_APP_ID,display_name:'播客摘要与解读',max_concurrency:1,tasks:[{
  task_key:'episode/analyze',display_name:'基于原文生成综合摘要与解读',
  input_schema:{type:'object',required:['analysis_id','source_hash','config_hash'],additionalProperties:false,properties:{
    analysis_id:{type:'string'},source_hash:{type:'string'},config_hash:{type:'string'}}},
  output_schema:{type:'object',required:['analysis_id','source_hash'],additionalProperties:false,properties:{analysis_id:{type:'string'},source_hash:{type:'string'},artifact_id:{type:'string'}}},
  queue_timeout_ms:3600000,execution_timeout_ms:21600000,max_attempts:2,artifact_policy:{required:true,max_bytes:5242880},schedulable:false,
}]};
