import { useEffect, useRef, useState } from 'react';
import { useRoom } from '../lib/useRoom';
import { rpc, errorMessage } from '../lib/api';
import { store, hostKey } from '../lib/storage';
import { PLACE_LABEL } from '../lib/bingo';
import { useDerived, useCountdown } from '../lib/derive';
import { go } from '../lib/nav';
import MemberSearch from '../components/MemberSearch';
import { TeamProvider, teamVars, useTeamColor } from '../lib/teams';
import { Modal, QR, Toasts, useToasts, memberTitle, memberFull, Warn } from '../components/ui';

export default function Host({ roomId }) {
  const [token, setToken] = useState(() => store.get(hostKey(roomId)));
  const room = useRoom(roomId, token, { pollMs: 3000 });

  if (room.roomGone) {
    return (
      <div className="page narrow">
        <div className="card"><h2>방을 찾을 수 없어요</h2><p className="muted">삭제되었거나 코드가 틀렸어요.</p>
          <button className="btn" onClick={() => go('/')}>처음으로</button></div>
      </div>
    );
  }
  if (!token || (room.state && room.state._token === token && !room.state.is_host)) {
    return <HostLogin roomId={roomId} onToken={(t) => { store.set(hostKey(roomId), t); setToken(t); }} />;
  }
  if (!room.state || !room.state.is_host) return <div className="page center muted">불러오는 중…</div>;
  return (
    <TeamProvider members={room.state.members}>
      <HostConsole roomId={roomId} token={token} {...room} />
    </TeamProvider>
  );
}

