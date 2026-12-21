'use strict';

const $ = id => document.getElementById(id);
const key = 'yuxun.practice.v1';
const day = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'}).format(new Date());
function shift(date, count) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0,10);
}
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;');
const kinds = ['实践','决策','写作'];
const question = 'Yuxun 下一步该多收集资料，还是先让旧知识更好用？';
const starter = {
  question,
  source: '2026-11-01 旧库盘点第 1 节（d26aa0c 的 modules/secondbrain/docs/IMPORT-REPORT-2026-11-01.md）',
  evidence: '历史试算中，4,408 篇原文有 1,253 篇已被 Wiki 引用。引用数量无法说明它们有没有实际帮到我。',
  counter: '如果旧资料查不到所需事实，补一份高质量新来源可能更省时间。',
  view: '', action: '下一次排开发优先级前，先花 5 分钟查两条旧资料，记录哪条改变了选择。'
};
const fields = Object.keys(starter);
const blank = () => ({version:1, entries:[], draft:{...starter}, reviews:[]});
const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && shift(v,0) === v;
const strings = (obj,keys) => keys.every(k => typeof obj[k] === 'string');
function parse(raw) {
  const data = JSON.parse(raw);
  if(data.version !== 1 || !strings(data.draft,fields) || !Array.isArray(data.entries) ||
    !Array.isArray(data.reviews)) throw Error();
  for(const e of data.entries) {
    if(!strings(e,fields) || !isDate(e.date) || !isDate(e.due) || !Array.isArray(e.events)) throw Error();
    for(const item of e.events) {
      if(!isDate(item.date) || !['回忆','修订',...kinds].includes(item.kind) ||
          !strings(item,['text']) || !item.text.trim()) throw Error();
    }
  }
  for(const r of data.reviews) if(!isDate(r.date) || !strings(r,['text'])) throw Error();
  return data;
}
let data = blank(), last = null, blocked = false;
function warn(message) {
  $('warning').hidden = false;
  $('warning').textContent = message;
}
try {
  last = localStorage.getItem(key);
  if(last !== null) data = parse(last);
} catch {
  blocked = true;
  warn('浏览器存储无法读取，已停止写入。请用普通 Chrome 窗口打开，或先检查旧备份。');
}
function save(change, label='已保存在本机') {
  try {
    if(blocked || localStorage.getItem(key) !== last) {
      warn('存储不可用或另一个窗口已修改记录。请先复制未保存的内容，再刷新本页。');
      return false;
    }
    const next = structuredClone(data);
    change(next);
    const raw = JSON.stringify(next);
    localStorage.setItem(key,raw);
    last = raw;
    data = next;
    $('state').textContent = label;
    $('warning').hidden = true;
    return true;
  } catch {
    warn('保存失败，请保留当前输入，导出已存记录并检查浏览器存储空间。');
    return false;
  }
}
const uses = e => e.events.filter(item => kinds.includes(item.kind));
function counts(from,to) {
  const within = o => o.date>=from && o.date<=to;
  const entries = data.entries.filter(within);
  const applied = data.entries.flatMap(uses).filter(within);
  const recalled = data.entries.filter(e=>e.events.some(i=>i.kind==='回忆' && within(i)));
  return {entries,applied,recalled};
}
const recent = () => counts(shift(day(),-6),day());
const due = () => data.entries.filter(e=>e.due<=day());
function agenda() {
  const {entries, applied, recalled} = recent();
  const ordered = entries.slice().reverse();
  const old = due().sort((a,b)=>a.due.localeCompare(b.due));
  const top = (items,k,limit) => items.length
    ? '<ol>'+items.slice(0,limit).map(e=>'<li>'+esc(e[k])+'</li>').join('')+'</ol>'
    : '<p class="hint">本周没有符合条件的记录。</p>';
  const boundaries=ordered.filter(e=>e.counter);
  const next=old.find(e=>!uses(e).length) || ordered.find(e=>!uses(e).length);
  return `<section><h2>近 7 天</h2>
    <p>留下 ${entries.length} 条判断，回忆 ${recalled.length} 条，实际用过 ${applied.length} 次。</p>
    <meter min="0" max="3" value="${Math.min(applied.length,3)}" aria-label="每周复用目标"></meter>
    <p class="hint">建议每周用 3 次，同一件事只记一次。读过、收藏和回忆都单独看待。</p>
    <button id="due">回顾到期判断（${due().length}）</button>
    <details><summary>本周回顾提纲</summary>
      <h3>先复述 · 到期最久的 3 个问题</h3>${top(old,'question',3)}
      <h3>对照 · 最近的 5 条新判断</h3>${top(ordered,'view',5)}
      <h3>质疑 · 最近的 2 条反例或限制</h3>${top(boundaries,'counter',2)}
      <h3>下周做一件事</h3><p>${esc(next?.action||'从本周的实践里挑一个值得追问的问题。')}</p>
    </details></section>
    <section><h2>每周只留 15 分钟</h2>
    <ol><li>先不看答案，复述旧判断。</li><li>对照来源，找一条反例。</li><li>记录真实结果，决定下一步。</li></ol>
    <button id="calendar">下载 30 天日历</button>
    <p class="hint">导入后才会提醒。周日 20:30 回顾，30 天后复盘，均为上海时间。</p></section>`;
}
const labels = {question:'我想解决什么问题？', source:'来源 · 文件、文章名或原文位置', evidence:'原文支持什么？',
  counter:'反例或适用边界（选填）', view:'我的判断和理由', action:'准备在哪件事上验证？'};
