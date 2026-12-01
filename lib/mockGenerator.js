// 예시(mock) 생성기: 실제 AI 없이 입력 자료만으로 초안 형태를 만들어 전체 흐름을 확인한다.
// 원칙: 입력에 없는 가격·일정·세대수·교통 시간·혜택은 만들어내지 않고 '확인 필요'로 남긴다.

const clean = (v) => (v == null ? '' : String(v).trim());
const lines = (v) => clean(v).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
const bullets = (v) => lines(v).map((s) => (/^[·\-•*]/.test(s) ? '· ' + s.replace(/^[·\-•*]\s*/, '') : '· ' + s)).join('\n');
const need = (what) => `[확인 필요: ${what}]`;
const pick = (arr, variant) => arr[((variant % arr.length) + arr.length) % arr.length];
const uniq = (arr) => [...new Set(arr)];

// 메모·필드에서 사실 후보 추출 (판단 근거 표시용)
function extractFacts(input) {
  const memo = clean(input.memo);
  const all = [input.siteName, input.location, input.sizes, input.priceBenefits, input.locationAdvantages, input.contact, memo]
    .map(clean).join('\n');

  // 총세대수 후보: 평형 입력란과 타입·면적이 적힌 줄(타입별 세대수)은 제외
  const householdSrc = [input.siteName, input.location, input.priceBenefits, input.locationAdvantages, input.contact, memo]
    .flatMap(lines).filter((l) => !/(㎡|m2|타입|type|평형|\d\s*평)/i.test(l)).join('\n');
  const households = uniq([...householdSrc.matchAll(/([\d,]{2,})\s*세대/g)].map((m) => m[1].replace(/,/g, '')));

  const scheduleWords = /(청약|입주|견본주택|모델하우스|당첨자|계약|특별공급|1순위|2순위|분양\s*일정|오픈)/;
  const datePattern = /(\d{4}\s*[.\-년/]\s*\d{1,2}|\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}[./]\d{1,2})/;
  const scheduleLines = uniq(lines(all).filter((l) => scheduleWords.test(l) && datePattern.test(l)));

  const priceRe = /(\d+(?:[.,]\d+)?\s*억(?:\s*\d[\d,]*\s*만)?\s*원?|\d[\d,]{2,}\s*만\s*원)/g;
  const norm = (s) => s.replace(/\s|원/g, '');
  const priceInField = uniq([...clean(input.priceBenefits).matchAll(priceRe)].map((m) => norm(m[1])));
  const priceInMemo = uniq([...memo.matchAll(priceRe)].map((m) => norm(m[1])));

  return { households, scheduleLines, priceInField, priceInMemo };
}

function buildChecks(input, facts) {
  const checks = [];
  const add = (field, message) => checks.push({ field, message });

  if (!clean(input.siteName)) add('siteName', '현장명이 없습니다. 제목과 태그에 들어갈 정확한 단지명을 확인하세요.');
  if (!clean(input.location)) add('location', '위치(주소)가 없습니다.');
  if (!clean(input.sizes)) add('sizes', '평형(전용면적·타입) 정보가 없습니다.');
  if (!clean(input.priceBenefits)) add('priceBenefits', '분양가·혜택 정보가 없습니다. 본문에 가격을 쓰지 않았습니다.');
  if (!clean(input.locationAdvantages)) add('locationAdvantages', '입지(교통·학군·생활) 정보가 없습니다. 교통 시간은 쓰지 않았습니다.');
  if (!clean(input.contact)) add('contact', '문의 방법(전화·견본주택 주소)이 없습니다.');

  if (facts.households.length === 0) add('households', '세대수가 자료에 없습니다.');
  if (facts.households.length > 1) add('households', `세대수가 자료마다 다릅니다: ${facts.households.map((n) => Number(n).toLocaleString('ko-KR') + '세대').join(' / ')}`);
  if (facts.scheduleLines.length === 0) add('schedule', '청약·견본주택·입주 일정이 자료에 없습니다.');

  if (facts.priceInField.length && facts.priceInMemo.length) {
    const diff = facts.priceInMemo.filter((p) => !facts.priceInField.includes(p));
    if (diff.length) add('priceBenefits', `분양가 표기가 입력란(${facts.priceInField.join(', ')})과 메모(${facts.priceInMemo.join(', ')})에서 다릅니다.`);
  }

  if (/\d+\s*분/.test(clean(input.locationAdvantages))) {
    add('locationAdvantages', '교통 소요 시간은 자료 그대로 옮겼습니다. 출처 기준(도보/차량, 시간대)을 확인하세요.');
  }
  return checks;
}

