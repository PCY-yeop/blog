# 블로그 초안 스튜디오

분양 현장 홍보 글을 **네이버 블로그**와 **쇼츠·릴스**에 올리기 전에 정리·검토·복사하는 PC용 웹.

- 글은 사용자가 Claude·GPT 채팅에서 받는다. 이 웹은 요청문을 만들고, 답변을 가져와 검토하고, 붙여넣기용으로 복사한다.
- **저장 기능 없음.** 작성 → 복사 → 각 플랫폼에 바로 발행한다. 새로고침하거나 창을 닫으면 내용이 사라진다.
- **AI API는 연결하지 않는다** (사용자 결정, 2026-12-01).
- 분양 현장 홍보만 다룬다. 카드뉴스·부동산 뉴스는 만들지 않는다.

## 작업 순서 (화면 위쪽에 표시)

1. **현장·주제**: 오른쪽에 현장명, 이번 주제(8개 중 선택 또는 직접 입력), 교육자료에서 확인한 현장 정보
2. **AI 요청문 복사**: 채널(네이버 블로그 / 쇼츠·릴스)에 맞는 요청문이 복사된다 → 채팅에 붙여넣기 (교육자료는 채팅에 첨부)
3. **초안 가져오기**: 답변 전체를 붙여넣고 미리보기 → 적용
4. **발행 전 확인**: 남은 항목을 모두 처리 (필요하면 AI 재검토 요청문)
5. **복사·발행**: 블로그는 ‘전체 복사’ → 네이버 붙여넣기 → 사진 넣고 예약 발행 / 쇼츠는 ‘유튜브 설명’·‘릴스 캡션’ 복사

블로그 초안과 쇼츠 대본은 채널을 바꿔도 각각 유지된다(창을 닫기 전까지).

## 운영 규칙 (요청문과 발행 전 확인에 반영)

- 가격·일정·세대수·교통 시간·혜택·분양 유형은 자료에 근거한다. 없거나 다르면 `[확인 필요: …]`.
- 참고 글 문장을 그대로 쓰지 않는다 (25자 이상 같은 문장이면 표시).
- 분양가를 표로 올리지 않는다. 과장·단정 표현을 쓰지 않는다.
- **블로그 본문에는 링크를 넣지 않는다.** 마지막 문단은 문의 방법(대표번호·모델하우스 방문)으로 끝낸다. 홈페이지 주소는 블로그 프로필에만 둔다.
- 쇼츠: 40~50초, 6~8장면, 자막 15자 안팎. 유튜브 설명에는 `현장 링크?from=shorts`, 릴스 캡션에는 링크 대신 “프로필 링크” 안내.

## 가져오기 형식

블로그:
```
=== 제목 ===
첫 줄이 최종 제목, 다음 줄부터 후보
=== 본문 ===
도입 문단
## 소제목
[사진 1: 캡션]
=== 태그 ===
태그1, 태그2
=== 확인할 항목 ===
한 줄에 하나
```

쇼츠·릴스:
```
=== 제목 ===
=== 장면 ===
[장면 1] 0~3초
화면: …
자막: …
내레이션: …
=== 설명 ===
=== 릴스 캡션 ===
=== 해시태그 ===
=== 확인할 항목 ===
```

## 발행 전 자동 점검

- AI 답변의 확인할 항목, 직접 추가한 항목, 본문의 `[확인 필요]`
- 입력한 자료에 없는 수치·날짜, 자료끼리 다른 세대수, 참고 글과 같은 문장, 본문 미확인 참고 글
- 블로그: 본문·제목의 링크
- 쇼츠: 내레이션 길이(공백 제외 1초 5자로 추정, 25초 미만·55초 초과 경고), 18자 넘는 자막, 설명란의 현장 링크 누락

## 실행

운영: Vercel (정적 파일 `public/` + 함수 `api/reference/fetch.js`, 설정 `vercel.json`).

로컬 확인 (Node 18 이상, 외부 패키지 없음):
```powershell
cd C:\blog
npm start          # http://localhost:3100 (127.0.0.1에서만 열림)
npm test           # 화면 파일·보안 헤더·참고 글 API 검사
```

