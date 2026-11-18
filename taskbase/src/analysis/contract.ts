/** 固定原文与模型输出契约。引用只能使用快照内的片段地址。 */
import { createHash } from 'node:crypto';
import type { TranscriptRecord } from '../transcription/store.ts';
import { speakerLabel } from '../transcription/contract.ts';
export class AnalysisError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 422) { super(message); this.code=code; this.status=status; }
}
export function hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
export type SourceSegment = { id: string; text: string; start: number | null; end: number | null; speaker: string };
export type Snapshot = { transcript_id: string; version: number; episode_id: string | null; title: string;
  show: string | null; created_at: string; text: string; segments: SourceSegment[]; notices: string[]; hash: string };
export type ChunkPart = { segment_id: string; from: number; to: number; text: string };
export type SourceChunk = { id: string; parts: ChunkPart[]; hash: string };
export type Paragraph = { kind: 'source' | 'interpretation'; text: string; refs: string[] };
export type Theme = { title: string; paragraphs: Paragraph[] };
export type Article = { summary: Paragraph[]; themes: Theme[]; quotes: string[]; limits: string[] };
export function makeSnapshot(record: TranscriptRecord, show: string | null = null): Snapshot {
  if (!record.text.trim()) throw new AnalysisError('SOURCE_EMPTY','原文为空，无法生成解读');
  if (Buffer.byteLength(record.text)>2_000_000) throw new AnalysisError('SOURCE_TOO_LARGE','原文超过 2 MB，请先缩小来源范围');
  const notices: string[]=[];
  const usable=record.segments.length>0 && record.segments.every(s=>typeof s.text==='string' && s.text.trim()
    && Number.isFinite(s.start) && s.start>=0 && Number.isFinite(s.end) && s.end>s.start);
  const same=record.segments.map(s=>s.text).join('').replace(/\s/g,'')===record.text.replace(/\s/g,'');
  let segments: SourceSegment[];
  if (usable && same) segments=record.segments.map((s,i)=>({id:`s${String(i+1).padStart(6,'0')}`,text:s.text,
    start:s.start,end:s.end,speaker:speakerLabel(s.speaker_id)}));
  else {
    notices.push('使用完整正文按段落定位；原文未提供完整且一致的有效时间片段，不估算时间或身份。');
    segments=record.text.split(/\n\s*\n/).filter(s=>s.trim()).map((text,i)=>({id:`s${String(i+1).padStart(6,'0')}`,
      text,start:null,end:null,speaker:'说话者未确定'}));
  }
  // 超长原段拆成可定位的连续文本，避免引用一段时又发送整篇原稿。
  segments=segments.flatMap(segment=>{
    const points=Array.from(segment.text);
    if(points.length<=2000)return [segment];
    if(!notices.includes('超长原段已按连续文本拆分定位；拆分段不推算精确时间。'))notices.push('超长原段已按连续文本拆分定位；拆分段不推算精确时间。');
    return Array.from({length:Math.ceil(points.length/2000)},(_,i)=>({...segment,text:points.slice(i*2000,(i+1)*2000).join(''),start:null,end:null}));
  }).map((segment,i)=>({...segment,id:`s${String(i+1).padStart(6,'0')}`}));
  const source={transcript_id:record.transcript_id,version:record.version,episode_id:record.episode_id,
    title:record.title??'播客解读',show,created_at:record.created_at,text:record.text,segments,notices};
  return {...source,hash:hash(source)};
}
/** 按 UTF-8 字节的保守预算分块，片段拆分时保留父地址和 UTF-16 字符范围。 */
export function chunkSnapshot(snapshot: Snapshot, maxBytes = 24_000): SourceChunk[] {
  if (!Number.isInteger(maxBytes)||maxBytes<512) throw new AnalysisError('INVALID_BUDGET','分块预算无效');
  const groups: ChunkPart[][]=[]; let current: ChunkPart[]=[];
  const push=(part:ChunkPart)=>{
    if (current.length && Buffer.byteLength(JSON.stringify([...current,part]))>maxBytes) {groups.push(current);current=[];}
    current.push(part);
  };
  for(const segment of snapshot.segments){
    let from=0;
    while(from<segment.text.length){
      let end=from; let bytes=160;
      for (const cp of segment.text.slice(from)) {
        const size=Buffer.byteLength(JSON.stringify(cp))+2;
        if(bytes+size>maxBytes && end>from) break;
        bytes+=size;end+=cp.length;
      }
      push({segment_id:segment.id,from,to:end,text:segment.text.slice(from,end)});from=end;
    }
  }
  if(current.length) groups.push(current);
  if(groups.length>128) throw new AnalysisError('SOURCE_TOO_LARGE','原文分块数量超过上限');
  return groups.map((parts,i)=>({id:`chunk-${i+1}`,parts,hash:hash(parts)}));
}
export function textField(value: unknown, max=20000): string {
  if(typeof value!=='string'||!value.trim()||value.length>max||/<[^>]*script|\[\^|<填写|<实际|<节目/i.test(value))
    throw new AnalysisError('INVALID_CONTENT','模型返回空内容、超长内容或未完成的模板');
  return value;
}
export function references(value:unknown, snapshot:Snapshot, allowed?:Set<string>):string[]{
  if(!Array.isArray(value)||!value.length) throw new AnalysisError('INVALID_REFERENCE','段落缺少有效引用');
  if(value.length>30)throw new AnalysisError('INVALID_REFERENCE','每段最多 30 个引用，请保留必要依据或按主题拆段');
  const ids=new Set(snapshot.segments.map(s=>s.id));
  for(const id of value) if(typeof id!=='string'||!ids.has(id)||(allowed&&!allowed.has(id)))
    throw new AnalysisError('INVALID_REFERENCE','引用不属于本次原文范围');
  return [...new Set(value as string[])];
}
export function paragraphs(value:unknown,snapshot:Snapshot,summary=false,allowed?:Set<string>):Paragraph[]{
  if(!Array.isArray(value)||!value.length||value.length>80) throw new AnalysisError('INVALID_CONTENT','正文段落为空或超过上限');
  return value.map(raw=>{
    if(!raw||typeof raw!=='object') throw new AnalysisError('INVALID_CONTENT','段落格式错误');
    const p=raw as Record<string,unknown>;
    if(p.kind!=='source'&&p.kind!=='interpretation'||summary&&p.kind!=='source')
      throw new AnalysisError('INVALID_CONTENT','摘要不能添加 AI 推论，正文须明确区分类型');
    return {kind:p.kind,text:textField(p.text),refs:references(p.refs,snapshot,allowed)};
  });
}
export function validateArticle(raw:unknown,snapshot:Snapshot):Article{
  if(!raw||typeof raw!=='object') throw new AnalysisError('INVALID_CONTENT','解读稿格式无效');
  const a=raw as Record<string,unknown>;
  if(!Array.isArray(a.themes)||!a.themes.length||a.themes.length>20) throw new AnalysisError('INVALID_CONTENT','主题缺失');
  const themes=a.themes.map(t=>{
    if(!t||typeof t!=='object') throw new AnalysisError('INVALID_CONTENT','主题无效');
    return {title:textField(t.title,160),paragraphs:paragraphs(t.paragraphs,snapshot)};
  });
  if(!Array.isArray(a.quotes)||a.quotes.length>5) throw new AnalysisError('INVALID_CONTENT','原文摘录格式无效');
  const quotes=a.quotes.length?references(a.quotes,snapshot):[];
  if(!Array.isArray(a.limits)||!a.limits.length||a.limits.length>30) throw new AnalysisError('INVALID_CONTENT','阅读边界缺失');
  const article={summary:paragraphs(a.summary,snapshot,true),themes,quotes,limits:a.limits.map(t=>textField(t,2000))};
  if(Buffer.byteLength(JSON.stringify(article))>1_500_000) throw new AnalysisError('INVALID_CONTENT','解读稿过大');
  return article;
}
