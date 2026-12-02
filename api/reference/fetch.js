const { fetchReference, FetchError } = require('../../lib/fetchReference');
const { checkSameOrigin } = require('../../lib/requestGuard');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'POST 요청만 지원합니다.' });
  }
  const denied = checkSameOrigin(req);
  if (denied) return res.status(denied.status).json({ error: denied.error, code: denied.code });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (typeof body?.url !== 'string' || body.url.length > 2048) {
      return res.status(422).json({ error: '올바른 URL이 아닙니다.', code: 'BAD_URL' });
    }
    return res.status(200).json({ reference: await fetchReference(body.url) });
  } catch (err) {
    if (err instanceof SyntaxError) return res.status(400).json({ error: '올바른 JSON 요청이 아닙니다.' });
    if (err instanceof FetchError) return res.status(422).json({ error: err.message, code: err.code });
    console.error(err);
    return res.status(500).json({ error: '참고 글을 가져오지 못했습니다.' });
  }
};
