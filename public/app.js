// 블로그 초안 스튜디오 - 프론트엔드 (프레임워크 없음)
// 흐름: 참고 자료·현장 정보 정리 → (채팅 AI가 작성) → 초안 가져오기 → 편집·글자 크기 → 저장 → 복사 → 네이버에 직접 발행
(() => {
  'use strict';

  const LS_KEY = 'blogStudio.working.v1';
  const INPUT_FIELDS = ['siteName', 'location', 'sizes', 'priceBenefits', 'locationAdvantages', 'contact', 'memo', 'styleExample', 'links'];
  const NEED_RE = /\[확인 필요[^\]]*\]/g;
  const DEFAULT_FONTS = { title: 28, heading: 20, body: 16 };
  const FONT_LIMITS = { title: [12, 60], heading: [12, 48], body: [10, 32] };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ───────── 상태
  const emptyInput = () => ({ siteName: '', location: '', sizes: '', priceBenefits: '', locationAdvantages: '', contact: '', memo: '', styleExample: '', links: '', photos: [] });
  const emptyRefs = () => ({ blogs: [], materials: [] });
  const freshState = () => ({ id: null, name: '', input: emptyInput(), draft: null, references: emptyRefs(), fontSizes: { ...DEFAULT_FONTS }, dirty: false, savedAt: null });
  let state = freshState();
  let view = 'edit'; // 'edit' | 'preview'
  let draftListCache = [];

  // draft: { generator, titleCandidates[], title, titleLocked, sections[{key, heading, body, edited, imported, photoSlot:{photoId, caption}|null}],
  //          tags[], tagsEdited, checks[{message, done, source}], autoOk{key:true}, notes[] }
  // references: { blogs[{id, url, title, text, source:'fetched'|'pasted'|'unverified', finalUrl, fetchedAt, chars}], materials[{id, fileName, memo}] }

  function normalizeState(s) {
    const out = { ...freshState(), ...s };
    out.input = { ...emptyInput(), ...(s.input || {}) };
    out.references = { ...emptyRefs(), ...(s.references || {}) };
    out.fontSizes = { ...DEFAULT_FONTS, ...(s.fontSizes || {}) };
    if (out.draft) {
      out.draft.checks = (out.draft.checks || []).map((c) => ({ message: c.message, done: !!c.done, source: c.source || 'import' }));
      out.draft.autoOk = out.draft.autoOk || {};
      out.draft.titleCandidates = out.draft.titleCandidates || [];
      out.draft.tags = out.draft.tags || [];
      out.draft.sections = out.draft.sections || [];
    }
    return out;
  }

  // ───────── API · 공통
  async function api(method, url, body) {
    const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `요청 실패 (${res.status})`), { code: data.code });
    return data;
  }

  let toastTimer;
  function toast(msg, warn = false) {
    const el = $('#toast');
    el.textContent = msg;
    el.className = 'toast show' + (warn ? ' warn' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.className = 'toast'), warn ? 4500 : 2600);
  }

  let checksTimer;
  function markDirty() {
    state.dirty = true;
    renderSaveStatus();
    persistLocal();
    clearTimeout(checksTimer);
    checksTimer = setTimeout(renderChecks, 250);
    if (!state.id) renderDraftList();
  }

  function renderSaveStatus() {
    const el = $('#saveStatus');
    if (state.dirty) { el.textContent = state.id ? '수정됨 · 저장 필요' : '저장 안 됨'; el.className = 'save-status dirty'; }
    else if (state.savedAt) { el.textContent = '저장됨 ' + new Date(state.savedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }); el.className = 'save-status saved'; }
    else { el.textContent = '저장 안 됨'; el.className = 'save-status'; }
  }

  // 브라우저 임시 백업 (새로고침 대비). 정식 저장은 서버.
  let persistTimer;
  function persistLocal() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => { try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* 무시 */ } }, 300);
  }

  // ───────── 글자 크기
  function applyFonts() {
    const f = state.fontSizes;
    const root = document.documentElement.style;
    root.setProperty('--fs-title', f.title + 'px');
    root.setProperty('--fs-heading', f.heading + 'px');
    root.setProperty('--fs-body', f.body + 'px');
    $('#fontTitle').value = f.title; $('#fontHeading').value = f.heading; $('#fontBody').value = f.body;
  }

  function bindFonts() {
    const map = { fontTitle: 'title', fontHeading: 'heading', fontBody: 'body' };
    Object.entries(map).forEach(([id, key]) => {
      const el = $('#' + id);
      const commit = (final) => {
        const n = Number(el.value);
        if (!Number.isFinite(n) || n <= 0) { if (final) applyFonts(); return; }
        const [lo, hi] = FONT_LIMITS[key];
        const v = final ? Math.min(hi, Math.max(lo, Math.round(n))) : n;
        if (v < lo || v > hi) return; // 입력 중 범위 밖이면 반영 보류
        state.fontSizes[key] = v;
        applyFonts(); markDirty();
      };
      el.addEventListener('input', () => commit(false));
      el.addEventListener('change', () => commit(true));
    });
    $('#btnFontReset').addEventListener('click', () => {
      state.fontSizes = { ...DEFAULT_FONTS };
      applyFonts(); markDirty();
      toast('글자 크기를 기본값(제목 28 / 소제목 20 / 본문 16px)으로 되돌렸습니다.');
    });
  }

  // ───────── 현장 정보 · 사진
  function bindInputs() {
    $$('[data-field]').forEach((el) => el.addEventListener('input', () => { state.input[el.dataset.field] = el.value; markDirty(); }));
    $('#photoInput').addEventListener('change', onPhotos);
    $('#photoList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-photo]');
      if (!btn) return;
      const id = btn.dataset.removePhoto;
      state.input.photos = state.input.photos.filter((p) => p.id !== id);
      if (state.draft) state.draft.sections.forEach((s) => { if (s.photoSlot?.photoId === id) s.photoSlot.photoId = ''; });
      renderPhotos(); renderDraft(); markDirty();
    });
  }

  function fillInputs() {
    INPUT_FIELDS.forEach((f) => { const el = $(`[data-field="${f}"]`); if (el) el.value = state.input[f] || ''; });
    $('#draftName').value = state.name || '';
    renderPhotos();
  }

  async function onPhotos(e) {
    const files = [...e.target.files];
    e.target.value = '';
    for (const file of files) {
      if (file.size > 15 * 1024 * 1024) { toast(`${file.name}: 15MB 이하 사진만 올릴 수 있습니다`, true); continue; }
      try {
        const dataUrl = await new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(file); });
        const { photo } = await api('POST', '/api/upload', { name: file.name, dataUrl });
        state.input.photos.push(photo);
      } catch (err) { toast(`${file.name}: ${err.message}`, true); }
    }
    if (state.draft) autoAssignPhotos(state.draft);
    renderPhotos(); renderDraft(); markDirty();
  }

  function renderPhotos() {
    $('#photoList').innerHTML = state.input.photos.map((p, i) => `
      <div class="photo" title="${esc(p.name)}">
        <span class="pnum">${i + 1}</span>
        <img src="${esc(p.url)}" alt="사진 ${i + 1} ${esc(p.name)}">
        <div class="pname">${esc(p.name)}</div>
        <button data-remove-photo="${esc(p.id)}" aria-label="사진 ${i + 1} 삭제" title="삭제">×</button>
      </div>`).join('') || '<div class="hint">첨부한 사진이 없습니다.</div>';
  }

  const photoById = (id) => state.input.photos.find((p) => p.id === id);
  const photoIndex = (id) => state.input.photos.findIndex((p) => p.id === id) + 1;

  function autoAssignPhotos(d) {
    const used = new Set(d.sections.map((s) => s.photoSlot?.photoId).filter(Boolean));
    const free = state.input.photos.filter((p) => !used.has(p.id));
    d.sections.forEach((s) => { if (s.photoSlot && !s.photoSlot.photoId && !s.photoSlot.fixed && free.length) s.photoSlot.photoId = free.shift().id; });
  }

  // ───────── 편집기
  const needCount = (text) => (String(text || '').match(NEED_RE) || []).length;
  const emptyDraft = () => ({ generator: 'import', titleCandidates: [], title: '', titleLocked: false, sections: [], tags: [], tagsEdited: false, checks: [], autoOk: {}, notes: [] });
  const newSection = (heading = '', body = '') => ({ key: 's_' + uid(), heading, body, edited: true, imported: false, photoSlot: null });

  function renderDraft() {
    const d = state.draft;
    $$('[data-copy]').forEach((b) => (b.disabled = !d));
    const area = $('#draftArea');
    if (!d) {
      area.innerHTML = `
        <div class="empty">
          <p><b>아직 초안이 없습니다.</b></p>
          <p>Claude·GPT 채팅에서 받은 글을 <b>초안 가져오기</b>로 넣거나, 직접 쓰기로 시작하세요.</p>
          <div class="actions">
            <button class="primary" data-action="import" aria-label="초안 가져오기">초안 가져오기</button>
            <button class="ghost" id="btnBlankDraft" aria-label="빈 초안으로 직접 쓰기">빈 초안으로 직접 쓰기</button>
          </div>
        </div>`;
      if (view === 'preview') renderPreview();
      return;
    }
    area.innerHTML = `
      <div class="card">
        <div class="card-label">제목</div>
        <input type="text" class="final-title" id="finalTitle" value="${esc(d.title)}" placeholder="제목을 입력하세요" aria-label="제목">
        ${d.titleCandidates.length > 1 ? `<div class="title-cands" aria-label="제목 후보">${d.titleCandidates.map((t, i) => `
          <button type="button" class="title-cand ${t === d.title ? 'active' : ''}" data-title-cand="${i}" aria-label="제목 후보 ${i + 1} 사용">${esc(t)}</button>`).join('')}</div>` : ''}
      </div>
      ${d.sections.map(renderSection).join('')}
      <button id="btnAddSection" class="add-section" aria-label="문단 추가">+ 문단 추가</button>
      <div class="card">
        <div class="card-label">태그 <span class="count">쉼표로 구분 · ${d.tags.length}개</span></div>
        <input type="text" id="tagsInput" value="${esc(d.tags.join(', '))}" aria-label="태그">
        <div class="tag-preview" id="tagPreview">${d.tags.map((t) => `<span>#${esc(t)}</span>`).join('')}</div>
      </div>`;
    $$('textarea.body', area).forEach(autoGrow);
    if (view === 'preview') renderPreview();
  }

  function renderSection(s, i) {
    const n = needCount(s.body);
    const slot = s.photoSlot;
    const p = slot && photoById(slot.photoId);
    const label = s.heading || `문단 ${i + 1}`;
    return `
      <div class="card section ${s.edited && !s.imported ? 'edited' : ''}" data-section="${i}">
        <div class="section-head">
          <input type="text" class="heading" data-heading="${i}" value="${esc(s.heading)}" placeholder="소제목 (없으면 비워 두기)" aria-label="소제목 ${i + 1}">
          ${n ? `<span class="tag-need">확인 필요 ${n}</span>` : ''}
        </div>
        <textarea class="body" data-body="${i}" rows="3" placeholder="본문" aria-label="본문 ${i + 1} (${esc(label)})">${esc(s.body)}</textarea>
        <div class="section-tools">
          ${!slot ? `<button class="link" data-add-slot="${i}" aria-label="문단 ${i + 1} 아래에 사진 위치 추가">+ 사진 위치</button>` : ''}
          <button class="link" data-del-section="${i}" aria-label="문단 ${i + 1} 삭제">문단 삭제</button>
        </div>
        ${slot ? `
        <div class="slot">
          <div class="thumb">${p ? `<img src="${esc(p.url)}" alt="">` : '사진 미지정'}</div>
          <div class="slot-fields">
            <div class="slot-row">
              <label for="slotPhoto${i}">사진</label>
              <select id="slotPhoto${i}" data-slot-photo="${i}" aria-label="문단 ${i + 1} 사진 선택">
                <option value="">${state.input.photos.length ? '— 사진 선택 —' : '오른쪽에서 사진을 첨부하세요'}</option>
                ${state.input.photos.map((ph, k) => `<option value="${esc(ph.id)}" ${ph.id === slot.photoId ? 'selected' : ''}>사진 ${k + 1} · ${esc(ph.name)}</option>`).join('')}
              </select>
              <button class="link" data-remove-slot="${i}" aria-label="문단 ${i + 1} 사진 위치 삭제">위치 삭제</button>
            </div>
            <div class="slot-row"><label for="slotCap${i}">캡션</label><input id="slotCap${i}" type="text" data-slot-caption="${i}" value="${esc(slot.caption)}" aria-label="문단 ${i + 1} 사진 캡션"></div>
          </div>
        </div>` : ''}
      </div>`;
  }

  function autoGrow(el) { el.style.height = 'auto'; el.style.height = Math.max(80, el.scrollHeight + 2) + 'px'; }

  function bindEditor() {
    const area = $('#draftArea');
    area.addEventListener('input', (e) => {
      const t = e.target; const d = state.draft; if (!d) return;
      if (t.id === 'finalTitle') { d.title = t.value; d.titleLocked = true; }
      else if (t.dataset.body != null) {
        const s = d.sections[+t.dataset.body];
        s.body = t.value; s.edited = true; autoGrow(t);
        const head = t.closest('.section').querySelector('.section-head');
        const n = needCount(t.value);
        let tag = head.querySelector('.tag-need');
        if (n && !tag) { tag = document.createElement('span'); tag.className = 'tag-need'; head.appendChild(tag); }
        if (tag) { if (n) tag.textContent = `확인 필요 ${n}`; else tag.remove(); }
      } else if (t.dataset.heading != null) { const s = d.sections[+t.dataset.heading]; s.heading = t.value; s.edited = true; }
      else if (t.dataset.slotCaption != null) { d.sections[+t.dataset.slotCaption].photoSlot.caption = t.value; }
      else if (t.id === 'tagsInput') {
        d.tags = t.value.split(/[,\n]/).map((x) => x.trim().replace(/^#/, '')).filter(Boolean);
        d.tagsEdited = true;
        $('#tagPreview').innerHTML = d.tags.map((x) => `<span>#${esc(x)}</span>`).join('');
      } else return;
      markDirty();
    });

    area.addEventListener('change', (e) => {
      const t = e.target; const d = state.draft; if (!d) return;
      if (t.dataset.slotPhoto != null) { const sl = d.sections[+t.dataset.slotPhoto].photoSlot; sl.photoId = t.value; sl.fixed = true; renderDraft(); markDirty(); }
    });

    area.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="import"]')) return openImport();
      if (e.target.closest('#btnBlankDraft')) {
        state.draft = emptyDraft(); state.draft.sections.push(newSection());
        renderDraft(); markDirty(); $('#finalTitle').focus(); return;
      }
      const d = state.draft; if (!d) return;
      if (e.target.closest('#btnAddSection')) {
        d.sections.push(newSection()); renderDraft(); markDirty();
        $(`[data-body="${d.sections.length - 1}"]`)?.focus(); return;
      }
      const el = e.target.closest('[data-title-cand],[data-add-slot],[data-remove-slot],[data-del-section]');
      if (!el) return;
      if (el.dataset.titleCand != null) { d.title = d.titleCandidates[+el.dataset.titleCand]; d.titleLocked = true; }
      else if (el.dataset.addSlot != null) { const s = d.sections[+el.dataset.addSlot]; s.photoSlot = { photoId: '', caption: s.heading }; autoAssignPhotos(d); }
      else if (el.dataset.removeSlot != null) { d.sections[+el.dataset.removeSlot].photoSlot = null; }
      else if (el.dataset.delSection != null) {
        const i = +el.dataset.delSection; const s = d.sections[i];
        if ((s.body.trim() || s.heading.trim()) && !confirm(`‘${s.heading || `문단 ${i + 1}`}’ 문단을 삭제할까요?`)) return;
        d.sections.splice(i, 1);
      }
      renderDraft(); markDirty();
    });
  }

  // ───────── 미리보기 (글자 크기 반영)
  function renderPreview() {
    const d = state.draft; const el = $('#previewArea');
    if (!d) { el.innerHTML = '<div class="empty">미리 볼 초안이 없습니다.</div>'; return; }
    const parts = [`<h1 class="pv-title">${esc(d.title) || '<span class="hint">(제목 없음)</span>'}</h1>`];
    d.sections.forEach((s) => {
      if (s.heading.trim()) parts.push(`<h2 class="pv-heading">${esc(s.heading)}</h2>`);
      s.body.split(/\n{2,}/).filter((p) => p.trim()).forEach((p) => parts.push(`<p class="pv-p">${p.split('\n').map(esc).join('<br>')}</p>`));
      if (s.photoSlot) {
        const ph = photoById(s.photoSlot.photoId);
        parts.push(`<div class="pv-photo">${ph ? `<img src="${esc(ph.url)}" alt="${esc(s.photoSlot.caption)}">` : '<span class="ph">사진 넣을 위치</span>'}${s.photoSlot.caption ? `<div class="pv-caption">${esc(s.photoSlot.caption)}</div>` : ''}</div>`);
      }
    });
    if (d.tags.length) parts.push(`<div class="pv-tags">${d.tags.map((t) => '#' + esc(t)).join(' ')}</div>`);
    el.innerHTML = parts.join('');
  }

  function setView(v) {
    view = v;
    $('#draftArea').hidden = v === 'preview';
    $('#previewArea').hidden = v !== 'preview';
    const b = $('#btnPreview');
    b.textContent = v === 'preview' ? '편집으로' : '미리보기';
    b.setAttribute('aria-pressed', String(v === 'preview'));
    b.setAttribute('aria-label', v === 'preview' ? '편집으로 돌아가기' : '미리보기');
    if (v === 'preview') renderPreview();
  }

  // ───────── 발행 전 확인 (가져온 항목 + 직접 추가 + 자동 점검)
  const normText = (s) => String(s || '').replace(/[\s,·]/g, '');
  const DATE_FULL = /(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/g;
  const DATE_MD = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/g;
  const DATE_YM = /(\d{4})\s*(?:년\s*(\d{1,2})\s*월|[.\-/]\s*(\d{1,2})(?!\s*[.\-/]?\s*\d))/g;
  const DATE_Y = /(\d{4})\s*년/g;
  const NUM_UNIT = /\d[\d,]*(?:\.\d+)?\s*(?:억|천|만\s*원|만|원|%|퍼센트|세대|가구|개\s*동|층|분|㎡|m2|평|개월|km)/g;

  function sourceText() {
    const i = state.input; const r = state.references;
    return [...INPUT_FIELDS.map((f) => i[f]),
      ...r.blogs.filter((b) => b.source !== 'unverified').map((b) => `${b.title}\n${b.text}`),
      ...r.materials.map((m) => `${m.fileName} ${m.memo}`)].join('\n');
  }

  function dateKeys(text) {
    const keys = new Set();
    for (const m of text.matchAll(DATE_FULL)) { keys.add(`${+m[2]}-${+m[3]}`); keys.add(`${m[1]}-${+m[2]}`); keys.add(m[1]); }
    for (const m of text.matchAll(DATE_MD)) keys.add(`${+m[1]}-${+m[2]}`);
    for (const m of text.matchAll(DATE_YM)) { keys.add(`${m[1]}-${+(m[2] || m[3])}`); keys.add(m[1]); }
    for (const m of text.matchAll(DATE_Y)) keys.add(m[1]);
    return keys;
  }

  function computeChecks() {
    const d = state.draft; if (!d) return [];
    const items = [];
    if (!d.title.trim()) items.push({ kind: '필수', msg: '제목이 비어 있습니다.', type: 'auto' });
    if (!d.sections.some((s) => s.body.trim())) items.push({ kind: '필수', msg: '본문이 비어 있습니다.', type: 'auto' });

    d.checks.forEach((c, idx) => items.push({ kind: c.source === 'manual' ? '직접 추가' : 'AI 답변의 확인할 항목', msg: c.message, type: 'manual', idx, done: c.done }));

    d.sections.forEach((s, i) => (s.body.match(NEED_RE) || []).forEach((m) => items.push({ kind: '본문 표시', msg: `${m} — ${s.heading || `문단 ${i + 1}`}`, type: 'marker' })));
    (d.title.match(NEED_RE) || []).forEach((m) => items.push({ kind: '제목 표시', msg: m, type: 'marker' }));

    // 자료에서 확인되지 않은 수치 (가격·일정·세대수·교통 시간 등)
    const src = sourceText(); const srcNorm = normText(src); const srcDates = dateKeys(src);
    const unverified = new Map();
    const scan = (label, text) => {
      let rest = String(text || '').replace(NEED_RE, ' ');
      rest = rest.replace(DATE_FULL, (m, y, mo, da) => { if (!srcDates.has(`${+mo}-${+da}`)) unverified.set(m.trim(), label); return ' '; });
      rest = rest.replace(DATE_MD, (m, mo, da) => { if (!srcDates.has(`${+mo}-${+da}`)) unverified.set(m.trim(), label); return ' '; });
      rest = rest.replace(DATE_YM, (m, y, mo1, mo2) => { if (!srcDates.has(`${y}-${+(mo1 || mo2)}`)) unverified.set(m.trim(), label); return ' '; });
      rest = rest.replace(DATE_Y, (m, y) => { if (!srcDates.has(y)) unverified.set(m.trim(), label); return ' '; });
      for (const m of rest.matchAll(NUM_UNIT)) { if (!srcNorm.includes(normText(m[0]))) unverified.set(m[0].trim(), label); }
    };
    scan('제목', d.title);
    d.sections.forEach((s, i) => scan(s.heading || `문단 ${i + 1}`, s.body));
    const unv = [...unverified.entries()];
    unv.slice(0, 12).forEach(([tok, where]) => {
      const key = 'num:' + normText(tok);
      items.push({ kind: '자동 점검 · 입력된 자료에 없는 수치', msg: `${tok} (${where})`, type: 'auto-ack', key, done: !!d.autoOk[key] });
    });
    if (unv.length > 12) items.push({ kind: '자동 점검', msg: `확인되지 않은 수치 ${unv.length - 12}개 더 있음`, type: 'auto' });

    // 자료끼리 세대수가 다른 경우
    const households = [...new Set([...src.split('\n').filter((l) => !/(㎡|m2|타입|type|평형|\d\s*평)/i.test(l)).join('\n')
      .matchAll(/([\d,]{2,})\s*세대/g)].map((m) => m[1].replace(/,/g, '')))];
    if (households.length > 1) {
      const key = 'conf:households:' + households.join('/');
      items.push({ kind: '자료 충돌', msg: `세대수가 자료마다 다릅니다: ${households.map((n) => Number(n).toLocaleString('ko-KR')).join(' / ')}세대`, type: 'auto-ack', key, done: !!d.autoOk[key] });
    }

    // 참고 글 문장을 그대로 쓴 경우 (25자 이상 같은 문장)
    const refs = state.references.blogs.filter((b) => b.text && b.source !== 'unverified').map((b) => ({ b, norm: normText(b.text) }));
    if (refs.length) {
      let found = 0;
      d.sections.forEach((s) => s.body.split(/(?<=[.!?。])\s+|\n+/).forEach((sent) => {
        const n = normText(sent);
        if (n.length < 25 || found >= 5) return;
        const hit = refs.find((r) => r.norm.includes(n));
        if (hit) { found++; items.push({ kind: '참고 글과 같은 문장 · 고쳐 쓰기', msg: `“${sent.trim().slice(0, 50)}${sent.trim().length > 50 ? '…' : ''}” — ${hit.b.title || hit.b.url}`, type: 'copy' }); }
      }));
    }

    state.references.blogs.filter((b) => b.source === 'unverified').forEach((b) => items.push({ kind: '참고 블로그', msg: `본문 미확인: ${b.url}`, type: 'info' }));
    return items;
  }

  function renderChecks() {
    const items = computeChecks();
    const open = items.filter((x) => x.type !== 'info' && !x.done).length;
    $('#checksCount').textContent = state.draft ? `남은 항목 ${open}개` : '';
    $('#publishChecks').innerHTML = !state.draft
      ? '<li class="empty-check">초안을 가져오면 확인할 항목이 여기에 표시됩니다.</li>'
      : items.length ? items.map((x, n) => {
        const box = x.type === 'manual' ? `<input type="checkbox" data-check-idx="${x.idx}" ${x.done ? 'checked' : ''} aria-label="확인함: ${esc(x.msg)}">`
          : x.type === 'auto-ack' ? `<input type="checkbox" data-check-key="${esc(x.key)}" ${x.done ? 'checked' : ''} aria-label="확인함: ${esc(x.msg)}">`
          : '<span class="dot" aria-hidden="true"></span>';
        const del = x.type === 'manual' ? `<button class="link" data-check-del="${x.idx}" aria-label="확인 항목 삭제: ${esc(x.msg)}">삭제</button>` : '<span></span>';
        return `<li class="${x.done ? 'ok' : ''} ${x.type === 'info' ? 'info' : ''}" data-check-row="${n}">${box}<div><span class="kind">${esc(x.kind)}</span><span class="msg">${esc(x.msg)}</span></div>${del}</li>`;
      }).join('') : '<li class="empty-check">남은 확인 항목이 없습니다.</li>';
    return open;
  }

  function bindChecks() {
    $('#publishChecks').addEventListener('change', (e) => {
      const d = state.draft; if (!d) return;
      const t = e.target;
      if (t.dataset.checkIdx != null) d.checks[+t.dataset.checkIdx].done = t.checked;
      else if (t.dataset.checkKey != null) { if (t.checked) d.autoOk[t.dataset.checkKey] = true; else delete d.autoOk[t.dataset.checkKey]; }
      else return;
      markDirty(); renderChecks();
    });
    $('#publishChecks').addEventListener('click', (e) => {
      const b = e.target.closest('[data-check-del]'); if (!b || !state.draft) return;
      state.draft.checks.splice(+b.dataset.checkDel, 1); markDirty(); renderChecks();
    });
    const add = () => {
      const v = $('#newCheck').value.trim(); if (!v) return;
      if (!state.draft) { state.draft = emptyDraft(); renderDraft(); }
      state.draft.checks.push({ message: v, done: false, source: 'manual' });
      $('#newCheck').value = ''; markDirty(); renderChecks();
    };
    $('#btnAddCheck').addEventListener('click', add);
    $('#newCheck').addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  }

  // ───────── 참고 자료 (참고 블로그 · 현장 교육자료)
  function renderRefs() {
    const blogs = state.references.blogs;
    const badge = { fetched: ['fetched', 'URL에서 가져옴'], pasted: ['pasted', '직접 붙여넣음'], unverified: ['unverified', '본문 미확인'] };
    $('#refBlogList').innerHTML = blogs.map((b) => {
      const [cls, label] = badge[b.source] || badge.unverified;
      return `
      <div class="ref-item" data-ref="${esc(b.id)}">
        <div class="ref-top">
          <span class="badge ${cls}">${label}</span>
          <input class="ref-title" type="text" value="${esc(b.title)}" data-ref-title="${esc(b.id)}" placeholder="글 제목" aria-label="참고 글 제목">
          <button class="link" data-ref-del="${esc(b.id)}" aria-label="참고 글 삭제: ${esc(b.title || b.url)}">삭제</button>
        </div>
        ${b.url ? `<a href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">${esc(b.url)}</a>` : '<span class="hint">출처 URL 없음</span>'}
        ${b.source === 'unverified' ? '<div class="hint">본문을 확인하지 못했습니다. 본문을 붙여넣으면 확인된 자료로 바뀝니다.</div>' : ''}
        <details ${b.source === 'unverified' ? 'open' : ''}><summary>본문 ${b.text ? `${b.text.length.toLocaleString('ko-KR')}자` : '없음'} · 보기/편집</summary>
          <textarea rows="7" data-ref-text="${esc(b.id)}" aria-label="참고 글 본문: ${esc(b.title || b.url)}" placeholder="본문을 붙여넣으세요">${esc(b.text)}</textarea>
        </details>
      </div>`;
    }).join('');
    $('#matList').innerHTML = state.references.materials.map((m) => `
      <li data-mat="${esc(m.id)}">
        <div class="mat-top"><span class="badge material">교육자료</span><b>${esc(m.fileName)}</b><button class="link" data-mat-del="${esc(m.id)}" aria-label="교육자료 삭제: ${esc(m.fileName)}">삭제</button></div>
        <input type="text" value="${esc(m.memo)}" data-mat-memo="${esc(m.id)}" placeholder="출처 메모" aria-label="교육자료 출처 메모: ${esc(m.fileName)}">
      </li>`).join('');
  }

  function setRefStatus(msg, kind = '') { const el = $('#refStatus'); el.textContent = msg; el.className = 'ref-status ' + kind; }

  function togglePaste(open, prefillUrl) {
    $('#refPasteForm').hidden = !open;
    $('#btnRefPasteToggle').setAttribute('aria-expanded', String(open));
    if (open && prefillUrl != null) $('#refPasteUrl').value = prefillUrl;
  }

  async function onRefFetch() {
    const url = $('#refUrl').value.trim();
    if (!url) return setRefStatus('URL을 입력하세요.', 'err');
    const btn = $('#btnRefFetch'); btn.disabled = true; setRefStatus('가져오는 중…');
    try {
      const { reference } = await api('POST', '/api/reference/fetch', { url });
      state.references.blogs.push({ id: uid(), url: reference.url, finalUrl: reference.finalUrl, title: reference.title, text: reference.text, source: 'fetched', fetchedAt: reference.fetchedAt, chars: reference.chars });
      $('#refUrl').value = '';
      setRefStatus(`가져왔습니다: ${reference.title || reference.url} (${reference.chars.toLocaleString('ko-KR')}자). 내용을 확인하세요.`, 'ok');
      togglePaste(false);
      renderRefs(); markDirty();
    } catch (err) {
      setRefStatus(`가져오지 못했습니다: ${err.message} 본문을 직접 붙여넣어 주세요.`, 'err');
      togglePaste(true, url);
      $('#refPasteText').focus();
    } finally { btn.disabled = false; }
  }

  function onRefPasteAdd() {
    const url = $('#refPasteUrl').value.trim();
    const title = $('#refPasteTitle').value.trim();
    const text = $('#refPasteText').value.trim();
    if (!url && !text) return setRefStatus('출처 URL이나 본문을 넣어주세요.', 'err');
    // 본문 없이 URL만 있으면 ‘본문 미확인’으로만 기록한다
    state.references.blogs.push({ id: uid(), url, title, text, source: text ? 'pasted' : 'unverified', fetchedAt: null, chars: text.length });
    ['#refPasteUrl', '#refPasteTitle', '#refPasteText'].forEach((s) => ($(s).value = ''));
    togglePaste(false);
    setRefStatus(text ? '붙여넣은 참고 글을 추가했습니다.' : 'URL만 기록했습니다 (본문 미확인).', text ? 'ok' : 'err');
    renderRefs(); markDirty();
  }

  function bindRefs() {
    $('#btnRefFetch').addEventListener('click', onRefFetch);
    $('#refUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') onRefFetch(); });
    $('#btnRefPasteToggle').addEventListener('click', () => togglePaste($('#refPasteForm').hidden, $('#refUrl').value.trim() || undefined));
    $('#btnRefPasteAdd').addEventListener('click', onRefPasteAdd);
    $('#btnMatAdd').addEventListener('click', () => {
      const fileName = $('#matName').value.trim(); const memo = $('#matMemo').value.trim();
      if (!fileName) return toast('교육자료 파일명을 입력하세요.', true);
      state.references.materials.push({ id: uid(), fileName, memo });
      $('#matName').value = ''; $('#matMemo').value = '';
      renderRefs(); markDirty();
    });
    const side = $('.col-side');
    side.addEventListener('input', (e) => {
      const t = e.target; const r = state.references;
      if (t.dataset.refTitle) r.blogs.find((b) => b.id === t.dataset.refTitle).title = t.value;
      else if (t.dataset.refText) {
        const b = r.blogs.find((x) => x.id === t.dataset.refText);
        b.text = t.value;
        if (b.text.trim() && b.source === 'unverified') { b.source = 'pasted'; renderRefs(); $(`[data-ref-text="${b.id}"]`)?.focus(); }
        else if (!b.text.trim() && b.source !== 'unverified') { b.source = 'unverified'; renderRefs(); }
      } else if (t.dataset.matMemo) r.materials.find((m) => m.id === t.dataset.matMemo).memo = t.value;
      else return;
      markDirty();
    });
    side.addEventListener('click', (e) => {
      const r = state.references;
      const bd = e.target.closest('[data-ref-del]'); const md = e.target.closest('[data-mat-del]');
      if (bd) r.blogs = r.blogs.filter((b) => b.id !== bd.dataset.refDel);
      else if (md) r.materials = r.materials.filter((m) => m.id !== md.dataset.matDel);
      else return;
      renderRefs(); markDirty();
    });
  }

  // ───────── 복사 (네이버 블로그 붙여넣기용, 글자 크기 반영)
  // 로컬 사진은 클립보드로 함께 옮길 수 없으므로 [사진 N] 자리 표시로 넣는다.
  function buildBody() {
    const d = state.draft; const f = state.fontSizes;
    const html = []; const text = [];
    d.sections.forEach((s) => {
      if (s.heading.trim()) {
        html.push(`<p><span style="font-size:${f.heading}px;"><b>${esc(s.heading)}</b></span></p>`);
        text.push(`■ ${s.heading}`);
      }
      s.body.split(/\n{2,}/).forEach((para) => {
        if (!para.trim()) return;
        html.push(`<p><span style="font-size:${f.body}px;">${para.split('\n').map(esc).join('<br>')}</span></p>`);
        text.push(para);
      });
      if (s.photoSlot) {
        const n = photoIndex(s.photoSlot.photoId); const ph = photoById(s.photoSlot.photoId);
        const label = n > 0 ? `[사진 ${n}${ph?.name ? ` · ${ph.name}` : ''}]` : '[사진 넣을 위치]';
        html.push(`<p style="text-align:center;"><span style="font-size:${f.body}px;color:#8a8a8a;">${esc(label)}</span></p>`);
        if (s.photoSlot.caption) html.push(`<p style="text-align:center;"><span style="font-size:13px;color:#666666;">${esc(s.photoSlot.caption)}</span></p>`);
        text.push(label + (s.photoSlot.caption ? `\n${s.photoSlot.caption}` : ''));
      }
      html.push('<p><br></p>');
      text.push('');
    });
    return { html: html.join(''), text: text.join('\n\n').replace(/\n{3,}/g, '\n\n').trim() };
  }

  async function writeClipboard(html, text) {
    try {
      if (window.ClipboardItem && navigator.clipboard?.write) {
        const items = { 'text/plain': new Blob([text], { type: 'text/plain' }) };
        if (html) items['text/html'] = new Blob([html], { type: 'text/html' });
        await navigator.clipboard.write([new ClipboardItem(items)]);
        return true;
      }
    } catch { /* 아래 대체 방식 */ }
    const box = document.createElement('div');
    box.contentEditable = 'true';
    box.style.cssText = 'position:fixed;left:-9999px;top:0;';
    if (html) box.innerHTML = html; else box.textContent = text;
    document.body.appendChild(box);
    const range = document.createRange(); range.selectNodeContents(box);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    const ok = document.execCommand('copy');
    sel.removeAllRanges(); box.remove();
    return ok;
  }

  async function onCopy(kind) {
    const d = state.draft; if (!d) return;
    const f = state.fontSizes;
    let html = ''; let text = '';
    if (kind === 'title') text = d.title;
    else {
      ({ html, text } = buildBody());
      if (kind === 'all') {
        const tagLine = d.tags.map((t) => '#' + t).join(' ');
        html = `<p><span style="font-size:${f.title}px;"><b>${esc(d.title)}</b></span></p><p><br></p>${html}${tagLine ? `<p><span style="font-size:${f.body}px;">${esc(tagLine)}</span></p>` : ''}`;
        text = `${d.title}\n\n${text}${tagLine ? `\n\n${tagLine}` : ''}`;
      }
    }
    const ok = await writeClipboard(html, text);
    const label = { title: '제목을', body: '본문을', all: '전체 글을' }[kind];
    if (!ok) return toast('복사하지 못했습니다. 브라우저 권한을 확인해 주세요.', true);
    const open = renderChecks();
    if (open) toast(`${label} 복사했습니다. 단, ‘발행 전 확인’ 항목 ${open}개가 남아 있습니다.`, true);
    else toast(`${label} 복사했습니다. 네이버 블로그 편집기에 붙여넣으세요.`);
  }

  // ───────── AI 요청문 복사 (채팅 Claude·GPT용)
  function buildPrompt() {
    const i = state.input; const r = state.references;
    const v = (x) => String(x || '').trim();
    const rows = [['현장명', i.siteName], ['위치', i.location], ['평형', i.sizes], ['분양가·혜택', i.priceBenefits], ['입지', i.locationAdvantages], ['문의 방법', i.contact]]
      .filter(([, val]) => v(val)).map(([k, val]) => `${k}: ${v(val).includes('\n') ? '\n' + v(val) : v(val)}`);
    const photos = i.photos.length ? `첨부 사진 ${i.photos.length}장: ${i.photos.map((p, n) => `${n + 1}) ${p.name}`).join(', ')}` : '첨부 사진 없음';
    const blogs = r.blogs.map((b, n) => {
      const head = `(${n + 1}) ${b.title || '(제목 없음)'} — ${b.url || '출처 URL 없음'} [${b.source === 'fetched' ? 'URL에서 가져온 본문' : b.source === 'pasted' ? '직접 붙여넣은 본문' : '본문 미확인'}]`;
      if (!b.text) return head;
      const body = b.text.length > 4000 ? b.text.slice(0, 4000) + '\n(이하 생략)' : b.text;
      return `${head}\n${body}`;
    });
    const mats = r.materials.map((m) => `- ${m.fileName}${m.memo ? ` — ${m.memo}` : ''}`);
    return [
      '네이버 블로그에 올릴 아파트 분양 현장 소개 글을 써주세요.',
      '',
      '[근거와 출처]',
      '- 사실(가격, 일정, 세대수, 교통 시간, 혜택)은 현장 교육자료와 [현장 정보]를 우선 근거로 씁니다.',
      '- 참고 블로그는 구성·관점 참고용입니다. 참고 글의 문장을 그대로 옮기지 말고 새로 씁니다.',
      '- 자료에 없거나 자료끼리 다른 내용은 지어내지 말고 본문에 [확인 필요: 무엇] 으로 표시하고 ‘확인할 항목’에 적습니다.',
      '- 링크·파일은 실제로 읽은 것만 근거로 씁니다. 읽지 못한 것은 ‘확인할 항목’에 적습니다.',
      '',
      '[작성 규칙]',
      `- 읽기 쉬운 한국어 안내문 문체로 씁니다.${v(i.styleExample) ? ' [문체 예시]의 말투와 구성을 참고합니다.' : ''}`,
      '- 소제목으로 나눠 씁니다. 소제목 줄은 ## 로 시작합니다.',
      `- 사진을 넣을 위치에는 [사진 번호: 캡션] 한 줄을 넣습니다. 번호를 모르면 [사진: 캡션]. (${photos})`,
      '',
      '[답변 형식] 아래 네 부분을 이 순서로, 구분 줄(=== … ===)을 그대로 넣어 답해주세요.',
      '=== 제목 ===', '최종 제목 1줄 + 다른 후보 2줄 (한 줄에 하나)',
      '=== 본문 ===', '도입 문단, ## 소제목, 본문, [사진 1: 캡션] …',
      '=== 태그 ===', '태그 10~15개, 쉼표로 구분, # 없이',
      '=== 확인할 항목 ===', '확인이 필요한 내용, 한 줄에 하나',
      '',
      mats.length ? `[현장 교육자료] (원본 파일은 이 채팅에 직접 첨부)\n${mats.join('\n')}\n` : null,
      rows.length ? `[현장 정보]\n${rows.join('\n')}\n` : null,
      v(i.memo) ? `[기존 안내문·메모]\n${v(i.memo)}\n` : null,
      blogs.length ? `[참고 블로그] (문장 재사용 금지)\n${blogs.join('\n\n')}\n` : null,
      v(i.links) ? `[기타 참고 링크]\n${v(i.links)}\n` : null,
      v(i.styleExample) ? `[문체 예시]\n${v(i.styleExample)}\n` : null,
    ].filter((x) => x !== null).join('\n').trim();
  }

  async function onCopyPrompt() {
    const ok = await writeClipboard('', buildPrompt());
    toast(ok ? 'AI 요청문을 복사했습니다. 교육자료 파일과 함께 Claude·GPT 채팅에 붙여넣으세요.' : '복사하지 못했습니다. 브라우저 권한을 확인해 주세요.', !ok);
  }

  // ───────── 초안 가져오기 (AI 답변 한 번에 붙여넣기 → 미리보기 → 적용)
  const PART_KEYS = [['title', /^제목/], ['body', /^(본문|소제목)/], ['tags', /^태그/], ['checks', /^확인/]];
  const cleanLine = (s) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^\s*(?:\d+[.)]|[-*•·])\s+/, '').trim();
  let importParsed = null;
  let importPending = false;

  function splitParts(text) {
    const parts = {}; let cur = null; let found = false;
    text.replace(/\r/g, '').split('\n').forEach((line) => {
      const m = line.match(/^\s*=+\s*(.+?)\s*=+\s*$/);
      if (m) {
        const name = m[1].replace(/\s/g, '');
        const hit = PART_KEYS.find(([, re]) => re.test(name));
        cur = hit ? hit[0] : null; found = true;
        if (cur) parts[cur] = parts[cur] || [];
        return;
      }
      if (cur) parts[cur].push(line);
    });
    if (!found) {
      // 구분 줄이 없으면: 맨 앞 ‘# 제목’ 줄은 제목, ‘태그:’ 줄은 태그, 나머지는 본문
      const lines = text.replace(/\r/g, '').split('\n');
      const body = [];
      lines.forEach((l, idx) => {
        const t = /^\s*#\s+(.+)$/.exec(l);
        const tg = /^\s*태그\s*[:：]\s*(.+)$/.exec(l);
        if (t && !parts.title && body.join('').trim() === '' && idx < 5) parts.title = [t[1]];
        else if (tg) parts.tags = [tg[1]];
        else body.push(l);
      });
      parts.body = body;
    }
    return Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.join('\n').trim()]));
  }

  function parseTitles(text) { return [...new Set(text.split('\n').map(cleanLine).map((s) => s.replace(/^["“](.*)["”]$/, '$1')).filter(Boolean))]; }
  function parseTags(text) { return [...new Set(text.split(/[\s,，#]+/).map((t) => t.trim()).filter(Boolean))].slice(0, 30); }

  // 본문: ## / ### / ■ / 【】 줄은 소제목, [사진 N: 캡션] 줄은 그 위치의 사진 자리
  function parseBody(text) {
    const sections = []; let cur = null;
    const push = () => {
      if (!cur) return;
      cur.body = cur.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
      delete cur.lines;
      if (cur.body || cur.heading || cur.photoSlot) sections.push(cur);
    };
    const start = (heading) => { push(); cur = { key: 'imp_' + uid(), heading, body: '', edited: false, imported: true, photoSlot: null, lines: [] }; };
    text.split('\n').forEach((raw) => {
      const line = raw.replace(/\*\*(.+?)\*\*/g, '$1');
      const h = line.match(/^\s*(?:#{1,4}\s+|■\s*|▶\s*)(.+?)\s*$/) || line.match(/^\s*【(.+?)】\s*$/);
      if (h) { start(h[1].trim()); return; }
      const p = line.match(/^\s*[[(（]\s*사진\s*(\d*)\s*[:：-]?\s*(.*?)\s*[\])）]\s*$/);
      if (p) {
        if (!cur) start('');
        const num = p[1] ? Number(p[1]) : 0;
        cur.photoSlot = { photoId: num && state.input.photos[num - 1] ? state.input.photos[num - 1].id : '', caption: p[2] || cur.heading || '', wantNum: num || null, fixed: !!num };
        start(''); // 사진 뒤에 이어지는 글은 새 묶음으로
        return;
      }
      if (!cur) start('');
      cur.lines.push(line);
    });
    push();
    return sections;
  }

  function parseAnswer(text) {
    const parts = splitParts(text);
    const out = { titles: parts.title ? parseTitles(parts.title) : [], sections: parts.body ? parseBody(parts.body) : [], tags: parts.tags ? parseTags(parts.tags) : [], checks: parts.checks ? parts.checks.split('\n').map(cleanLine).filter(Boolean) : [], warnings: [] };
    if (!out.titles.length) out.warnings.push('제목을 찾지 못했습니다. 기존 제목을 그대로 둡니다.');
    if (!out.sections.length) out.warnings.push('본문을 찾지 못했습니다. 기존 본문을 그대로 둡니다.');
    if (!out.tags.length) out.warnings.push('태그를 찾지 못했습니다. 기존 태그를 그대로 둡니다.');
    out.sections.forEach((s) => { if (s.photoSlot?.wantNum && !s.photoSlot.photoId) out.warnings.push(`사진 ${s.photoSlot.wantNum}번이 첨부되어 있지 않습니다. 사진 위치만 만듭니다.`); });
    return out;
  }

  function renderImportPreview(p) {
    const el = $('#importPreview');
    const photoLabel = (s) => (s.photoSlot.photoId ? `사진 ${photoIndex(s.photoSlot.photoId)}` : s.photoSlot.wantNum ? `사진 ${s.photoSlot.wantNum} (없음)` : '사진 자동 배치');
    el.innerHTML = `
      ${p.warnings.length ? `<h5>알림</h5><ul>${p.warnings.map((w) => `<li class="ip-warn">${esc(w)}</li>`).join('')}</ul>` : ''}
      <h5>제목 ${p.titles.length ? `(첫 줄이 최종 제목, 후보 ${p.titles.length}개)` : ''}</h5>
      ${p.titles.length ? `<ol>${p.titles.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>` : '<div class="hint">없음</div>'}
      <h5>본문 (문단 ${p.sections.length}개, 사진 위치 ${p.sections.filter((s) => s.photoSlot).length}곳)</h5>
      ${p.sections.map((s) => `<div class="ip-sec"><b>${esc(s.heading || '(소제목 없음)')}</b>${esc(s.body.slice(0, 90))}${s.body.length > 90 ? '…' : ''}${s.photoSlot ? `<div class="ip-photo">📷 ${esc(photoLabel(s))}${s.photoSlot.caption ? ` · ${esc(s.photoSlot.caption)}` : ''}</div>` : ''}</div>`).join('') || '<div class="hint">없음</div>'}
      <h5>태그 (${p.tags.length}개)</h5><div>${p.tags.map((t) => '#' + esc(t)).join(' ') || '<span class="hint">없음</span>'}</div>
      <h5>확인할 항목 (${p.checks.length}개)</h5>${p.checks.length ? `<ul>${p.checks.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '<div class="hint">없음</div>'}`;
    el.hidden = false;
  }

  function resetImportState() {
    importParsed = null; importPending = false;
    $('#importPreview').hidden = true;
    $('#importWarn').hidden = true;
    $('#importApply').disabled = true;
    $('#importApply').textContent = '초안에 적용';
    $('#importApply').setAttribute('aria-label', '초안에 적용');
    $('#importApply').classList.remove('danger');
  }

  function openImport() {
    $('#importText').value = '';
    resetImportState();
    $('#importDialog').showModal();
    $('#importText').focus();
  }

  function onImportPreview() {
    const text = $('#importText').value.trim();
    if (!text) return toast('AI 답변을 붙여넣어 주세요.', true);
    importParsed = parseAnswer(text);
    importPending = false;
    renderImportPreview(importParsed);
    $('#importWarn').hidden = true;
    const usable = importParsed.titles.length || importParsed.sections.length || importParsed.tags.length;
    $('#importApply').disabled = !usable;
    $('#importApply').textContent = '초안에 적용';
    $('#importApply').classList.remove('danger');
    if (!usable) toast('제목·본문·태그를 하나도 찾지 못했습니다. 형식을 확인하세요.', true);
  }

  function describeOverwrite(p) {
    const d = state.draft; if (!d) return [];
    const list = [];
    if (p.titles.length && d.title.trim()) list.push(`제목 (지금: “${d.title}”)`);
    if (p.sections.length && d.sections.some((s) => s.body.trim() || s.heading.trim())) {
      const edited = d.sections.filter((s) => s.edited && (s.body.trim() || s.heading.trim())).length;
      list.push(`본문 ${d.sections.length}개 문단${edited ? ` (직접 쓰거나 고친 ${edited}개 포함)` : ''}과 사진 위치·캡션`);
    }
    if (p.tags.length && d.tags.length) list.push(`태그 ${d.tags.length}개`);
    return list;
  }

  function onImportApply() {
    const p = importParsed; if (!p) return;
    const over = describeOverwrite(p);
    if (over.length && !importPending) {
      importPending = true;
      const saved = state.id ? `저장한 초안 ‘${esc(state.name || state.draft.title || '제목 없음')}’의 ` : '지금 초안의 ';
      $('#importWarn').innerHTML = `<b>${saved}내용을 덮어씁니다.</b> 아래 항목이 바뀝니다. 계속하려면 ‘덮어쓰고 적용’을 한 번 더 누르세요.<ul>${over.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>답변에 없는 항목은 기존 내용을 그대로 둡니다. 서버 저장은 ‘저장하기’를 눌러야 반영됩니다.`;
      $('#importWarn').hidden = false;
      $('#importApply').textContent = '덮어쓰고 적용';
      $('#importApply').setAttribute('aria-label', '덮어쓰고 적용');
      $('#importApply').classList.add('danger');
      return;
    }
    const d = state.draft || emptyDraft();
    const done = [];
    if (p.titles.length) { d.titleCandidates = p.titles.slice(0, 5); d.title = p.titles[0]; d.titleLocked = true; done.push('제목'); }
    if (p.sections.length) {
      d.sections = p.sections.map(({ wantNum, ...s }) => ({ ...s, photoSlot: s.photoSlot ? { photoId: s.photoSlot.photoId, caption: s.photoSlot.caption, fixed: s.photoSlot.fixed } : null }));
      d.generator = 'import';
      d.notes = ['채팅 AI 답변에서 가져온 초안입니다.'];
      done.push('본문');
    }
    if (p.tags.length) { d.tags = p.tags; d.tagsEdited = true; done.push('태그'); }
    if (p.checks.length) {
      const have = new Set(d.checks.map((c) => c.message));
      p.checks.forEach((m) => { if (!have.has(m)) d.checks.push({ message: m, done: false, source: 'import' }); });
      done.push('확인할 항목');
    }
    state.draft = d;
    autoAssignPhotos(d);
    $('#importDialog').close();
    setView('edit');
    renderDraft(); markDirty(); renderChecks();
    toast(`${done.join('·')}을(를) 적용했습니다. ‘저장하기’를 눌러 저장하세요.`);
  }

  function bindImport() {
    $('#btnPrompt').addEventListener('click', onCopyPrompt);
    $('#btnImportOpen').addEventListener('click', openImport);
    $('#importPreviewBtn').addEventListener('click', onImportPreview);
    $('#importApply').addEventListener('click', onImportApply);
    $('#importCancel').addEventListener('click', () => $('#importDialog').close());
    $('#importText').addEventListener('input', () => { if (importParsed) resetImportState(); });
  }

  // ───────── 저장한 초안 목록 · 저장 · 열기
  function renderDraftList() {
    const items = [];
    if (!state.id && (state.draft || INPUT_FIELDS.some((f) => String(state.input[f] || '').trim()))) {
      items.push(`<li><button class="active unsaved" aria-label="저장 안 된 초안 (지금 편집 중)" aria-current="true"><span class="dname">${esc(state.name || state.draft?.title || '새 초안')}</span><span class="dtime">저장 안 됨</span></button></li>`);
    }
    draftListCache.forEach((d) => {
      const active = d.id === state.id;
      items.push(`<li><button data-open-draft="${esc(d.id)}" class="${active ? 'active' : ''}" ${active ? 'aria-current="true"' : ''} aria-label="초안 열기: ${esc(d.name)}">
        <span class="dname">${esc(d.name)}</span><span class="dtime">${new Date(d.updatedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></button></li>`);
    });
    $('#draftList').innerHTML = items.join('') || '<li class="empty-list">저장한 초안이 없습니다.</li>';
  }

  async function refreshDraftList() {
    try { draftListCache = (await api('GET', '/api/drafts')).drafts; } catch (err) { toast('초안 목록을 불러오지 못했습니다: ' + err.message, true); }
    renderDraftList();
  }

  async function onSave() {
    state.name = $('#draftName').value.trim();
    const payload = { name: state.name || state.draft?.title || state.input.siteName || '제목 없는 초안', input: state.input, draft: state.draft, fontSizes: state.fontSizes, references: state.references };
    try {
      const { draft: rec } = state.id ? await api('PUT', `/api/drafts/${state.id}`, payload) : await api('POST', '/api/drafts', payload);
      state.id = rec.id; state.savedAt = rec.updatedAt; state.dirty = false;
      renderSaveStatus(); persistLocal();
      await refreshDraftList();
      toast(`‘${rec.name}’ 초안을 저장했습니다.`);
    } catch (err) { toast('저장 실패: ' + err.message, true); }
  }

  async function openDraft(id) {
    if (id === state.id && !state.dirty) return;
    if (state.dirty && !confirm('저장하지 않은 변경이 있습니다. 다른 초안을 열면 지금 변경은 사라집니다. 계속할까요?')) return;
    try {
      const { draft: rec } = await api('GET', `/api/drafts/${id}`);
      state = normalizeState({ id: rec.id, name: rec.name, input: rec.input, draft: rec.draft, references: rec.references, fontSizes: rec.fontSizes, dirty: false, savedAt: rec.updatedAt });
      renderAll();
      toast(`‘${rec.name}’ 초안을 열었습니다.`);
    } catch (err) { toast('초안을 열지 못했습니다: ' + err.message, true); }
  }

  function onNew() {
    if (state.dirty && !confirm('저장하지 않은 변경이 있습니다. 새 초안을 시작할까요?')) return;
    state = freshState();
    setView('edit');
    renderAll();
  }

  // ───────── 데모 (예시 생성기, 실제 AI 아님)
  const SAMPLE = {
    siteName: '한빛 리버파크 (예시)',
    location: '경기도 가상시 한빛구 강변동 100',
    sizes: '전용 59㎡ A타입 320세대\n전용 74㎡ B타입 280세대\n전용 84㎡ C타입 520세대',
    priceBenefits: '84㎡ 기준 5억 2천만원대\n계약금 5% (1차 1천만원 정액제)\n중도금 60% 무이자\n발코니 확장 무상 제공',
    locationAdvantages: '가상선 강변역 도보 약 7분 (분양사 안내 기준)\n단지 앞 초등학교 예정 부지\n강변 산책로, 대형마트 인접',
    contact: '대표번호 1600-0000 (예시)\n견본주택: 가상시 한빛구 중앙로 50\n운영 시간 오전 10시 ~ 오후 6시',
    memo: '한빛 리버파크는 지하 2층 ~ 지상 29층, 12개 동, 총 1,120세대 규모.\n특별공급 2026.12.15 / 1순위 2026.12.16 / 당첨자 발표 2026.12.23\n견본주택 오픈 2026.12.05\n※ 지난 홍보물에는 1,200세대 대단지로 표기됨',
    styleExample: '',
    links: '',
  };

  function onSample() {
    const hasInput = INPUT_FIELDS.some((f) => String(state.input[f] || '').trim());
    if (hasInput && !confirm('입력한 현장 정보를 예시 자료로 바꿀까요? (데모)')) return;
    Object.assign(state.input, SAMPLE);
    fillInputs(); markDirty();
    toast('예시 자료를 채웠습니다 (데모).');
  }

  async function onDemoGenerate() {
    if (state.draft && (state.draft.title || state.draft.sections.some((s) => s.body.trim())) && !confirm('지금 초안을 예시 초안(데모)으로 바꿀까요? 실제 AI가 아닌 예시 글입니다.')) return;
    try {
      const i = state.input;
      const { draft: g } = await api('POST', '/api/generate', { input: { ...i, links: String(i.links || '').split(/\r?\n/).filter(Boolean), photos: i.photos.map((p) => ({ id: p.id, name: p.name })) }, variant: 0 });
      state.draft = {
        generator: 'mock', titleCandidates: g.titles, title: g.titles[0] || '', titleLocked: false,
        sections: g.sections.map((s) => ({ key: s.key, heading: s.heading, body: s.body, edited: false, imported: false, photoSlot: s.photoSlot ? { photoId: '', caption: s.photoSlot.caption || '' } : null })),
        tags: g.tags, tagsEdited: false, checks: g.checks.map((c) => ({ message: c.message, done: false, source: 'import' })), autoOk: {}, notes: g.notes || [],
      };
      autoAssignPhotos(state.draft);
      renderDraft(); markDirty(); renderChecks();
      toast('예시 초안을 만들었습니다 (데모, 실제 AI 아님).');
    } catch (err) { toast('예시 초안 실패: ' + err.message, true); }
  }

  // ───────── 시작
  function renderAll() {
    applyFonts(); fillInputs(); renderDraft(); renderChecks(); renderRefs(); renderSaveStatus(); renderDraftList();
  }

  function restoreLocal() {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
      if (saved && saved.input) state = normalizeState(saved);
    } catch { /* 무시 */ }
  }

  function init() {
    restoreLocal();
    bindInputs(); bindEditor(); bindChecks(); bindRefs(); bindImport(); bindFonts();
    renderAll();
    refreshDraftList();

    $('#btnSave').addEventListener('click', onSave);
    $('#btnNew').addEventListener('click', onNew);
    $('#btnPreview').addEventListener('click', () => setView(view === 'preview' ? 'edit' : 'preview'));
    $('#btnSample').addEventListener('click', onSample);
    $('#btnGenerate').addEventListener('click', onDemoGenerate);
    $('#draftList').addEventListener('click', (e) => { const b = e.target.closest('[data-open-draft]'); if (b) openDraft(b.dataset.openDraft); });
    $('#draftName').addEventListener('input', () => { state.name = $('#draftName').value; markDirty(); });
    $$('[data-copy]').forEach((b) => b.addEventListener('click', () => onCopy(b.dataset.copy)));
    document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave(); } });
  }

  init();
})();
