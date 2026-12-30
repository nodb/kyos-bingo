import { useEffect, useMemo, useRef, useState } from 'react';
import { useRoom } from '../lib/useRoom';
import { rpc, errorMessage } from '../lib/api';
import { store, playerKey } from '../lib/storage';
import { analyze, pickBlocked, PLACE_LABEL } from '../lib/bingo';
import { go } from '../lib/nav';
import MemberSearch from '../components/MemberSearch';
import TeamPicker from '../components/TeamPicker';
import Board from '../components/Board';
import { TeamProvider } from '../lib/teams';
import { useCountdown } from '../lib/derive';
import { Modal, Toasts, useToasts, useDebouncedCallback, memberTitle, memberFull, BrandMark, Icon } from '../components/ui';
import '../player.css';

export default function Player({ roomId }) {
  const [auth, setAuth] = useState(() => store.get(playerKey(roomId)));
  const [notice, setNotice] = useState('');
  const [toasts, toast] = useToasts();
  const room = useRoom(roomId, auth?.token, {
    pollMs: 8000,
    presenceKey: auth?.memberId ? String(auth.memberId) : null,
  });
  const { state } = room;

  // 참가자 화면은 크림 바탕(네오 브루탈리즘) → 브라우저 상단 색도 맞춰요
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return undefined;
    const prev = meta.getAttribute('content');
    meta.setAttribute('content', '#fff3d6');
    return () => meta.setAttribute('content', prev);
  }, []);

  // 다른 기기에서 재접속했거나 사회자가 초기화한 경우
  useEffect(() => {
    if (auth && state && state._token === auth.token && state.token_status === 'invalid') {
      store.del(playerKey(roomId));
      setAuth(null);
      setNotice('다른 기기에서 같은 이름으로 이어서 접속했거나, 사회자가 접속을 초기화(또는 명단에서 삭제)했어요. 본인이라면 이름을 다시 선택해 주세요.');
    }
  }, [auth, state, roomId]);

  const login = (res) => {
    const a = { token: res.token, memberId: Number(res.member_id) };
    store.set(playerKey(roomId), a);
    setAuth(a);
    setNotice('');
  };

  if (room.roomGone) {
    return (
      <div className="page narrow nb">
        <div className="card center-text"><h2>방을 찾을 수 없어요</h2><p className="muted">QR 코드를 다시 찍어 주세요.</p>
          <button className="btn" onClick={() => go('/')}>처음으로</button></div>
      </div>
    );
  }
  if (!state) return <div className="page center muted nb">불러오는 중…</div>;

  const me = state._token && auth && state._token === auth.token ? state.me : null;
  if (!auth || !me) {
    return (
      <TeamProvider members={state.members}>
        <JoinView roomId={roomId} state={state} notice={notice} onLogin={login} refresh={room.refresh} toast={toast} toasts={toasts} waiting={!!auth} />
      </TeamProvider>
    );
  }
  return (
    <TeamProvider members={state.members}>
      <Game roomId={roomId} token={auth.token} state={state} me={me} toast={toast} toasts={toasts} connected={room.connected} refresh={room.refresh} />
    </TeamProvider>
  );
}

