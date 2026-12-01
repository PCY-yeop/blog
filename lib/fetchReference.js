// 참고 블로그 URL에서 제목·본문 텍스트를 가져온다 (외부 의존성 없음).
// 보안: localhost·사설·예약 주소와 그쪽으로 향하는 리디렉션을 차단한다.
//  - URL 단계: http/https만, 포트 80/443만, localhost·단일 이름·.local 등 내부 이름 차단, IP 리터럴 검사
//  - 연결 단계: DNS 조회 결과(모든 주소)를 검사하는 lookup을 소켓에 직접 넘겨 DNS 재바인딩도 막는다
//  - 리디렉션: 자동으로 따라가지 않고 매 단계 같은 검사를 다시 한다 (최대 5회)
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 12000;
const MAX_REDIRECTS = 5;
const MIN_TEXT_CHARS = 200;

const blockList = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].forEach(([a, p]) => blockList.addSubnet(a, p, 'ipv4'));
[
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
  ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001:db8::', 32], ['2002::', 16], ['::', 96],
].forEach(([a, p]) => blockList.addSubnet(a, p, 'ipv6'));

class FetchError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// IPv4가 섞인 IPv6(::ffff:127.0.0.1, ::ffff:7f00:1)는 IPv4로 바꿔 검사
function mappedV4(ip) {
  const m = /^::ffff:(?:0:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (m) return m[1];
  const h = /^::ffff:(?:0:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (h) { const a = parseInt(h[1], 16); const b = parseInt(h[2], 16); return [a >> 8, a & 255, b >> 8, b & 255].join('.'); }
  return null;
}

function isBlockedIp(ip) {
  const clean = String(ip).replace(/^\[|\]$/g, '').split('%')[0];
  const v = net.isIP(clean);
  if (!v) return true;
  if (v === 4) return blockList.check(clean, 'ipv4');
  const v4 = mappedV4(clean);
  if (v4) return blockList.check(v4, 'ipv4');
  return blockList.check(clean, 'ipv6');
}

function isBlockedHostname(host) {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h) return true;
  if (net.isIP(h.replace(/^\[|\]$/g, ''))) return false; // IP는 따로 검사
  if (h === 'localhost' || !h.includes('.')) return true;
  return /\.(localhost|local|internal|intranet|lan|home|corp|home\.arpa)$/.test(h);
}

// opts.testAllowLoopbackPorts: 테스트에서만 쓰는 예외 (지정한 루프백 포트 허용)
function checkUrl(raw, opts = {}) {
  let u;
  try { u = new URL(raw); } catch { throw new FetchError('BAD_URL', '올바른 URL이 아닙니다.'); }
  if (!/^https?:$/.test(u.protocol)) throw new FetchError('BAD_URL', 'http 또는 https 주소만 가져올 수 있습니다.');
  if (u.username || u.password) throw new FetchError('BAD_URL', '아이디·비밀번호가 들어간 주소는 가져오지 않습니다.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80);
  const testAllowed = (opts.testAllowLoopbackPorts || []).includes(port) && host === '127.0.0.1';
  if (!testAllowed) {
    if (![80, 443].includes(port)) throw new FetchError('BLOCKED', '기본 포트(80/443)가 아닌 주소는 가져오지 않습니다.');
    if (isBlockedHostname(host)) throw new FetchError('BLOCKED', '내부 주소(localhost 등)는 가져올 수 없습니다.');
    if (net.isIP(host) && isBlockedIp(host)) throw new FetchError('BLOCKED', '사설·내부 IP 주소는 가져올 수 없습니다.');
  }
  return { u, testAllowed };
}

function safeLookup(hostname, options, cb) {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addrs) => {
    if (err) return cb(err);
    if (!addrs.length || addrs.some((a) => isBlockedIp(a.address))) {
      return cb(new FetchError('BLOCKED', '이 주소는 사설·내부 IP로 연결되어 가져올 수 없습니다.'));
    }
    if (options && options.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

function requestOnce(u, testAllowed) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, {
      method: 'GET',
      lookup: testAllowed ? undefined : safeLookup,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 BlogDraftStudio/0.1',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.5',
        'Accept-Encoding': 'gzip, deflate, br',
      },
      timeout: TIMEOUT_MS,
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve({ redirect: res.headers.location, status: res.statusCode });
      }
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      let stream = res;
      if (enc.includes('br')) stream = res.pipe(zlib.createBrotliDecompress());
      else if (enc.includes('gzip')) stream = res.pipe(zlib.createGunzip());
      else if (enc.includes('deflate')) stream = res.pipe(zlib.createInflate());
      const chunks = []; let size = 0;
      stream.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) { req.destroy(new FetchError('TOO_LARGE', '페이지가 너무 큽니다 (3MB 초과).')); return; }
        chunks.push(c);
      });
      stream.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      stream.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new FetchError('TIMEOUT', '응답이 너무 늦습니다 (12초).')));
    req.on('error', reject);
    req.end();
  });
}

// 네이버 블로그 글 주소는 본문이 iframe(PostView) 안에 있으므로 바로 그 주소로 바꾼다
function rewriteKnown(u) {
  if (/^(m\.)?blog\.naver\.com$/i.test(u.hostname)) {
    const m = /^\/([A-Za-z0-9_-]+)\/(\d+)/.exec(u.pathname);
    if (m) return new URL(`https://blog.naver.com/PostView.naver?blogId=${m[1]}&logNo=${m[2]}&redirect=Dlog&widgetTypeCall=true`);
    const blogId = u.searchParams.get('blogId'); const logNo = u.searchParams.get('logNo');
    if (blogId && logNo && !/PostView/i.test(u.pathname)) return new URL(`https://blog.naver.com/PostView.naver?blogId=${encodeURIComponent(blogId)}&logNo=${encodeURIComponent(logNo)}&redirect=Dlog&widgetTypeCall=true`);
  }
  return u;
}

