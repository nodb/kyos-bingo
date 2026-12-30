// 부하 테스트: 실제 Supabase 에 가짜 이름 방을 만들어 참가자 N명(기본 60)을 흉내 내요. 끝나면 방을 지워요.
// 실행: node --use-system-ca tests/load/run.mjs [참가자 수=60] [호출 수=25] [호출 간격 ms=4000]
// .env 의 VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY 를 써요.
// 참가자 한 명 = 실제 폰처럼: 웹소켓 1개(Realtime 알림 + Presence), 8초 폴링, 알림 오면 0.05~0.4초 뒤 get_state,
// 판 저장 여러 번(자동 저장 흉내), 불린 칸은 0.5~2.5초 뒤 직접 눌러요(mark_cell). 사회자 3초 폴링, 큰 화면 2초 폴링 + 0.4초 version 확인.
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(fs.readFileSync(new URL('../../.env', import.meta.url), 'utf8')
  .split(/\r?\n/).filter((l) => l.includes('=')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const URL_ = env.VITE_SUPABASE_URL; const KEY = env.VITE_SUPABASE_ANON_KEY;
const N = Number(process.argv[2] || 60);
const CALLS = Number(process.argv[3] || 25);
const GAP = Number(process.argv[4] || 4000);
const ROSTER = Math.max(N + 4, 64);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const now = () => performance.now();
const stats = {}; // name → [ms]
const errors = {}; // name:code → count
let phase = '준비'; const slow = {}; // 단계별 2초 넘은 요청 수
const rec = (k, ms) => { (stats[k] ||= []).push(ms); if (ms > 2000) slow[phase] = (slow[phase] || 0) + 1; };
const err = (k, e) => { const c = `${k}: ${e?.message || e?.code || e}`; errors[c] = (errors[c] || 0) + 1; };
const pct = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))]; };
const summary = (k) => { const a = stats[k] || []; return a.length ? `${k.padEnd(28)} n=${String(a.length).padStart(5)}  p50=${pct(a, 50).toFixed(0).padStart(5)}ms  p95=${pct(a, 95).toFixed(0).padStart(5)}ms  max=${Math.max(...a).toFixed(0).padStart(5)}ms` : `${k.padEnd(28)} n=0`; };

const mk = () => createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const base = mk();
async function rpc(client, fn, args, label = fn) {
  const t = now();
  const { data, error } = await client.rpc(fn, args);
  rec(label, now() - t);
  if (error) { err(label, error); throw error; }
  return data;
}

let bytes = 0; let bytesN = 0;
async function getState(client, room, token, label) {
  const t = now();
  const { data, error } = await client.rpc('get_state', { p_room: room, p_token: token });
  rec(label, now() - t);
  if (error) { err(label, error); return null; }
  bytes += JSON.stringify(data).length; bytesN++;
  return data;
}

const teams = ['가팀', '나팀', '다팀', '라팀', '마팀', '바팀'];
const positions = ['사원', '대리', '과장', '차장'];
const members = Array.from({ length: ROSTER }, (_, i) => ({ dept: teams[i % teams.length], name: `테스트${String(i + 1).padStart(2, '0')}`, position: positions[i % positions.length] }));

let room; let host;
const callAt = new Map(); // seq → host_call 응답 시각
const deliver = {}; // seq → { rt: [ms], seen: [ms] }
const clients = [];
let stop = false;