/* ------------------------------------------------------------------ */
/* 입장: 본인 이름 검색                                                  */
/* ------------------------------------------------------------------ */
function JoinView({ roomId, state, notice, onLogin, refresh, toast, toasts, waiting }) {
  const [pick, setPick] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  if (waiting) return <div className="page center muted nb">불러오는 중…</div>;

  // 처음 접속은 바로, 이미 접속 중인 이름은 확인 후 이어받기(예전 기기는 자동으로 끊겨요)
  const claim = async (takeover) => {
    setBusy(true); setErr('');
    try {
      const res = await rpc('claim_member', { p_room: roomId, p_member: pick.id, p_takeover: takeover });
      setPick(null);
      toast(takeover ? '이 기기로 이어서 접속했어요' : '접속했어요', 'ok');
      onLogin(res);
    } catch (e) {
      setErr(errorMessage(e));
      refresh();
    } finally { setBusy(false); }
  };

  return (
    <div className="page narrow nb">
      <button className="link-btn back-link" onClick={() => go('/')}>
        <Icon name="chevron-left" />처음으로
      </button>
      <header className="hero small">
        <BrandMark size={44} />
        <h1>{state.room.title}</h1>
        <p className="muted">본인 이름을 찾아서 선택해 주세요</p>
      </header>
      {notice && <div className="alert">{notice}</div>}
      <div className="card search-card">
        <MemberSearch
          members={state.members.filter((m) => !m.removed)}
          autoFocus
          sortByName
          placeholder="내 이름 검색 (초성 가능: ㄱㅁㅅ)"
          onPick={(m) => { setPick(m); setErr(''); }}
          status={(m) => (m.claimed ? { label: '접속 중', pill: 'pill-muted' } : null)}
        />
      </div>

      <Modal
        open={!!pick && !pick.claimed}
        onClose={() => setPick(null)}
        title="이 이름으로 접속할까요?"
        actions={<>
          <button className="btn btn-ghost" onClick={() => setPick(null)}>취소</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => claim(false)}>접속하기</button>
        </>}
      >
        <p className="big-text">{memberFull(pick)}</p>
        <p className="muted small">본인이 맞는지 부서·직급을 꼭 확인해 주세요. 이 브라우저로 다시 열면 자동으로 이어져요.</p>
        {err && <div className="alert">{err}</div>}
      </Modal>

      <Modal
        open={!!pick && pick.claimed}
        onClose={() => setPick(null)}
        title="이미 접속 중인 이름이에요"
        actions={<>
          <button className="btn btn-ghost" onClick={() => setPick(null)}>취소</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => claim(true)}>이어서 하기</button>
        </>}
      >
        <p className="big-text">{memberFull(pick)}</p>
        <p className="muted small">본인이라면 이 기기로 이어서 할 수 있어요. 작성한 판은 그대로이고, 먼저 접속한 기기는 접속이 끊겨요.</p>
        {err && <div className="alert">{err}</div>}
      </Modal>
      <Toasts toasts={toasts} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 게임 화면                                                            */
