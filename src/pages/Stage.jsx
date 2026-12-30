import { useEffect, useMemo, useRef, useState } from 'react';
import { useRoom } from '../lib/useRoom';
import { store, hostKey } from '../lib/storage';
import { PLACE_LABEL } from '../lib/bingo';
import { useDerived, useCountdown } from '../lib/derive';
import { TeamProvider, TEAM_PALETTE, teamVars, useTeamColor } from '../lib/teams';
import { QR, BrandMark, memberTitle } from '../components/ui';
import { HostLogin } from './Host';
import '../stage.css';

/**
 * 큰 화면(무대) /stage/:code — TV·노트북에 띄우는 읽기 전용 연출 화면 (효과음 없음)
 * - 사회자 PIN으로 열어요 (사회자 토큰을 같이 써서 판별 줄 수·우승 근접을 계산)
 * - 화면은 상태로 정해요: 판 작성 중 → 참가 QR, 진행 중 → 방금 호출, 종료 → 시상대
 *   사회자가 '참가 QR'·'순위'로 고정할 수 있어요 (rooms.stage_view)
 * - 연출은 이전 상태와 비교해서 새로 생긴 일에만 붙여요. 처음 열었을 때 지난 일을 다시 틀지 않아요
 * - 우승자는 사회자가 '발표하기'를 눌렀을 때만 나와요 (rounds.announced_place)
 */
