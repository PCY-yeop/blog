// 블로그 초안 스튜디오 - 로컬 실행용 서버 (외부 의존성 없음)
// 운영은 Vercel(정적 파일 public/ + api/reference/fetch.js)에서 한다. 이 서버는 PC에서 같은 화면을 띄워 확인하는 용도.
// - 정적 파일: public/
// - 참고 블로그 가져오기: POST /api/reference/fetch (Vercel 함수와 같은 검사)
// 초안은 저장하지 않는다 (작성 → 복사 → 네이버에 바로 발행).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { fetchReference, FetchError } = require('./lib/fetchReference');
const { checkSameOrigin } = require('./lib/requestGuard');

loadDotEnv(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3100;
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 64 * 1024; // URL 한 개만 받는다

// vercel.json의 headers와 같은 값으로 유지한다
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('요청이 너무 큽니다'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(Object.assign(new Error('JSON 형식이 아닙니다'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveFile(res, relPath) {
  const filePath = path.normalize(path.join(PUBLIC_DIR, relPath));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream', ...SECURITY_HEADERS });
    res.end(data);
  });
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/reference/fetch') {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return sendJson(res, 405, { error: 'POST 요청만 지원합니다.' }); }
    const denied = checkSameOrigin(req);
    if (denied) return sendJson(res, denied.status, { error: denied.error, code: denied.code });
    const { url: target } = await readBody(req);
    if (typeof target !== 'string' || target.length > 2048) return sendJson(res, 422, { error: '올바른 URL이 아닙니다.', code: 'BAD_URL' });
    try {
      const reference = await fetchReference(target, server.testOptions || {});
      return sendJson(res, 200, { reference });
    } catch (err) {
      if (err instanceof FetchError) return sendJson(res, 422, { error: err.message, code: err.code });
      throw err;
    }
  }
  return sendJson(res, 404, { error: 'API 없음' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    return serveFile(res, rel);
  } catch (err) {
    console.error(err);
    sendJson(res, err.status || 500, { error: err.status ? err.message : '서버 오류' });
  }
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`블로그 초안 스튜디오: http://localhost:${PORT}`);
  });
}

module.exports = { server };
