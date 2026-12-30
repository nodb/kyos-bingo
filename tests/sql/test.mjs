import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
// 실행: npm run test:sql  (실제 Supabase 대신 PGlite(브라우저/Node용 Postgres)로 schema.sql 을 검증)
import assert from 'node:assert/strict';

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`
  create schema if not exists extensions;
  create role anon; create role authenticated;
  create publication supabase_realtime;
`);
await db.exec(fs.readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8'));

const rpc = async (fn, args) => {
  const keys = Object.keys(args);
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  const res = await db.query(sql, keys.map((k) => args[k]));
  return res.rows[0].r;
};
// 참가자가 판에서 불린 칸을 모두 눌러요 (마지막 응답을 돌려줘요)
const markAll = async (room, token) => {
  const s = await rpc('get_state', { p_room: room, p_token: token });
  const called = new Set(s.calls.map((c) => Number(c.member_id)));
  let last = null;
  for (const id of s.me.board.cells.map(Number)) {
    if (!called.has(id)) continue;
    last = await rpc('mark_cell', { p_room: room, p_token: token, p_target: id });
    if (last.place) break; // 우승하면 멈춰요 (3등이면 판이 끝나서 더 누를 수 없어요)
  }
  return last;
};
const expectErr = async (p, code) => {
  try { await p; assert.fail('expected ' + code); }
  catch (e) { assert.ok(String(e.message).includes(code), `expected ${code}, got ${e.message}`); }
};

// 20명 명단 (부서·직급이 비어 있으면 같은 팀·직급 제한이 없음 → 판 로직만 검증. 제한은 아래 별도 블록)
const roster = Array.from({ length: 20 }, (_, i) => ({ dept: '', name: `사람${i + 1}`, position: '' }));
roster.push({ dept: '', name: '사람1', position: '' }); // 동명이인
const { room_id: room, host_token: host } = await rpc('create_room', { p_title: '테스트', p_pin: '1234', p_members: JSON.stringify(roster) });
console.log('room', room);

let st = await rpc('get_state', { p_room: room.toLowerCase() });
const ids = st.members.map((m) => Number(m.id));
assert.equal(ids.length, 21);

// 호스트 로그인
assert.equal((await rpc('host_login', { p_room: room, p_pin: '0000' })).error, 'WRONG_PIN');
assert.equal((await rpc('host_login', { p_room: room, p_pin: '1234' })).host_token, host);
// 여러 번 틀려도 잠기지 않아요 (2026-12-09 잠금 없앰): 6번 틀린 뒤에도 맞는 PIN 으로 바로 들어가요
for (let i = 0; i < 6; i++) assert.equal((await rpc('host_login', { p_room: room, p_pin: '9999' })).error, 'WRONG_PIN');
assert.equal((await rpc('host_login', { p_room: room, p_pin: '1234' })).host_token, host);
// 예전에 잠겨 있던 방도 바로 들어가요
await db.query(`update room_secrets set locked_until = now() + interval '1 minute' where room_id = '${room}'`);
assert.equal((await rpc('host_login', { p_room: room, p_pin: '1234' })).host_token, host);

// 접속: A, B, C, D
const A = await rpc('claim_member', { p_room: room, p_member: ids[0] });
const B = await rpc('claim_member', { p_room: room, p_member: ids[1] });
const C = await rpc('claim_member', { p_room: room, p_member: ids[2] });
const D = await rpc('claim_member', { p_room: room, p_member: ids[3] });
// 중복 접속 차단
assert.equal((await rpc('claim_member', { p_room: room, p_member: ids[0] })).error, 'ALREADY_CLAIMED');

assert.equal(A.code, undefined); // 재접속 코드 없음
// 다른 기기에서 이어받기: 새 토큰, 옛 토큰 무효
const A2 = await rpc('claim_member', { p_room: room, p_member: ids[0], p_takeover: true });
assert.ok(A2.token && A2.token !== A.token);
st = await rpc('get_state', { p_room: room, p_token: A.token });
assert.equal(st.token_status, 'invalid');
st = await rpc('get_state', { p_room: room, p_token: A2.token });
assert.equal(st.token_status, 'ok'); assert.equal(Number(st.me.member_id), ids[0]);
assert.equal(st.me.code, undefined);
// 처음 접속은 전체 알림(version)을 올리지 않고, 이어받기만 올려요 (2026-12-11)
{
  const ver = async () => (await rpc('get_state', { p_room: room, p_token: null })).room.version;
  const v0 = await ver();
  const E = await rpc('claim_member', { p_room: room, p_member: ids[12] });
  assert.ok(E.token); assert.equal(await ver(), v0);
  await rpc('claim_member', { p_room: room, p_member: ids[12], p_takeover: true });
  assert.ok((await ver()) > v0);
  await rpc('host_reset_claim', { p_room: room, p_token: host, p_member: ids[12] });
}

// 판 검증
const others = (self) => ids.filter((x) => x !== self);
// 내 이름도 넣을 수 있어요 (2026-12-10)
assert.deepEqual(await rpc('save_board', { p_room: room, p_token: A2.token, p_cells: [ids[0], ...others(ids[0]).slice(0, 15)], p_ready: true }), { ok: true });
await expectErr(rpc('save_board', { p_room: room, p_token: A2.token, p_cells: [ids[1], ids[1], ...others(ids[0]).slice(2, 16)], p_ready: false }), 'DUPLICATE_NAME');
await expectErr(rpc('save_board', { p_room: room, p_token: A2.token, p_cells: [ids[1], ...Array(15).fill(null)], p_ready: true }), 'BOARD_INCOMPLETE');
await expectErr(rpc('save_board', { p_room: room, p_token: A2.token, p_cells: [ids[1]], p_ready: false }), 'BAD_BOARD_SIZE');
await expectErr(rpc('host_start_round', { p_room: room, p_token: A2.token }), 'NOT_HOST');

// A 와 B 는 같은 첫 줄 (공동 1등 시나리오), C 는 다른 판, D 는 판 미작성(자동 채움)
const row = [ids[4], ids[5], ids[6], ids[7]];
const fillA = [...row, ...ids.filter((x) => ![ids[0], ...row].includes(x)).slice(0, 12)];
const fillB = [...row, ...ids.filter((x) => ![ids[1], ...row].includes(x)).slice(0, 12)];
assert.deepEqual((await rpc('save_board', { p_room: room, p_token: A2.token, p_cells: fillA, p_ready: true })), { ok: true });
await rpc('save_board', { p_room: room, p_token: B.token, p_cells: fillB, p_ready: true });
const fillC = [ids[8], ids[9], ids[10], ids[11], ...Array(12).fill(null)];
await rpc('save_board', { p_room: room, p_token: C.token, p_cells: fillC, p_ready: false });

const start = await rpc('host_start_round', { p_room: room, p_token: host });
console.log('start', start);
assert.equal(start.players, 4); assert.equal(start.auto_filled, 2);
st = await rpc('get_state', { p_room: room, p_token: host });
for (const b of st.boards) {
  const cells = b.cells.map(Number);
  assert.equal(cells.length, 16); assert.ok(!cells.includes(null));
  assert.equal(new Set(cells).size, 16);
}
const cBoard = st.boards.find((b) => Number(b.member_id) === ids[2]).cells.map(Number);
assert.deepEqual(cBoard.slice(0, 4), [ids[8], ids[9], ids[10], ids[11]]);
await expectErr(rpc('save_board', { p_room: room, p_token: B.token, p_cells: fillB, p_ready: true }), 'ROUND_LOCKED');
await expectErr(rpc('host_end_round', { p_room: room, p_token: host }), 'NO_WINNER_YET');

// 호출: row. 호출만으로는 아무도 우승하지 않아요 (직접 눌러야 체크)
let r;
for (const x of row) r = await rpc('host_call', { p_room: room, p_token: host, p_member: x });
await expectErr(rpc('host_call', { p_room: room, p_token: host, p_member: row[0] }), 'ALREADY_CALLED');
assert.equal(r.seq, 4); assert.equal(r.place, undefined);
st = await rpc('get_state', { p_room: room });
assert.equal(st.winners.length, 0);
// 체크 검증: 안 불린 칸·내 판에 없는 칸·남의 토큰
await expectErr(rpc('mark_cell', { p_room: room, p_token: A2.token, p_target: fillA[5] }), 'NOT_CALLED');
await expectErr(rpc('mark_cell', { p_room: room, p_token: C.token, p_target: row[0] }), 'NOT_ON_BOARD');
await expectErr(rpc('mark_cell', { p_room: room, p_token: A.token, p_target: row[0] }), 'INVALID_TOKEN');
// B 가 세 칸만 누르면 아직 우승 아님, 같은 칸을 다시 눌러도 그대로
for (const x of row.slice(0, 3)) assert.deepEqual(await rpc('mark_cell', { p_room: room, p_token: B.token, p_target: x }), { ok: true, place: null });
assert.deepEqual(await rpc('mark_cell', { p_room: room, p_token: B.token, p_target: row[0] }), { ok: true, place: null });
// A 가 네 칸을 먼저 다 누름 → 1등, 그다음 B → 2등 (공동 순위 없음)
for (const x of row) r = await rpc('mark_cell', { p_room: room, p_token: A2.token, p_target: x });
assert.equal(r.place, 1); assert.equal(r.ended, false);
r = await rpc('mark_cell', { p_room: room, p_token: B.token, p_target: row[3] });
assert.equal(r.place, 2);
// 우승한 뒤의 체크는 순위를 바꾸지 않아요
st = await rpc('get_state', { p_room: room, p_token: A2.token });
assert.deepEqual(st.me.marks.map(Number).sort(), [...row].sort());
st = await rpc('get_state', { p_room: room, p_token: host });
assert.equal(st.boards.find((b) => Number(b.member_id) === ids[1]).marks.length, 4);

// C 의 첫 줄 호출 → C 가 눌러서 3등, 자동 종료
for (const x of [ids[8], ids[9], ids[10], ids[11]]) await rpc('host_call', { p_room: room, p_token: host, p_member: x });
r = await markAll(room, C.token);
console.log('after C row', r);
assert.equal(r.place, 3); assert.equal(r.ended, true);
await expectErr(rpc('mark_cell', { p_room: room, p_token: D.token, p_target: row[0] }), 'ROUND_NOT_PLAYING');
st = await rpc('get_state', { p_room: room, p_token: host });
assert.equal(st.round.status, 'ended'); assert.equal(st.round.end_reason, 'complete');
console.log('winners', st.winners);

// 다음 판: 2줄, 조기 종료
await rpc('host_next_round', { p_room: room, p_token: host, p_win_lines: 1, p_board_size: 3 });
st = await rpc('get_state', { p_room: room, p_token: B.token });
assert.equal(st.round.round_no, 2); assert.equal(st.me.board, null); assert.equal(st.history.length, 1);
await rpc('host_set_round', { p_room: room, p_token: host, p_win_lines: 1, p_board_size: 3 });
await rpc('host_start_round', { p_room: room, p_token: host });
st = await rpc('get_state', { p_room: room, p_token: host });
const bb = st.boards.map((b) => b.cells.map(Number));
assert.equal(bb[0].length, 9);
// 첫 판의 대각선 호출
const first = bb[0];
for (const x of [first[0], first[4], first[8]]) await rpc('host_call', { p_room: room, p_token: host, p_member: x });
{ // 그 판의 주인이 직접 눌러야 1등
  const tok = { [ids[0]]: A2.token, [ids[1]]: B.token, [ids[2]]: C.token, [ids[3]]: D.token }[Number(st.boards[0].member_id)];
  r = await markAll(room, tok);
}
assert.equal(r.place, 1);
if (!r.ended) {
  await rpc('host_end_round', { p_room: room, p_token: host });
  st = await rpc('get_state', { p_room: room });
  assert.equal(st.round.end_reason, 'early');
}

// 접속 초기화 후 같은 판으로 복귀
await rpc('host_reset_claim', { p_room: room, p_token: host, p_member: ids[2] });
st = await rpc('get_state', { p_room: room, p_token: C.token });
assert.equal(st.token_status, 'invalid');
const C2 = await rpc('claim_member', { p_room: room, p_member: ids[2] });
assert.ok(C2.token);

// 이어받기는 판을 그대로 유지
const C3 = await rpc('claim_member', { p_room: room, p_member: ids[2], p_takeover: true });
st = await rpc('get_state', { p_room: room, p_token: C3.token });
assert.equal(st.token_status, 'ok'); assert.ok(st.me.board);
st = await rpc('get_state', { p_room: room, p_token: C2.token });
assert.equal(st.token_status, 'invalid');

// 권한: anon 으로 테이블 직접 조회 불가 / 헬퍼 함수 실행 불가
await db.exec('set role anon');
await expectErr(db.query('select * from public.claims'), 'permission denied').catch(async () => {
  const q = await db.query('select * from public.claims'); assert.equal(q.rows.length, 0);
});
await expectErr(db.query(`select public._bump('${room}')`), 'permission denied');
const ok = await db.query(`select public.get_state('${room}', null) as r`);
assert.ok(ok.rows[0].r.room);
// 방 찾기: anon 도 목록을 볼 수 있고, 토큰·PIN 은 들어 있지 않아요
const lr = (await db.query('select public.list_rooms() as r')).rows[0].r;
const mine = lr.find((x) => x.id === room);
assert.ok(mine); assert.equal(mine.members, st.members.filter((m) => !m.removed).length);
assert.ok(mine.claimed >= 1 && mine.claimed <= mine.members);
assert.ok(mine.status); assert.ok(mine.round_no >= 1);
assert.ok(!/token|pin/i.test(JSON.stringify(lr)));
await db.exec('reset role');

await rpc('host_delete_room', { p_room: room, p_token: host });
assert.equal((await db.query('select count(*)::int c from members')).rows[0].c, 0);
console.log('ALL TESTS PASSED');

// ---------- 명단 편집 ----------
{
  const roster2 = Array.from({ length: 18 }, (_, i) => ({ dept: '', name: `M${i + 1}`, position: '' }));
  const { room_id: rm, host_token: ht } = await rpc('create_room', { p_title: '', p_pin: '1111', p_members: JSON.stringify(roster2) });
  let s = await rpc('get_state', { p_room: rm });
  assert.equal(s.room.title, '교스빙고');
  const mid = s.members.map((m) => Number(m.id));
  const add = await rpc('host_add_member', { p_room: rm, p_token: ht, p_dept: '신규팀', p_name: '추가인', p_position: '사원' });
  assert.ok(add.member_id);
  await expectErr(rpc('host_add_member', { p_room: rm, p_token: ht, p_dept: '신규팀', p_name: '추가인', p_position: '사원' }), 'DUPLICATE_MEMBER');
  await expectErr(rpc('host_add_member', { p_room: rm, p_token: ht, p_dept: '', p_name: ' ', p_position: '' }), 'NAME_REQUIRED');
  const P = await rpc('claim_member', { p_room: rm, p_member: mid[0] });
  const Q = await rpc('claim_member', { p_room: rm, p_member: mid[1] });
  // P 의 판에 mid[1] 포함 + 완료
  const cellsP = mid.filter((x) => x !== mid[0]).slice(0, 16);
  await rpc('save_board', { p_room: rm, p_token: P.token, p_cells: cellsP, p_ready: true });
  const rem = await rpc('host_remove_member', { p_room: rm, p_token: ht, p_member: mid[1] });
  assert.equal(rem.boards_affected, 1);
  s = await rpc('get_state', { p_room: rm, p_token: P.token });
  assert.equal(s.me.board.ready, false);
  assert.ok(s.me.board.cells.includes(null) && !s.me.board.cells.map(Number).includes(mid[1]));
  assert.equal(s.members.find((m) => Number(m.id) === mid[1]).removed, true);
  s = await rpc('get_state', { p_room: rm, p_token: Q.token });
  assert.equal(s.token_status, 'invalid');
  await expectErr(rpc('claim_member', { p_room: rm, p_member: mid[1] }), 'MEMBER_NOT_FOUND');
  await expectErr(rpc('save_board', { p_room: rm, p_token: P.token, p_cells: [mid[1], ...Array(15).fill(null)], p_ready: false }), 'MEMBER_NOT_FOUND');
  // 18 - 1 + 1 = 18 명 → 시작 가능, 랜덤 채움에 삭제된 사람 없음
  await rpc('host_start_round', { p_room: rm, p_token: ht });
  s = await rpc('get_state', { p_room: rm, p_token: ht });
  assert.ok(!s.boards[0].cells.map(Number).includes(mid[1]));
  await expectErr(rpc('host_add_member', { p_room: rm, p_token: ht, p_dept: '', p_name: 'X', p_position: '' }), 'ROSTER_LOCKED');
  await expectErr(rpc('host_remove_member', { p_room: rm, p_token: ht, p_member: mid[2] }), 'ROSTER_LOCKED');
  await expectErr(rpc('host_call', { p_room: rm, p_token: ht, p_member: mid[1] }), 'MEMBER_NOT_FOUND');
  console.log('ROSTER EDIT TESTS PASSED');
}

// ---------- 같은 팀·같은 직급: 권장만 (저장은 허용, 자동 채움은 권장 대상 우선) ----------
{
  // 팀 A·B·C 각 10명, 직급은 사원/대리 번갈아
  const roster3 = [];
  for (const t of ['A', 'B', 'C']) for (let i = 0; i < 10; i++) roster3.push({ dept: t, name: `${t}${i}`, position: i % 2 ? '대리' : '사원' });
  const { room_id: rm, host_token: ht } = await rpc('create_room', { p_title: '', p_pin: '1111', p_members: JSON.stringify(roster3) });
  const s0 = await rpc('get_state', { p_room: rm });
  const m = s0.members.map((x) => ({ ...x, id: Number(x.id) }));
  const meA = m.find((x) => x.name === 'A0'); // A팀 사원
  const ok = m.filter((x) => x.dept !== 'A' && x.position !== '사원'); // B·C 대리 10명
  const sameTeam = m.find((x) => x.name === 'A1'); // 같은 팀 다른 직급
  const sameRank = m.find((x) => x.name === 'B0'); // 다른 팀 같은 직급
  assert.equal(ok.length, 10);
  const P = await rpc('claim_member', { p_room: rm, p_member: meA.id });
  await rpc('host_set_round', { p_room: rm, p_token: ht, p_win_lines: 1, p_board_size: 3 });
  const nine = ok.slice(0, 9).map((x) => x.id);
  assert.deepEqual(await rpc('save_board', { p_room: rm, p_token: P.token, p_cells: [sameTeam.id, ...nine.slice(1)], p_ready: false }), { ok: true });
  assert.deepEqual(await rpc('save_board', { p_room: rm, p_token: P.token, p_cells: [sameRank.id, ...nine.slice(1)], p_ready: false }), { ok: true });
  assert.deepEqual(await rpc('save_board', { p_room: rm, p_token: P.token, p_cells: nine, p_ready: true }), { ok: true });
  // 판 미작성자 자동 채움도 제한을 지킴 (3×3 → 고를 수 있는 사람 10명 ≥ 9칸)
  const meB = m.find((x) => x.name === 'B3'); // B팀 대리 → 가능: A·C 사원 10명
  const Q = await rpc('claim_member', { p_room: rm, p_member: meB.id });
  await rpc('host_start_round', { p_room: rm, p_token: ht });
  let s = await rpc('get_state', { p_room: rm, p_token: Q.token });
  const qCells = s.me.board.cells.map(Number);
  assert.equal(qCells.length, 9);
  for (const id of qCells) {
    const t = m.find((x) => x.id === id);
    assert.ok(t.dept !== 'B' && t.position !== '대리', `auto-fill should prefer recommended, got ${t.name}`);
  }
  // 4×4 처럼 고를 수 있는 사람이 모자라면 나머지로 채워서 빈 칸이 없게
  await rpc('host_call', { p_room: rm, p_token: ht, p_member: nine[0] });
  for (const id of nine.slice(1, 3)) await rpc('host_call', { p_room: rm, p_token: ht, p_member: id });
  assert.equal((await markAll(rm, P.token)).place, 1);
  s = await rpc('get_state', { p_room: rm });
  if (s.round.status === 'playing') await rpc('host_end_round', { p_room: rm, p_token: ht }); // P 가 첫 줄로 1등
  s = await rpc('get_state', { p_room: rm });
  assert.equal(s.round.status, 'ended');
  {
    await rpc('host_next_round', { p_room: rm, p_token: ht, p_win_lines: 1, p_board_size: 4 });
    await rpc('host_start_round', { p_room: rm, p_token: ht });
    s = await rpc('get_state', { p_room: rm, p_token: P.token });
    const pc = s.me.board.cells.map(Number);
    assert.equal(pc.length, 16); assert.ok(!pc.includes(0) && !pc.includes(NaN));
    const okIds = new Set(ok.map((x) => x.id));
    assert.equal(pc.filter((id) => okIds.has(id)).length, 10); // 가능한 10명은 모두 먼저 들어감
  }
  console.log('PICK RECOMMEND TESTS PASSED');
}

// ---------- 무대(큰 화면): 카운트다운, 발표, 보기 전환 ----------
{
  const roster4 = Array.from({ length: 12 }, (_, i) => ({ dept: '', name: `S${i + 1}`, position: '' }));
  const { room_id: rm, host_token: ht } = await rpc('create_room', { p_title: '', p_pin: '1111', p_members: JSON.stringify(roster4) });
  let s = await rpc('get_state', { p_room: rm });
  const mid = s.members.map((x) => Number(x.id));
  assert.equal(s.room.stage_view, 'auto'); assert.equal(s.room.stage_replay, 0);
  assert.equal(s.round.announced_place, 0); assert.equal(s.round.countdown_ms, 0);
  await rpc('host_set_round', { p_room: rm, p_token: ht, p_win_lines: 1, p_board_size: 3 });
  const P = await rpc('claim_member', { p_room: rm, p_member: mid[0] });
  const Q = await rpc('claim_member', { p_room: rm, p_member: mid[1] });
  const row = [mid[4], mid[5], mid[6]];
  const rest = (me) => mid.filter((x) => x !== me && !row.includes(x));
  await rpc('save_board', { p_room: rm, p_token: P.token, p_cells: [...row, ...rest(mid[0]).slice(0, 6)], p_ready: true });
  await rpc('save_board', { p_room: rm, p_token: Q.token, p_cells: [...rest(mid[1]).slice(0, 6), ...row], p_ready: true });
  await expectErr(rpc('host_announce', { p_room: rm, p_token: ht }), 'NOTHING_TO_ANNOUNCE');

  // 카운트다운 5초: 그동안 호출 불가
  await rpc('host_start_round', { p_room: rm, p_token: ht, p_countdown: 5 });
  s = await rpc('get_state', { p_room: rm });
  assert.ok(s.round.countdown_ms > 4000 && s.round.countdown_ms <= 5000, `countdown_ms ${s.round.countdown_ms}`);
  await expectErr(rpc('host_call', { p_room: rm, p_token: ht, p_member: row[0] }), 'COUNTDOWN');
  await db.exec(`update rounds set countdown_until = now() - interval '1 second' where room_id = '${rm}'`);
  s = await rpc('get_state', { p_room: rm });
  assert.equal(s.round.countdown_ms, 0);

  // 카운트다운 중에는 체크도 안 돼요 (호출이 없으니 위에서 확인 생략)
  // Q 가 먼저 눌러 1등, P 가 2등 → 발표하기로 한 등수씩 공개
  for (const x of row) await rpc('host_call', { p_room: rm, p_token: ht, p_member: x });
  assert.equal((await markAll(rm, Q.token)).place, 1);
  assert.equal((await markAll(rm, P.token)).place, 2);
  s = await rpc('get_state', { p_room: rm });
  assert.equal(s.round.announced_place, 0);
  assert.equal((await rpc('host_announce', { p_room: rm, p_token: ht })).place, 1);
  s = await rpc('get_state', { p_room: rm });
  assert.equal(s.round.announced_place, 1);
  assert.equal((await rpc('host_announce', { p_room: rm, p_token: ht })).place, 2);
  await expectErr(rpc('host_announce', { p_room: rm, p_token: ht }), 'NOTHING_TO_ANNOUNCE');
  await expectErr(rpc('host_announce', { p_room: rm, p_token: P.token }), 'NOT_HOST');

  // 무대 보기 전환
  const v0 = s.room.version;
  await rpc('host_stage', { p_room: rm, p_token: ht, p_cmd: 'qr' });
  await rpc('host_stage', { p_room: rm, p_token: ht, p_cmd: 'replay' });
  s = await rpc('get_state', { p_room: rm });
  assert.equal(s.room.stage_view, 'qr'); assert.equal(s.room.stage_replay, 1); assert.ok(s.room.version > v0);
  // 확인(spin): 마지막 호출 번호를 기록 → 다음 호출 전까지 무대가 이름을 돌려요
  assert.equal(s.round.spin_seq, 0);
  await rpc('host_stage', { p_room: rm, p_token: ht, p_cmd: 'spin' });
  s = await rpc('get_state', { p_room: rm });
  assert.equal(s.round.spin_seq, s.calls[s.calls.length - 1].seq);
  await expectErr(rpc('host_stage', { p_room: rm, p_token: ht, p_cmd: 'nope' }), 'BAD_STAGE_CMD');
  await expectErr(rpc('host_stage', { p_room: rm, p_token: P.token, p_cmd: 'auto' }), 'NOT_HOST');

  // 다음 판: 발표 등수 초기화, 카운트다운 없이 시작하면 바로 호출 가능
  await rpc('host_end_round', { p_room: rm, p_token: ht });
  await rpc('host_next_round', { p_room: rm, p_token: ht, p_win_lines: 1, p_board_size: 3 });
  s = await rpc('get_state', { p_room: rm });
  assert.equal(s.round.announced_place, 0);
  assert.equal(s.round.spin_seq, 0);
  await rpc('host_start_round', { p_room: rm, p_token: ht });
  s = await rpc('get_state', { p_room: rm });
  assert.equal(s.round.countdown_ms, 0);
  await rpc('host_call', { p_room: rm, p_token: ht, p_member: row[0] });
  console.log('STAGE TESTS PASSED');
}
