import { timestamp } from '../transcription/markdown.ts';
import type { Article, Paragraph, Snapshot } from './contract.ts';
export type ArticleMeta={revision:number;created_at:string;status:string;issues?:string[]};
const escape=(text:string)=>text.replace(/[\\`*_{}\[\]<>#!|]/g,'\\$&').replace(/\r?\n/g,' ');
export function renderAnalysisMarkdown(snapshot:Snapshot,article:Article,meta:ArticleMeta,summaryOnly=false):string{
  const used=new Set<string>();
  const paragraph=(p:Paragraph)=>{
    p.refs.forEach(id=>used.add(id));
    return `${p.kind==='interpretation'?'AI 解读：':''}${escape(p.text)}${p.refs.map(id=>`[^${id}]`).join('')}`;
  };
  const out=[`# ${escape(snapshot.title)}｜综合摘要与原文解读`,'',
    `- 节目：${escape(snapshot.show??'未提供')}`,
    `- 来源：${escape(snapshot.transcript_id)}，基于原稿 v${snapshot.version}`,
    `- 解读修订：第 ${meta.revision} 次；生成日期：${escape(meta.created_at)}`,
    `- 状态：${meta.status==='succeeded'?'机器检查通过 · 未经人工复核':'待审草稿 · 可能不完整 · 未经人工复核'}`,
    ...(meta.issues??[]).map(s=>`- 未通过项：${escape(s)}`),'','## 综合摘要','',...article.summary.flatMap(p=>[paragraph(p),''])];
  if(!summaryOnly){
    out.push('## 主题解读','');
    for(const theme of article.themes) out.push(`### ${escape(theme.title)}`,'',...theme.paragraphs.flatMap(p=>[paragraph(p),'']));
    if(article.quotes.length){
      out.push('## 关键原文','');
      for(const id of article.quotes){
        const source=snapshot.segments.find(s=>s.id===id)!;used.add(id);
        out.push(...source.text.split(/\r?\n/).map(line=>`> ${escape(line)}`),`> [^${id}]`,'');
      }
    }
    out.push('## 阅读边界','',...article.limits.concat(snapshot.notices).map(s=>`- ${escape(s)}`),'');
  }
  out.push('## 来源与定位','',`原稿标识：${escape(snapshot.transcript_id)}；片段编号对应生成时的固定原文快照。`,'');
  for(const segment of snapshot.segments.filter(s=>used.has(s.id))) out.push(`[^${segment.id}]: ${escape(snapshot.transcript_id)}，${segment.speaker}，${segment.id}，${segment.start===null?'原文未提供时间':`${timestamp(segment.start)}–${timestamp(segment.end!)}`}。`);
  return out.join('\n')+'\n';
}
