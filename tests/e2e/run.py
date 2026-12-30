# 브라우저 E2E 시나리오 (사회자 1 + 참가자 4, 모바일 뷰포트)
# 준비: pip install playwright && python -m playwright install chromium
#       npm run mock  (가짜 Supabase, 포트 54321)
#       VITE_SUPABASE_URL=http://localhost:54321 VITE_SUPABASE_ANON_KEY=test npm run build
#       npx vite preview --port 4173 --strictPort
# 실행: python tests/e2e/run.py   (mock 서버는 매번 새로 켜는 것을 권장)
import re, time, json, os
from playwright.sync_api import sync_playwright, expect

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.environ.get('BASE_URL', 'http://localhost:4173')
SHOTS = os.path.join(HERE, 'shots')
ROSTER = os.path.join(HERE, 'roster_euckr.csv')
CHROME = os.environ.get('CHROME_PATH')  # 비우면 playwright 기본 chromium 사용
os.makedirs(SHOTS, exist_ok=True)
errors = []

def phone(browser, name):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    p = ctx.new_page()
    p.on('pageerror', lambda e: errors.append(f'{name}: {e}'))
    return p

def fill_all(p):
    # 랜덤 채우기 버튼은 없앴어요(2026-12-09) → 빈 칸마다 이름 고르기 창에서 첫 번째 고를 수 있는 사람을 넣어요
    while p.locator('.cell.empty').count() > 0:
        p.locator('.cell.empty').first.click()
        if p.get_by_role('button', name='모두 펼치기').count():  # 펼친 상태는 칸을 바꿔도 유지돼요
            p.get_by_role('button', name='모두 펼치기').click()
        p.locator('.modal .tp-item:not([disabled])').first.click()
        p.wait_for_timeout(50)

