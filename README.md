# Bet Cave

빈티지 아카이브 앱. (예전 이름: 빈티지 아카이브) 주소: https://bet-cave.workishard.workers.dev

Cloudflare Worker 이름은 `bet-cave`(2026-12 vintage-archive에서 변경). 저장 공간(KV)은 예전 것을 id로 고정해 그대로 씀. 백업 파일 안의 앱 표시(`vintage-archive`)는 예전 백업과 호환되도록 그대로 둠.

빈티지 매물·소장품을 사진과 함께 기록해 두는 개인용 웹 앱(PWA)입니다.
판매 링크를 붙여 넣으면 제목·가격·사진을 읽어 오고, 직접 넣은 기록과 사진을 바탕으로 AI가 부연 설명(배경·디테일·연식 확인 포인트)을 덧붙입니다.
Cloudflare Workers(무료) + KV 저장소로 동작하고, 폰과 PC에서 같은 기록을 봅니다.

## 기록 양식

Lot 번호(들인 순서대로 자동) / 브랜드 / 모델명·연식 / 품목 / 사이즈 / 생산 / 구매일 / 구매가(원, 숫자) / 구매처 / 링크 / 핵심 특징 / 신뢰도(높음·중간·중간 이하·낮음) / 확인 필요 사항 / 메모 / 사진(최대 20장)

