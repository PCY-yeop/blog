// 서버 API 스모크 테스트: node test/smoke.js
// 저장 기능은 없다. 화면 파일, 참고 글 API의 출처·주소 검사를 확인한다.
const assert = require('assert');

const { server } = require('../server');

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Origin: base, 'Sec-Fetch-Site': 'same-origin' }, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  try {
    // 1) 화면 파일 + 보안 헤더
    let res = await fetch(base + '/');
    assert.strictEqual(res.status, 200);
    assert.ok((await res.text()).includes('블로그 초안 스튜디오'));
    assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
    res = await fetch(base + '/app.js');
    assert.strictEqual(res.status, 200);

    // 2) 경로 조작 차단, 없어진 저장·생성 API
    res = await fetch(base + '/..%2F..%2Fserver.js');
    assert.notStrictEqual(res.status, 200);
    let r = await call('POST', '/api/drafts', { name: 'x' });
    assert.strictEqual(r.status, 404);
    r = await call('POST', '/api/generate', { input: {} });
    assert.strictEqual(r.status, 404);

    // 3) 참고 글 API: 다른 사이트·출처 없는 요청·JSON 아닌 요청은 거부
    const raw = (headers) => fetch(base + '/api/reference/fetch', { method: 'POST', headers, body: JSON.stringify({ url: 'https://example.com/' }) })
      .then(async (x) => ({ status: x.status, data: await x.json() }));
    r = await raw({ 'Content-Type': 'application/json' });
    assert.strictEqual(r.status, 403); assert.strictEqual(r.data.code, 'FORBIDDEN_ORIGIN');
    r = await raw({ 'Content-Type': 'application/json', Origin: 'https://evil.example' });
    assert.strictEqual(r.status, 403);
    r = await raw({ 'Content-Type': 'application/json', Origin: base, 'Sec-Fetch-Site': 'cross-site' });
    assert.strictEqual(r.status, 403);
    r = await raw({ 'Content-Type': 'text/plain', Origin: base });
    assert.strictEqual(r.status, 415);
    r = await raw({ 'Content-Type': 'application/json', Origin: base });
    assert.notStrictEqual(r.status, 403);
    r = await call('POST', '/api/reference/fetch', { url: 'https://example.com/' + 'a'.repeat(2100) });
    assert.strictEqual(r.status, 422); assert.strictEqual(r.data.code, 'BAD_URL');
    r = await call('GET', '/api/reference/fetch');
    assert.strictEqual(r.status, 405);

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
  }
})();