function field(k) {
  const name = labels[k];
  const v = esc(data.draft[k]);
  const attrs = `name="${k}" id="${k}" ${k==='counter'?'':'required'}`;
  if(k==='question'||k==='source') return `<label>${name}<input ${attrs} value="${v}" ${k==='question'?'list="questions"':''}></label>`;
  return `<label>${name}<textarea rows="2" ${attrs} placeholder="${k==='view'?'用自己的话写一句。什么证据会让你改主意？':''}">${v}</textarea></label>`;
}
function writer() {
  const sample = data.draft.source === starter.source;
  const questions = [...new Set(data.entries.map(e=>e.question))];
  $('main').innerHTML = `<h1>让一条旧知识帮你做决定</h1>
    <p>先写下要解决的问题。到 Yuxun「知识 → 搜索」找一条依据，或从已有 Markdown 里挑一句。</p>
    <div class="grid"><form class="sheet" id="entry">
    <div class="bar"><p class="tag">${sample?'首轮示范 · 请核对并改写':'新判断 · 草稿自动保留'}</p><p><button type="button" id="reset">${sample?'换成自己的问题':'清空草稿'}</button></p></div>
    <datalist id="questions">${questions.map(q=>`<option value="${esc(q)}"></option>`).join('')}</datalist>
    ${['question','view','action','source','evidence','counter'].map(field).join('')}
    <button class="primary">保存判断，7 天后回顾</button>
    </form><aside><section><h2>查找已有依据</h2>
    <p>选择本机 Markdown 文件，按关键词查看原句。文件只在本页临时读取，选中的摘录会写入草稿。</p>
    <input aria-label="选择资料" id="sources" type="file" accept=".md,.txt" multiple>
    <label>关键词<input type="search" id="query" placeholder="例如 审核、知识复用"></label>
    <div id="hits" aria-live="polite"></div></section>${agenda()}</aside></div>`;
  $('entry').oninput = () => {
    const draft = Object.fromEntries(new FormData($('entry')));
    save(next=>{next.draft=draft;},'草稿已保存在本机');
  };
  $('reset').onclick = () => {
    if(confirm('清空当前草稿？已保存的判断会保留。') &&
       save(next=>{next.draft=Object.fromEntries(fields.map(k=>[k,'']));})) writer();
  };
  $('entry').onsubmit = ev => {
    ev.preventDefault();
    const entry = Object.fromEntries([...new FormData(ev.target)].map(([k,v])=>[k,v.trim()]));
    if(fields.some(k=>k!=='counter'&&!entry[k])) return warn('请补全问题、来源、依据、判断与下一步。');
    if(save(next=>{
      next.entries.push({...entry,date:day(),due:shift(day(),7),events:[]});
      next.draft = {...blank().draft, question:entry.question, source:'',evidence:'',counter:'',action:''};
    })) show('review');
  };
  $('due').onclick = ()=>show('review');
  $('calendar').onclick = calendar;
  attachSearch();
}
function attachSearch() {
  let documents = [];
  $('sources').onchange = async ev => {
    const files = [...ev.target.files];
    documents = [];
    if(files.length>200 || files.reduce((n,f)=>n+f.size,0)>10_000_000) {
      $('hits').textContent = '请分批选择，每批最多 200 个文件和 10 MB。';
      return;
    }
    ev.target.disabled=true;
    try {
      documents = await Promise.all(files.map(async f=>({name:f.name,lines:(await f.text()).split(/\r?\n/)})));
      if($('sources')===ev.target) search();
    } catch { warn('有文件读取失败，请重新选择。'); }
    finally { ev.target.disabled=false; }
  };
  function search() {
    const words=$('query').value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const hits=$('hits');
    hits.replaceChildren();
    if(!words.length || !documents.length) {
      hits.textContent=documents.length?'已读取 '+documents.length+' 份资料，请输入关键词。':'请先选文件。';
      return;
    }
    for(const doc of documents) {
      for(const [i,line] of doc.lines.entries()) {
        if(!words.every(w=>line.toLowerCase().includes(w))) continue;
        const path=doc.name+' 第 '+(i+1)+' 行';
        const block=document.createElement('article');
        const pos=Math.max(0,line.toLowerCase().indexOf(words[0])-60);
        const quote=line.slice(pos,pos+280).trim();
        block.innerHTML=`<small>${esc(path)}</small><p>${esc(quote)}</p>
          <div class="actions"><button type="button">用作依据</button><button type="button">补充反例</button></div>`;
        block.querySelector('button').onclick=()=>{
          if($('evidence').value && !confirm('用此摘录替换草稿的来源与依据？'))return;
          $('source').value=path;
          $('evidence').value=quote;
          $('entry').oninput();
        };
        block.querySelectorAll('button')[1].onclick=()=>{
          $('counter').value+=`\n${path}　${quote}`;
          $('entry').oninput();
        };
        hits.append(block);
        if(hits.childElementCount>=5)return;
      }
    }
    if(!hits.childElementCount)hits.textContent='没有匹配原句，试试更短的关键词。';
  }
  $('query').oninput=search;
}

