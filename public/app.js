// 블로그 초안 스튜디오 - 프론트엔드 (프레임워크 없음)
// 흐름: 현장·주제 → AI 요청문 복사 → (채팅 AI가 작성) → 초안 가져오기 → 발행 전 확인 → 복사 → 네이버·유튜브·인스타에 직접 발행
// 채널: 네이버 블로그 / 쇼츠·릴스. 저장 기능 없음 (새로고침하면 사라짐).
(() => {
  'use strict';

  const INPUT_FIELDS = ['siteName', 'location', 'sizes', 'priceBenefits', 'locationAdvantages', 'contact', 'siteLink', 'memo', 'styleExample', 'links'];
  // 현장마다 돌아가며 쓰는 주제 (운영 방안 4장)
  const TOPICS = ['사업 개요와 분양 유형', '교통과 출퇴근', '학군과 아이 키우기', '생활 인프라 (마트·병원·공원)', '평면 타입 소개', '단지 배치와 커뮤니티', '계약 조건과 혜택', '모델하우스 방문 안내·FAQ'];
  const CHANNEL_LABEL = { blog: '네이버 블로그', shorts: '쇼츠·릴스' };
  const READ_CHARS_PER_SEC = 5; // 내레이션 길이 추정: 공백 제외 1초에 5자
  const NEED_RE = /\[확인 필요[^\]]*\]/g;
  const DEFAULT_FONTS = { title: 28, heading: 20, body: 16 };
  const FONT_LIMITS = { title: [12, 60], heading: [12, 48], body: [10, 32] };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // ───────── 상태
  const emptyInput = () => ({ siteName: '', location: '', sizes: '', priceBenefits: '', locationAdvantages: '', contact: '', siteLink: '', memo: '', styleExample: '', links: '', photos: [] });
  const emptyRefs = () => ({ blogs: [], materials: [] });
  const freshState = (channel = 'blog') => ({ channel, topic: '', input: emptyInput(), draft: null, shorts: null, references: emptyRefs(), fontSizes: { ...DEFAULT_FONTS }, promptCopied: { blog: false, shorts: false }, copied: { blog: false, shorts: false }, dirty: false });
  let state = freshState();
  let view = 'edit'; // 'edit' | 'preview'

  // draft: { generator, titleCandidates[], title, titleLocked, sections[{key, heading, body, edited, imported, photoSlot:{photoId, caption}|null}],
  //          tags[], tagsEdited, checks[{message, done, source}], autoOk{key:true}, notes[] }
  // shorts: { titleCandidates[], title, scenes[{time, visual, caption, narration}], description, reelsCaption, tags[], checks[], autoOk{} }
  // references: { blogs[{id, url, title, text, source:'fetched'|'pasted'|'unverified', finalUrl, fetchedAt, chars}], materials[{id, fileName, memo}] }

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
    clearTimeout(checksTimer);
    checksTimer = setTimeout(renderChecks, 250);
  }

  // ───────── 채널 · 작업 순서
  const curDoc = () => (state.channel === 'shorts' ? state.shorts : state.draft);
  function hasContent(doc = curDoc()) {
    if (!doc) return false;
    if (doc.scenes) return doc.scenes.some((sc) => (sc.caption + sc.narration).trim());
    return doc.sections.some((s) => s.body.trim());
  }

  function setChannel(ch) {
    if (!CHANNEL_LABEL[ch]) return;
    state.channel = ch;
    $$('[data-channel]').forEach((b) => { const on = b.dataset.channel === ch; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    $$('.blog-only').forEach((el) => (el.hidden = ch !== 'blog'));
    $$('.shorts-only').forEach((el) => (el.hidden = ch !== 'shorts'));
    $('#editorTitle').textContent = ch === 'shorts' ? '쇼츠·릴스 대본' : '블로그 초안';
    if (ch === 'shorts') { $('#previewArea').hidden = true; } else setView(view);
    renderDraft(); renderShorts(); renderChecks();
  }

  function currentTopic() { return (state.topic || '').trim(); }

  function renderTopics() {
    const t = currentTopic();
    $('#topicChips').innerHTML = TOPICS.map((name, i) => `<button type="button" class="chip ${name === t ? 'active' : ''}" data-topic="${i}" aria-pressed="${name === t}" aria-label="주제: ${esc(name)}">${esc(name)}</button>`).join('');
    $('#topicCustom').value = TOPICS.includes(t) ? '' : t;
  }

  function bindTopics() {
    $('#topicChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-topic]'); if (!b) return;
      const name = TOPICS[+b.dataset.topic];
      state.topic = state.topic === name ? '' : name;
      renderTopics(); renderSteps(); markDirty();
    });
    $('#topicCustom').addEventListener('input', (e) => {
      state.topic = e.target.value;
      $$('#topicChips .chip').forEach((c) => { c.classList.remove('active'); c.setAttribute('aria-pressed', 'false'); });
      renderSteps(); markDirty();
    });
  }

  // 단계: 1 현장·주제 → 2 AI 요청문 → 3 초안 가져오기 → 4 발행 전 확인 → 5 복사·발행
  function renderSteps(openCount) {
    const ch = state.channel;
    const open = openCount ?? computeChecks().filter((x) => x.type !== 'info' && !x.done).length;
    const done = [
      !!(state.input.siteName.trim() && currentTopic()),
      state.promptCopied[ch],
      hasContent(),
      hasContent() && open === 0,
    ];
    done.push(done[3] && state.copied[ch]);
    const current = done.findIndex((x) => !x);
    $$('#steps [data-step]').forEach((li, i) => {
      li.classList.toggle('done', done[i]);
      li.classList.toggle('current', i === current);
      if (i === current) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
  }

  // ───────── 글자 크기
  function applyFonts() {
    const f = state.fontSizes;
    const root = document.documentElement.style;
    root.setProperty('--fs-title', f.title + 'px');
    root.setProperty('--fs-heading', f.heading + 'px');
    root.setProperty('--fs-body', f.body + 'px');
    $('#fontTitle').value = f.title; $('#fontHeading').value = f.heading; $('#fontBody').value = f.body;
    $('#fontSummary').textContent = `제목 ${f.title} / 소제목 ${f.heading} / 본문 ${f.body}px`;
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
    $$('[data-field]').forEach((el) => el.addEventListener('input', () => { state.input[el.dataset.field] = el.value; markDirty(); if (el.dataset.field === 'siteName') renderSteps(); }));
    $('#photoInput').addEventListener('change', onPhotos);
    $('#photoList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-photo]');
      if (!btn) return;
      const id = btn.dataset.removePhoto;
      const photo = state.input.photos.find((p) => p.id === id);
      if (photo) URL.revokeObjectURL(photo.url);
      state.input.photos = state.input.photos.filter((p) => p.id !== id);
      if (state.draft) state.draft.sections.forEach((s) => { if (s.photoSlot?.photoId === id) s.photoSlot.photoId = ''; });
      renderPhotos(); renderDraft(); markDirty();
    });
  }

  function fillInputs() {
    INPUT_FIELDS.forEach((f) => { const el = $(`[data-field="${f}"]`); if (el) el.value = state.input[f] || ''; });
    renderPhotos();
  }

  function onPhotos(e) {
    const files = [...e.target.files];
    e.target.value = '';
    for (const file of files) {
      if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
        toast(`${file.name}: PNG, JPG, GIF, WebP 이미지만 첨부할 수 있습니다.`, true);
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        toast(`${file.name}: 15MB 이하 사진만 첨부할 수 있습니다.`, true);
        continue;
      }
      state.input.photos.push({ id: uid(), name: file.name, url: URL.createObjectURL(file) });
    }
    if (state.draft) autoAssignPhotos(state.draft);
    renderPhotos(); renderDraft();
    if (files.length) markDirty();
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
      area.innerHTML = emptyGuide('blog');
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

  function emptyGuide(ch) {
    const what = ch === 'shorts' ? '쇼츠·릴스 대본' : '블로그 글';
    return `
        <div class="empty">
          <p><b>아직 ${what}이 없습니다.</b></p>
          <ol class="guide">
            <li>오른쪽 <b>현장·주제</b>에 현장명과 이번 주제를 고르고, 확인한 현장 정보를 채웁니다.</li>
            <li><b>AI 요청문 복사</b> → Claude·GPT 채팅에 붙여넣습니다. 교육자료가 필요하면 채팅에 함께 첨부합니다.</li>
            <li>받은 답변 전체를 <b>초안 가져오기</b>에 붙여넣고 미리본 뒤 적용합니다.</li>
          </ol>
          <div class="actions">
            <button class="ghost strong" data-action="prompt" aria-label="AI 요청문 복사">AI 요청문 복사</button>
            <button class="primary" data-action="import" aria-label="초안 가져오기">초안 가져오기</button>
            ${ch === 'blog' ? '<button class="ghost" id="btnBlankDraft" aria-label="빈 초안으로 직접 쓰기">직접 쓰기</button>' : '<button class="ghost" id="btnBlankShorts" aria-label="빈 대본으로 직접 쓰기">직접 쓰기</button>'}
          </div>
          <p class="hint">저장 기능이 없습니다. 발행을 마치기 전에 새로고침하거나 창을 닫으면 내용이 사라집니다.</p>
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
      if (e.target.closest('[data-action="prompt"]')) return onCopyPrompt();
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

  // 채널별로 검사할 글 조각: [{label, text, body}] (body=true면 참고 글 문장 비교 대상)
  function contentUnits(d) {
    if (state.channel === 'shorts') {
      return [{ label: '제목', text: d.title },
        ...d.scenes.map((sc, i) => ({ label: `장면 ${i + 1}`, text: [sc.caption, sc.narration].filter(Boolean).join('\n'), body: true })),
        { label: '유튜브 설명', text: d.description, body: true },
        { label: '릴스 캡션', text: d.reelsCaption, body: true }];
    }
    return [{ label: '제목', text: d.title }, ...d.sections.map((s, i) => ({ label: s.heading || `문단 ${i + 1}`, text: s.body, body: true }))];
  }

  function computeChecks() {
    const d = curDoc(); if (!d) return [];
    const shorts = state.channel === 'shorts';
    const units = contentUnits(d);
    const items = [];
    if (!d.title.trim()) items.push({ kind: '필수', msg: '제목이 비어 있습니다.', type: 'auto' });
    if (!hasContent(d)) items.push({ kind: '필수', msg: shorts ? '장면(자막·내레이션)이 비어 있습니다.' : '본문이 비어 있습니다.', type: 'auto' });

    d.checks.forEach((c, idx) => items.push({ kind: c.source === 'manual' ? '직접 추가' : 'AI 답변의 확인할 항목', msg: c.message, type: 'manual', idx, done: c.done }));

    units.forEach((u) => (String(u.text || '').match(NEED_RE) || []).forEach((m) => items.push({ kind: u.label === '제목' ? '제목 표시' : '본문 표시', msg: `${m} — ${u.label}`, type: 'marker' })));

    // 자료에서 확인되지 않은 수치 (가격·일정·세대수·교통 시간 등)
    const src = sourceText(); const srcNorm = normText(src); const srcDates = dateKeys(src);
    const unverified = new Map();
    const scan = (label, text) => {
      let rest = String(text || '').replace(NEED_RE, ' ').replace(/https?:\/\/\S+/g, ' ');
      rest = rest.replace(DATE_FULL, (m, y, mo, da) => { if (!srcDates.has(`${+mo}-${+da}`)) unverified.set(m.trim(), label); return ' '; });
      rest = rest.replace(DATE_MD, (m, mo, da) => { if (!srcDates.has(`${+mo}-${+da}`)) unverified.set(m.trim(), label); return ' '; });
      rest = rest.replace(DATE_YM, (m, y, mo1, mo2) => { if (!srcDates.has(`${y}-${+(mo1 || mo2)}`)) unverified.set(m.trim(), label); return ' '; });
      rest = rest.replace(DATE_Y, (m, y) => { if (!srcDates.has(y)) unverified.set(m.trim(), label); return ' '; });
      for (const m of rest.matchAll(NUM_UNIT)) { if (!srcNorm.includes(normText(m[0]))) unverified.set(m[0].trim(), label); }
    };
    units.forEach((u) => scan(u.label, u.text));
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
      units.filter((u) => u.body).forEach((u) => String(u.text || '').split(/(?<=[.!?。])\s+|\n+/).forEach((sent) => {
        const n = normText(sent);
        if (n.length < 25 || found >= 5) return;
        const hit = refs.find((r) => r.norm.includes(n));
        if (hit) { found++; items.push({ kind: '참고 글과 같은 문장 · 고쳐 쓰기', msg: `“${sent.trim().slice(0, 50)}${sent.trim().length > 50 ? '…' : ''}” — ${hit.b.title || hit.b.url}`, type: 'copy' }); }
      }));
    }

    // 블로그 본문에는 링크를 넣지 않는다 (운영 규칙)
    if (!shorts) {
      const linkIn = units.filter((u) => /https?:\/\/|www\.|\[[^\]]+\]\([^)]+\)/i.test(u.text || ''));
      if (linkIn.length) items.push({ kind: '운영 규칙', msg: `블로그 글에 링크가 있습니다: ${linkIn.map((u) => u.label).join(', ')}. 링크는 블로그 프로필에만 둡니다.`, type: 'auto' });
    }

    if (shorts) {
      // 쇼츠 길이 추정과 자막 길이
      const chars = d.scenes.reduce((n, sc) => n + String(sc.narration || sc.caption || '').replace(/\s/g, '').length, 0);
      const sec = Math.round(chars / READ_CHARS_PER_SEC);
      if (chars) {
        const key = sec > 55 ? 'len:long' : 'len:short';
        if (sec > 55 || sec < 25) items.push({ kind: '자동 점검 · 영상 길이', msg: `내레이션이 약 ${sec}초 분량입니다 (공백 제외 ${chars}자, 1초 ${READ_CHARS_PER_SEC}자 기준). 목표는 40~50초입니다.`, type: 'auto-ack', key, done: !!d.autoOk[key] });
        else items.push({ kind: '영상 길이', msg: `내레이션 약 ${sec}초 분량 (공백 제외 ${chars}자)`, type: 'info' });
      }
      const long = d.scenes.map((sc, i) => ({ i, n: String(sc.caption || '').replace(/\s/g, '').length })).filter((x) => x.n > 18);
      if (long.length) items.push({ kind: '자막 길이', msg: `자막이 긴 장면: ${long.map((x) => `장면 ${x.i + 1}(${x.n}자)`).join(', ')}. 한 화면 15자 안팎을 권장합니다.`, type: 'info' });
      if (state.input.siteLink.trim() && !d.description.includes(state.input.siteLink.trim().split('?')[0])) {
        items.push({ kind: '설명란', msg: '유튜브 설명에 현장 링크가 없습니다.', type: 'info' });
      }
    }

    state.references.blogs.filter((b) => b.source === 'unverified').forEach((b) => items.push({ kind: '참고 블로그', msg: `본문 미확인: ${b.url}`, type: 'info' }));
    return items;
  }

  function renderChecks() {
    const items = computeChecks();
    const open = items.filter((x) => x.type !== 'info' && !x.done).length;
    const doc = curDoc();
    $('#btnReviewPrompt').disabled = !hasContent(doc);
    $('#checksCount').textContent = doc ? `남은 항목 ${open}개` : '';
    $('#publishChecks').innerHTML = !doc
      ? '<li class="empty-check">초안을 가져오면 확인할 항목이 여기에 표시됩니다.</li>'
      : items.length ? items.map((x, n) => {
        const box = x.type === 'manual' ? `<input type="checkbox" data-check-idx="${x.idx}" ${x.done ? 'checked' : ''} aria-label="확인함: ${esc(x.msg)}">`
          : x.type === 'auto-ack' ? `<input type="checkbox" data-check-key="${esc(x.key)}" ${x.done ? 'checked' : ''} aria-label="확인함: ${esc(x.msg)}">`
          : '<span class="dot" aria-hidden="true"></span>';
        const del = x.type === 'manual' ? `<button class="link" data-check-del="${x.idx}" aria-label="확인 항목 삭제: ${esc(x.msg)}">삭제</button>` : '<span></span>';
        return `<li class="${x.done ? 'ok' : ''} ${x.type === 'info' ? 'info' : ''}" data-check-row="${n}">${box}<div><span class="kind">${esc(x.kind)}</span><span class="msg">${esc(x.msg)}</span></div>${del}</li>`;
      }).join('') : '<li class="empty-check">남은 확인 항목이 없습니다.</li>';
    renderSteps(open);
    return open;
  }

  function bindChecks() {
    $('#btnReviewPrompt').addEventListener('click', () => onCopyPrompt(true));
    $('#publishChecks').addEventListener('change', (e) => {
      const d = curDoc(); if (!d) return;
      const t = e.target;
      if (t.dataset.checkIdx != null) d.checks[+t.dataset.checkIdx].done = t.checked;
      else if (t.dataset.checkKey != null) { if (t.checked) d.autoOk[t.dataset.checkKey] = true; else delete d.autoOk[t.dataset.checkKey]; }
      else return;
      markDirty(); renderChecks();
    });
    $('#publishChecks').addEventListener('click', (e) => {
      const b = e.target.closest('[data-check-del]'); if (!b || !curDoc()) return;
      curDoc().checks.splice(+b.dataset.checkDel, 1); markDirty(); renderChecks();
    });
    const add = () => {
      const v = $('#newCheck').value.trim(); if (!v) return;
      if (!curDoc()) { if (state.channel === 'shorts') { state.shorts = emptyShorts(); renderShorts(); } else { state.draft = emptyDraft(); renderDraft(); } }
      curDoc().checks.push({ message: v, done: false, source: 'manual' });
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
    const nRefs = state.references.blogs.length + state.references.materials.length;
    $('#refsCount').textContent = nRefs ? `(${nRefs}개)` : '(선택)';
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
    if (kind === 'all') state.copied.blog = true;
    const open = renderChecks();
    if (open) toast(`${label} 복사했습니다. 단, ‘발행 전 확인’ 항목 ${open}개가 남아 있습니다.`, true);
    else toast(`${label} 복사했습니다. 네이버 블로그 편집기에 붙여넣으세요.`);
  }

  // ───────── AI 요청문 복사 (채팅 Claude·GPT용)
  const pv = (x) => String(x || '').trim();

  // 요청문 끝에 붙는 자료 (두 채널 공통)
  function materialBlocks() {
    const i = state.input; const r = state.references;
    const rows = [['현장명', i.siteName], ['위치', i.location], ['분양 유형·평형', i.sizes], ['분양 조건·혜택', i.priceBenefits], ['입지', i.locationAdvantages], ['문의 방법', i.contact]]
      .filter(([, val]) => pv(val)).map(([k, val]) => `${k}: ${pv(val).includes('\n') ? '\n' + pv(val) : pv(val)}`);
    const blogs = r.blogs.map((b, n) => {
      const head = `(${n + 1}) ${b.title || '(제목 없음)'} — ${b.url || '출처 URL 없음'} [${b.source === 'fetched' ? 'URL에서 가져온 본문' : b.source === 'pasted' ? '직접 붙여넣은 본문' : '본문 미확인'}]`;
      if (!b.text) return head;
      const body = b.text.length > 4000 ? b.text.slice(0, 4000) + '\n(이하 생략)' : b.text;
      return `${head}\n${body}`;
    });
    const mats = r.materials.map((m) => `- ${m.fileName}${m.memo ? ` — ${m.memo}` : ''}`);
    return [
      mats.length ? `[현장 교육자료] (원본 파일은 이 채팅에 직접 첨부)\n${mats.join('\n')}\n` : null,
      rows.length ? `[현장 정보]\n${rows.join('\n')}\n` : null,
      pv(i.memo) ? `[기존 안내문·메모]\n${pv(i.memo)}\n` : null,
      blogs.length ? `[참고 블로그] (문장 재사용 금지)\n${blogs.join('\n\n')}\n` : null,
      pv(i.links) ? `[기타 참고 링크]\n${pv(i.links)}\n` : null,
      pv(i.styleExample) ? `[문체 예시]\n${pv(i.styleExample)}\n` : null,
    ];
  }

  function topicLines() {
    const t = currentTopic();
    return t ? ['[이번 주제]', `${t} — 이 주제를 중심으로 쓰고, 다른 내용은 짧게 연결만 합니다. 같은 현장의 다른 글과 제목·도입이 겹치지 않게 새로 씁니다.`, '']
      : ['[이번 주제]', '주제가 정해지지 않았습니다. 현장 전체를 소개하되 한 가지 장점을 중심으로 씁니다.', ''];
  }

  const FACT_RULES = [
    '[근거와 출처]',
    '- 사실(가격, 일정, 세대수, 교통 시간, 혜택, 분양 유형)은 현장 교육자료와 [현장 정보]를 우선 근거로 씁니다.',
    '- 참고 블로그는 구성·관점 참고용입니다. 참고 글의 문장을 그대로 옮기지 말고 새로 씁니다.',
    '- 자료에 없거나 자료끼리 다른 내용은 지어내지 말고 본문에 [확인 필요: 무엇] 으로 표시하고 ‘확인할 항목’에 적습니다.',
    '- 분양 유형(민간임대·지역주택조합 등)과 계약 조건은 자료에 적힌 그대로 씁니다. 과장·단정 표현(최저가, 무조건, 확정 수익 등)을 쓰지 않습니다.',
    '- 분양가를 표로 정리해 올리지 않습니다.',
    '- 링크·파일은 실제로 읽은 것만 근거로 씁니다. 읽지 못한 것은 ‘확인할 항목’에 적습니다.',
    '',
  ];

  function buildPrompt(review = false) {
    if (state.channel === 'shorts') return buildShortsPrompt(review);
    const i = state.input;
    const v = pv;
    const photos = i.photos.length ? `첨부 사진 ${i.photos.length}장: ${i.photos.map((p, n) => `${n + 1}) ${p.name}`).join(', ')}` : '첨부 사진 없음';
    const draft = state.draft;
    const reviewContext = review ? [
      '[현재 편집본]',
      `제목: ${draft.title}`,
      ...draft.sections.map((s) => {
        const n = photoIndex(s.photoSlot?.photoId);
        return [s.heading.trim() && `## ${s.heading}`, s.body,
          s.photoSlot && `[사진${n > 0 ? ` ${n}` : ''}: ${s.photoSlot.caption || '캡션 확인 필요'}]`].filter(Boolean).join('\n\n');
      }),
      `태그: ${draft.tags.join(', ')}`,
      '[발행 전 확인 · 남은 항목]',
      computeChecks().filter((item) => !item.done).map((item) => `- ${item.kind}: ${item.msg}`).join('\n') || '남은 항목 없음',
    ].join('\n\n') : null;
    return [
      review ? '현재 편집본을 네이버 블로그 발행 전에 재검토하고, 초안 가져오기에 넣을 전체 수정본을 주세요.' : '네이버 블로그에 올릴 아파트 분양 현장 소개 글을 써주세요.',
      review ? '사용자가 고친 제목과 표현은 필요한 부분만 수정합니다. 사진 위치와 번호를 유지하고 캡션을 점검합니다. 자동 점검은 단서로 보고 자료와 대조합니다. 확인할 항목에는 아직 해결되지 않은 사항만 남깁니다.' : null,
      '',
      ...(review ? [] : topicLines()),
      ...FACT_RULES,
      '[작성 규칙]',
      `- 읽기 쉬운 한국어 안내문 문체로 씁니다.${v(i.styleExample) ? ' [문체 예시]의 말투와 구성을 참고합니다.' : ''}`,
      '- 소제목으로 나눠 씁니다. 소제목 줄은 ## 로 시작합니다.',
      '- 발행용 제목·본문·태그에는 외부 URL, PDF 링크, 마크다운 링크를 넣지 않습니다. 출처를 밝혀야 하면 자료명만 일반 텍스트로 적습니다.',
      `- 사진을 넣을 위치에는 [사진 번호: 캡션] 한 줄을 넣습니다. 번호를 모르면 [사진: 캡션]. (${photos})`,
      '- 마지막 문단은 문의 방법(대표번호·모델하우스 방문 안내)으로 마무리합니다. 링크는 넣지 않습니다.',
      '',
      reviewContext,
      '[답변 형식] 아래 네 부분을 이 순서로, 구분 줄(=== … ===)을 그대로 넣어 답해주세요.',
      '=== 제목 ===', '최종 제목 1줄 + 다른 후보 2줄 (한 줄에 하나)',
      '=== 본문 ===', '도입 문단, ## 소제목, 본문, [사진 1: 캡션] …',
      '=== 태그 ===', '태그 10~15개, 쉼표로 구분, # 없이',
      '=== 확인할 항목 ===', '확인이 필요한 내용, 한 줄에 하나',
      '',
      ...materialBlocks(),
    ].filter((x) => x !== null).join('\n').trim();
  }

  // 쇼츠·릴스 요청문 (유튜브 쇼츠와 인스타 릴스에 같은 세로 영상을 씀)
  function buildShortsPrompt(review = false) {
    const i = state.input; const d = state.shorts;
    const link = pv(i.siteLink);
    const linkWithTag = link ? link + (link.includes('?') ? '&' : '?') + 'from=shorts' : '';
    const reviewContext = review && d ? [
      '[현재 편집본]',
      `제목: ${d.title}`,
      '=== 장면 ===',
      shortsScript(d),
      `=== 설명 ===\n${d.description}`,
      `=== 릴스 캡션 ===\n${d.reelsCaption}`,
      `해시태그: ${d.tags.join(', ')}`,
      '[발행 전 확인 · 남은 항목]',
      computeChecks().filter((item) => !item.done && item.type !== 'info').map((item) => `- ${item.kind}: ${item.msg}`).join('\n') || '남은 항목 없음',
    ].join('\n\n') : null;
    return [
      review ? '현재 쇼츠·릴스 대본을 게시 전에 재검토하고, 초안 가져오기에 넣을 전체 수정본을 주세요. 사용자가 고친 표현은 필요한 부분만 고칩니다.'
        : '아파트 분양 현장을 소개하는 40~50초 세로 영상(유튜브 쇼츠·인스타 릴스 공용) 대본을 써주세요.',
      '',
      ...(review ? [] : topicLines()),
      ...FACT_RULES,
      '[대본 규칙]',
      '- 6~8개 장면. 장면마다 화면(보여줄 장면), 자막(화면 글자, 15자 안팎), 내레이션(읽을 문장)을 씁니다.',
      '- 첫 장면 3초 안에 이 현장을 볼 이유 한 가지를 말합니다.',
      '- 마지막 장면은 모델하우스 방문·상담 안내로 끝냅니다.',
      '- 내레이션 전체는 공백 제외 200~250자 정도로 맞춥니다.',
      `- 유튜브 설명: 3~5줄 요약 + 문의 방법.${linkWithTag ? ` 마지막 줄에 이 링크를 그대로 넣습니다: ${linkWithTag}` : ' 링크는 넣지 않습니다.'}`,
      '- 릴스 캡션: 2~4줄. 인스타그램 캡션의 링크는 눌리지 않으므로 링크 대신 "프로필 링크에서 방문 예약" 문구를 씁니다.',
      '',
      reviewContext,
      '[답변 형식] 아래 여섯 부분을 이 순서로, 구분 줄(=== … ===)을 그대로 넣어 답해주세요.',
      '=== 제목 ===', '최종 제목 1줄 + 다른 후보 2줄 (한 줄에 하나)',
      '=== 장면 ===', '[장면 1] 0~3초\n화면: …\n자막: …\n내레이션: …\n(장면마다 반복)',
      '=== 설명 ===', '유튜브 설명란 내용',
      '=== 릴스 캡션 ===', '인스타 릴스 캡션',
      '=== 해시태그 ===', '해시태그 8~12개, 쉼표로 구분, # 없이',
      '=== 확인할 항목 ===', '확인이 필요한 내용, 한 줄에 하나',
      '',
      ...materialBlocks(),
    ].filter((x) => x !== null).join('\n').trim();
  }

  async function onCopyPrompt(review = false) {
    const ok = await writeClipboard('', buildPrompt(review));
    if (ok && !review) { state.promptCopied[state.channel] = true; renderSteps(); }
    const label = review ? 'AI 재검토 요청문' : `AI 요청문(${CHANNEL_LABEL[state.channel]})`;
    const missing = !review && [!state.input.siteName.trim() && '현장명', !currentTopic() && '주제'].filter(Boolean);
    if (!ok) return toast('복사하지 못했습니다. 브라우저 권한을 확인해 주세요.', true);
    if (missing && missing.length) toast(`${label}을 복사했습니다. ${missing.join('·')}이(가) 비어 있어 요청문에 빠졌습니다.`, true);
    else toast(`${label}을 복사했습니다. Claude·GPT 채팅에 붙여넣으세요.`);
  }

  // ───────── 초안 가져오기 (AI 답변 한 번에 붙여넣기 → 미리보기 → 적용)
  const PART_KEYS = [['title', /^제목/], ['body', /^(본문|소제목)/], ['tags', /^태그/], ['checks', /^확인/]];
  const SHORTS_KEYS = [['title', /^제목/], ['scenes', /^(장면|대본|스크립트)/], ['reels', /^(릴스|인스타)/], ['desc', /^(설명|유튜브)/], ['tags', /^(해시태그|태그)/], ['checks', /^확인/]];
  const cleanLine = (s) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^\s*(?:\d+[.)]|[-*•·])\s+/, '').trim();
  let importParsed = null;
  let importPending = false;

  function splitParts(text, keys = PART_KEYS) {
    const parts = {}; let cur = null; let found = false;
    text.replace(/\r/g, '').split('\n').forEach((line) => {
      const m = line.match(/^\s*=+\s*(.+?)\s*=+\s*$/);
      if (m) {
        const name = m[1].replace(/\s/g, '');
        const hit = keys.find(([, re]) => re.test(name));
        cur = hit ? hit[0] : null; found = true;
        if (cur) parts[cur] = parts[cur] || [];
        return;
      }
      if (cur) parts[cur].push(line);
    });
    if (!found && keys === PART_KEYS) {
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

  // ───────── 쇼츠·릴스: 가져오기 · 편집 · 복사
  const emptyShorts = () => ({ titleCandidates: [], title: '', scenes: [], description: '', reelsCaption: '', tags: [], checks: [], autoOk: {} });
  const newScene = () => ({ time: '', visual: '', caption: '', narration: '' });

  // [장면 1] 0~3초 / 화면: … / 자막: … / 내레이션: …
  function parseScenes(text) {
    const scenes = []; let cur = null; let lastKey = null;
    const FIELD = { 화면: 'visual', 영상: 'visual', 장면설명: 'visual', 자막: 'caption', 텍스트: 'caption', 내레이션: 'narration', 나레이션: 'narration', 멘트: 'narration', 대사: 'narration' };
    text.replace(/\r/g, '').split('\n').forEach((raw) => {
      const line = raw.replace(/\*\*(.+?)\*\*/g, '$1').trim();
      if (!line) return;
      const head = line.match(/^[[(（]?\s*(?:장면|씬|scene|#)\s*(\d+)\s*[\])）]?\s*[:：.\-–]?\s*(.*)$/i);
      if (head) { cur = { ...newScene(), time: head[2].trim() }; scenes.push(cur); lastKey = null; return; }
      const kv = line.match(/^[-·•]?\s*(화면|영상|장면\s*설명|자막|텍스트|내레이션|나레이션|멘트|대사)\s*[:：]\s*(.*)$/);
      if (kv) {
        if (!cur) { cur = newScene(); scenes.push(cur); }
        lastKey = FIELD[kv[1].replace(/\s/g, '')];
        cur[lastKey] = cur[lastKey] ? `${cur[lastKey]}\n${kv[2]}` : kv[2];
        return;
      }
      if (cur && lastKey) { cur[lastKey] += `\n${line}`; return; }
      // 형식 없이 한 줄씩 온 경우: 줄마다 장면 하나, 내레이션으로
      cur = { ...newScene(), narration: cleanLine(line) }; scenes.push(cur); lastKey = 'narration';
    });
    return scenes.filter((sc) => (sc.visual + sc.caption + sc.narration).trim());
  }

  function parseShortsAnswer(text) {
    const parts = splitParts(text, SHORTS_KEYS);
    const out = {
      titles: parts.title ? parseTitles(parts.title) : [],
      scenes: parts.scenes ? parseScenes(parts.scenes) : [],
      description: parts.desc || '',
      reelsCaption: parts.reels || '',
      tags: parts.tags ? parseTags(parts.tags) : [],
      checks: parts.checks ? parts.checks.split('\n').map(cleanLine).filter(Boolean) : [],
      warnings: [],
    };
    if (!Object.keys(parts).length) out.warnings.push('구분 줄(=== 제목 === 등)을 찾지 못했습니다. 쇼츠·릴스 답변 형식을 확인하세요.');
    if (!out.titles.length) out.warnings.push('제목을 찾지 못했습니다. 기존 제목을 그대로 둡니다.');
    if (!out.scenes.length) out.warnings.push('장면을 찾지 못했습니다. 기존 장면을 그대로 둡니다.');
    if (!out.description) out.warnings.push('유튜브 설명을 찾지 못했습니다.');
    if (!out.reelsCaption) out.warnings.push('릴스 캡션을 찾지 못했습니다.');
    return out;
  }

  function renderShortsImportPreview(p) {
    const el = $('#importPreview');
    el.innerHTML = `
      ${p.warnings.length ? `<h5>알림</h5><ul>${p.warnings.map((w) => `<li class="ip-warn">${esc(w)}</li>`).join('')}</ul>` : ''}
      <h5>제목 ${p.titles.length ? `(첫 줄이 최종 제목, 후보 ${p.titles.length}개)` : ''}</h5>
      ${p.titles.length ? `<ol>${p.titles.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>` : '<div class="hint">없음</div>'}
      <h5>장면 (${p.scenes.length}개)</h5>
      ${p.scenes.map((sc, i) => `<div class="ip-sec"><b>장면 ${i + 1}${sc.time ? ` · ${esc(sc.time)}` : ''}</b>${sc.caption ? `자막: ${esc(sc.caption)}<br>` : ''}${esc(sc.narration.slice(0, 80))}</div>`).join('') || '<div class="hint">없음</div>'}
      <h5>유튜브 설명</h5><div>${esc(p.description.slice(0, 160)) || '<span class="hint">없음</span>'}</div>
      <h5>릴스 캡션</h5><div>${esc(p.reelsCaption.slice(0, 160)) || '<span class="hint">없음</span>'}</div>
      <h5>해시태그 (${p.tags.length}개)</h5><div>${p.tags.map((t) => '#' + esc(t)).join(' ') || '<span class="hint">없음</span>'}</div>
      <h5>확인할 항목 (${p.checks.length}개)</h5>${p.checks.length ? `<ul>${p.checks.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '<div class="hint">없음</div>'}`;
    el.hidden = false;
  }

  function shortsScript(d) {
    return d.scenes.map((sc, i) => [`[장면 ${i + 1}]${sc.time ? ` ${sc.time}` : ''}`, sc.visual && `화면: ${sc.visual}`, sc.caption && `자막: ${sc.caption}`, sc.narration && `내레이션: ${sc.narration}`].filter(Boolean).join('\n')).join('\n\n');
  }

  function renderShorts() {
    const d = state.shorts;
    $$('[data-scopy]').forEach((b) => (b.disabled = !d || !hasContent(d) && b.dataset.scopy !== 'title'));
    const area = $('#shortsArea');
    if (!d) { area.innerHTML = emptyGuide('shorts'); return; }
    area.innerHTML = `
      <div class="card">
        <div class="card-label">제목 <span class="count">유튜브 쇼츠</span></div>
        <input type="text" class="final-title" id="shortsTitle" value="${esc(d.title)}" placeholder="제목을 입력하세요" aria-label="쇼츠 제목">
        ${d.titleCandidates.length > 1 ? `<div class="title-cands" aria-label="제목 후보">${d.titleCandidates.map((t, i) => `
          <button type="button" class="title-cand ${t === d.title ? 'active' : ''}" data-stitle-cand="${i}" aria-label="제목 후보 ${i + 1} 사용">${esc(t)}</button>`).join('')}</div>` : ''}
      </div>
      ${d.scenes.map((sc, i) => `
      <div class="card scene" data-scene="${i}">
        <div class="scene-head"><b>장면 ${i + 1}</b>
          <input type="text" class="scene-time" data-sc="time" data-i="${i}" value="${esc(sc.time)}" placeholder="0~3초" aria-label="장면 ${i + 1} 시간">
          ${needCount(sc.caption + sc.narration) ? `<span class="tag-need">확인 필요 ${needCount(sc.caption + sc.narration)}</span>` : ''}
          <span class="spacer"></span>
          <button class="link" data-scene-up="${i}" aria-label="장면 ${i + 1} 위로" ${i ? '' : 'disabled'}>위로</button>
          <button class="link" data-scene-del="${i}" aria-label="장면 ${i + 1} 삭제">삭제</button>
        </div>
        <label class="scene-row"><span>화면</span><input type="text" data-sc="visual" data-i="${i}" value="${esc(sc.visual)}" aria-label="장면 ${i + 1} 화면"></label>
        <label class="scene-row"><span>자막</span><input type="text" class="scene-caption" data-sc="caption" data-i="${i}" value="${esc(sc.caption)}" aria-label="장면 ${i + 1} 자막"></label>
        <label class="scene-row"><span>내레이션</span><textarea rows="2" data-sc="narration" data-i="${i}" aria-label="장면 ${i + 1} 내레이션">${esc(sc.narration)}</textarea></label>
      </div>`).join('')}
      <button id="btnAddScene" class="add-section" aria-label="장면 추가">+ 장면 추가</button>
      <div class="card">
        <div class="card-label">유튜브 설명</div>
        <textarea id="shortsDesc" rows="5" aria-label="유튜브 설명">${esc(d.description)}</textarea>
      </div>
      <div class="card">
        <div class="card-label">릴스 캡션 <span class="count">인스타그램 (링크는 눌리지 않음)</span></div>
        <textarea id="shortsReels" rows="4" aria-label="릴스 캡션">${esc(d.reelsCaption)}</textarea>
      </div>
      <div class="card">
        <div class="card-label">해시태그 <span class="count">쉼표로 구분 · ${d.tags.length}개</span></div>
        <input type="text" id="shortsTags" value="${esc(d.tags.join(', '))}" aria-label="해시태그">
        <div class="tag-preview" id="shortsTagPreview">${d.tags.map((t) => `<span>#${esc(t)}</span>`).join('')}</div>
      </div>`;
    $$('#shortsArea textarea').forEach((t) => { t.style.height = 'auto'; t.style.height = Math.max(54, t.scrollHeight + 2) + 'px'; });
  }

  function bindShorts() {
    const area = $('#shortsArea');
    area.addEventListener('input', (e) => {
      const t = e.target; const d = state.shorts; if (!d) return;
      if (t.id === 'shortsTitle') d.title = t.value;
      else if (t.dataset.sc) {
        d.scenes[+t.dataset.i][t.dataset.sc] = t.value;
        if (t.tagName === 'TEXTAREA') { t.style.height = 'auto'; t.style.height = Math.max(54, t.scrollHeight + 2) + 'px'; }
      } else if (t.id === 'shortsDesc') d.description = t.value;
      else if (t.id === 'shortsReels') d.reelsCaption = t.value;
      else if (t.id === 'shortsTags') {
        d.tags = t.value.split(/[,\n]/).map((x) => x.trim().replace(/^#/, '')).filter(Boolean);
        $('#shortsTagPreview').innerHTML = d.tags.map((x) => `<span>#${esc(x)}</span>`).join('');
      } else return;
      $$('[data-scopy]').forEach((b) => (b.disabled = !hasContent(d) && b.dataset.scopy !== 'title'));
      markDirty();
    });
    area.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="import"]')) return openImport();
      if (e.target.closest('[data-action="prompt"]')) return onCopyPrompt();
      if (e.target.closest('#btnBlankShorts')) { state.shorts = emptyShorts(); state.shorts.scenes.push(newScene()); renderShorts(); markDirty(); return; }
      const d = state.shorts; if (!d) return;
      const el = e.target.closest('[data-stitle-cand],[data-scene-up],[data-scene-del],#btnAddScene');
      if (!el) return;
      if (el.id === 'btnAddScene') d.scenes.push(newScene());
      else if (el.dataset.stitleCand != null) d.title = d.titleCandidates[+el.dataset.stitleCand];
      else if (el.dataset.sceneUp != null) { const i = +el.dataset.sceneUp; [d.scenes[i - 1], d.scenes[i]] = [d.scenes[i], d.scenes[i - 1]]; }
      else if (el.dataset.sceneDel != null) {
        const i = +el.dataset.sceneDel; const sc = d.scenes[i];
        if ((sc.caption + sc.narration + sc.visual).trim() && !confirm(`장면 ${i + 1}을 삭제할까요?`)) return;
        d.scenes.splice(i, 1);
      }
      renderShorts(); markDirty();
    });
  }

  async function onShortsCopy(kind) {
    const d = state.shorts; if (!d) return;
    const tagLine = d.tags.map((t) => '#' + t.replace(/\s/g, '')).join(' ');
    const text = {
      title: d.title,
      script: shortsScript(d),
      captions: d.scenes.map((sc) => sc.caption).filter((c) => c.trim()).join('\n'),
      desc: [d.description.trim(), tagLine].filter(Boolean).join('\n\n'),
      reels: [d.reelsCaption.trim(), tagLine].filter(Boolean).join('\n\n'),
    }[kind];
    const label = { title: '제목을', script: '장면별 대본을', captions: '자막을', desc: '유튜브 설명을', reels: '릴스 캡션을' }[kind];
    const ok = await writeClipboard('', text || '');
    if (!ok) return toast('복사하지 못했습니다. 브라우저 권한을 확인해 주세요.', true);
    if (kind === 'desc' || kind === 'reels') { state.copied.shorts = true; }
    const open = renderChecks();
    if (open) toast(`${label} 복사했습니다. 단, ‘발행 전 확인’ 항목 ${open}개가 남아 있습니다.`, true);
    else toast(`${label} 복사했습니다.`);
  }

  function renderImportPreview(p) {
    if (state.channel === 'shorts') return renderShortsImportPreview(p);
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
    importParsed = state.channel === 'shorts' ? parseShortsAnswer(text) : parseAnswer(text);
    importParsed.channel = state.channel;
    importPending = false;
    renderImportPreview(importParsed);
    $('#importWarn').hidden = true;
    const usable = importParsed.titles.length || (importParsed.sections || importParsed.scenes).length || importParsed.tags.length;
    $('#importApply').disabled = !usable;
    $('#importApply').textContent = '초안에 적용';
    $('#importApply').classList.remove('danger');
    if (!usable) toast('제목·본문·태그를 하나도 찾지 못했습니다. 형식을 확인하세요.', true);
  }

  function describeOverwrite(p) {
    if (p.channel === 'shorts') {
      const d = state.shorts; if (!d) return [];
      const list = [];
      if (p.titles.length && d.title.trim()) list.push(`제목 (지금: “${d.title}”)`);
      if (p.scenes.length && hasContent(d)) list.push(`장면 ${d.scenes.length}개`);
      if (p.description && d.description.trim()) list.push('유튜브 설명');
      if (p.reelsCaption && d.reelsCaption.trim()) list.push('릴스 캡션');
      if (p.tags.length && d.tags.length) list.push(`해시태그 ${d.tags.length}개`);
      return list;
    }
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
      const saved = '지금 초안의 ';
      $('#importWarn').innerHTML = `<b>${saved}내용을 덮어씁니다.</b> 아래 항목이 바뀝니다. 계속하려면 ‘덮어쓰고 적용’을 한 번 더 누르세요.<ul>${over.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>답변에 없는 항목은 기존 내용을 그대로 둡니다.`;
      $('#importWarn').hidden = false;
      $('#importApply').textContent = '덮어쓰고 적용';
      $('#importApply').setAttribute('aria-label', '덮어쓰고 적용');
      $('#importApply').classList.add('danger');
      return;
    }
    if (p.channel !== state.channel) { $('#importDialog').close(); return toast('채널이 바뀌었습니다. 다시 가져오세요.', true); }
    if (p.channel === 'shorts') return applyShortsImport(p);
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
    $('#siteMore').open = false;
    $('#importDialog').close();
    setView('edit');
    renderDraft(); markDirty(); renderChecks();
    toast(`${done.join('·')}을(를) 적용했습니다.`);
  }

  function applyShortsImport(p) {
    const d = state.shorts || emptyShorts();
    const done = [];
    if (p.titles.length) { d.titleCandidates = p.titles.slice(0, 5); d.title = p.titles[0]; done.push('제목'); }
    if (p.scenes.length) { d.scenes = p.scenes; done.push('장면'); }
    if (p.description) { d.description = p.description; done.push('설명'); }
    if (p.reelsCaption) { d.reelsCaption = p.reelsCaption; done.push('릴스 캡션'); }
    if (p.tags.length) { d.tags = p.tags; done.push('해시태그'); }
    if (p.checks.length) {
      const have = new Set(d.checks.map((c) => c.message));
      p.checks.forEach((m) => { if (!have.has(m)) d.checks.push({ message: m, done: false, source: 'import' }); });
      done.push('확인할 항목');
    }
    state.shorts = d;
    $('#siteMore').open = false;
    $('#importDialog').close();
    renderShorts(); markDirty(); renderChecks();
    toast(`${done.join('·')}을(를) 적용했습니다.`);
  }

  function bindImport() {
    $('#btnPrompt').addEventListener('click', () => onCopyPrompt());
    $('#btnImportOpen').addEventListener('click', openImport);
    $('#importPreviewBtn').addEventListener('click', onImportPreview);
    $('#importApply').addEventListener('click', onImportApply);
    $('#importCancel').addEventListener('click', () => $('#importDialog').close());
    $('#importText').addEventListener('input', () => { if (importParsed) resetImportState(); });
  }

  function onNew() {
    if (state.dirty && !confirm('현재 작업(블로그·쇼츠 모두)을 지우고 새로 시작할까요? 저장되지 않습니다.')) return;
    state.input.photos.forEach((photo) => URL.revokeObjectURL(photo.url));
    state = freshState(state.channel);
    $('#siteMore').open = true;
    setView('edit');
    renderAll();
  }

  // ───────── 시작
  function renderAll() {
    applyFonts(); fillInputs(); renderTopics(); renderRefs(); setChannel(state.channel);
  }

  function init() {
    bindInputs(); bindEditor(); bindShorts(); bindTopics(); bindChecks(); bindRefs(); bindImport(); bindFonts();
    renderAll();

    $$('[data-channel]').forEach((b) => b.addEventListener('click', () => setChannel(b.dataset.channel)));
    $$('[data-scopy]').forEach((b) => b.addEventListener('click', () => onShortsCopy(b.dataset.scopy)));
    $('#btnNew').addEventListener('click', onNew);
    $('#btnPreview').addEventListener('click', () => setView(view === 'preview' ? 'edit' : 'preview'));
    $$('[data-copy]').forEach((b) => b.addEventListener('click', () => onCopy(b.dataset.copy)));
    window.addEventListener('beforeunload', (event) => {
      if (!state.dirty) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }

  init();
})();
