// 초안 생성기 진입점.
// 모든 생성기는 같은 형태의 결과를 돌려준다 (클라이언트는 이 형태만 안다):
// {
//   generator: 'mock' | 'anthropic' ...,
//   variant: number,
//   titles: string[3],
//   sections: [{ key, heading, body, photoSlot: { caption } | null }],
//   tags: string[],
//   checks: [{ field, message }],   // 사용자가 확인해야 할 항목 ('확인 필요')
//   notes: string[]                 // 생성 과정 메모 (링크 미사용 등)
// }
// 본문 안의 근거 없는 정보는 "[확인 필요: ...]" 표기로 남긴다.
const mock = require('./mockGenerator');

async function generateDraft(input, opts = {}) {
  const mode = process.env.GENERATOR || 'mock';
  // AI API는 연결하지 않는다. 실제 글은 채팅(Claude/GPT)에서 받아 ‘초안 가져오기’로 넣는다.
  // 이 생성기는 화면 흐름을 보여주는 데모용이다.
  switch (mode) {
    case 'mock':
    default:
      return mock.generate(input, opts);
  }
}

module.exports = { generateDraft };