export function HostLogin({ roomId, onToken, title = '사회자 로그인', hint }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    try {
      const r = await rpc('host_login', { p_room: roomId, p_pin: pin });
      onToken(r.host_token);
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  return (
    <div className="page narrow">
      <div className="card">
        <h2>{title}</h2>
        <p className="muted">방 {roomId}{hint ? ` · ${hint}` : ''}</p>
        {err && <div className="alert">{err}</div>}
        <div className="inline-form">
          <input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="PIN" autoFocus onKeyDown={(e) => e.key === 'Enter' && submit()} />
          <button className="btn btn-primary" onClick={submit}>확인</button>
        </div>
      </div>
    </div>
  );
}

function HostConsole({ roomId, token, state, online, connected, refresh }) {
  const [tab, setTab] = useState('game');
  const [toasts, toast] = useToasts();
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);

  const { round } = state;
  const d = useDerived(state);
  const { members } = d;
  const n = round.board_size;
  const joinUrl = `${window.location.origin}/r/${roomId}`;
  const stageUrl = `${window.location.origin}/stage/${roomId}`;
  const countdown = useCountdown(state);

  const run = async (fn, args, okMsg) => {
    setBusy(true);
    try {
      const r = await rpc(fn, { p_room: roomId, p_token: token, ...args });
      if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok');
      await refresh();
      return r;
    } catch (e) {
      toast(errorMessage(e), 'error', 3500);
      return null;
    } finally {
      setBusy(false);
    }
  };

  // 큰 화면에 다음 등수 발표
  const announce = () => run('host_announce', {}, (r) => `큰 화면에 ${PLACE_LABEL[r.place]}을 발표했어요`);

  // 우승은 참가자가 판에서 직접 누를 때 생겨요 → 상태가 바뀐 걸 보고 알려요 (처음 열 때는 알리지 않음)
  const seenWin = useRef(null);
  useEffect(() => {
    const prev = seenWin.current;
    seenWin.current = { round: round.id, n: state.winners.length };
    if (!prev || prev.round !== round.id || state.winners.length <= prev.n) return;
    const fresh = state.winners.slice(prev.n);
    setModal({
      title: `${fresh.map((w) => PLACE_LABEL[w.place]).join('·')}이 나왔어요`,
      body: (
        <>
          {fresh.map((w) => (
            <p key={w.member_id} className="big-text">{PLACE_LABEL[w.place]} {memberTitle(d.byId.get(Number(w.member_id)))}</p>
          ))}
          <p className="muted small">발표하기를 누르면 큰 화면에 우승자가 나와요.</p>
        </>
      ),
      okText: '발표하기', cancelText: '나중에', onOk: announce,
    });
  }, [round.id, state.winners]); // eslint-disable-line react-hooks/exhaustive-deps

  const statusLabel = { filling: '판 작성 중', playing: '진행 중', ended: '종료' }[round.status];

  return (
    <div className="page host">
      <header className="topbar">
        <div className="tb-left">
          <div className="tb-title">{state.room.title}</div>
          <div className="tb-sub">
            방 <b>{roomId}</b> · {round.round_no}판 · {n}×{n} · 목표 {round.win_lines}줄
            <span className={`dot ${connected ? 'on' : ''}`} title={connected ? '실시간 연결됨' : '재연결 중'} />
          </div>
        </div>
        <span className={`badge badge-${round.status}`}>{statusLabel}</span>
      </header>

      <nav className="tabs">
        <button className={tab === 'game' ? 'active' : ''} onClick={() => setTab('game')}>진행</button>
        <button className={tab === 'status' ? 'active' : ''} onClick={() => setTab('status')}>
          현황 <small>{d.claimedCount}/{members.length}</small>
        </button>
        <button className={tab === 'room' ? 'active' : ''} onClick={() => setTab('room')}>명단·QR</button>
      </nav>

      <div className="host-grid">
        <section className={`host-col ${tab === 'game' ? '' : 'hide-mobile'}`}>
          {round.status === 'filling' && (
            <FillingPanel {...{ round, d, members, joinUrl, busy, run, setModal }} />
          )}
          {round.status === 'playing' && (
            <CallPanel {...{ state, round, d, members, busy, run, setModal, countdown, announce }} />
          )}
          {round.status === 'ended' && (
            <EndedPanel {...{ state, round, d, busy, run, members, announce }} />
          )}
          <StageCard {...{ state, stageUrl, busy, run, toast }} />
        </section>
        <section className={`host-col ${tab === 'status' ? '' : 'hide-mobile'}`}>
          <StatusPanel {...{ round, d, members, online, run, setModal }} />
        </section>
        <section className={`host-col ${tab === 'room' ? '' : 'hide-mobile'} host-room`}>
          <RoomPanel {...{ roomId, state, d, joinUrl, run, setModal, toast, members, round }} />
        </section>
      </div>

      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        title={modal?.title}
        actions={modal && (
          <>
            {!modal.info && <button className="btn btn-ghost" onClick={() => setModal(null)}>{modal.cancelText || '취소'}</button>}
            <button className={`btn ${modal.danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy}
              onClick={async () => { const fn = modal.onOk; setModal(null); await fn(); }}>
              {modal.okText || '확인'}
            </button>
          </>
        )}
      >
        {modal?.body}
      </Modal>
      <Toasts toasts={toasts} />
    </div>
  );
}

function Segmented({ value, options, onChange, disabled }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.value} className={value === o.value ? 'active' : ''} disabled={disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function FillingPanel({ round, d, members, joinUrl, busy, run, setModal }) {
  const n = round.board_size;
  const ready = d.boards.filter((b) => b.ready).length;
  const notReady = d.claimedCount - ready;
  const enough = members.length >= n * n; // 내 이름도 넣을 수 있어서 칸 수만큼이면 돼요

  const setConfig = (win, size) => {
    if (size !== n && d.boards.length > 0) {
      setModal({
        title: '판 크기 변경',
        body: <p>판 크기를 바꾸면 지금까지 작성한 판이 모두 초기화돼요. 바꿀까요?</p>,
        okText: '변경', danger: true,
        onOk: () => run('host_set_round', { p_win_lines: win, p_board_size: size }, '판 크기를 바꿨어요'),
      });
    } else {
      run('host_set_round', { p_win_lines: win, p_board_size: size });
    }
  };

  const start = () => setModal({
    title: `${round.round_no}판 시작`,
    body: (
      <>
        <p>시작하면 모든 판이 잠겨서 바꿀 수 없어요.</p>
        {notReady > 0 && <Warn as="p">아직 완료하지 않은 {notReady}명은 빈 칸이 랜덤으로 채워져요.</Warn>}
        <p className="muted">참가 {d.claimedCount}명 · 목표 {round.win_lines}줄</p>
        <CountdownToggle />
      </>
    ),
    okText: '게임 시작',
    onOk: () => run('host_start_round', { p_countdown: countdownOn() ? COUNTDOWN_SEC : 0 },
      (r) => `게임을 시작했어요. 참가 ${r.players}명${r.auto_filled ? ` (자동 채움 ${r.auto_filled}명)` : ''}`),
  });

  return (
    <div className="stack">
      <div className="card center-text">
        <QR url={joinUrl} size={200} />
        <div className="join-url">{joinUrl}</div>
      </div>
      <div className="card">
        <h3>이번 판 설정</h3>
        <div className="field"><span>우승 조건</span>
          <Segmented value={round.win_lines} disabled={busy}
            options={[1, 2, 3].map((v) => ({ value: v, label: `${v}줄` }))}
            onChange={(v) => setConfig(v, n)} />
        </div>
        <div className="field"><span>판 크기</span>
          <Segmented value={n} disabled={busy}
            options={[3, 4, 5].map((v) => ({ value: v, label: `${v}×${v}` }))}
            onChange={(v) => setConfig(round.win_lines, v)} />
        </div>
      </div>
      <div className="card">
        <div className="stats">
          <div><b>{d.claimedCount}</b><span>접속</span></div>
          <div><b>{ready}</b><span>판 완료</span></div>
          <div><b>{members.length - d.claimedCount}</b><span>미접속</span></div>
        </div>
        <p className="muted small">참가자 추가·삭제는 <b>명단·QR</b> 탭에서 할 수 있어요 (게임 시작 전까지).</p>
        {!enough && <Warn>{n}×{n} 판은 명단이 {n * n}명 이상이어야 해요.</Warn>}
        <button className="btn btn-primary btn-block btn-lg" disabled={busy || d.claimedCount === 0 || !enough} onClick={start}>
          게임 시작하기
        </button>
      </div>
    </div>
  );
}

// 시작 카운트다운: 큰 화면에 5초 숫자를 보여 주고, 끝날 때까지 호출을 막아요. 선택은 이 기기에 기억해요
const COUNTDOWN_SEC = 5;
const COUNTDOWN_KEY = 'bingo:countdown';
const countdownOn = () => store.get(COUNTDOWN_KEY) !== false;

function CountdownToggle() {
  const [on, setOn] = useState(countdownOn);
  return (
    <label className="toggle">
      <input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); store.set(COUNTDOWN_KEY, e.target.checked); }} />
      큰 화면에 {COUNTDOWN_SEC}초 카운트다운 보여 주기
    </label>
  );
}

// 아직 큰 화면에 발표하지 않은 등수가 있으면 보여 주는 카드
function AnnounceCard({ state, d, busy, announce }) {
  if (!d.nextPlace) return null;
  const names = state.winners.filter((w) => w.place === d.nextPlace).map((w) => memberTitle(d.byId.get(Number(w.member_id))));
  return (
    <div className="card announce-card">
      <div className="ac-info">
        <span className="pill pill-gold">{PLACE_LABEL[d.nextPlace]}</span>
        <span className="ac-names">{names.join(', ')}{names.length > 1 ? ' (공동)' : ''}</span>
      </div>
      <p className="muted small">아직 큰 화면에 발표하지 않았어요.</p>
      <button className="btn btn-primary btn-block btn-lg" disabled={busy} onClick={announce}>
        {PLACE_LABEL[d.nextPlace]} 발표하기
      </button>
    </div>
  );
}

// 호출 뒤 '빙고 당첨자 있나요?'를 물어보고 확인 → 큰 화면이 다음 호출 전까지 이름을 계속 돌려요 (2026-12-09)
function SpinCard({ state, round, d, busy, run }) {
  const last = state.calls[state.calls.length - 1];
  if (!last || (round.spin_seq || 0) >= last.seq) return null;
  return (
    <div className="card spin-card">
      <div className="sc-info">
        <span className="muted small">#{last.seq} 방금 호출</span>
        <b>{memberTitle(d.byId.get(Number(last.member_id)))}</b>
      </div>
      <p className="muted small">"빙고 당첨자 있나요?" 물어본 뒤 확인을 눌러요. 큰 화면이 다시 이름을 돌려요.</p>
      {/* 발표하기 카드가 함께 있으면 주 행동은 발표하기 하나만 */}
      <button className={`btn btn-block ${d.nextPlace ? '' : 'btn-primary'}`} disabled={busy} onClick={() => run('host_stage', { p_cmd: 'spin' })}>확인</button>
    </div>
  );
}

function WinnerList({ winners, byId }) {
  if (!winners.length) return null;
  return (
    <div className="winner-list">
      {winners.map((w) => (
        <div key={w.member_id} className={`winner-row place-${w.place}`}>
          <span className="wl-place">{PLACE_LABEL[w.place]}</span>
          <span className="wl-name">{memberFull(byId.get(Number(w.member_id)))}</span>
        </div>
      ))}
    </div>
  );
}

function CallPanel({ state, round, d, members, busy, run, setModal, countdown, announce }) {
  const [sel, setSel] = useState(null);
  const [onlyUncalled, setOnlyUncalled] = useState(true);
  const list = onlyUncalled ? members.filter((m) => !d.calledSet.has(Number(m.id))) : members;
  const recent = [...state.calls].reverse().slice(0, 6);

  const confirmCall = async () => {
    if (!sel) return;
    const target = sel;
    const r = await run('host_call', { p_member: target.id });
    if (r) setSel(null); // 우승 판정은 참가자가 판에서 누를 때 서버가 해요
  };

  const endRound = () => setModal({
    title: '이 판 종료',
    body: <p>지금 종료하면 남은 등수는 <b>없음</b>으로 처리돼요. 종료할까요?</p>,
    okText: '종료', danger: true,
    onOk: () => run('host_end_round', {}, '판을 종료했어요'),
  });

  return (
    <div className="stack call-panel">
      {countdown > 0 && (
        <div className="card countdown-card" role="status">
          <b className="cd-num">{countdown}</b>
          <span>큰 화면에서 카운트다운 중이에요. 끝나면 호출할 수 있어요.</span>
        </div>
      )}
      <AnnounceCard {...{ state, d, busy, announce }} />
      <SpinCard {...{ state, round, d, busy, run }} />
      <div className="card">
        <div className="row-between">
          <h3>호출 {state.calls.length}명 {d.near > 0 && <span className="pill pill-hot">우승 근접 {d.near}명</span>}</h3>
          <button className="btn btn-sm btn-danger" disabled={busy || state.winners.length === 0} onClick={endRound}>이 판 종료</button>
        </div>
        <WinnerList winners={state.winners} byId={d.byId} />
        {recent.length > 0 && (
          <div className="recent">
            {recent.map((c) => (
              <span key={c.seq} className="chip">#{c.seq} {memberTitle(d.byId.get(Number(c.member_id)))}</span>
            ))}
          </div>
        )}
      </div>

      <div className="card search-card">
        <MemberSearch
          key={state.calls.length}
          members={list}
          selectedId={sel?.id}
          onPick={(m) => setSel(sel?.id === m.id ? null : m)}
          status={(m) => (d.calledSet.has(Number(m.id))
            ? { hardDisabled: true, label: `#${d.seqById.get(Number(m.id))} 호출됨`, pill: 'pill-muted' }
            : null)}
          right={(m) => <span className="count">{d.onBoards.get(Number(m.id)) || 0}명 판</span>}
          filters={(
            <label className="toggle">
              <input type="checkbox" checked={onlyUncalled} onChange={(e) => setOnlyUncalled(e.target.checked)} />
              미호출만 보기
            </label>
          )}
        />
      </div>

      <div className={`confirm-bar ${sel ? 'show' : ''}`}>
        {sel && (
          <>
            <div className="cb-info">
              <div className="cb-name">{memberTitle(sel)}</div>
              <div className="cb-sub">{sel.dept} · {d.onBoards.get(Number(sel.id)) || 0}명의 판에 있음</div>
            </div>
            <button className="btn btn-ghost" onClick={() => setSel(null)}>취소</button>
            <button className="btn btn-primary btn-lg" disabled={busy || countdown > 0} onClick={confirmCall}>호출 확정</button>
          </>
        )}
      </div>
    </div>
  );
}

function EndedPanel({ state, round, d, busy, run, announce }) {
  const [win, setWin] = useState(round.win_lines);
  const [size, setSize] = useState(round.board_size);
  return (
    <div className="stack">
      <AnnounceCard {...{ state, d, busy, announce }} />
      <div className="card center-text">
        <h2>{round.round_no}판 결과</h2>
        <p className="muted">{round.end_reason === 'early' ? '사회자 조기 종료' : '3등까지 결정'} · 호출 {state.calls.length}명</p>
        <WinnerList winners={state.winners} byId={d.byId} />
      </div>
      <div className="card">
        <h3>다음 판</h3>
        <div className="field"><span>우승 조건</span>
          <Segmented value={win} options={[1, 2, 3].map((v) => ({ value: v, label: `${v}줄` }))} onChange={setWin} />
        </div>
        <div className="field"><span>판 크기</span>
          <Segmented value={size} options={[3, 4, 5].map((v) => ({ value: v, label: `${v}×${v}` }))} onChange={setSize} />
        </div>
        <button className={`btn btn-block btn-lg ${d.nextPlace ? '' : 'btn-primary'}`} disabled={busy}
          onClick={() => run('host_next_round', { p_win_lines: win, p_board_size: size }, (r) => `${r.round_no}판을 준비했어요. 참가자들이 판을 새로 채워요`)}>
          {round.round_no + 1}판 시작하기
        </button>
      </div>
    </div>
  );
}

function StatusPanel({ round, d, members, online, run, setModal }) {
  const teamColor = useTeamColor();
  const [showAbsent, setShowAbsent] = useState(false);
  const n2 = round.board_size * round.board_size;
  const rows = [...d.rows].sort((a, b) => {
    if (round.status === 'filling') {
      return Number(!!b.b?.ready) - Number(!!a.b?.ready) || b.filled - a.filled;
    }
    const pa = a.place ?? 99; const pb = b.place ?? 99;
    if (pa !== pb) return pa - pb;
    if (!!a.b !== !!b.b) return a.b ? -1 : 1;
    return b.lines - a.lines || a.nearest - b.nearest;
  });
  const absent = members.filter((m) => !m.claimed && !d.boardById.has(Number(m.id)));

  const reset = (r) => setModal({
    title: '접속 초기화',
    body: <p><b>{memberFull(r.m)}</b>님의 접속을 초기화할까요?<br />판은 그대로 남고, 본인이 이름을 다시 선택하면 같은 판으로 돌아와요.</p>,
    okText: '초기화', danger: true,
    onOk: () => run('host_reset_claim', { p_member: r.id }, '접속을 초기화했어요'),
  });

  return (
    <div className="card status-card">
      <h3>참가자 현황 <small className="muted">온라인 {rows.filter((r) => online.has(r.id)).length} / 참가 {rows.length}</small></h3>
      <div className="status-table">
        <div className="st-row st-head">
          <span>이름</span><span>판</span><span>{round.status === 'filling' ? '' : '줄'}</span><span>{round.status === 'filling' ? '' : '남은 칸'}</span><span />
        </div>
        {rows.map((r) => {
          return (
            <div key={r.id} className={`st-row ${r.place ? 'is-winner' : ''} ${r.near ? 'is-hot' : ''}`}>
              <span className="st-name">
                <i className={`dot ${online.has(r.id) ? 'on' : ''}`} />
                <span>
                  {memberTitle(r.m)}
                  <small><span className="mi-dept" style={teamVars(teamColor(r.m.dept))}><i className="team-dot" />{r.m.dept}</span>{!r.m.claimed && ' · 접속 끊김'}{r.pending > 0 && ` · 안 누른 칸 ${r.pending}`}</small>
                </span>
              </span>
              <span>
                {round.status === 'filling'
                  ? (r.b?.ready ? <span className="pill pill-ok">완료</span> : <span className="pill">{r.filled}/{n2}</span>)
                  : (r.b ? (r.place ? <span className="pill pill-gold">{PLACE_LABEL[r.place]}</span> : '참가') : <span className="pill pill-muted">관전</span>)}
              </span>
              <span className="num">{round.status !== 'filling' && r.b ? r.lines : ''}</span>
              <span className="num">{round.status === 'playing' && r.b && !r.place ? r.nearest : ''}</span>
              <span>{r.m.claimed && <button className="btn btn-xs btn-ghost" onClick={() => reset(r)}>초기화</button>}</span>
            </div>
          );
        })}
        {rows.length === 0 && <div className="empty">아직 접속한 사람이 없어요.</div>}
      </div>
      <button className="link-btn" onClick={() => setShowAbsent(!showAbsent)}>
        미접속 {absent.length}명 {showAbsent ? '접기' : '보기'}
      </button>
      {showAbsent && (
        <div className="absent">{absent.map((m) => <span key={m.id} className="chip">{memberTitle(m)}</span>)}</div>
      )}
    </div>
  );
}

// 큰 화면(무대) 조작: 주소 열기·복사, 보기 고정(자동/참가 QR/순위), 마지막 연출 다시 보기
function StageCard({ state, stageUrl, busy, run, toast }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(stageUrl); toast('큰 화면 주소를 복사했어요', 'ok'); }
    catch { toast(stageUrl); }
  };
  return (
    <div className="card stage-card">
      <h3>큰 화면</h3>
      <p className="muted small">TV나 노트북에서 아래 주소를 열고 사회자 PIN을 넣어요. 호출·우승 발표가 큰 화면에 연출돼요.</p>
      <div className="join-url">{stageUrl}</div>
      <div className="btn-row">
        <a className="btn btn-sm" href={stageUrl} target="_blank" rel="noreferrer">새 창으로 열기</a>
        <button className="btn btn-sm" onClick={copy}>주소 복사</button>
      </div>
      <div className="field"><span>보여 줄 화면</span>
        <Segmented value={state.room.stage_view || 'auto'} disabled={busy}
          options={[{ value: 'auto', label: '자동' }, { value: 'qr', label: '참가 QR' }, { value: 'rank', label: '순위' }]}
          onChange={(v) => run('host_stage', { p_cmd: v })} />
      </div>
      <button className="btn btn-ghost btn-sm" disabled={busy}
        onClick={() => run('host_stage', { p_cmd: 'replay' }, '큰 화면에서 마지막 장면을 다시 보여 줘요')}>
        마지막 장면 다시 보기
      </button>
    </div>
  );
}

