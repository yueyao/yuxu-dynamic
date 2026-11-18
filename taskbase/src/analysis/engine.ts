import { AnalysisError, chunkSnapshot, hash, paragraphs, references, textField, validateArticle, type Article, type Theme } from './contract.ts';
import { AnalysisStore } from './store.ts';
import { DeepSeekClient, type Completion } from './deepseek.ts';
import { messages } from './prompts.ts';
import { sleep } from '../worker-sdk.ts';
export async function generateAnalysis(store:AnalysisStore,id:string,attempt:string,provider:DeepSeekClient,signal:AbortSignal):Promise<void>{
  const record=store.get(id);const {snapshot,config}=record;
  const chunks=chunkSnapshot(snapshot,config.chunk_bytes);
  async function invoke<T>(key:string,stage:string,input:Record<string,unknown>,example:unknown,validate:(raw:any)=>T):Promise<T>{
    const cached=store.step<T>(id,key);if(cached!==undefined)return cached;
    let issue='';
    for(let repair=0;repair<=config.repair_attempts;repair++){
      signal.throwIfAborted();store.assertAttempt(id,attempt);
      const prompt=messages(stage,input,example,issue);
      const inputBytes=Buffer.byteLength(JSON.stringify(prompt));
      if(inputBytes>240000)throw new AnalysisError('CONTEXT_TOO_LARGE','本阶段输入超过安全上下文预算，已停止后续调用');
      let result:Completion|undefined;
      for(let network=0;network<=2;network++){
        const callKey=key+':'+repair+':'+network;
        const saved=store.call(id,callKey);
        if((saved?.response as {rate_limited?:boolean})?.rate_limited){
          if(network===2)throw new AnalysisError('MODEL_HTTP_429','模型持续限流，已停止本任务');continue;
        }
        result=saved?.response as Completion|undefined;
        if(result)break;
        store.reserveCall(id,attempt,callKey,inputBytes+config.max_output_tokens);
        try{result=await provider.complete(config,prompt,signal);store.finishCall(id,callKey,result,result.input_tokens,result.output_tokens);break;}
        catch(e){
          if(e instanceof AnalysisError&&['MODEL_HTTP_429','MODEL_HTTP_401','MODEL_NOT_CONFIGURED'].includes(e.code)){
            store.finishCall(id,callKey,{rate_limited:e.code==='MODEL_HTTP_429'},0,0);
            if(e.code==='MODEL_HTTP_429'&&network<2){store.recovering(id,attempt);await sleep(1000*2**network,signal);continue;}
          }else store.unknownCall(id,callKey);
          throw e;
        }
      }
      if(!result)throw new AnalysisError('MODEL_HTTP_429','模型持续限流，已停止本任务');
      signal.throwIfAborted();store.assertAttempt(id,attempt);
      try{
        if(result.finish_reason!=='stop')throw new AnalysisError('OUTPUT_TRUNCATED','模型输出未完整结束');
        let raw:any;try{raw=JSON.parse(result.content);}catch{throw new AnalysisError('INVALID_CONTENT','模型未输出完整 JSON');}
        const value=validate(raw);store.saveStep(id,attempt,key,value);return value;
      }catch(e){issue=e instanceof AnalysisError?e.message:'模型输出结构无效';if(repair===config.repair_attempts)throw new AnalysisError('QUALITY_FAILED',issue);}
    }
    throw new AnalysisError('QUALITY_FAILED','内容检查失败');
  }
  const materials:unknown[]=[];
  for(let index=0;index<chunks.length;index++){
    const chunk=chunks[index];store.progress(id,attempt,'梳理内容',index,chunks.length);
    const example={covered:chunk.parts.map(({segment_id,from,to})=>({segment_id,from,to})),materials:[{claim:'原文主张',reason:'原文依据或未展开',refs:[chunk.parts[0].segment_id]}],skipped:[]};
    materials.push(await invoke('extract:'+chunk.hash,'extract',{chunk,speakers:snapshot.segments.filter(s=>chunk.parts.some(p=>p.segment_id===s.id)).map(s=>({id:s.id,speaker:s.speaker}))},example,raw=>{
      const expected=chunk.parts.map(({segment_id,from,to})=>({segment_id,from,to}));
      if(!Array.isArray(raw.covered)||hash(raw.covered)!==hash(expected))throw new AnalysisError('COVERAGE_MISSING','分块覆盖范围不完整');
      if(!Array.isArray(raw.materials)||raw.materials.length>30)throw new AnalysisError('INVALID_CONTENT','素材结构无效或过多，每块最多 30 条');
      const allowed=new Set(chunk.parts.map(p=>p.segment_id));
      const normalized=raw.materials.map((m:any)=>({claim:textField(m.claim,800),reason:textField(m.reason,2000),refs:references(m.refs,snapshot,allowed)}));
      return {chunk:chunk.id,covered:expected,materials:normalized};
    }));
  }
  if(!materials.some((m:any)=>m.materials.length))throw new AnalysisError('CONTENT_INSUFFICIENT','原文缺少可解读的实质内容');
  store.progress(id,attempt,'汇总主题',chunks.length,chunks.length);
  const maxThemes=snapshot.text.length<=1500?3:snapshot.text.length<=4000?5:12;
  const outlineExample={themes:[{title:'主题标题',refs:[snapshot.segments[0].id]}],limits:['原文未证明的边界']};
  const validateOutline=(raw:any)=>{
    if(!Array.isArray(raw.themes)||!raw.themes.length||raw.themes.length>maxThemes)throw new AnalysisError('INVALID_CONTENT',`本稿主题应为 1～${maxThemes} 个，请合并重复内容，不要逐句拆主题`);
    return {themes:raw.themes.map((t:any)=>({title:textField(t.title,160),refs:references(t.refs,snapshot)})),
      limits:Array.isArray(raw.limits)?raw.limits.map((s:unknown)=>textField(s,2000)):['未另行核验节目中的事实性声称。']};
  };
  // 多层合并使每次输入有界；各抽取块的覆盖检查点独立保存，不通过裁掉尾部来缩短。
  async function plan(items:unknown[],depth=0):Promise<ReturnType<typeof validateOutline>>{
    if(depth>5)throw new AnalysisError('CONTEXT_TOO_LARGE','主题合并层数超过上限');
    if(Buffer.byteLength(JSON.stringify(items))<=170000)return invoke('outline:'+depth+':'+hash(items),'outline',{materials:items,max_themes:maxThemes},outlineExample,validateOutline);
    const groups:unknown[][]=[];let current:unknown[]=[];
    for(const item of items){
      if(Buffer.byteLength(JSON.stringify(item))>120000)throw new AnalysisError('CONTEXT_TOO_LARGE','单块素材超过合并预算');
      if(current.length&&Buffer.byteLength(JSON.stringify([...current,item]))>120000){groups.push(current);current=[];}current.push(item);
    }
    if(current.length)groups.push(current);
    const reduced=[];
    for(const group of groups)reduced.push(await invoke('reduce:'+depth+':'+hash(group),'outline',{materials:group,max_themes:maxThemes},outlineExample,validateOutline));
    return plan(reduced,depth+1);
  }
  const outline=await plan(materials);
  const themes:Theme[]=[];
  for(let i=0;i<outline.themes.length;i++){
    const planned=outline.themes[i];store.progress(id,attempt,'撰写解读',i,outline.themes.length);
    const allowed=new Set<string>(planned.refs);const sources=snapshot.segments.filter(s=>allowed.has(s.id));
    themes.push(await invoke('theme:'+i,'theme',{outline,theme:planned,sources},
      {title:planned.title,paragraphs:[{kind:'source',text:'原文观点及其理由、条件与例子',refs:planned.refs},{kind:'interpretation',text:'有依据的含义及限制',refs:planned.refs}]},raw=>({
        title:textField(raw.title,160),paragraphs:(()=>{
          const items=paragraphs(raw.paragraphs,snapshot,false,allowed);
          if(!items.some(p=>p.kind==='source'))throw new AnalysisError('INVALID_CONTENT','主题必须先有原文转述，不可只有AI推论');
          return items;
        })()})));
  }
  store.progress(id,attempt,'生成综合摘要',themes.length,themes.length);
  const themeRefs=new Set(themes.flatMap(t=>t.paragraphs.flatMap(p=>p.refs)));
  const summaryThemes=themes.map(t=>({...t,paragraphs:t.paragraphs.filter(p=>p.kind==='source')}));
  const ending=await invoke('summary','summary',{themes:summaryThemes,limits:outline.limits},
    {summary:[{kind:'source',text:'综合概括全期主线、判断与分歧',refs:[[...themeRefs][0]]}],quotes:[],limits:outline.limits},raw=>{
      paragraphs(raw.summary,snapshot,true,themeRefs);
      const article=validateArticle({summary:raw.summary,themes,quotes:raw.quotes??[],limits:raw.limits??outline.limits},snapshot);
      for(const ref of article.quotes)if(!themeRefs.has(ref)||snapshot.segments.find(s=>s.id===ref)!.text.length>1000)
        throw new AnalysisError('INVALID_REFERENCE','关键原文须为已解读且不超过 1000 字的片段，可不选摘录');
      return {summary:article.summary,quotes:article.quotes,limits:article.limits};
    });
  store.progress(id,attempt,'核对来源',1,1);
  const article:Article=validateArticle({...ending,themes},snapshot);
  const issues:string[]=[];
  // 按主题核对实际原段；模型复核只增加疑点，不冒充机器已证明语义正确。
  for(let i=0;i<article.themes.length;i++){
    const theme=article.themes[i];const ids=new Set(theme.paragraphs.flatMap(p=>p.refs));
    const checked=await invoke('check:'+i,'check',{theme,summary:article.summary,sources:snapshot.segments.filter(s=>ids.has(s.id))},
      {issues:[]},raw=>{
        if(!Array.isArray(raw.issues)||raw.issues.length>20)throw new AnalysisError('INVALID_CONTENT','核对结果结构无效');
        return raw.issues.map((item:unknown)=>textField(item,1000)) as string[];
      });
    issues.push(...checked);
  }
  store.stage(id,attempt,article,issues.slice(0,30));
}