기록 이름은 세 칸으로 통일합니다: 브랜드(LEVI'S VINTAGE CLOTHING) / 모델명·연식(1960 501ZXX) / 품목(셀비지 데님 팬츠).
예전 기록은 목록을 처음 열 때 Lot 번호와 구매가 숫자가 자동으로 채워집니다.

## 디자인

"올드 케이브 장부": 어두운 인디고 바탕, 바랜 종이색 카드, 가죽 패치 Lot 태그, 레드라인 셀비지 구분선, 황동 포인트.
로고는 리바이스 허리 패치를 오마주한 가죽 패치(동굴과 박쥐 그림, BET CAVE ARCHIVES · ORIGINAL · Every Piece Recorded · LOT · ACQ.).
글꼴은 Pretendard, 패치 글씨만 Old Standard TT·IM Fell English·Special Elite. 하단 메뉴는 아카이브 / 새 구매 기록 / 장부, 설정은 장부 오른쪽 위.

## 화면

- **아카이브**: 사진 카드 2열(넓은 화면은 3열). Lot 번호·브랜드·모델명 검색, 신뢰도별 걸러 보기.
- **구매 장부**: 들인 물건 수·총 구매가·평균, 달별 막대, 브랜드·구매처·품목별 순위, 신뢰도.
- **상세**: 사진을 옆으로 넘겨 보고, 기록과 AI 부연 설명을 봅니다. "편집"에서 고치거나 지웁니다.
- **새 기록**: 링크 불러오기(빈 칸만 채우고 판매글 원문은 메모에 넣음, 사진은 서버가 받아 저장) 또는 사진 올리기(폰에서 1600px로 줄여 올림)와 직접 입력. "저장하면 AI 부연 설명 만들기"를 켜 두면 저장 뒤 바로 만듭니다.
- **설정**: 서버 연결 상태, 백업 받기·되살리기(기록과 사진을 JSON 파일 하나로), 이 기기 잠그기.

## AI 부연 설명

- `POST /api/enrich`. 검색 키가 있으면 웹 검색 2회로 근거를 모으고, Gemini가 사진(최대 4장)·기록·검색 결과를 읽어 정리합니다.
- 검색은 Exa를 먼저 쓰고, Exa 키가 없거나 한도 초과·오류면 Tavily로 넘깁니다(`SEARCH_ORDER`로 순서 변경). Tag & Trace와 함께 쓰는 Tavily 크레딧을 아끼려는 순서입니다. 쓴 제공자는 결과 아래에 표시됩니다.
- 직접 적은 칸은 고치지 않고 기록의 `ai` 칸에 따로 저장합니다. 기록을 고쳐도 남고, "다시 만들기"로 새로 만듭니다.
- 문장마다 근거를 붙입니다: `[번호]` 검색 출처, `(사진)` 사진에서 확인, `(기록)` 내 기록, `(추정)` 확인 안 된 내용. 출처 제목·주소는 모델이 아니라 서버가 검색 결과에서 채우고, 답에 쓰인 번호만 남깁니다.

## 링크 읽기

- `POST /api/link`. 페이지 안의 상품 정보(JSON-LD Product) → og 태그 → 본문 글자 순으로 읽습니다. 다 안 되면 Tavily 키가 있을 때만 Tavily로 한 번 더 읽습니다.
- 후루츠패밀리 앱 공유 링크(onelink)도 따라가서 읽고, 후루츠패밀리 사진은 큰 크기(1125px)로 받습니다.
- 로그인이 필요하거나 화면을 나중에 그리는 사이트는 못 읽을 수 있습니다. 그때는 사진과 내용을 직접 넣습니다.

## 파일 구조

```
public/                 화면 (Cloudflare가 그대로 내보냄)
  index.html, style.css, app.js(화면 전체), sw.js(오프라인)
  manifest.webmanifest, icon.svg, icon-180/192/512.png
src/                    서버 (Cloudflare Worker)
  worker.js             진입점, 주소 나누기, /api/config
  http.js               응답 도우미, 접근 코드 확인, 아이디 만들기
  items.js              기록·사진 저장(KV): 목록·읽기·만들기·고치기·지우기, 사진 올리기·보기
  link.js               판매 링크 읽기, 판매 사진 받아 저장
  enrich.js             AI 부연 설명 (Tavily → Gemini)
  backup.js             백업 되살리기
tests/app.test.mjs      서버 점검 (node tests/app.test.mjs)
wrangler.jsonc          배포 설정 (이름, 정적 파일, 저장소 ARCHIVE)
```

## API

| 주소 | 설명 |
|---|---|
| `GET /api/config` | 저장소·접근 코드·AI·검색 연결 여부 |
| `GET /api/items` | 목록 |
| `POST /api/items` | 새 기록 |
| `GET·PUT·DELETE /api/items/<id>` | 기록 읽기·고치기·지우기 (지우면 사진도 지움) |
| `POST /api/photos` | 사진 올리기 (바이트 그대로, JPG·PNG·WEBP 8MB 이하) |
| `POST /api/photos/import` | 사진 주소를 서버가 받아 저장 |
| `GET /api/photo/<id>` | 사진 보기 (추측할 수 없는 아이디라 접근 코드 없이 열림) |
| `POST /api/link` | 판매 링크 읽기 |
| `POST /api/enrich` | AI 부연 설명 만들기 |
| `POST /api/restore` | 백업 기록 한 건 되살리기 |

`/api/config`와 사진 보기를 빼고는 모두 `x-access-code` 헤더가 필요합니다(APP_PASSCODE를 넣어 둔 경우).

## 배포

GitHub 저장소(jasonkim-news/vintage-archive)의 `main`에 올리면 Cloudflare가 자동으로 빌드·배포합니다(Workers Builds).
서버는 미국에 고정해 둡니다(`wrangler.jsonc`의 `placement`). Gemini가 일부 지역(홍콩 등)의 요청을 거부하기 때문입니다.
저장소 ARCHIVE는 `wrangler.jsonc`에 id를 적지 않아서 처음 배포할 때 Cloudflare가 자동으로 만듭니다.

비밀값은 Cloudflare 대시보드 → bet-cave(예전 이름 vintage-archive) → Settings → Variables and Secrets에 **Secret**으로 넣습니다.

| 이름 | 필수 | 설명 |
|---|---|---|
| `APP_PASSCODE` | 권장 | 접근 코드. 처음 접속하면 입력 화면이 뜨고, 기기마다 한 번만 넣으면 됩니다 |
| `GEMINI_API_KEY` | AI 쓰려면 | https://aistudio.google.com 에서 발급 (Tag & Trace와 같은 키를 써도 됨) |
| `EXA_API_KEY` | 선택 | https://dashboard.exa.ai 에서 발급. 웹 검색 1순위 (매달 무료 크레딧, 부연 설명 1회에 검색 2번) |
| `TAVILY_API_KEY` | 선택 | 웹 검색 예비 (Exa가 없거나 실패할 때, 1회 2크레딧). 링크를 못 읽을 때 본문 읽기에도 씀 |
| `SEARCH_ORDER` | 선택 | 검색 순서. 기본 `exa,tavily` |
| `GEMINI_MODEL` | 선택 | 기본 `gemini-3.5-flash-lite` |
| `GEMINI_FALLBACK_MODEL` | 선택 | 붐빌 때 번갈아 쓸 모델(쉼표로 여러 개) |

## 무료 한도 (Cloudflare KV 무료 플랜)

- 저장 1GB, 하루 쓰기 1,000회·읽기 10만 회. 사진 한 장은 보통 0.1~0.3MB라 수천 장까지 들어갑니다.
- 기록 한 건 저장은 쓰기 1회 + 사진 장수만큼입니다.

## 점검

```
node tests/app.test.mjs
```