def shot(p, name):
    p.screenshot(path=f'{SHOTS}/{name}.png')

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, args=['--no-sandbox']) if CHROME else pw.chromium.launch()

    # ---------- 사회자: 방 만들기 ----------
    host = phone(b, 'host')
    host.goto(f'{BASE}/new')
    host.get_by_placeholder("비워 두면 '교스빙고'").fill('2026 송년회 교스빙고')
    host.get_by_placeholder('다른 기기에서').fill('1234')
    host.set_input_files('input[type=file]', ROSTER)
    expect(host.get_by_text('21명')).to_be_visible()
    shot(host, '01_home_roster')
    host.get_by_role('button', name='방 만들기').click()
    expect(host).to_have_url(re.compile(r'/host/'))
    room = host.url.rstrip('/').split('/')[-1]
    print('room', room)
    expect(host.get_by_text('판 작성 중')).to_be_visible()
    shot(host, '02_host_filling')

    # ---------- 참가자 A: 초성 검색 후 접속 ----------
    A = phone(b, 'A')
    A.goto(f'{BASE}/r/{room}')
    A.get_by_placeholder('내 이름 검색').fill('ㅂㅅㅈ')
    expect(A.locator('.member-item')).to_have_count(1)
    shot(A, '03_join_search')
    A.locator('.member-item').first.click()
    A.get_by_role('button', name='접속하기').click()
    expect(A.get_by_text('판 채우기')).to_be_visible()
    shot(A, '04_joined')

    # 칸 하나 직접 선택 (2026-12-10부터 내 이름도 목록에 있어요)
    A.locator('.cell').first.click()
    A.locator('.modal .search-input').fill('박서준')
    expect(A.locator('.modal .tp-item')).to_have_count(1)
    A.locator('.modal .search-input').fill('ㅇㅈㅇ')
    A.locator('.modal .tp-item:not([disabled])').first.click()
    fill_all(A)
    shot(A, '05_board_filled')
    A.get_by_role('button', name='작성 완료').click()
    expect(A.get_by_text('작성을 마쳤어요')).to_be_visible()

    # ---------- 참가자 B: 같은 이름 → 확인 후 이 기기로 이어받기 (재접속 코드 없음) ----------
    B = phone(b, 'B')
    B.goto(f'{BASE}/r/{room}')
    B.get_by_placeholder('내 이름 검색').fill('박서준')
    expect(B.locator('.member-item .pill')).to_have_text('접속 중')
    B.locator('.member-item').first.click()
    expect(B.get_by_text('이미 접속 중인 이름이에요')).to_be_visible()
    shot(B, '06_takeover_confirm')
    B.get_by_role('button', name='이어서 하기').click()
    expect(B.get_by_text('작성을 마쳤어요')).to_be_visible()  # 같은 판으로 복귀
    # A 는 끊겨야 함 (폴링 8초 내)
    expect(A.get_by_text('다른 기기에서 같은 이름으로')).to_be_visible(timeout=12000)
    shot(A, '07_kicked')

    # ---------- 참가자 C, D ----------
    C = phone(b, 'C')
    C.goto(f'{BASE}/r/{room}')
    C.get_by_placeholder('내 이름 검색').fill('김민수')
    expect(C.locator('.member-item')).to_have_count(2)  # 동명이인
    C.locator('.member-item').first.click()
    C.get_by_role('button', name='접속하기').click()
    C.locator('.cell').nth(5).click()
    C.get_by_role('button', name='모두 펼치기').click()
    C.locator('.modal .tp-item:not([disabled])').first.click()   # 1칸만 채우고 미완성

    D = phone(b, 'D')
    D.goto(f'{BASE}/r/{room}')
    D.get_by_placeholder('내 이름 검색').fill('홍길동')
    D.locator('.member-item').first.click()
    D.get_by_role('button', name='접속하기').click()
    fill_all(D)
    D.get_by_role('button', name='작성 완료').click()

    # ---------- 사회자 명단 편집: 추가 + B 판 첫 칸의 사람 삭제 ----------
    host.get_by_role('button', name='명단·QR').click()
    host.get_by_placeholder('부서', exact=True).fill('신규입사팀')
    host.get_by_placeholder('이름 *').fill('신입이')
    host.get_by_placeholder('직급', exact=True).fill('사원')
    host.get_by_role('button', name='추가', exact=True).click()
    expect(host.get_by_text('신입이 님을 추가했어요')).to_be_visible()
    victim = B.locator('.cell').first.locator('.cell-name').inner_text()
    host.locator('.host-room .search-input').fill(victim)
    host.locator('.host-room .member-item').first.click()
    expect(host.get_by_text('명단에서 삭제할까요')).to_be_visible()
    shot(host, '19_host_remove_confirm')
    host.get_by_role('button', name='삭제', exact=True).click()
    expect(host.get_by_text(f'{victim} 님을 삭제했어요')).to_be_visible()
    shot(host, '20_host_roster')
    expect(B.get_by_role('button', name='작성 완료')).to_be_visible(timeout=12000)
    expect(B.locator('.cell.empty')).to_have_count(1)
    shot(B, '21_player_after_remove')
    fill_all(B)
    B.get_by_role('button', name='작성 완료').click()
    expect(B.get_by_text('작성을 마쳤어요')).to_be_visible()
    host.get_by_role('button', name='진행').click()

    time.sleep(4)  # 사회자 폴링 3초
    host.get_by_role('button', name=re.compile('현황')).click()
    shot(host, '08_host_status_filling')
    host.get_by_role('button', name='진행').click()

    # ---------- 시작 ----------
    host.get_by_role('button', name='게임 시작하기').click()
    expect(host.get_by_text('빈 칸이 랜덤으로 채워져요')).to_be_visible()
    shot(host, '09_start_confirm')
    host.get_by_role('button', name='게임 시작', exact=True).click()
    expect(host.get_by_text('진행 중', exact=True)).to_be_visible()

    # B 의 판에서 첫 가로줄 이름들을 호출 → B 1등
    time.sleep(9)
    expect(B.get_by_text('줄 완성')).to_be_visible()
    first_row = [B.locator('.cell').nth(i).locator('.cell-name').inner_text() for i in range(4)]
    first_row_sub = [B.locator('.cell').nth(i).locator('.cell-sub').inner_text() for i in range(4)]
    print('B row', first_row, first_row_sub)

    def call(name, sub):
        host.locator('.search-card .search-input').fill(name)
        items = host.locator('.search-card .member-item').filter(has_text=sub.split(' · ')[0]) if sub else host.locator('.search-card .member-item')
        items.first.click()
        expect(host.locator('.confirm-bar.show')).to_be_visible()
        host.get_by_role('button', name='호출 확정').click()
        host.wait_for_timeout(600)

    for i, (nm, sb) in enumerate(zip(first_row, first_row_sub)):
        call(nm, sb)
        if i == 1:
            shot(host, '10_host_after_calls')
        if i == 2:
            host.locator('.search-card .search-input').fill('ㅇ')
            host.locator('.search-card .member-item').first.click()
            shot(host, '11_host_selected_confirmbar')
            host.get_by_role('button', name='취소').click()

    # 직접 체크(2026-12-09): 불렸다고 자동으로 칠해지지 않음 → B 가 판에서 직접 눌러야 줄이 돼요
    B.reload()
    expect(B.locator('.cell.callable')).to_have_count(4, timeout=12000)
    expect(B.locator('.cell.marked')).to_have_count(0)
    shot(B, '12a_player_callable')
    for i in range(4):
        B.locator('.cell').nth(i).click()
        B.wait_for_timeout(300)

    expect(B.locator('.modal-title')).to_contain_text('1등', timeout=12000)
    shot(B, '13_player_win')

    expect(host.locator('.modal-title')).to_contain_text('1등', timeout=8000)
    shot(host, '12_host_winner_modal')
    host.get_by_role('button', name='나중에').click()
    B.get_by_role('button', name='확인').click()
    shot(B, '14_player_board_after')

    host.get_by_role('button', name=re.compile('현황')).click()
    shot(host, '15_host_status_playing')
    host.get_by_role('button', name='진행').click()

    # 조기 종료
    host.get_by_role('button', name='이 판 종료').click()
    host.get_by_role('button', name='종료', exact=True).click()
    expect(host.get_by_text('1판 결과')).to_be_visible()
    shot(host, '16_host_ended')
    expect(D.get_by_text('1판 결과')).to_be_visible(timeout=12000)
    shot(D, '17_player_ended')
    D.get_by_role('button', name='닫기').click()  # 결과 창 X
    expect(D.get_by_role('button', name='이전 결과 보기')).to_be_visible()

    # 다음 판
    host.get_by_role('button', name=re.compile('2판 시작하기')).click()
    expect(host.get_by_text('판 작성 중')).to_be_visible()
    expect(D.get_by_text('판 채우기')).to_be_visible(timeout=12000)
    expect(D.get_by_text('0/16')).to_be_visible()

    # 데스크톱 사회자 레이아웃
    hd = b.new_context(viewport={'width': 1400, 'height': 900}).new_page()
    hd.goto(f'{BASE}/host/{room}')
    hd.get_by_placeholder('PIN').fill('1234')
    hd.get_by_role('button', name='확인').click()
    expect(hd.get_by_text('참가자 현황')).to_be_visible()
    hd.wait_for_timeout(500)
    hd.screenshot(path=f'{SHOTS}/18_host_desktop.png')

    print('PAGE ERRORS', errors)
    print('E2E DONE')
    b.close()