function history(e) {
  return `<p class="note">${esc(e.view)}</p>
    <p class="note">准备验证　${esc(e.action)}</p>
    <p class="note">依据　${esc(e.evidence)}</p><small>${esc(e.source)}</small>
    <p class="note">边界　${esc(e.counter||'待补充')}</p>
    ${e.events.map(item=>`<p class="note"><b>${item.date} · ${item.kind}</b>　${esc(item.text)}</p>`).join('')}`;
}
function review() {
  $('main').innerHTML=`<h1>先回忆，再对照</h1>
    <p>这条判断为什么成立？什么情况会推翻它？先写下答案，再展开查看原文。已有实践结果时也可以直接记录。</p>
    <div class="grid"><div class="sheet">
    <label>查找问题、判断、来源或实践记录<input type="search" id="filter"></label>
    <div id="list"></div></div><aside>${agenda()}</aside></div>`;
  $('due').onclick=()=>{ $('filter').value=''; list(true); };
  $('calendar').onclick=calendar;
  $('filter').oninput=()=>list(false);
  function list(onlyDue) {
    const filter=$('filter').value.trim().toLowerCase();
    const items=data.entries.map((e,i)=>({e,i})).filter(({e})=>
      (!onlyDue || e.due<=day()) && JSON.stringify(e).toLowerCase().includes(filter))
      .sort((a,b)=>Number(b.e.due<=day())-Number(a.e.due<=day()) || b.i-a.i);
    $('list').innerHTML=`<p class="hint">${onlyDue?'已到期':'全部匹配'} · ${items.length} 条</p>
      ${onlyDue?'<button id="all">查看全部</button>':''}
      ${!items.length?'<p>暂无记录。可以先留下一条判断。</p>':''}
      ${items.map(({e,i})=>`<article>
        <p class="tag">${e.date} 记录　·　${e.due<=day()?'待回顾':e.due+' 回顾'}　·　复用 ${uses(e).length} 次</p>
        <h2>${esc(e.question)}</h2>
        <details><summary>对照原判断、来源和修订</summary>${history(e)}</details>
        <form data-index="${i}">
        <label>这次做了什么？<select name="kind">
          <option value="回忆">回忆 · 7 天后再看</option>
          <option value="修订">修订 · 留下改变判断的原因</option>
          ${kinds.map(k=>`<option>${k}</option>`).join('')}
        </select></label>
        <label>结果或新的判断<textarea name="text" required rows="2" placeholder="我记得…… / 用于哪件事，改变了什么，结果如何？"></textarea></label>
        <button class="primary">追加记录</button></form></article>`).join('')}`;
    if(onlyDue)$('all').onclick=()=>list(false);
    for(const form of $('list').querySelectorAll('form')) form.onsubmit = ev=>{
      ev.preventDefault();
      const {kind,text}=Object.fromEntries(new FormData(form));
      if(!text.trim())return warn('请写下具体结果。');
      if(save(next=>{
        const entry=next.entries[Number(form.dataset.index)];
        entry.events.push({kind,text:text.trim(),date:day()});
        if(['回忆','修订'].includes(kind))entry.due=shift(day(),7);
      },'记录已追加')) show('review');
    };
  }
  list(false);
}
function report() {
  const start=data.entries[0]?.date;
  const first=start && day()<=shift(start,30);
  const from=first?start:shift(day(),-29);
  const {entries,applied,recalled}=counts(from,day());
  const actions = data.entries.flatMap(e=>uses(e).filter(a=>a.date>=from && a.date<=day())
    .map(a=>({...a,question:e.question,source:e.source}))).sort((a,b)=>b.date.localeCompare(a.date));
  const decisions=applied.filter(a=>a.kind==='决策').length;
  const outputs=applied.filter(a=>a.kind==='写作').length;
  const message=!actions.length?'先暂停增加资料。选一个这周要做的决定，用两条旧资料验证它。':
    !decisions?'挑出下面最有用的一次实践，写清它如何改变下一次选择。':
    !outputs?'把一个有依据的决定写成短文，加上反例和仍不确定的地方。':
    '保留真正改变决策的步骤。找出最耗时却没带来结果的一步，下轮删掉它。';
  $('main').innerHTML=`<h1>${first?'首轮试用':'过去 30 天'}，什么真的有用？</h1>
    <p>${from} 至 ${day()} · 新判断 ${entries.length} 条，主动回忆 ${recalled.length} 条，复用 ${actions.length} 次。</p>
    <div class="grid"><div class="sheet"><h2>用过的证据</h2>
    <p>影响决策 ${decisions} 次，写作 ${outputs} 次，实践 ${actions.length-decisions-outputs} 次。</p>
    ${actions.map(a=>`<article><p class="tag">${a.date} · ${a.kind}</p><h3>${esc(a.question)}</h3><p class="note">${esc(a.text)}</p><small>${esc(a.source)}</small></article>`).join('')}
    <section><h2>下轮怎么做</h2><p>${message}</p>
    <form id="conclusion"><label>保留一件事，停止一件事，写下下轮问题<textarea required rows="4" id="plan"></textarea></label>
    <button class="primary">保存复盘</button></form></section>
    ${data.reviews.slice().reverse().map(r=>`<article><h3>${r.date}</h3><p class="note">${esc(r.text)}</p></article>`).join('')}
    </div><aside><section><h2>建议的试用标准</h2><p>至少影响 2 次决策，产出 1 份有依据的文字。若每周回顾超过 15 分钟，下一轮只追踪一个问题。</p></section>
    ${agenda()}</aside></div>`;
  $('due').onclick=()=>show('review');
  $('calendar').onclick=calendar;
  $('conclusion').onsubmit=ev=>{
    ev.preventDefault();
    const text=$('plan').value.trim();
    if(text && save(next=>next.reviews.push({date:day(),text}))) report();
  };
}
function download(name,body,type) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([body],{type}));
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
function markdown() {
  const lines=['# Yuxun 知识实践记录',day()];
  const groups=new Map();
  for(const e of data.entries) {
    if(!groups.has(e.question))groups.set(e.question,[]);
    groups.get(e.question).push(e);
  }
  for(const [q,items] of groups) {
    lines.push('## '+q, '综合追问　哪些来源相互支持？哪些条件不同？我的判断后来怎样改变？仍缺什么证据？');
    for(const e of items) {
      lines.push('### '+e.date,...fields.slice(1).map(k=>labels[k]+'　'+(e[k]||'未填')),
        ...e.events.map(a=>a.date+' · '+a.kind+'　'+a.text),'下次回顾　'+e.due);
    }
  }
  lines.push('## 复盘',...data.reviews.map(r=>r.date+'　'+r.text));
  return lines.join('\n\n')+'\n';
}
function calendarText(start) {
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Yuxun//Practice//ZH','CALSCALE:GREGORIAN'];
  const stamp=new Date().toISOString().replaceAll(/[-:]/g,'').slice(0,15)+'Z';
  for(let i=1;i<=30;i++) {
    const date=shift(start,i);
    if(i!==30 && new Date(date).getUTCDay()!==0)continue;
    const d=date.replaceAll('-','');
    const title=i===30?'Yuxun · 30 天复盘':'Yuxun · 复用一条旧知识';
    const task=i===30?'查看两次决策和一份输出，写下下轮取舍，备份 JSON。':'先回忆，再核对，记录一次实践结果或下一步。';
    lines.push('BEGIN:VEVENT','UID:practice-'+d+'@yuxun.local','DTSTAMP:'+stamp,
      'DTSTART:'+d+'T123000Z','DTEND:'+d+'T124500Z','SUMMARY:'+title,
      'DESCRIPTION:打开 yuxu-dynamic/docs/practice/index.html。'+task,
      'BEGIN:VALARM','ACTION:DISPLAY','TRIGGER:-PT5M','DESCRIPTION:'+title,
      'END:VALARM','END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  // iCalendar folds at 75 octets, without breaking UTF-8 characters.
  return lines.map(line=>{
    let folded='',size=0;
    for(const char of line) {
      const bytes=new TextEncoder().encode(char).length;
      if(size+bytes>75){folded+='\r\n ';size=1;}
      folded+=char;size+=bytes;
    }
    return folded;
  }).join('\r\n')+'\r\n';
}
function calendar() {
  download('Yuxun-'+day()+'.ics',calendarText(day()),'text/calendar');
}
function show(tab) {
  for(const button of document.querySelectorAll('nav button')) {
    if(button.id===tab)button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  ({write:writer,review,report})[tab]();
  window.scrollTo(0,0);
}
$('backup').onclick=()=>download('Yuxun-'+day()+'.json',JSON.stringify(data,null,2),'application/json');
$('export').onclick=()=>download('Yuxun-'+day()+'.md',markdown(),'text/markdown');
$('restore').onclick=()=>$('file').click();
$('file').onchange=async ev=>{
  const file=ev.target.files[0];
  if(!file)return;
  ev.target.value='';
  try {
    const restored=parse(await file.text());
    if(!confirm('恢复 '+restored.entries.length+' 条判断将替换本机记录和草稿。已备份当前数据并继续？'))return;
    if(save(next=>Object.assign(next,restored),'已恢复备份')) show('review');
  } catch {warn('备份格式不正确。未改变现有记录。');}
};
for(const button of document.querySelectorAll('nav button')) button.onclick=()=>show(button.id);
$('state').textContent=last?'已读取本机记录':'尚未保存个人记录';
show(due().length?'review':'write');