async function main() {
  console.log(`참가자 ${N}명, 명단 ${ROSTER}명, 호출 ${CALLS}번(${GAP}ms 간격)`);
  const cr = await rpc(base, 'create_room', { p_title: '부하테스트(자동 삭제)', p_pin: '1234', p_members: members });
  room = cr.room_id; host = cr.host_token;
  console.log('방', room);
  const st0 = await getState(base, room, host, 'get_state(host)');
  const ids = st0.members.map((m) => Number(m.id));

  // 사회자(3초 폴링) · 큰 화면(2초 폴링 + 0.4초 version)
  const hostC = mk(); const stageC = mk(); clients.push(hostC, stageC);
  let presenceMax = 0;
  const hostCh = hostC.channel(`room:${room}`, { config: { presence: { key: 'viewer-host' } } })
    .on('presence', { event: 'sync' }, () => { presenceMax = Math.max(presenceMax, Object.keys(hostCh.presenceState()).filter((k) => /^\d+$/.test(k)).length); })
    .subscribe();
  (async () => { while (!stop) { await getState(hostC, room, host, 'get_state(host 3s)'); await sleep(3000); } })();
  (async () => { while (!stop) { await getState(stageC, room, host, 'get_state(stage 2s)'); await sleep(2000); } })();
  let lastVer = null;
  (async () => {
    while (!stop) {
      const t = now(); const { data, error } = await stageC.from('rooms').select('version').eq('id', room).maybeSingle();
      rec('rooms.version(stage 0.4s)', now() - t); if (error) err('rooms.version', error);
      if (data && lastVer !== null && data.version !== lastVer) getState(stageC, room, host, 'get_state(stage 2s)');
      if (data) lastVer = data.version;
      await sleep(400);
    }
  })();

  // 참가자 N명: 접속(동시에), 웹소켓·Presence, 폴링
  const players = [];
  let subscribed = 0; let chErr = 0;
  phase = '접속'; const tJoin = now();
  await Promise.all(Array.from({ length: N }, async (_, i) => {
    await sleep(rand(0, 3000)); // QR 찍는 시간이 조금씩 달라요
    const c = mk(); clients.push(c);
    const me = ids[i];
    const p = { i, c, me, token: null, state: null, marked: new Set(), pending: new Set(), seenSeq: 0 };
    players.push(p);
    try { p.token = (await rpc(c, 'claim_member', { p_room: room, p_member: me })).token; } catch { return; }
    const refresh = async (why) => {
      const s = await getState(c, room, p.token, `get_state(player ${why})`);
      if (!s) return;
      p.state = s;
      const maxSeq = Math.max(0, ...(s.calls || []).map((x) => Number(x.seq)));
      if (maxSeq > p.seenSeq) {
        for (let q = p.seenSeq + 1; q <= maxSeq; q++) if (callAt.has(q)) (deliver[q] ||= { rt: [], seen: [] }).seen.push(now() - callAt.get(q));
        p.seenSeq = maxSeq;
      }
      tapCalled(p);
    };
    p.refresh = refresh;
    const ch = c.channel(`room:${room}`, { config: { presence: { key: String(me) } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${room}` }, () => {
        const seq = callAt.size; if (seq && callAt.has(seq)) (deliver[seq] ||= { rt: [], seen: [] }).rt.push(now() - callAt.get(seq));
        setTimeout(() => refresh('알림'), rand(50, 400));
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') { subscribed++; await ch.track({ at: Date.now() }); }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { chErr++; err('realtime', status); }
      });
    await refresh('처음');
    (async () => { while (!stop) { await sleep(8000); await refresh('8s'); } })();
  }));
  rec('접속 전체(첫 claim~마지막)', now() - tJoin);
  phase = '접속 후 대기';
  await sleep(3000);
  console.log(`접속 ${players.filter((p) => p.token).length}/${N}, 웹소켓 구독 ${subscribed}, 구독 오류 ${chErr}, 사회자가 본 Presence 최대 ${presenceMax}`);

  phase = '판 작성';
  // 판 채우기: 자동 저장 6번(0.5~2초 간격) 후 작성 완료
  await Promise.all(players.filter((p) => p.token).map(async (p) => {
    const pool = [...ids].sort(() => Math.random() - 0.5).slice(0, 16);
    const cells = Array(16).fill(null);
    for (let k = 0; k < 6; k++) {
      await sleep(rand(500, 2000));
      for (let j = 0; j < 3; j++) { const x = cells.indexOf(null); if (x >= 0) cells[x] = pool[x]; }
      try { await rpc(p.c, 'save_board', { p_room: room, p_token: p.token, p_cells: cells, p_ready: false }, 'save_board'); } catch {}
    }
    try { await rpc(p.c, 'save_board', { p_room: room, p_token: p.token, p_cells: pool, p_ready: true }, 'save_board'); } catch {}
  }));
  console.log('판 작성 완료');

  // 동시 조회 폭주: N명이 한꺼번에 get_state
  phase = '동시 폭주'; const tb = now();
  await Promise.all(players.filter((p) => p.token).map((p) => getState(p.c, room, p.token, 'get_state(동시 폭주)')));
  rec('동시 폭주 전체', now() - tb);

  await rpc(base, 'host_set_round', { p_room: room, p_token: host, p_win_lines: 3, p_board_size: 4 }).catch(() => {});
  await rpc(base, 'host_start_round', { p_room: room, p_token: host, p_countdown: 0 });
  await sleep(2500);
  console.log('게임 시작'); phase = '호출·체크';

  // 호출: 판에 많이 들어간 이름부터 섞어서
  const order = [...ids].sort(() => Math.random() - 0.5);
  let ended = false;
  for (let k = 0; k < CALLS && !ended; k++) {
    const target = order[k];
    try {
      const r = await rpc(base, 'host_call', { p_room: room, p_token: host, p_member: target });
      callAt.set(Number(r.seq), now());
    } catch (e) { if (String(e.message).includes('ROUND')) ended = true; }
    await sleep(GAP);
    const s = await getState(base, room, host, 'get_state(host)');
    if (s?.round?.status === 'ended') ended = true;
  }
  await sleep(6000);
  const fin = await getState(base, room, host, 'get_state(host)');
  console.log(`호출 ${callAt.size}번, 판 상태 ${fin?.round?.status}, 순위 ${fin?.winners?.length ?? 0}명`);

  // 결과
  stop = true;
  console.log('\n=== 응답 시간 (클라이언트 → Supabase 왕복) ===');
  for (const k of Object.keys(stats).sort()) console.log(summary(k));
  console.log(`get_state 응답 크기 평균 ${(bytes / Math.max(1, bytesN) / 1024).toFixed(1)}KB`);
  console.log('\n=== 호출 → 참가자 폰 반영 ===');
  const alive = players.filter((p) => p.token).length;
  const rtAll = []; const seenAll = []; let full = 0;
  for (const [seq, d] of Object.entries(deliver)) { rtAll.push(...d.rt); seenAll.push(...d.seen); if (d.seen.length >= alive) full++; }
  console.log(`Realtime 알림 도착: 호출당 평균 ${(rtAll.length / Math.max(1, callAt.size)).toFixed(1)}/${alive}명, p50 ${pct(rtAll, 50).toFixed(0)}ms, p95 ${pct(rtAll, 95).toFixed(0)}ms`);
  console.log(`화면에 호출 표시(알림 또는 폴링 후 get_state): p50 ${pct(seenAll, 50).toFixed(0)}ms, p95 ${pct(seenAll, 95).toFixed(0)}ms, max ${Math.max(...seenAll).toFixed(0)}ms, 전원 반영된 호출 ${full}/${callAt.size}`);
  console.log('\n=== 2초 넘은 요청 (단계별) ===');
  console.log(Object.entries(slow).map(([k, v]) => `  ${k}: ${v}`).join('\n') || '  없음');
  console.log('\n=== 오류 ===');
  const ek = Object.entries(errors);
  console.log(ek.length ? ek.map(([k, v]) => `${k} × ${v}`).join('\n') : '없음');
}

function tapCalled(p) {
  const s = p.state; if (!s?.me?.board || s.round?.status !== 'playing') return;
  const called = new Set((s.calls || []).map((x) => Number(x.member_id)));
  for (const k of (s.me.marks || [])) p.marked.add(Number(k));
  for (const id of (s.me.board.cells || []).map(Number)) {
    if (!called.has(id) || p.marked.has(id) || p.pending.has(id)) continue;
    p.pending.add(id);
    setTimeout(async () => {
      try { await rpc(p.c, 'mark_cell', { p_room: room, p_token: p.token, p_target: id }); p.marked.add(id); }
      catch (e) { if (!/ROUND|ALREADY/.test(e.message)) {} }
      p.pending.delete(id);
    }, rand(500, 2500));
  }
}

try { await main(); } catch (e) { console.error('중단:', e.message || e); }
finally {
  stop = true;
  if (room && host) { try { await base.rpc('host_delete_room', { p_room: room, p_token: host }); console.log(`\n테스트 방 ${room} 삭제했어요`); } catch (e) { console.log('방 삭제 실패', e.message); } }
  await Promise.all(clients.map((c) => c.removeAllChannels().catch(() => {})));
  setTimeout(() => process.exit(0), 500);
}