export default function Stage({ roomId }) {
  const [token, setToken] = useState(() => store.get(hostKey(roomId)));
  // 호출이 1초 안에 뜨도록: 알림 받으면 지연 없이 재조회 + 0.4초마다 version 확인 (2026-12-09)
  const room = useRoom(roomId, token, { pollMs: 2000, jitter: false, versionPollMs: 400 });

  if (room.roomGone) {
    return <div className="stage"><div className="st-center"><p className="st-hint">방을 찾을 수 없어요. 삭제되었거나 코드가 틀렸어요.</p></div></div>;
  }
  if (!token || (room.state && room.state._token === token && !room.state.is_host)) {
    return <HostLogin roomId={roomId} title="큰 화면 열기" hint="사회자 PIN을 넣어요"
      onToken={(t) => { store.set(hostKey(roomId), t); setToken(t); }} />;
  }
  if (!room.state || !room.state.is_host) return <div className="stage"><div className="st-center st-hint">불러오는 중…</div></div>;
  return (
    <TeamProvider members={room.state.members}>
      <StageScreen roomId={roomId} state={room.state} connected={room.connected} error={room.error} />
    </TeamProvider>
  );
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function StageScreen({ roomId, state, connected, error }) {
  const d = useDerived(state);
  const countdown = useCountdown(state);
  const { round } = state;
  const joinUrl = `${window.location.origin}/r/${roomId}`;
  const lastCall = state.calls[state.calls.length - 1] || null;
  const announced = round.announced_place || 0;

  // ---- 연출 이벤트: 이전 상태와 비교 ----
  const [fx, setFx] = useState(null);            // { type: 'call' | 'winner', key, place? }
  const [nearFx, setNearFx] = useState(null);    // { count, key }
  const [joins, setJoins] = useState([]);        // 방금 들어온 사람 [{ id, name, key }]
  const [go, setGo] = useState(false);           // 카운트다운 끝 "시작"
  const [tease, setTease] = useState(null);      // 우승자가 나왔지만 아직 발표 전 { place, key }
  const idle = useIdle(3000);
  const lost = useLasting(!!error, 6000);
  const prev = useRef(null);
  const lastFx = useRef(null);

  useEffect(() => {
    const snap = {
      roundId: round.id, seq: lastCall?.seq || 0, announced, replay: state.room.stage_replay || 0, winners: state.winners.length,
      near: d.near, claimed: new Set(d.members.filter((m) => m.claimed).map((m) => Number(m.id))),
    };
    const p = prev.current;
    prev.current = snap;
    if (!p) return;                               // 처음 열었을 때는 지난 일을 틀지 않아요
    const key = Date.now();
    const fire = (e) => { lastFx.current = e; setFx({ ...e, key }); };
    if (snap.roundId !== p.roundId) { setFx(null); setNearFx(null); setTease(null); return; }
    if (snap.announced > p.announced) { setTease(null); fire({ type: 'winner', place: snap.announced }); }
    else if (snap.seq > p.seq) fire({ type: 'call' });
    if (snap.replay > p.replay) {
      const e = lastFx.current || (snap.announced > 0 ? { type: 'winner', place: snap.announced } : snap.seq ? { type: 'call' } : null);
      if (e) fire(e);
    }
    // 빙고가 나오면 발표 전이라도 바로 예고해요 (이름은 사회자가 발표할 때 나와요)
    if (snap.winners > p.winners) {
      const fresh = state.winners.slice(p.winners).filter((w) => w.place > snap.announced);
      if (fresh.length) setTease({ place: Math.max(...fresh.map((w) => w.place)), key });
    }
    if (snap.near > p.near) setNearFx({ count: snap.near, key });
    const newcomers = [...snap.claimed].filter((id) => !p.claimed.has(id));
    if (newcomers.length) {
      setJoins((j) => [...newcomers.map((id, i) => ({ id, name: memberTitle(d.byId.get(id)), key: `${key}-${i}` })).reverse(), ...j].slice(0, 6));
    }
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  // 우승 발표는 12초 뒤에 기본 화면으로 돌아가요
  useEffect(() => {
    if (fx?.type !== 'winner') return undefined;
    const t = setTimeout(() => setFx(null), 12000);
    return () => clearTimeout(t);
  }, [fx]);
  useEffect(() => {
    if (!tease) return undefined;
    const t = setTimeout(() => setTease(null), 7000);
    return () => clearTimeout(t);
  }, [tease]);
  useEffect(() => {
    if (!nearFx) return undefined;
    const t = setTimeout(() => setNearFx(null), 4500);
    return () => clearTimeout(t);
  }, [nearFx]);

  // 카운트다운이 0이 되는 순간 "시작"을 잠깐 보여 줘요
  const prevCd = useRef(countdown);
  useEffect(() => {
    if (prevCd.current > 0 && countdown === 0) {
      setGo(true);
      const t = setTimeout(() => setGo(false), 1600);
      prevCd.current = countdown;
      return () => clearTimeout(t);
    }
    prevCd.current = countdown;
    return undefined;
  }, [countdown]);

  // ---- 화면 고르기 ----
  const view = state.room.stage_view || 'auto';
  let scene;
  if (view === 'qr') scene = 'lobby';
  else if (view === 'rank') scene = 'podium';
  else if (round.status === 'filling') scene = 'lobby';
  else if (round.status === 'ended') scene = 'podium';
  else if (countdown > 0 || go) scene = 'countdown';
  else scene = 'play';

  return (
    <div className={`stage${idle ? ' idle' : ''}`}>
      <header className="st-top">
        <div className="st-brand"><BrandMark size={36} /><span>{state.room.title}</span></div>
        <div className="st-meta">
          {round.round_no}판 · {round.board_size}×{round.board_size} · 목표 {round.win_lines}줄
          <i className={`st-dot ${connected ? 'on' : ''}`} title={connected ? '실시간 연결됨' : '재연결 중'} />
        </div>
      </header>

      <main className="st-main" key={scene}>
        {scene === 'lobby' && <Lobby {...{ roomId, joinUrl, d, joins, round }} />}
        {scene === 'countdown' && <Countdown value={countdown} go={go && countdown === 0} round={round} />}
        {scene === 'play' && <Play {...{ state, d, lastCall, fx, roomId, joinUrl }} />}
        {scene === 'podium' && <Podium {...{ state, d, announced }} />}
      </main>

      {nearFx && scene === 'play' && (
        <div className="st-near-banner" key={nearFx.key} role="status">
          <b>우승 근접 {nearFx.count}명</b><span>한 칸만 더 맞으면 {round.win_lines > 1 ? `${round.win_lines}줄` : '빙고'}예요</span>
        </div>
      )}
      {lost && <div className="st-lost" role="status">연결이 끊겼어요. 다시 연결하는 중…</div>}
      {tease && fx?.type !== 'winner' && (
        <div className="st-tease" key={tease.key} onClick={() => setTease(null)} role="status">
          <div className="st-tease-bingo">빙고!</div>
          <div className="st-tease-place">{PLACE_LABEL[tease.place]}이 나왔어요</div>
          <div className="st-tease-q" aria-hidden="true">?</div>
          <p className="st-hint">누구일까요? 사회자가 곧 발표해요</p>
        </div>
      )}
      {/* 메달 발표 장면은 게임 중에만. 최종 결과(시상대)에서는 시상대 카드가 올라오는 걸로 발표해요 */}
      {fx?.type === 'winner' && scene !== 'podium' && <WinnerReveal key={fx.key} place={fx.place} state={state} d={d} onDone={() => setFx(null)} />}
      {!idle && <FullscreenButton />}
    </div>
  );
}

/* ---------------- 판 작성 중: 참가 QR ---------------- */
function Lobby({ roomId, joinUrl, d, joins, round }) {
  const ready = d.boards.filter((b) => b.ready).length;
  // 0: 'QR을 찍고 이름을 입력하세요' (6초) ↔ 1: 게임 방법 (8초)
  const [slide, setSlide] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setSlide((s) => 1 - s), slide === 0 ? 6000 : 8000);
    return () => clearTimeout(t);
  }, [slide]);
  return (
    <div className="st-lobby">
      <div className="st-lobby-text">
        <p className="st-eyebrow">{round.round_no}판 참가</p>
        {/* 안내 문구와 게임 규칙을 번갈아 보여 줘요 (한 화면에 다 넣으면 꽉 차서, 2026-12-09) */}
        <div className="st-lobby-slides">
          <div className={`st-slide ${slide === 0 ? 'on' : ''}`} aria-hidden={slide !== 0}>
            <h1 className="st-h1">QR을 찍고<br />이름을 입력하세요</h1>
          </div>
          <div className={`st-slide ${slide === 1 ? 'on' : ''}`} aria-hidden={slide !== 1}>
            <p className="st-rules-title">게임 방법</p>
            <ol className="st-rules">
              <li><b>1</b><span>빈 칸에 동료 이름을 채우세요<small>다른 팀·다른 직급이면 더 좋아요</small></span></li>
              <li><b>2</b><span>사회자가 부른 이름이 내 판에 있으면 직접 누르세요</span></li>
              <li><b>3</b><span>{round.win_lines > 1 ? `${round.win_lines}줄` : '한 줄'}을 먼저 채우면 우승이에요<small>가로·세로·대각선</small></span></li>
            </ol>
          </div>
        </div>
        <p className="st-url">{joinUrl.replace(/^https?:\/\//, '')} · 방 코드 <b>{roomId}</b></p>
        <div className="st-stats">
          <div><b>{d.claimedCount}</b><span>접속</span></div>
          <div><b>{ready}</b><span>선택 완료</span></div>
          <div><b>{d.members.length}</b><span>명단</span></div>
        </div>
        <div className="st-joins" aria-live="polite">
          {joins.map((j) => <span key={j.key} className="st-join">{j.name}님이 들어왔어요</span>)}
        </div>
      </div>
      <div className="st-qr"><QR url={joinUrl} size={520} /></div>
    </div>
  );
}

/* ---------------- 시작 카운트다운 ---------------- */
function Countdown({ value, go, round }) {
  return (
    <div className="st-center st-countdown">
      {go
        ? <div className="st-go" key="go">시작</div>
        : <div className="st-cd-num" key={value}>{value}</div>}
      <p className="st-hint">{round.round_no}판 · 목표 {round.win_lines}줄</p>
    </div>
  );
}

/* ---------------- 진행 중: 방금 호출 ---------------- */
function Play({ state, d, lastCall, fx, roomId, joinUrl }) {
  const teamColor = useTeamColor();
  const recent = [...state.calls].reverse().slice(1, 13);
  const announcedPlace = state.round.announced_place || 0;
  const shownWinners = state.winners.filter((w) => w.place <= announcedPlace);
  const pendingWinners = state.winners.filter((w) => w.place > announcedPlace);
  // 첫 호출 전, 또는 사회자가 '확인'을 누른 뒤(spin_seq ≥ 마지막 호출)에는 다음 호출까지 이름을 계속 돌려요 (2026-12-09)
  const spinning = !lastCall || (state.round.spin_seq || 0) >= lastCall.seq;
  return (
    <div className="st-play">
      <section className="st-hero">
        {spinning
          ? <NameSpinner d={d} nextSeq={(lastCall?.seq || 0) + 1} />
          : lastCall
          ? <CallReveal key={`${lastCall.seq}-${fx?.type === 'call' ? fx.key : 0}`} call={lastCall} d={d}
              animate={fx?.type === 'call'} />
          : null}
      </section>
      <aside className="st-side">
        <div className="st-side-qr">
          <QR url={joinUrl} size={180} />
          <div>
            <b>QR 접속</b>
            <span>방 코드 {roomId}</span>
            <span className="st-side-url">{joinUrl.replace(/^https?:\/\//, '')}</span>
          </div>
        </div>
        <div className="st-side-stats">
          <div><b>{state.calls.length}</b><span>호출</span></div>
          <div className={d.near > 0 ? 'hot' : ''}><b>{d.near}</b><span>우승 근접</span></div>
        </div>
        {state.winners.length > 0 && (
          <div className="st-side-winners">
            {shownWinners.map((w) => (
              <div key={w.member_id} className="st-sw"><span>{PLACE_LABEL[w.place]}</span>{memberTitle(d.byId.get(Number(w.member_id)))}</div>
            ))}
            {pendingWinners.map((w) => (
              <div key={w.member_id} className="st-sw pending"><span>{PLACE_LABEL[w.place]}</span>발표를 기다려요</div>
            ))}
          </div>
        )}
        <ol className="st-recent">
          {recent.map((c) => {
            const m = d.byId.get(Number(c.member_id));
            return (
              <li key={c.seq} style={teamVars(teamColor(m?.dept))}>
                <span className="st-seq">{c.seq}</span><i className="team-dot" /><span className="st-rn">{memberTitle(m)}</span>
              </li>
            );
          })}
        </ol>
      </aside>
    </div>
  );
}

// 다음 호출을 기다리는 동안: 아직 안 불린 이름이 끝없이 빠르게 바뀌어요 (슬롯). 호출되면 CallReveal 이 이어받아 멈춰요
function NameSpinner({ d, nextSeq }) {
  const pool = useMemo(() => {
    const left = d.members.filter((m) => !d.calledSet.has(Number(m.id))).map((m) => m.name);
    return left.length ? left : d.members.map((m) => m.name);
  }, [d.members, d.calledSet]);
  const still = reducedMotion();
  const [name, setName] = useState(() => pool[Math.floor(Math.random() * pool.length)] || '');
  useEffect(() => {
    if (still || pool.length < 2) return undefined;
    const t = setInterval(() => setName((prev) => {
      let next = prev;
      while (next === prev) next = pool[Math.floor(Math.random() * pool.length)];
      return next;
    }), 75);
    return () => clearInterval(t);
  }, [pool, still]);
  return (
    <div className="st-call spinning endless" aria-label="다음 이름을 기다리고 있어요">
      <div className="st-call-seq">#{nextSeq} 다음 이름은</div>
      <div className="st-call-card"><div className="st-call-name">{still ? '?' : name}</div></div>
      <p className="st-call-on">{nextSeq === 1 ? '사회자가 첫 이름을 부르면 멈춰요' : '사회자가 다음 이름을 부르면 멈춰요'}</p>
    </div>
  );
}

// 새 호출: 이름이 빠르게 바뀌다가(슬롯) 멈추면서 팀 색 카드로 떠요
function CallReveal({ call, d, animate }) {
  const teamColor = useTeamColor();
  const m = d.byId.get(Number(call.member_id));
  // 멈추기 전에 돌리는 이름도 아직 안 불린 사람만 써요 (사이 화면 NameSpinner 와 같게)
  const pool = useMemo(() => {
    const left = d.members.filter((x) => !d.calledSet.has(Number(x.id))).map((x) => x.name);
    return left.length ? left : d.members.map((x) => x.name);
  }, [d.members, d.calledSet]);
  const [spin, setSpin] = useState(() => (animate && !reducedMotion() ? pool[0] : null));

  useEffect(() => {
    if (!spin) return undefined;
    let alive = true;
    let i = 0;
    // 사이 화면에서 이미 돌고 있으니 짧게(약 0.3초) 느려지다 멈춰요 — 호출 후 1초 안에 이름이 떠요
    const steps = 7;
    const tick = () => {
      if (!alive) return;
      i += 1;
      if (i >= steps) { setSpin(null); return; }
      setSpin(pool[Math.floor(Math.random() * pool.length)]);
      setTimeout(tick, 30 + i * i * 1.2); // 점점 느려지게
    };
    const t = setTimeout(tick, 30);
    return () => { alive = false; clearTimeout(t); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (spin) {
    return (
      <div className="st-call spinning">
        <div className="st-call-seq">#{call.seq}</div>
        <div className="st-call-card"><div className="st-call-name">{spin}</div></div>
      </div>
    );
  }
  const on = d.onBoards.get(Number(call.member_id)) || 0;
  return (
    <div className={`st-call ${animate ? 'landed' : ''}`} style={teamVars(teamColor(m?.dept))}>
      <div className="st-call-seq">#{call.seq} 호출</div>
      <div className="st-call-card">
        {animate && <span className="st-burst" aria-hidden="true" />}
        <div className="st-call-name">{m?.name}</div>
        <div className="st-call-sub">{[m?.position, m?.dept].filter(Boolean).join(' · ')}</div>
      </div>
      {/* 아무 판에도 없을 때는 아무것도 안 보여 줘요 (분위기, 2026-12-09) · 체크 수도 안 보여 줘요 */}
      {on > 0 && <p className="st-call-on"><b>{on}명</b>의 판에 있어요</p>}
    </div>
  );
}

/* ---------------- 우승 발표 ---------------- */
function WinnerReveal({ place, state, d, onDone }) {
  const teamColor = useTeamColor();
  const list = state.winners.filter((w) => w.place === place);
  // 연출 순서 (2026-12-09 꾸미기): "N판 N등은" → 메달이 돌며 등장(뒤로 빛줄기) → 팀 색 이름 카드(1등 왕관·빛 스침) → 불꽃·색종이 (몇 번째 호출인지는 안 보여 줘요)
  return (
    <div className={`st-winner st-win-${place}`} onClick={onDone} role="dialog" aria-label={`${PLACE_LABEL[place]} 발표`}>
      <div className="st-rays" aria-hidden="true" />
      <Fireworks place={place} />
      <Confetti />
      <div className="st-winner-inner">
        <p className="st-win-intro">{state.round.round_no}판 {PLACE_LABEL[place]}은</p>
        <div className="st-medal-wrap" aria-hidden="true">
          <i className="st-ribbon l" /><i className="st-ribbon r" />
          <div className="st-medal"><span>{place}</span><small>등</small></div>
        </div>
        <div className="st-winner-names">
          {list.map((w) => {
            const m = d.byId.get(Number(w.member_id));
            return (
              <div key={w.member_id} className="st-wn" style={teamVars(teamColor(m?.dept))}>
                {place === 1 && <Crown />}
                <div className="st-wn-name">{m?.name}</div>
                <div className="st-wn-sub">{[m?.position, m?.dept].filter(Boolean).join(' · ')}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// 우승 발표 불꽃: 화면 여러 곳에서 차례로 터져요 (메달 색 + 금색)
function Fireworks({ place }) {
  const bursts = useMemo(() => {
    const colors = place === 1 ? ['#ffd76a', '#fff5db', '#d99a00'] : place === 2 ? ['#e6e8ef', '#ffffff', '#ffd76a'] : ['#f0a868', '#f8dcc4', '#ffd76a'];
    return Array.from({ length: 7 }, (_, b) => ({
      left: 8 + Math.random() * 84, top: 8 + Math.random() * 50,
      delay: 0.9 + b * 0.6 + Math.random() * 0.3, size: 10 + Math.random() * 8, color: colors[b % colors.length],
    }));
  }, [place]);
  if (reducedMotion()) return null;
  return (
    <div className="st-fireworks" aria-hidden="true">
      {bursts.map((b, i) => (
        <div key={i} className="st-fw" style={{ left: `${b.left}%`, top: `${b.top}%`, '--c': b.color, '--r': `${b.size}vmin` }}>
          {Array.from({ length: 16 }, (_, k) => (
            <i key={k} style={{ '--a': `${(k * 360) / 16}deg`, animationDelay: `${b.delay}s` }} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Confetti() {
  const pieces = useMemo(() => {
    // color.state.line-complete / line-complete-soft 와 팀 색
    const colors = ['#d99a00', '#fff5db', '#ffffff', ...TEAM_PALETTE.slice(0, 9).map((c) => c.solid)];
    return Array.from({ length: 90 }, (_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 1.2,
      dur: 2.8 + Math.random() * 2.4,
      w: 8 + Math.random() * 8,
      h: 10 + Math.random() * 12,
      rot: Math.random() * 360,
      drift: (Math.random() - 0.5) * 30,
      color: colors[i % colors.length],
    }));
  }, []);
  if (reducedMotion()) return null;
  return (
    <div className="st-confetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <i key={i} style={{
          left: `${p.left}%`, width: p.w, height: p.h, background: p.color,
          animationDelay: `${p.delay}s`, animationDuration: `${p.dur}s`,
          '--rot': `${p.rot}deg`, '--drift': `${p.drift}vw`,
        }} />
      ))}
    </div>
  );
}

/* ---------------- 시상대 (발표한 등수만) ---------------- */
function Podium({ state, d, announced }) {
  const teamColor = useTeamColor();
  const { round } = state;
  const places = [...new Set(state.winners.map((w) => w.place))].sort((a, b) => a - b);
  // 자리: 1·2·3등 칸. 조기 종료로 안 나온 등수는 비워 둬요
  const slots = [2, 1, 3].map((p) => ({ p, list: state.winners.filter((w) => w.place === p) }));
  const ended = round.status === 'ended';
  return (
    <div className="st-podium-wrap">
      <div className="st-beams" aria-hidden="true"><i /><i /></div>
      <Sparkles />
      <header className="st-podium-head">
        <p className="st-eyebrow">{ended ? (state.winners.length ? '축하해요' : '수고했어요') : '지금까지 순위'}</p>
        <h1 className="st-h1">{round.round_no}판 {ended ? '결과' : '순위'}</h1>
      </header>
      <div className="st-podium">
        {slots.map(({ p, list }) => {
          const shown = p <= announced && list.length > 0;
          const skipped = list.length === 0 && (places.some((x) => x > p) || ended);
          return (
            <div key={p} className={`st-pod st-pod-${p} ${shown ? 'shown' : ''}`}>
              <div className="st-pod-names">
                {shown && list.map((w) => {
                  const m = d.byId.get(Number(w.member_id));
                  return (
                    <div key={w.member_id} className="st-pod-card" style={teamVars(teamColor(m?.dept))}>
                      {p === 1 && <Crown />}
                      <div className="st-pod-nm">{m?.name}</div>
                      <div className="st-pod-sub">{[m?.position, m?.dept].filter(Boolean).join(' · ')}</div>                    </div>
                  );
                })}
                {!shown && list.length > 0 && <div className="st-pod-q">?</div>}
                {!shown && list.length === 0 && <div className="st-pod-empty">{skipped ? '없음' : ''}</div>}
              </div>
              <div className="st-pod-block"><span className="st-pod-num">{p}</span><span className="st-pod-lbl">등</span></div>
            </div>
          );
        })}
      </div>
      {/* 아래 요약(호출·참가·목표·안내 문구)은 없앴어요 (2026-12-09 사용자) */}
    </div>
  );
}

function Crown() {
  return (
    <svg className="st-crown" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z" />
    </svg>
  );
}

// 시상대 배경에 반짝이는 작은 별 (장식, 연출 아님 — 처음 열어도 계속 반짝여요)
function Sparkles() {
  const dots = useMemo(() => Array.from({ length: 28 }, () => ({
    left: Math.random() * 100, top: Math.random() * 70, size: 0.4 + Math.random() * 0.9,
    delay: Math.random() * 4, dur: 2.4 + Math.random() * 2.6,
  })), []);
  return (
    <div className="st-sparkles" aria-hidden="true">
      {dots.map((s, i) => (
        <i key={i} style={{ left: `${s.left}%`, top: `${s.top}%`, width: `${s.size}vmin`, height: `${s.size}vmin`,
          animationDelay: `${s.delay}s`, animationDuration: `${s.dur}s` }} />
      ))}
    </div>
  );
}

/* ---------------- 마우스를 안 움직이면 커서·버튼 숨기기, 오래 끊기면 알리기 ---------------- */
function useIdle(ms) {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let t = setTimeout(() => setIdle(true), ms);
    const wake = () => { setIdle(false); clearTimeout(t); t = setTimeout(() => setIdle(true), ms); };
    const evs = ['mousemove', 'mousedown', 'keydown', 'touchstart'];
    evs.forEach((e) => window.addEventListener(e, wake, { passive: true }));
    return () => { clearTimeout(t); evs.forEach((e) => window.removeEventListener(e, wake)); };
  }, [ms]);
  return idle;
}

// on 이 ms 이상 이어질 때만 true (요청 한 번 실패로는 띄우지 않아요)
function useLasting(on, ms) {
  const [v, setV] = useState(false);
  useEffect(() => {
    if (!on) { setV(false); return undefined; }
    const t = setTimeout(() => setV(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return v;
}

/* ---------------- 전체 화면 + 화면 꺼짐 방지 ---------------- */
function FullscreenButton() {
  const [full, setFull] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    // 큰 화면이 절전으로 꺼지지 않게 (지원하는 브라우저만)
    let lock = null;
    const keep = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* ignore */ } };
    const onVis = () => { if (document.visibilityState === 'visible') keep(); };
    keep();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('fullscreenchange', on);
      document.removeEventListener('visibilitychange', onVis);
      lock?.release?.().catch(() => {});
    };
  }, []);
  if (full || !document.documentElement.requestFullscreen) return null;
  return (
    <button className="st-full" onClick={() => document.documentElement.requestFullscreen().catch(() => {})}>
      전체 화면
    </button>
  );
}
