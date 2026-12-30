# 교스빙고

QR로 접속해서 **동료 이름**으로 채우는 회식용 실시간 빙고 웹앱입니다.
숫자 대신 이름을 부르며 즐기고, 그러면서 서로의 이름을 익힙니다.

**바로 써 보기:** https://kyos-bingo.vercel.app

별도 서버 없이 **Supabase(DB·실시간) + Vercel(정적 웹)** 으로 동작합니다.

| 참가자: 판 채우기 | 사회자: 현황 | 큰 화면 |
|---|---|---|
| <img src="docs/screenshots/player_board.png" width="220"> | <img src="docs/screenshots/host.png" width="220"> | <img src="docs/screenshots/stage.png" width="420"> |

<sub>화면에 보이는 이름은 모두 가짜 데이터입니다.</sub>

## 주요 기능

- **명단 업로드**: `부서,이름,직급` CSV로 방을 만듭니다. 엑셀에서 저장한 EUC-KR 파일도 읽습니다.
- **QR 접속**: 앱 설치나 가입 없이, 명단에서 본인 이름을 골라 들어갑니다.
- **판 채우기**: 팀별로 묶인 목록에서 동료를 고릅니다. 초성 검색(`ㄱㅁㅅ`)을 지원합니다.
- **실시간 진행**: 사회자가 이름을 호출하면 모든 참가자의 판에 바로 반영됩니다.
- **큰 화면**: TV·노트북에 참가 QR, 카운트다운, 호출 연출, 우승 발표를 띄웁니다.
- **서버 판정**: 빙고와 순위는 DB에서 계산하므로 참가자 화면을 조작해도 결과가 바뀌지 않습니다.

## 게임 규칙

- 판은 3×3, 4×4(기본), 5×5 중에서 고르고, 우승 조건은 1·2·3줄 중에서 정합니다.
- 판에는 명단의 누구나(본인 포함) 넣을 수 있고, 같은 사람은 한 번만 넣습니다.
- 불린 칸은 **직접 눌러야** 체크됩니다.
- 목표 줄 수를 먼저 완성한 순서로 3등까지 정합니다.

진행 방법은 [게임 가이드](docs/교스빙고_게임가이드.md), 설계 배경은 [기획서](docs/교스빙고_기획서.md)를 참고하세요.

## 로컬에서 실행

Node.js가 필요합니다. Supabase 계정 없이 가짜 DB로 화면을 볼 수 있습니다 (실시간 알림은 없고 주기적으로 새로고침합니다).

```bash
npm install
npm run mock        # 가짜 Supabase (포트 54321)
```

다른 터미널에서:

```bash
# macOS / Linux
VITE_SUPABASE_URL=http://localhost:54321 VITE_SUPABASE_ANON_KEY=test npm run dev
```

```powershell
# Windows PowerShell
$env:VITE_SUPABASE_URL="http://localhost:54321"; $env:VITE_SUPABASE_ANON_KEY="test"; npm run dev
```

## 배포

### 1. Supabase

1. [Supabase](https://supabase.com)에서 프로젝트를 만듭니다.
2. **SQL Editor**에서 `supabase/schema.sql` 전체를 실행합니다.
3. Project URL과 `anon`(또는 `publishable`) 키를 복사합니다.

이미 만든 DB를 바꿀 때는 `schema.sql` 대신 `supabase/migrations/`의 변경분을 순서대로 실행합니다.

### 2. Vercel

`.env.example`을 `.env`로 복사해 두 값을 넣은 뒤:

```bash
npx vercel login    # 처음 한 번
npm run deploy
```

`vercel.json`의 Cron이 하루 한 번 `/api/keepalive`를 호출해 무료 플랜 DB의 일시 정지를 막습니다. 보장되지는 않으니 행사 전에 대시보드에서 확인하세요.

## 구조

```
api/keepalive.js     DB 깨우기 (Vercel Cron)
src/pages/           Home(방 만들기) · Host(사회자) · Player(참가자) · Stage(큰 화면)
src/components/      빙고판, 이름 검색·선택
src/lib/             실시간 구독, 접속 토큰 저장, CSV 파싱, 초성 검색
supabase/schema.sql  테이블, RLS, 게임 로직 함수
tests/               SQL 로직, 브라우저 시나리오, 부하 테스트
```

## 보안과 개인정보

가벼운 행사용으로 만든 앱입니다. 실제 사람 이름을 올리기 전에 아래 내용을 확인하세요.

- 테이블은 RLS로 직접 접근을 막고, 읽기·쓰기는 `security definer` 함수로만 합니다. 사회자 PIN은 bcrypt 해시로 저장합니다.
- **배포 주소를 아는 사람은 방 목록을 볼 수 있고, 방에 올린 명단도 읽을 수 있습니다.**
- **PIN 입력 횟수에 제한이 없습니다.** 긴 PIN(8자리)을 쓰세요.
- 참가자 이어받기는 본인 확인 없이 확인 창만 거칩니다.
- 저장하는 정보는 부서, 이름, 직급입니다. **행사가 끝나면 방을 삭제하세요.**
- 최상위에 `명단.csv`를 두면 로컬에서 기본 명단으로 선택됩니다. 이 파일은 커밋과 배포에서 제외됩니다.

## 테스트

```bash
npm run test:sql    # DB 로직 (PGlite, Supabase 불필요)
```

브라우저 시나리오는 `tests/e2e/run.py`, 부하 테스트는 `tests/load/run.mjs` 상단의 안내를 따르세요.

## 라이선스

[MIT](LICENSE)