function generate(input = {}, { variant = 0 } = {}) {
  const site = clean(input.siteName) || '이번 분양 현장';
  const loc = clean(input.location);
  const facts = extractFacts(input);
  const checks = buildChecks(input, facts);
  const notes = [];

  const links = (Array.isArray(input.links) ? input.links : lines(input.links)).filter(Boolean);
  if (links.length) {
    notes.push(`참고 링크 ${links.length}개는 프로토타입에서 읽지 않았습니다. 링크 내용은 본문 근거로 쓰지 않았습니다.`);
    checks.push({ field: 'links', message: '참고 링크 내용이 본문에 반영되지 않았습니다. 필요한 내용은 메모에 붙여넣어 주세요.' });
  }
  if (clean(input.styleExample)) notes.push('문체 예시는 실제 AI 연결 후 반영됩니다. 예시 생성기는 기본 안내문 문체를 씁니다.');
  notes.push('예시 생성기(mock)로 만든 초안입니다. 실제 AI 초안이 아닙니다.');

  const householdText = facts.households.length === 1
    ? `총 ${Number(facts.households[0]).toLocaleString('ko-KR')}세대 규모`
    : need('세대수');

  // ── 제목 후보 3개
  const locShort = loc.split(/\s+/).slice(0, 2).join(' ');
  const titleSets = [
    [
      `${site} 분양 정보 총정리${locShort ? ` (${locShort})` : ''}`,
      `${site} 평형·분양가·입지 한 번에 보기`,
      `${locShort ? locShort + ' 새 아파트, ' : ''}${site} 분양 안내`,
    ],
    [
      `${site} 분양, 꼭 알아둘 핵심 정리`,
      `${locShort || '관심 지역'} 신규 분양 ${site} 살펴보기`,
      `${site} 견본주택 가기 전 체크할 내용`,
    ],
    [
      `${site} 모집 정보와 입지 분석`,
      `${site} 분양 조건·혜택 정리${locShort ? ` | ${locShort}` : ''}`,
      `지금 보는 ${site}, 평형부터 문의까지`,
    ],
  ];
  const titles = pick(titleSets, variant);

  // ── 본문 섹션 (key는 다시 생성 시 편집 내용 보존에 사용)
  const intros = [
    `안녕하세요. 오늘은 ${loc ? loc + '에서 ' : ''}분양 중인 ${site} 소식을 정리해 드리려고 합니다. 위치와 평형, 분양 조건, 입지까지 차례대로 살펴보겠습니다.`,
    `${site}에 관심 있는 분들이 많아 주요 내용을 한 번에 보실 수 있도록 정리했습니다. 자료에 나온 내용을 기준으로 안내드리고, 확정되지 않은 부분은 따로 표시해 두었습니다.`,
    `새 아파트를 알아보고 계신다면 ${site}도 함께 비교해 보시면 좋겠습니다. 아래에서 단지 개요부터 문의 방법까지 순서대로 안내드립니다.`,
  ];

  const sections = [];
  sections.push({ key: 'intro', heading: '들어가며', body: pick(intros, variant), photoSlot: { caption: `${site} 조감도` } });

  const overview = [
    `${site}${loc ? `은(는) ${loc}에 들어서는 단지로` : '은(는)'} ${householdText}입니다.`,
  ];
  if (facts.scheduleLines.length) overview.push('주요 일정은 다음과 같습니다.\n' + facts.scheduleLines.map((l) => '· ' + l.replace(/^[·\-•*]\s*/, '')).join('\n'));
  else overview.push(`청약·견본주택·입주 일정은 ${need('일정 정보 없음')}입니다.`);
  sections.push({ key: 'overview', heading: '단지 개요', body: overview.join('\n\n'), photoSlot: null });

  sections.push({
    key: 'sizes',
    heading: '평형 구성',
    body: clean(input.sizes)
      ? `공급 평형은 다음과 같이 구성되어 있습니다.\n${bullets(input.sizes)}\n\n${pick(['가족 구성과 생활 방식에 맞춰 타입별 평면을 비교해 보시길 권해 드립니다.', '타입마다 구조가 다르니 견본주택에서 평면을 직접 확인해 보시면 좋겠습니다.', '실사용 면적과 수납 공간은 평면도를 함께 보시면 더 정확하게 비교할 수 있습니다.'], variant)}`
      : `평형 정보는 ${need('평형·타입 정보 없음')}입니다.`,
    photoSlot: { caption: `${site} 평면도` },
  });

  sections.push({
    key: 'price',
    heading: '분양가와 혜택',
    body: clean(input.priceBenefits)
      ? `분양 조건은 자료 기준으로 아래와 같습니다.\n${bullets(input.priceBenefits)}\n\n분양가와 혜택은 차수·타입에 따라 달라질 수 있으니 최종 금액은 모집공고를 꼭 확인해 주세요.`
      : `분양가와 혜택은 ${need('분양가·혜택 정보 없음')}입니다.`,
    photoSlot: null,
  });

  sections.push({
    key: 'location',
    heading: '입지 환경',
    body: clean(input.locationAdvantages)
      ? `입지 장점을 정리하면 다음과 같습니다.\n${bullets(input.locationAdvantages)}`
      : `교통·학군·생활 편의시설 정보는 ${need('입지 정보 없음')}입니다.`,
    photoSlot: { caption: `${site} 입지 환경` },
  });

  sections.push({
    key: 'contact',
    heading: '방문·문의 안내',
    body: clean(input.contact)
      ? `자세한 상담은 아래로 문의하실 수 있습니다.\n${bullets(input.contact)}\n\n방문 전 운영 시간과 예약 여부를 먼저 확인하시면 편리합니다.`
      : `문의처는 ${need('문의 방법 없음')}입니다.`,
    photoSlot: null,
  });

  sections.push({
    key: 'outro',
    heading: '마무리',
    body: pick([
      `지금까지 ${site} 분양 정보를 정리해 보았습니다. 관심 있는 분들께 도움이 되었으면 좋겠습니다.`,
      `${site}의 주요 내용을 살펴봤습니다. 일정과 조건은 바뀔 수 있으니 방문 전 꼭 다시 확인해 보세요.`,
      `오늘 정리한 내용이 ${site}을(를) 검토하시는 데 도움이 되길 바랍니다. 궁금한 점은 문의처를 통해 확인해 보세요.`,
    ], variant),
    photoSlot: null,
  });

  // ── 태그
  const tags = uniq([
    clean(input.siteName).replace(/[\s()（）[\]]/g, ''),
    ...loc.split(/\s+/).slice(0, 3).filter((w) => /(시|도|구|군|동|읍|면)$/.test(w)).map((w) => w + '아파트'),
    ...[...clean(input.sizes).matchAll(/(\d{2,3})\s*(㎡|m2|평)/gi)].slice(0, 3).map((m) => m[1] + (m[2] === '평' ? '평' : '㎡')),
    '아파트분양', '분양정보', '신규분양', '견본주택', '청약',
  ].filter(Boolean)).slice(0, 12);

  return { generator: 'mock', variant, titles, sections, tags, checks, notes };
}

module.exports = { generate, extractFacts };