/* ------------------------------------------------------------------ */
function Game({ roomId, token, state, me, toast, toasts, connected, refresh }) {
  const { round, members } = state;
  const myId = Number(me.member_id);
  const [celebrate, setCelebrate] = useState(null);
  const [pulseId, setPulseId] = useState(null);
  const [pop, setPop] = useState(null); // 새 호출 알림 { seq, id, hit }
  const [showResults, setShowResults] = useState(false); // 판 결과 창 (판이 끝나면 자동으로 열려요)
  const [shake, setShake] = useState(null); // 아직 안 불린 칸을 눌렀을 때 { i, k }
  // 직접 체크(2026-12-09): 서버 me.marks + 방금 누른 칸(응답 전 낙관적 반영)
  const [localMarks, setLocalMarks] = useState(() => ({ round: round.id, ids: new Set() }));

  const byId = useMemo(() => new Map(members.map((m) => [Number(m.id), m])), [members]);
  const dupNames = useMemo(() => {
    const c = {};
    members.forEach((m) => { c[m.name] = (c[m.name] || 0) + 1; });
    return new Set(Object.keys(c).filter((k) => c[k] > 1));
  }, [members]);
  const calledSet = useMemo(() => new Set(state.calls.map((c) => Number(c.member_id))), [state.calls]);
  const myCells = me.board ? me.board.cells.map((x) => (x == null ? null : Number(x))) : null;
  const myPlace = state.winners.find((w) => Number(w.member_id) === myId)?.place;
  const lastCall = state.calls[state.calls.length - 1];
  const serverMarks = me.marks;
  const markedSet = useMemo(() => {
    const s = new Set((serverMarks || []).map(Number));
    if (localMarks.round === round.id) localMarks.ids.forEach((id) => s.add(id));
    return s;
  }, [serverMarks, localMarks, round.id]);

  const tapCell = async (i) => {
    const id = myCells?.[i];
    if (id == null || markedSet.has(id)) return;
    if (!calledSet.has(id)) {
      setShake({ i, k: Date.now() });
      toast('아직 안 불린 이름이에요', 'error', 1500);
      return;
    }
    setLocalMarks((p) => ({ round: round.id, ids: new Set([...(p.round === round.id ? p.ids : []), id]) }));
    setPulseId(id);
    setTimeout(() => setPulseId((x) => (x === id ? null : x)), 700);
    navigator.vibrate?.(40);
    try {
      const res = await rpc('mark_cell', { p_room: roomId, p_token: token, p_target: id });
      if (res?.place) refresh();
    } catch (e) {
      setLocalMarks((p) => { const ids = new Set(p.ids); ids.delete(id); return { ...p, ids }; });
      toast(errorMessage(e), 'error', 3000);
      refresh();
    }
  };

  // 새 호출 → 내 판에 있으면 진동 + 강조
  // 판이 끝나면(처음 열었을 때 이미 끝난 판 포함) 결과 창을 한 번 띄워요
  const resultShown = useRef(null);
  useEffect(() => {
    if (round.status === 'ended' && resultShown.current !== round.id) {
      resultShown.current = round.id;
      setShowResults(true);
    }
  }, [round.status, round.id]);
  // 다음 판으로 넘어가면 열려 있던 결과 창은 닫아요 (버튼으로 다시 볼 수 있어요)
  const prevRound = useRef(round.id);
  useEffect(() => {
    if (prevRound.current !== round.id) { prevRound.current = round.id; setShowResults(false); }
  }, [round.id]);

  const seen = useRef({ round: null, calls: 0, winners: 0 });
  useEffect(() => {
    const s = seen.current;
    if (s.round !== round.id) {
      seen.current = { round: round.id, calls: state.calls.length, winners: state.winners.length };
      return;
    }
    if (state.calls.length > s.calls && lastCall) {
      const id = Number(lastCall.member_id);
      const hit = !!myCells?.includes(id);
      if (myCells) setPop({ seq: lastCall.seq, id, hit });
      if (hit) {
        setPulseId(id);
        navigator.vibrate?.(150);
        setTimeout(() => setPulseId(null), 2500);
      }
    }
    if (state.winners.length > s.winners) {
      const fresh = state.winners.slice(s.winners).map((w) => ({ place: w.place, id: Number(w.member_id) }));
      setCelebrate(fresh);
      if (fresh.some((w) => Number(w.member_id) === myId)) navigator.vibrate?.([200, 100, 200, 100, 400]);
    }
    s.calls = state.calls.length;
    s.winners = state.winners.length;
  }, [round.id, state.calls.length, state.winners, lastCall, myCells, myId]);

  const me_m = byId.get(myId);
  const mineWin = celebrate?.find((w) => w.id === myId);

  return (
    <div className={`page player nb${state.history.length ? ' has-results' : ''}`}>
      <header className="topbar">
        <div className="tb-left">
          <div className="tb-title">{state.room.title}</div>
          <div className="tb-sub">
            {round.round_no}판 · 목표 {round.win_lines}줄 · {memberTitle(me_m)}
            <span className={`dot ${connected ? 'on' : ''}`} />
          </div>
        </div>
      </header>

      {round.status === 'filling' && (
        <BoardEditor key={`${round.id}-${round.board_size}`} {...{ roomId, token, round, me, members, byId, dupNames, myId, toast, refresh }} />
      )}

      {round.status !== 'filling' && myCells && (
        <PlayView {...{ round, state, myCells, calledSet, markedSet, byId, dupNames, myPlace, pulseId, lastCall, shake }}
          onTap={round.status === 'playing' ? tapCell : undefined} />
      )}

      {round.status !== 'filling' && !myCells && (
        <div className="card center-text">
          <h3>이번 판은 관전 중</h3>
          <p className="muted">게임이 시작된 뒤에 들어왔어요. 다음 판부터 참여할 수 있어요.</p>
          <RecentCalls calls={state.calls} byId={byId} />
        </div>
      )}

      {round.status === 'ended' && (
        <p className="muted small center-text">{round.round_no}판이 끝났어요. 다음 판을 기다려 주세요</p>
      )}

      {state.history.length > 0 && (
        <button className="btn btn-block results-btn" onClick={() => setShowResults(true)}>
          <Icon name="trophy" />이전 결과 보기
        </button>
      )}

      {pop && !celebrate && <CallPop key={pop.seq} pop={pop} m={byId.get(pop.id)}
        onDone={() => setPop(null)}
        onPick={() => { setPop(null); if (pop.hit) { setPulseId(pop.id); setTimeout(() => setPulseId(null), 1200); } }} />}

      <Modal open={!!celebrate} onClose={() => setCelebrate(null)}
        title={celebrate && (mineWin ? `${PLACE_LABEL[mineWin.place]}이에요, 축하해요` : `${celebrate.map((w) => PLACE_LABEL[w.place]).join('·')}이 나왔어요`)}
        actions={<button className="btn btn-primary btn-block" onClick={() => setCelebrate(null)}>확인</button>}>
        <div className={`celebrate ${mineWin ? 'mine' : ''}`}>
          {celebrate?.map((w) => (
            <div key={w.id} className="big-text">{celebrate.length > 1 ? `${PLACE_LABEL[w.place]} ` : ''}{memberFull(byId.get(w.id))}</div>
          ))}
        </div>
      </Modal>
      <Modal open={showResults && !celebrate} onClose={() => setShowResults(false)} title="판 결과" closeX className="sheet">
        <div className="results">
          {[...state.history].reverse().map((h) => {
            const mine = h.winners.find((w) => Number(w.member_id) === myId);
            return (
              <section key={h.round_no} className="result-round">
                <div className="rr-head">
                  <b>{h.round_no}판 결과</b>
                  <span className="muted small">목표 {h.win_lines}줄{h.end_reason === 'early' ? ' · 조기 종료' : ''}</span>
                </div>
                {mine && <p className="rr-mine">{PLACE_LABEL[mine.place]}을 했어요. 축하해요</p>}
                {h.winners.length ? <Winners winners={h.winners} byId={byId} myId={myId} /> : <p className="muted small">우승자가 없어요</p>}
              </section>
            );
          })}
        </div>
      </Modal>
      <Toasts toasts={toasts} />
    </div>
  );
}

