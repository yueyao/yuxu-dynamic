/** 解读阅读与任务管理。所有模型文字通过 textContent 插入。 */
import { pagination } from './pagination.js';

export function makeAnalysisRequestKey(cryptoApi = globalThis.crypto) {
  if (typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  return 'analysis-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function createAnalysisUI(ui) {
  const { el, clear, content, api, navigate, toast, actionButton: button,
    setPageActions, fmtDateTime, taskTabs, table, showTokenModal } = ui;
  const showModal = options => ui.showModal({ ...options, accessible: true });
  const labels = { queued: '排队中', running: '生成中', recovering: '等待恢复', checking: '检查中',
    saving: '保存中', canceling: '取消中', succeeded: '已完成', review: '待审', failed: '失败', canceled: '已取消' };
  const active = status => ['queued', 'running', 'recovering', 'checking', 'saving', 'canceling'].includes(status);
  const request = (path, options) => api('/api/analysis' + path, options);
  const routeFor = (transcript, id) => `analysis?transcript_id=${encodeURIComponent(transcript)}${id ? `&analysis_id=${encodeURIComponent(id)}` : ''}`;
  const statusTag = record => el('span', { class: `analysis-status analysis-status-${record.status}` }, labels[record.status] || record.status);
  let generation = 0;
  let timer;
  let filters = { q: '', status: '', page: 1 };
  function stop() { generation++; clearTimeout(timer); }
  function guarded(work) { return async () => { try { await work(); } catch (error) { toast(error.message, 'error'); } }; }
  const time = seconds => seconds === null ? '原文未提供时间' : `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

  async function reference(record, id) {
    const data = await request(`/records/${encodeURIComponent(record.id)}/references/${encodeURIComponent(id)}`);
    showModal({ title: '原文依据', subtitle: `原稿 v${record.version} · 解读第 ${record.revision} 次 · ${id}`, wide: true,
      body: data.context.map(segment => el('section', { class: `analysis-source ${segment.id === id ? 'analysis-source-current' : ''}` },
        el('div', { class: 'hint' }, `${segment.id} · ${segment.speaker} · ${time(segment.start)}${segment.end === null ? '' : `–${time(segment.end)}`}`),
        el('p', {}, segment.text))), actions: [{ label: '关闭', class: 'btn-primary' }] });
  }
  function refs(record, ids) {
    return el('span', { class: 'analysis-refs' }, ids.map(id => el('button', {
      class: 'analysis-ref', type: 'button', title: '查看原文依据', 'aria-label': `查看原文依据 ${id}`,
      onClick: guarded(() => reference(record, id)),
    }, id.replace(/^s0*/, '依据 '))));
  }
  function paragraph(record, item) {
    return el('p', { class: item.kind === 'interpretation' ? 'analysis-inference' : '' },
      item.kind === 'interpretation' ? el('strong', {}, 'AI 解读：') : null, item.text, refs(record, item.refs));
  }
  function article(record) {
    const a = record.article;
    const nav = el('nav', { class: 'analysis-toc', 'aria-label': '解读目录' });
    const section = (id, title, ...children) => {
      nav.append(el('button', { type: 'button', onClick: () => {
        const target = document.getElementById(id); target?.scrollIntoView({ block: 'start' }); target?.focus({ preventScroll: true });
      } }, title));
      return el('section', { id, tabindex: '-1', class: 'analysis-section' }, el('h3', {}, title), children);
    };
    const body = el('article', { class: 'analysis-article' },
      el('p', { class: 'hint' }, record.status === 'review' ? '待审草稿 · 可能不完整 · 未经人工复核' : '机器结构与来源检查通过 · 未经人工复核'),
      record.issues.length ? el('div', { class: 'error-box' }, record.issues.map(s => el('p', {}, s))) : null,
      section('analysis-summary', '综合摘要', a.summary.map(p => paragraph(record, p))),
      a.themes.map((theme, index) => section(`analysis-theme-${index}`, theme.title, theme.paragraphs.map(p => paragraph(record, p)))),
      a.quotes.length ? section('analysis-quotes', '关键原文', a.quotes.map(id => {
        const source = record.snapshot.segments.find(s => s.id === id);
        return el('blockquote', {}, el('p', {}, source.text), el('div', { class: 'hint' }, source.speaker), refs(record, [id]));
      })) : null,
      section('analysis-limits', '阅读边界', el('ul', {}, [...a.limits, ...record.snapshot.notices].map(s => el('li', {}, s)))));
    return el('div', { class: 'analysis-reading' }, nav, body);
  }
  async function copy(record, summary = false) {
    const text = await request(`/records/${encodeURIComponent(record.id)}/markdown${summary ? '?summary=1' : ''}`);
    try { await navigator.clipboard.writeText(text); toast(summary ? '已复制摘要 Markdown' : '已复制全文 Markdown', 'success'); }
    catch { showModal({ title: '请手动复制 Markdown', body: el('textarea', { class: 'input analysis-copy', readonly: true, value: text, 'aria-label': 'Markdown 内容' }) }); }
  }

  async function start(transcriptId, force = false, parentId) {
    const preflight = await request(`/preflight?transcript_id=${encodeURIComponent(transcriptId)}${parentId ? `&parent_id=${encodeURIComponent(parentId)}` : ''}`);
    if (preflight.active || (!force && preflight.latest)) { navigate(routeFor(transcriptId, preflight.active || preflight.latest)); return; }
    if (!preflight.can_submit) { toast(preflight.reason, 'error'); return; }
    // 响应丢失后同一意图继续用同一个请求键，直到服务端确认。
    const intent = `analysis-intent:${preflight.preflight_hash}:${force}:${parentId || ''}`;
    let key = sessionStorage.getItem(intent);
    if (!key) { key = makeAnalysisRequestKey(); sessionStorage.setItem(intent, key); }
    const close = showModal({ title: force ? '生成新的解读修订' : '生成综合摘要与解读',
      subtitle: `基于原稿 v${preflight.source.version} · ${preflight.source.characters.toLocaleString()} 字符`,
      body: [el('p', {}, preflight.provider), el('p', {}, preflight.model_version),
        el('p', {}, `本次最多 ${preflight.estimate.max_calls} 次调用、${preflight.estimate.max_tokens.toLocaleString()} token。预算参考约 US$${preflight.estimate.cost_usd_ceiling_estimate.toFixed(2)}。`),
        el('p', { class: 'hint' }, preflight.estimate.price_note),
        parentId ? el('p', { class: 'hint' }, '使用该记录保存的原文快照；已确认且配置一致的素材可复用。此前未知用量仍可能计费。') : null],
      actions: [{ label: '返回' }, { label: '确认生成', class: 'btn-primary', onClick: async () => {
        const data = await request('/records', { method: 'POST', body: { transcript_id: transcriptId,
          preflight_hash: preflight.preflight_hash, request_key: key, force, ...(parentId ? { parent_id: parentId } : {}) } });
        sessionStorage.removeItem(intent); close(); navigate(routeFor(transcriptId, data.record_id));
      } }] });
  }
  async function cancel(record, refresh) {
    const close = showModal({ title: '取消本次解读', body: el('p', {}, '停止后续生成。已经发往模型的请求可能继续执行并计费，旧解读仍保留。'),
      actions: [{ label: '返回' }, { label: '确认取消', class: 'btn-danger', onClick: async () => {
        await request(`/records/${record.id}/cancel`, { method: 'POST', body: {} }); close(); await refresh();
      } }] });
  }
  function progressPanel(record, usage, refresh) {
    return el('section', { class: 'card analysis-progress', 'aria-label': '生成进度' },
      el('div', { class: 'toolbar' }, statusTag(record), el('span', { role: 'status', 'aria-live': 'polite' },
        `${record.phase}${record.total ? ` · ${record.completed}/${record.total}` : ''}`),
      active(record.status) && record.status !== 'canceling' ? button('取消本次生成', 'close', guarded(() => cancel(record, refresh)), 'btn btn-sm') : null),
      el('p', { class: 'hint' }, `模型 ${record.config.model} · 已报告输入 ${usage.input_tokens} / 输出 ${usage.output_tokens} token · ${usage.calls} 次请求${usage.unknown_calls ? ` · ${usage.unknown_calls} 次用量未知（预算中保留）` : ''}`),
      record.error ? el('p', { class: 'error-box' }, record.error) : null,
      ['failed', 'review', 'canceled'].includes(record.status) ? button('重试此原文快照', 'refresh', guarded(() => start(record.transcript_id, true, record.id)), 'btn btn-sm') : null);
  }

  async function render() {
    stop(); const token = generation;
    const params = new URLSearchParams(location.hash.split('?')[1]);
    const transcriptId = params.get('transcript_id'); const requested = params.get('analysis_id');
    if (!transcriptId) throw new Error('缺少原稿，请从转写稿页面进入');
    let selected = requested;
    let preflight;
    try { preflight = await request(`/preflight?transcript_id=${encodeURIComponent(transcriptId)}`); }
    catch (e) { if (!requested) throw e; preflight = { reason: e.message, history: [] }; }
    if (token !== generation) return;
    selected ||= preflight.latest || preflight.active;
    const root = el('div', { class: 'analysis-page' }); clear(content); content.append(root);
    const header = el('section', { class: 'card analysis-head' }); const progress = el('div'); const reading = el('div');
    root.append(header, progress, reading);
    async function refresh() {
      if (token !== generation) return;
      let record; let usage;
      if (selected) ({ record, usage } = await request(`/records/${encodeURIComponent(selected)}`));
      if (token !== generation) return;
      if (record && record.transcript_id !== transcriptId) throw new Error('解读与所选原稿不一致');
      clear(header);
      const source = record?.snapshot || preflight.source;
      header.append(el('h2', {}, source?.title || '播客解读'),
        el('p', { class: 'hint' }, `基于原稿 v${record?.version || source?.version} · ${transcriptId}${record ? ` · 解读第 ${record.revision} 次 · ${fmtDateTime(record.created_at)}` : ''}`));
      if (preflight.reason) header.append(el('p', { class: 'hint' }, preflight.reason));
      if (preflight.active && preflight.active !== selected) header.append(el('div', { class: 'toolbar analysis-active' },
        el('span', { role: 'status' }, '有新的解读正在生成，当前继续阅读可用稿。'),
        button('查看新任务进度', 'arrow', () => navigate(routeFor(transcriptId, preflight.active)), 'btn btn-sm')));
      if(record && preflight.source?.hash && preflight.source.hash !== record.source_hash) header.append(el('p', { class: 'error-box' },
        '当前原稿已更新。本页仍显示这份解读生成时的固定快照；可返回原稿后对最新内容生成。'));
      const history = preflight.history || [];
      if (record && !history.some(r => r.id === record.id)) history.unshift(record);
      if (history.length) header.append(el('label', { class: 'field' }, el('span', {}, '历史修订（每份保留原文快照）'),
        el('select', { class: 'select', 'aria-label': '解读历史', onChange: event => navigate(routeFor(transcriptId, event.target.value)) },
          history.map(r => el('option', { value: r.id, selected: r.id === selected }, `第 ${r.revision} 次 · v${r.version} · ${labels[r.status]} · ${fmtDateTime(r.created_at)}`)))));
      clear(progress);
      if (record) progress.append(progressPanel(record, usage, refresh));
      const back = record?.episode_id ? button('查看原文', 'arrow', () => navigate(`transcript/${encodeURIComponent(record.episode_id)}?transcript_id=${encodeURIComponent(transcriptId)}`)) : null;
      setPageActions(back, button('刷新', 'refresh', () => navigate(routeFor(transcriptId, selected))),
        button(record?.article ? '重新生成' : '生成摘要与解读', 'plus', guarded(() => start(transcriptId, Boolean(record?.article), record?.id)), 'btn btn-primary'));
      if (record?.article) {
        if (reading.dataset.record !== record.id || reading.dataset.status !== record.status) {
          clear(reading); reading.dataset.record = record.id; reading.dataset.status = record.status;
          reading.append(el('div', { class: 'toolbar analysis-export' },
            button('复制摘要', 'tasks', guarded(() => copy(record, true))), button('复制全文', 'tasks', guarded(() => copy(record))),
            el('a', { class: 'btn', href: `/api/analysis/records/${encodeURIComponent(record.id)}/markdown`, download: '' }, '下载 Markdown')),
          article(record));
        }
      } else if (!reading.hasChildNodes()) {
        reading.append(el('p', { class: 'card analysis-empty' }, selected ? '生成结果会显示在这里。可以关闭页面，稍后从解读任务中找回。' : '基于当前原文生成一份综合摘要与主题解读，每段依据可回看。'));
        if (preflight.latest && selected !== preflight.latest) reading.append(button('阅读上一份可用解读', 'arrow', () => navigate(routeFor(transcriptId, preflight.latest))));
        if (preflight.registered === false) reading.append(button('注册解读应用', 'plus', guarded(async () => {
          const data = await request('/register', { method: 'POST', body: {} });
          if (data.worker_token) showTokenModal('解读 Worker Token', data.worker_token);
          else toast('应用已注册，请到应用页管理 Worker', 'success');
        })));
      }
      clearTimeout(timer);
      if (record && active(record.status)) timer = setTimeout(() => {
        void refresh().catch(e => { if (token === generation) { progress.append(el('p', { class: 'error-box' }, e.message)); } });
      }, 3000);
    }
    await refresh();
  }

  async function tasks() {
    stop(); const token = generation;
    const data = await request(`/records?${new URLSearchParams({ q: filters.q, status: filters.status, limit: '20', offset: String((filters.page - 1) * 20) })}`);
    if (token !== generation) return;
    clear(content); setPageActions(button('刷新', 'refresh', guarded(tasks)));
    const search = el('input', { class: 'input', type: 'search', value: filters.q, 'aria-label': '搜索解读任务', placeholder: '按标题搜索' });
    const submit = el('form', { class: 'toolbar', onSubmit: event => { event.preventDefault(); filters.q = search.value.trim(); filters.page = 1; void tasks().catch(e => toast(e.message, 'error')); } }, search,
      el('button', { type: 'submit', class: 'btn' }, '搜索'),
      el('select', { class: 'select', 'aria-label': '解读任务状态', onChange: event => { filters.status = event.target.value; filters.page = 1; void tasks().catch(e => toast(e.message, 'error')); } },
        el('option', { value: '' }, '全部状态'), Object.entries(labels).map(([key, label]) => el('option', { value: key, selected: filters.status === key }, label))));
    content.append(taskTabs('analysis'), el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h2', {}, '解读任务'), submit),
      data.items.length ? table(['标题 / 来源', '状态', '修订', '创建时间', '操作'], data.items.map(r => [
        el('span', {}, r.title, el('div', { class: 'hint' }, `原稿 v${r.version}`)), statusTag(r), `第 ${r.revision} 次`, fmtDateTime(r.created_at),
        button('查看解读', 'arrow', () => navigate(routeFor(r.transcript_id, r.id)), 'btn btn-sm'),
      ])) : el('p', { class: 'analysis-empty' }, '暂无匹配记录。从已保存的转写稿中生成解读。'),
      pagination({ page: filters.page, pages: Math.max(1, Math.ceil(data.total / 20)), total: data.total,
        onPage: page => { filters.page = page; return tasks().catch(e => toast(e.message, 'error')); } })));
  }
  return { render, tasks, stop };
}