## 보안

- **참고 글 가져오기 API** (`api/reference/fetch.js`, 로컬은 `server.js`가 같은 검사):
  - 이 스튜디오 화면에서 보낸 요청만 받는다: `Origin`이 같은 주소, `Sec-Fetch-Site`가 있으면 `same-origin`, `Content-Type: application/json` (`lib/requestGuard.js`). 다른 사이트가 방문자 브라우저로 이 API를 부르는 것을 막는다. curl처럼 헤더를 꾸미는 도구까지 막지는 못한다.
  - URL은 2,048자까지. 주소 검사는 `lib/fetchReference.js`: http/https·포트 80/443만, localhost·사설·예약 IP와 내부 이름 차단, 연결 시 DNS 결과 전부 검사, 리디렉션마다 재검사(최대 5회), 12초·3MB·HTML/텍스트만.
- **보안 헤더** (`vercel.json`, `server.js` 같은 값): `Content-Security-Policy`(스크립트는 같은 주소만, 외부 연결 금지, 다른 사이트 안에 넣기 금지), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`.
- 화면에 넣는 글(참고 글 본문 포함)은 모두 이스케이프해서 표시한다.
- Vercel 무료(Hobby) 플랜은 개인·비상업 용도만 허용한다. 영업용으로 계속 쓰면 요금제 조건을 확인한다.

## 구조

| 경로 | 역할 |
|---|---|
| `public/index.html`, `app.js`, `style.css` | 화면 (프레임워크 없음). 요청문·가져오기·발행 전 확인·복사는 브라우저 안에서 처리 |
| `api/reference/fetch.js` | Vercel 함수: 참고 블로그 가져오기 |
| `lib/fetchReference.js` | 참고 블로그 가져오기 + 내부 주소 차단 |
| `lib/requestGuard.js` | 같은 출처·JSON 요청만 허용 |
| `server.js` | 로컬 확인용 서버 (정적 파일 + 참고 글 API) |
| `test/smoke.js` | 스모크 테스트 |

### 원격 제어(AI 브라우저 조작)용 요소

| 동작 | 요소 |
|---|---|
| 채널 | `[data-channel="blog"]`, `[data-channel="shorts"]` |
| 현장·주제 | `[data-field="siteName"]`, 주제 `[data-topic="0"…"7"]`, 직접 입력 `#topicCustom`, 현장 정보 `#siteMore` 안 `[data-field=…]` |
| 요청문 / 가져오기 | `#btnPrompt` / `#btnImportOpen` → `#importText` → `#importPreviewBtn` → `#importApply` (덮어쓸 때 한 번 더) |
| 블로그 편집 | 제목 `#finalTitle`, 소제목 `[data-heading="n"]`, 본문 `[data-body="n"]`, 태그 `#tagsInput`, 미리보기 `#btnPreview` |
| 블로그 복사 | `[data-copy="title"|"body"|"all"]` |
| 쇼츠 편집 | 제목 `#shortsTitle`, 장면 `[data-sc="visual"|"caption"|"narration"|"time"][data-i="n"]`, 설명 `#shortsDesc`, 릴스 `#shortsReels`, 해시태그 `#shortsTags` |
| 쇼츠 복사 | `[data-scopy="title"|"script"|"captions"|"desc"|"reels"]` |
| 발행 전 확인 | `#publishChecks`, `#btnReviewPrompt`, `#newCheck` → `#btnAddCheck` |
| 새로 시작 | `#btnNew` |

## 공동작업 규칙 (Codex · Claude)

- 완료한 작업과 다음 작업은 `HANDOFF.md`에 짧게 남긴다 (최신 항목이 위).
- 동시에 작업할 때는 담당 기능·파일을 나누고, 다른 작업자의 변경을 덮어쓰지 않는다.
- GitHub: https://github.com/PCY-yeop/blog (공개 저장소). `.env`, 비밀키, 현장 교육자료, 고객 정보는 올리지 않는다.
