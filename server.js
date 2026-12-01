// 블로그 초안 스튜디오 - 프로토타입 서버 (외부 의존성 없음)
// - 정적 파일: public/
// - 초안 저장: data/drafts/<id>.json
// - 사진 업로드: data/uploads/<file>
// - 초안 생성: lib/generator.js (기본 mock, 추후 실제 AI로 교체)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { generateDraft } = require('./lib/generator');
const { fetchReference, FetchError } = require('./lib/fetchReference');

loadDotEnv(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3100;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DRAFT_DIR = path.join(DATA_DIR, 'drafts');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const MAX_BODY = 20 * 1024 * 1024; // 20MB (사진 base64 포함)

fs.mkdirSync(DRAFT_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
const IMAGE_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('요청이 너무 큽니다 (최대 20MB)'), { status: 413 }));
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

const isSafeId = (id) => /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const draftPath = (id) => path.join(DRAFT_DIR, `${id}.json`);

function serveFile(res, baseDir, relPath) {
  const filePath = path.normalize(path.join(baseDir, relPath));
  if (!filePath.startsWith(baseDir + path.sep) && filePath !== baseDir) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

  // POST /api/generate  { input, variant }
  if (parts[1] === 'generate' && req.method === 'POST') {
    const { input = {}, variant = 0 } = await readBody(req);
    const draft = await generateDraft(input, { variant: Number(variant) || 0 });
    return sendJson(res, 200, { draft });
  }

  // POST /api/reference/fetch  { url } → 참고 블로그 제목·본문 텍스트 (사설·내부 주소 차단)
  if (parts[1] === 'reference' && parts[2] === 'fetch' && req.method === 'POST') {
    const { url = '' } = await readBody(req);
    try {
      const reference = await fetchReference(url, server.testOptions || {});
      return sendJson(res, 200, { reference });
    } catch (err) {
      if (err instanceof FetchError) return sendJson(res, 422, { error: err.message, code: err.code });
      throw err;
    }
  }

  // POST /api/upload  { name, dataUrl }
  if (parts[1] === 'upload' && req.method === 'POST') {
    const { name = 'photo', dataUrl = '' } = await readBody(req);
    const m = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(dataUrl);
    if (!m || !IMAGE_EXT[m[1]]) return sendJson(res, 400, { error: '지원하지 않는 이미지 형식입니다 (png, jpg, gif, webp)' });
    const id = crypto.randomBytes(8).toString('hex');
    const file = id + IMAGE_EXT[m[1]];
    fs.writeFileSync(path.join(UPLOAD_DIR, file), Buffer.from(m[2], 'base64'));
    return sendJson(res, 200, { photo: { id, name: String(name).slice(0, 120), url: `/uploads/${file}` } });
  }

  if (parts[1] === 'drafts') {
    const id = parts[2];
    // GET /api/drafts → 목록
    if (!id && req.method === 'GET') {
      const list = fs.readdirSync(DRAFT_DIR)
        .filter((f) => f.endsWith('.json'))
        .map((f) => {
          try {
            const d = JSON.parse(fs.readFileSync(path.join(DRAFT_DIR, f), 'utf8'));
            return { id: d.id, name: d.name, updatedAt: d.updatedAt };
          } catch { return null; }
        })
        .filter(Boolean)
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      return sendJson(res, 200, { drafts: list });
    }
    // POST /api/drafts → 새로 저장
    if (!id && req.method === 'POST') {
      const body = await readBody(req);
      const newId = crypto.randomBytes(6).toString('hex');
      const rec = toRecord(newId, body, null);
      fs.writeFileSync(draftPath(newId), JSON.stringify(rec, null, 2));
      return sendJson(res, 200, { draft: rec });
    }
    if (id && !isSafeId(id)) return sendJson(res, 400, { error: '잘못된 id' });
    if (id && req.method === 'GET') {
      if (!fs.existsSync(draftPath(id))) return sendJson(res, 404, { error: '초안을 찾을 수 없습니다' });
      return sendJson(res, 200, { draft: JSON.parse(fs.readFileSync(draftPath(id), 'utf8')) });
    }
    // PUT /api/drafts/:id → 덮어쓰기 저장
    if (id && req.method === 'PUT') {
      const body = await readBody(req);
      const prev = fs.existsSync(draftPath(id)) ? JSON.parse(fs.readFileSync(draftPath(id), 'utf8')) : null;
      const rec = toRecord(id, body, prev);
      fs.writeFileSync(draftPath(id), JSON.stringify(rec, null, 2));
      return sendJson(res, 200, { draft: rec });
    }
    if (id && req.method === 'DELETE') {
      if (fs.existsSync(draftPath(id))) fs.unlinkSync(draftPath(id));
      return sendJson(res, 200, { ok: true });
    }
  }

  // GET /api/config → 현재 생성기 모드 (키 값은 절대 내보내지 않음)
  if (parts[1] === 'config' && req.method === 'GET') {
    return sendJson(res, 200, { generator: process.env.GENERATOR || 'mock' });
  }

  return sendJson(res, 404, { error: 'API 없음' });
}

function toRecord(id, body, prev) {
  const now = new Date().toISOString();
  const input = body.input || {};
  return {
    id,
    name: (body.name || input.siteName || '제목 없는 초안').toString().slice(0, 100),
    createdAt: prev?.createdAt || now,
    updatedAt: now,
    input,
    draft: body.draft || null,
    fontSizes: body.fontSizes || null,   // { title, heading, body } px
    references: body.references || null, // { blogs: [...], materials: [...] }
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname.startsWith('/uploads/')) {
      return serveFile(res, UPLOAD_DIR, decodeURIComponent(url.pathname.slice('/uploads/'.length)));
    }
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    return serveFile(res, PUBLIC_DIR, rel);
  } catch (err) {
    console.error(err);
    sendJson(res, err.status || 500, { error: err.message || '서버 오류' });
  }
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`블로그 초안 스튜디오: http://localhost:${PORT}  (생성기: ${process.env.GENERATOR || 'mock'})`);
  });
}

module.exports = { server };