function RosterCard({ round, d, members, run, setModal }) {
  const editable = round.status === 'filling';
  const [form, setForm] = useState({ dept: '', name: '', position: '' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const add = async () => {
    const r = await run('host_add_member',
      { p_dept: form.dept, p_name: form.name, p_position: form.position },
      `${form.name.trim()} 님을 추가했어요`);
    if (r) setForm({ ...form, name: '', position: '' });
  };

  const remove = (m) => {
    const onCount = d.onBoards.get(Number(m.id)) || 0;
    setModal({
      title: '참가자 삭제',
      body: (
        <>
          <p><b>{memberFull(m)}</b> 님을 명단에서 삭제할까요?</p>
          <ul className="muted small">
            {m.claimed && <li>지금 접속 중이에요. 삭제하면 접속이 끊겨요.</li>}
            <li>다른 사람 판에 들어간 이 이름은 빈 칸이 되고, 그 사람의 ‘작성 완료’가 풀려요. (현재 {onCount}명)</li>
            <li>지난 판 우승 기록은 그대로 남아요.</li>
          </ul>
        </>
      ),
      okText: '삭제', danger: true,
      onOk: () => run('host_remove_member', { p_member: m.id }, `${m.name} 님을 삭제했어요`),
    });
  };

  return (
    <div className="card">
      <h3>명단 관리 <small className="muted">{members.length}명</small></h3>
      {!editable ? (
        <p className="muted small">게임이 진행 중이거나 끝난 판에서는 명단을 바꿀 수 없어요. 다음 판의 판 작성 단계에서 다시 수정할 수 있어요.</p>
      ) : (
        <>
          <div className="add-form">
            <input className="input" value={form.dept} onChange={set('dept')} placeholder="부서" />
            <input className="input" value={form.name} onChange={set('name')} placeholder="이름 *" onKeyDown={(e) => e.key === 'Enter' && add()} />
            <input className="input" value={form.position} onChange={set('position')} placeholder="직급" onKeyDown={(e) => e.key === 'Enter' && add()} />
            <button className="btn btn-primary" onClick={add} disabled={!form.name.trim()}>추가</button>
          </div>
          <p className="muted small">삭제하려면 아래 목록에서 이름을 누르세요.</p>
        </>
      )}
      <MemberSearch
        members={members}
        onPick={(m) => editable && remove(m)}
        status={(m) => (m.claimed ? { label: '접속 중', pill: 'pill-ok' } : null)}
        right={(m) => editable && <span className="pill pill-danger">삭제</span>}
      />
    </div>
  );
}

function RoomPanel({ roomId, state, d, joinUrl, run, setModal, toast, members, round }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(joinUrl); toast('링크를 복사했어요', 'ok'); }
    catch { toast(joinUrl); }
  };
  const del = () => setModal({
    title: '방 삭제',
    body: <p>명단, 판, 기록이 모두 삭제되고 되돌릴 수 없어요. 회식이 끝났다면 삭제해 주세요.</p>,
    okText: '삭제', danger: true,
    onOk: async () => {
      const r = await run('host_delete_room', {}, '방을 삭제했어요');
      if (r) { store.del(hostKey(roomId)); go('/'); }
    },
  });
  return (
    <div className="stack">
      <RosterCard {...{ round, d, members, run, setModal }} />
      <div className="card center-text">
        <h3>참가 QR</h3>
        <QR url={joinUrl} size={240} />
        <div className="join-url">{joinUrl}</div>
        <div className="big-code">{roomId}</div>
        <button className="btn" onClick={copy}>링크 복사</button>
      </div>
      {state.history.length > 0 && (
        <div className="card">
          <h3>지난 판 결과</h3>
          {state.history.map((h) => (
            <div key={h.round_no} className="history">
              <div className="muted">{h.round_no}판 · {h.win_lines}줄 {h.end_reason === 'early' ? '· 조기 종료' : ''}</div>
              <WinnerList winners={h.winners} byId={d.byId} />
            </div>
          ))}
        </div>
      )}
      <div className="card">
        <h3>관리</h3>
        <p className="muted small">다른 기기에서 사회자로 들어오려면 처음 화면에서 방 코드와 PIN을 입력하세요.</p>
        <button className="btn btn-danger" onClick={del}>방 삭제 (회식 종료 후)</button>
      </div>
    </div>
  );
}