function decodeBody(buf, headers) {
  let charset = (/charset=([^;\s]+)/i.exec(headers['content-type'] || '') || [])[1];
  if (!charset) {
    const head = buf.subarray(0, 4096).toString('latin1');
    charset = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(head) || [])[1];
  }
  try { return new TextDecoder((charset || 'utf-8').toLowerCase()).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', copy: '©', times: '×' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return m; }
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}

function htmlToText(html) {
  return decodeEntities(html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|button|form|nav|header|footer|aside|select|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|figure|figcaption|ul|ol|table)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/<[^>]*$/, ' ')) // 잘린 끝에 남은 닫히지 않은 태그 조각 제거
    .replace(/[ \t ​]+/g, ' ')
    .split('\n').map((l) => l.trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTitle(html) {
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html)
    || /<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["']/i.exec(html);
  const t = og ? og[1] : (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
  return decodeEntities(t).replace(/\s+/g, ' ').trim()
    .replace(/\s*[:|-]\s*네이버 블로그$/, '');
}

// 본문 영역 추정: 알려진 블로그 본문 표시부터 댓글·푸터 전까지
const START_MARKERS = [
  /class=["'][^"']*\bse-main-container\b/i, // 네이버 스마트에디터 ONE
  /id=["']postViewArea["']/i, // 네이버 구 에디터
  /class=["'][^"']*\b(tt_article_useless_p_margin|article-view|entry-content|post-content|article-content|contents_style|post_ct|blogview_content)\b/i, // 티스토리 등
  /<article[\s>]/i,
  /<main[\s>]/i,
];
const END_MARKERS = /<footer|class=["'][^"']*\b(comment|reply|post_footer|wrap_btn|another_category|post-navigation|related|area_sympathy)/i;

function extractMain(html) {
  const body = (/<body[\s\S]*?>([\s\S]*)<\/body>/i.exec(html) || [])[1] || html;
  for (const re of START_MARKERS) {
    const m = re.exec(body);
    if (!m) continue;
    let part = body.slice(m.index);
    const end = END_MARKERS.exec(part.slice(200));
    if (end) {
      // 끝 표시가 속한 여는 태그(<div id="post_footer_contents" class=…)의 ‘<’ 앞에서 잘라 태그 조각이 남지 않게 한다
      const at = end.index + 200;
      const tagStart = part.lastIndexOf('<', at);
      part = part.slice(0, tagStart > 0 && !part.slice(tagStart, at).includes('>') ? tagStart : at);
    }
    const text = htmlToText(part.replace(/^[^>]*>/, ''));
    if (text.length >= MIN_TEXT_CHARS) return text;
  }
  return htmlToText(body);
}

async function fetchReference(rawUrl, opts = {}) {
  const requestedUrl = String(rawUrl || '').trim();
  let { u, testAllowed } = checkUrl(requestedUrl, opts);
  u = rewriteKnown(u);
  ({ u, testAllowed } = checkUrl(u.href, opts));

  let res; let followedFrame = false;
  for (let hop = 0; ; hop++) {
    try {
      res = await requestOnce(u, testAllowed);
    } catch (err) {
      if (err instanceof FetchError) throw err;
      throw new FetchError('NETWORK', `페이지에 연결하지 못했습니다 (${err.code || err.message}).`);
    }
    if (res.redirect) {
      if (hop >= MAX_REDIRECTS) throw new FetchError('REDIRECTS', '리디렉션이 너무 많습니다.');
      let next;
      try { next = new URL(res.redirect, u); } catch { throw new FetchError('BAD_URL', '잘못된 리디렉션 주소입니다.'); }
      ({ u, testAllowed } = checkUrl(rewriteKnown(next).href, opts)); // 리디렉션 대상도 같은 검사
      continue;
    }
    if (res.status >= 400) throw new FetchError('HTTP', `페이지가 열리지 않습니다 (HTTP ${res.status}).`);
    const type = String(res.headers['content-type'] || '');
    if (type && !/text\/html|application\/xhtml|text\/plain/i.test(type)) {
      throw new FetchError('NOT_HTML', `웹 글이 아닌 파일입니다 (${type.split(';')[0]}). PDF·PPT는 본문 직접 붙여넣기를 쓰세요.`);
    }
    const html = decodeBody(res.body, res.headers);
    // 본문이 iframe 안에 있는 페이지(구형 네이버 등)는 한 번만 따라간다
    const frame = /<iframe[^>]+id=["']mainFrame["'][^>]*src=["']([^"']+)["']/i.exec(html);
    if (frame && !followedFrame && hop < MAX_REDIRECTS) {
      followedFrame = true;
      ({ u, testAllowed } = checkUrl(new URL(decodeEntities(frame[1]), u).href, opts));
      continue;
    }
    const title = extractTitle(html);
    const text = /text\/plain/i.test(type) ? html.trim() : extractMain(html);
    if (text.length < MIN_TEXT_CHARS) {
      throw new FetchError('TOO_SHORT', `본문을 충분히 읽지 못했습니다 (${text.length}자). 로그인·스크립트로 보이는 글일 수 있습니다.`);
    }
    return { title, text, url: requestedUrl, finalUrl: u.href, chars: text.length, fetchedAt: new Date().toISOString() };
  }
}

module.exports = { fetchReference, isBlockedIp, isBlockedHostname, checkUrl, htmlToText, extractMain, FetchError };
