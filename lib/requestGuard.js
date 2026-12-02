// 참고 글 가져오기 API를 이 스튜디오 화면에서만 쓰게 하는 검사.
// - 다른 사이트의 페이지가 방문자 브라우저로 이 API를 호출하는 것을 막는다 (Origin·Sec-Fetch-Site 확인).
// - 요청 본문은 JSON만 받는다.
// 한계: curl 같은 도구는 헤더를 꾸밀 수 있으므로 완전한 접근 제한은 아니다.
//       주소 검사(lib/fetchReference.js)가 내부망 접근을 막는 1차 방어선이다.

function headerValue(req, name) {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function requestHost(req) {
  // Vercel 등 프록시 뒤에서는 x-forwarded-host가 실제 접속 주소다
  const fwd = headerValue(req, 'x-forwarded-host');
  return String((fwd ? fwd.split(',')[0] : headerValue(req, 'host')) || '').trim().toLowerCase();
}

// 반환: null이면 통과, 아니면 { status, error, code }
function checkSameOrigin(req) {
  const site = headerValue(req, 'sec-fetch-site');
  if (site && site !== 'same-origin') {
    return { status: 403, error: '이 스튜디오 화면에서만 사용할 수 있습니다.', code: 'FORBIDDEN_ORIGIN' };
  }
  const origin = headerValue(req, 'origin');
  if (!origin) return { status: 403, error: '이 스튜디오 화면에서만 사용할 수 있습니다.', code: 'FORBIDDEN_ORIGIN' };
  let originHost = '';
  try { originHost = new URL(origin).host.toLowerCase(); } catch { /* 아래에서 거부 */ }
  if (!originHost || originHost !== requestHost(req)) {
    return { status: 403, error: '이 스튜디오 화면에서만 사용할 수 있습니다.', code: 'FORBIDDEN_ORIGIN' };
  }
  const type = String(headerValue(req, 'content-type') || '').toLowerCase();
  if (!type.startsWith('application/json')) {
    return { status: 415, error: 'JSON 요청만 받습니다.', code: 'BAD_CONTENT_TYPE' };
  }
  return null;
}

module.exports = { checkSameOrigin, requestHost };