// 새 호출 알림: 화면 위에서 스티커처럼 떨어졌다가 사라져요. 내 판에 있으면 초록·더 오래, 없으면 흰색·짧게. 누르면 닫혀요
function CallPop({ pop, m, onDone, onPick }) {
  useEffect(() => {
    const t = setTimeout(onDone, pop.hit ? 3200 : 1900);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`call-pop ${pop.hit ? 'hit' : 'miss'}`} role="status" aria-live="assertive" onClick={onPick}>
      <span className="cp-tag">#{pop.seq} 호출</span>
      <span className="cp-name">{m?.name}<small>{m?.position}</small></span>
      <span className="cp-result">
        {pop.hit ? <><Icon name="check" size={20} />내 판에 있어요 · 판에서 눌러요</> : '내 판에는 없어요'}
      </span>
    </div>
  );
}

function Winners({ winners, byId, myId }) {
  if (!winners.length) return null;
  return (
    <div className="winner-list">
      {winners.map((w) => (
        <div key={w.member_id} className={`winner-row place-${w.place} ${Number(w.member_id) === myId ? 'mine' : ''}`}>
          <span className="wl-place">{PLACE_LABEL[w.place]}</span>
          <span className="wl-name">{memberFull(byId.get(Number(w.member_id)))}</span>
        </div>
      ))}
    </div>
  );
}

function RecentCalls({ calls, byId, mine }) {
  const recent = [...calls].reverse().slice(0, 12);
  if (!recent.length) return <p className="muted small">아직 호출된 이름이 없어요.</p>;
  return (
    <div className="recent">
      {recent.map((c) => (
        <span key={c.seq} className={`chip ${mine?.includes(Number(c.member_id)) ? 'chip-hit' : ''}`}>
          #{c.seq} {memberTitle(byId.get(Number(c.member_id)))}
        </span>
      ))}
    </div>
  );
}

