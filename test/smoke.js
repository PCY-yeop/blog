// 서버 API 스모크 테스트: node test/smoke.js
// 임시 데이터 폴더를 써서 실제 data/ 는 건드리지 않는다.
const os = require('os');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-smoke-'));
process.env.DATA_DIR = tmp;
process.env.GENERATOR = 'mock';
const { server } = require('../server');

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  try {
    // 1) 빈 입력으로도 생성 가능 + 확인 필요 표시
    let r = await call('POST', '/api/generate', { input: {} });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.draft.titles.length, 3);
    assert.ok(r.data.draft.checks.some((c) => c.field === 'priceBenefits'));
    assert.ok(r.data.draft.sections.find((s) => s.key === 'price').body.includes('[확인 필요'));

    // 2) 세대수 불일치 감지, 링크 미사용 표시
    r = await call('POST', '/api/generate', { input: { siteName: '테스트', memo: '총 1,120세대\n1,200세대 대단지', links: ['https://example.com'] } });
    assert.ok(r.data.draft.checks.some((c) => c.field === 'households' && c.message.includes('다릅니다')));
    assert.ok(r.data.draft.checks.some((c) => c.field === 'links'));

    // 2-1) 평형별 세대수는 총세대수 불일치로 보지 않음
    r = await call('POST', '/api/generate', { input: { sizes: '전용 59㎡ 320세대\n전용 84㎡ 520세대', memo: '총 1,120세대 규모' } });
    assert.ok(!r.data.draft.checks.some((c) => c.field === 'households'));
    assert.ok(r.data.draft.sections.find((s) => s.key === 'overview').body.includes('1,120세대'));

    // 3) 저장 → 목록 → 열기 → 수정 저장
    r = await call('POST', '/api/drafts', { name: '스모크', input: { siteName: '테스트' }, draft: { title: 'A' } });
    const id = r.data.draft.id;
    r = await call('GET', '/api/drafts');
    assert.ok(r.data.drafts.some((d) => d.id === id));
    r = await call('PUT', `/api/drafts/${id}`, { name: '스모크', input: { siteName: '테스트' }, draft: { title: 'B' } });
    r = await call('GET', `/api/drafts/${id}`);
    assert.strictEqual(r.data.draft.draft.title, 'B');

    // 4) 사진 업로드 (1x1 png)
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    r = await call('POST', '/api/upload', { name: 'a.png', dataUrl: png });
    assert.strictEqual(r.status, 200);
    const img = await fetch(base + r.data.photo.url);
    assert.strictEqual(img.status, 200);

    // 5) 경로 조작 차단
    r = await call('GET', '/api/drafts/..%2F..%2Fserver');
    assert.notStrictEqual(r.status, 200);

    // 6) 저장 시 글자 크기·참고 자료도 함께 저장
    r = await call('POST', '/api/drafts', { name: '글자', input: {}, draft: null, fontSizes: { title: 30, heading: 22, body: 17 }, references: { blogs: [{ id: 'b1', url: 'https://example.com', title: 't', text: 'x', source: 'pasted' }], materials: [] } });
    r = await call('GET', `/api/drafts/${r.data.draft.id}`);
    assert.strictEqual(r.data.draft.fontSizes.body, 17);
    assert.strictEqual(r.data.draft.references.blogs[0].source, 'pasted');

    // 7) 참고 URL 가져오기: 내부·사설 주소 차단
    for (const bad of ['http://localhost/', 'http://127.0.0.1/', 'http://10.1.2.3/', 'http://192.168.0.1/', 'http://169.254.169.254/latest/meta-data',
      'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://0.0.0.0/', 'http://intranet/', 'http://printer.local/',
      'ftp://example.com/', 'http://example.com:8080/', 'http://user:pw@example.com/', 'not a url']) {
      r = await call('POST', '/api/reference/fetch', { url: bad });
      assert.strictEqual(r.status, 422, `차단되어야 함: ${bad} → ${r.status}`);
    }

    // 8) 리디렉션 차단 + 본문 추출: 테스트 전용으로 허용한 루프백 포트의 페이지만 연다
    const http = require('http');
    const longText = '분양 현장 소개 문단입니다. '.repeat(30);
    const page = http.createServer((req, res) => {
      if (req.url === '/to-localhost') { res.writeHead(302, { Location: 'http://localhost:9/' }); return res.end(); }
      if (req.url === '/to-private') { res.writeHead(301, { Location: 'http://192.168.1.10/admin' }); return res.end(); }
      if (req.url === '/to-loopback-other-port') { res.writeHead(302, { Location: 'http://127.0.0.1:1/' }); return res.end(); }
      if (req.url === '/short') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<title>짧음</title><p>짧은 글</p>'); }
      if (req.url === '/pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end('%PDF'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<html><head><meta property="og:title" content="참고 글 &amp; 제목"><script>var x=1</script></head><body><nav>메뉴</nav>
        <div class="se-main-container"><p>${longText}</p><p>두 번째 문단</p></div><div id="post_footer_contents" class="post_footer_contents">푸터</div><div class="comment_area">댓글</div></body></html>`);
    });
    await new Promise((ok) => page.listen(0, '127.0.0.1', ok));
    const pport = page.address().port;
    server.testOptions = { testAllowLoopbackPorts: [pport] };
    try {
      r = await call('POST', '/api/reference/fetch', { url: `http://127.0.0.1:${pport}/post` });
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.strictEqual(r.data.reference.title, '참고 글 & 제목');
      assert.ok(r.data.reference.text.includes('두 번째 문단'));
      assert.ok(!r.data.reference.text.includes('댓글') && !r.data.reference.text.includes('var x'));
      assert.ok(!/[<>]|post_footer|푸터/.test(r.data.reference.text), `본문 끝 태그 조각: ${r.data.reference.text.slice(-80)}`);
      assert.ok(r.data.reference.text.endsWith('두 번째 문단'));
      for (const p of ['/to-localhost', '/to-private', '/to-loopback-other-port']) {
        r = await call('POST', '/api/reference/fetch', { url: `http://127.0.0.1:${pport}${p}` });
        assert.strictEqual(r.status, 422, `리디렉션 차단되어야 함: ${p}`);
        assert.strictEqual(r.data.code, 'BLOCKED', `${p}: ${r.data.code}`);
      }
      r = await call('POST', '/api/reference/fetch', { url: `http://127.0.0.1:${pport}/short` });
      assert.strictEqual(r.data.code, 'TOO_SHORT');
      r = await call('POST', '/api/reference/fetch', { url: `http://127.0.0.1:${pport}/pdf` });
      assert.strictEqual(r.data.code, 'NOT_HTML');
    } finally {
      server.testOptions = null;
      page.close();
    }

    // 9) DNS가 루프백으로 풀리는 공개 도메인도 연결 단계에서 차단 (DNS를 못 쓰는 환경이면 건너뜀)
    const { isBlockedIp } = require('../lib/fetchReference');
    assert.ok(isBlockedIp('127.0.0.1') && isBlockedIp('::1') && isBlockedIp('fd00::1') && isBlockedIp('100.64.1.1') && !isBlockedIp('8.8.8.8'));
    r = await call('POST', '/api/reference/fetch', { url: 'http://localtest.me/' });
    if (r.data.code === 'NETWORK') console.log('  (DNS 조회 불가: localtest.me 검사 건너뜀)');
    else assert.strictEqual(r.data.code, 'BLOCKED', `localtest.me: ${JSON.stringify(r.data)}`);

    console.log('smoke: 모든 항목 통과');
  } catch (err) {
    console.error('smoke 실패:', err);
    process.exitCode = 1;
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