function PlayView({ round, state, myCells, calledSet, markedSet, byId, dupNames, myPlace, pulseId, lastCall, shake, onTap }) {
  const n = round.board_size;
  const a = analyze(myCells, markedSet, n); // 줄은 직접 누른 칸으로만 (2026-12-09)
  const callable = myCells.map((id) => id != null && calledSet.has(id) && !markedSet.has(id));
  const toTap = callable.filter(Boolean).length;
  const lastM = lastCall ? byId.get(Number(lastCall.member_id)) : null;
  const lastId = lastCall ? Number(lastCall.member_id) : null;
  const hit = lastCall && myCells.includes(lastId);
  const lastChecked = hit && markedSet.has(lastId);
  const remainingLines = Math.max(0, round.win_lines - a.lines);
  const countdown = useCountdown(state);
  return (
    <div className="stack play-view">
      {round.status === 'playing' && (
        <div key={lastCall?.seq ?? 'wait'} className={`last-call ${lastM ? (hit ? 'hit' : 'miss') : 'waiting'}`}>
          {lastM ? (
            <>
              <span className="lc-label">#{lastCall.seq} 방금 호출</span>
              <span className="lc-name">{lastM.name}<small>{[lastM.position, lastM.dept].filter(Boolean).join(' · ')}</small></span>
              <span className={`lc-hit ${hit && !lastChecked ? 'todo' : ''}`}>
                {!hit ? '내 판에는 없어요' : lastChecked ? <><Icon name="check" />체크했어요</> : '판에서 눌러요'}
              </span>
            </>
          ) : countdown > 0
            ? <span className="lc-wait"><b className="cd-inline">{countdown}</b>초 뒤에 시작해요</span>
            : <span className="lc-wait">사회자가 곧 이름을 부를 거예요</span>}
        </div>
      )}
      <div className="progress-line">
        {myPlace ? <b className="gold">{PLACE_LABEL[myPlace]}을 했어요</b> : (
          <>
            <span><b>{a.lines}</b>줄 완성 / 목표 {round.win_lines}줄</span>
            {round.status === 'playing' && toTap > 0 && <span className="pill pill-tap">누를 칸 {toTap}개</span>}
            {round.status === 'playing' && remainingLines === 1 && a.nearest === 1 && <span className="pill pill-hot">우승 근접</span>}
          </>
        )}
      </div>
      <Board n={n} cells={myCells} byId={byId} dupNames={dupNames} marked={a.marked} lineCells={a.lineCells}
        callable={round.status === 'playing' ? callable : null} shake={shake} highlight={pulseId} onCellClick={onTap} />
      <div className="card">
        <h4>호출 기록 ({state.calls.length})</h4>
        <RecentCalls calls={state.calls} byId={byId} mine={myCells} />
      </div>
    </div>
  );
}

function BoardEditor({ roomId, token, round, me, members, byId, dupNames, myId, toast, refresh }) {
  const n = round.board_size;
  const n2 = n * n;
  const init = () => {
    const c = me.board?.cells?.map((x) => (x == null ? null : Number(x)));
    return c && c.length === n2 ? c : Array(n2).fill(null);
  };
  const [cells, setCells] = useState(init);
  const [ready, setReady] = useState(!!me.board?.ready);
  const [picking, setPicking] = useState(null);
  const [openTeams, setOpenTeams] = useState({}); // 이름 고르기에서 펼친 팀 (칸을 바꿔도 유지)
  const pickScroll = useRef(0); // 이름 고르기 창의 스크롤 위치 (칸을 바꿔도 유지)
  const [saving, setSaving] = useState('');

  const save = async (c, r) => {
    setSaving('저장 중…');
    try {
      await rpc('save_board', { p_room: roomId, p_token: token, p_cells: c, p_ready: r });
      setSaving('저장됨');
      return true;
    } catch (e) {
      setSaving('');
      if (e.code !== 'ROUND_LOCKED') toast(errorMessage(e), 'error', 3500);
      refresh();
      return false;
    }
  };
  const debouncedSave = useDebouncedCallback((c) => save(c, false), 500);
  const update = (c) => { setCells(c); debouncedSave(c); };

  // 사회자가 명단에서 삭제한 이름은 판에서 빼고 '작성 완료'를 해제 (서버도 같은 처리를 함)
  const activeIds = useMemo(() => new Set(members.filter((m) => !m.removed).map((m) => Number(m.id))), [members]);
  useEffect(() => {
    if (cells.some((x) => x != null && !activeIds.has(x))) {
      debouncedSave.cancel();
      setCells((c) => c.map((x) => (x != null && !activeIds.has(x) ? null : x)));
      setReady(false);
      toast('명단에서 빠진 이름이 있어서 그 칸을 비웠어요. 다시 채운 뒤 작성 완료를 눌러 주세요.', 'error', 5000);
    }
  }, [activeIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // 누구나 넣을 수 있어요(내 이름도, 2026-12-10). 같은 팀·같은 직급은 '권장하지 않음'일 뿐 막지 않아요 (2026-12-07 변경)
  const meM = byId.get(myId);
  const candidates = members.filter((m) => !m.removed);
  const notRecommended = (m) => pickBlocked(meM, m);

  const filled = cells.filter((x) => x != null).length;
  const used = new Set(cells.filter((x) => x != null));

  const toggleReady = async () => {
    debouncedSave.cancel(); // 대기 중인 자동 저장이 완료 상태를 덮어쓰지 않도록
    if (!ready) {
      if (filled < n2) return toast(`${n2 - filled}칸이 비어 있어요`, 'error');
      if (await save(cells, true)) { setReady(true); toast('작성을 마쳤어요. 시작을 기다려 주세요', 'ok'); }
    } else if (await save(cells, false)) setReady(false);
  };

  const pickFor = (m) => {
    const c = [...cells];
    c[picking] = Number(m.id);
    setPicking(null);
    update(c);
  };

  return (
    <div className="stack editor-view">
      <div className="card editor-head">
        <div>
          <b>판 채우기</b> <span className="muted">{filled}/{n2}</span>
          <div className="muted small">다른 팀·다른 직급 동료를 권장해요</div>
          <div className="muted small">빈 칸은 시작하면 자동으로 채워져요</div>
        </div>
        <span className="muted small">{saving}</span>
      </div>

      <Board n={n} cells={cells} byId={byId} dupNames={dupNames} editable={!ready}
        onCellClick={ready ? undefined : (i) => setPicking(i)} />

      {!ready ? (
        <div className="editor-actions">
          <button className="btn btn-ghost" onClick={() => update(Array(n2).fill(null))} disabled={filled === 0}>초기화</button>
          <button className="btn btn-primary" onClick={toggleReady}>작성 완료</button>
        </div>
      ) : (
        <div className="card center-text">
          <p className="done-line"><Icon name="check" />사회자가 시작하면 판이 잠겨요.</p>
          <button className="btn btn-ghost" onClick={toggleReady}>수정하기</button>
        </div>
      )}

      <Modal open={picking != null} onClose={() => setPicking(null)} title={`${(picking ?? 0) + 1}번 칸`} closeX className="sheet"
        actions={picking != null && cells[picking] != null && (
          <button className="btn btn-ghost" onClick={() => { const c = [...cells]; c[picking] = null; setPicking(null); update(c); }}>칸 비우기</button>
        )}>
        {picking != null && (
          <TeamPicker
            members={candidates}
            myDept={meM?.dept || '부서 없음'}
            open={openTeams}
            setOpen={setOpenTeams}
            scrollMemo={pickScroll}
            selectedId={cells[picking]}
            onPick={pickFor}
            notRecommended={notRecommended}
            blocked={(m) => (used.has(Number(m.id)) && Number(m.id) !== cells[picking] ? '' : null)}
          />
        )}
      </Modal>
    </div>
  );
}
