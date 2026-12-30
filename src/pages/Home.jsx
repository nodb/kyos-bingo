import { useEffect, useState } from 'react';
import { rpc, errorMessage } from '../lib/api';
import { parseRosterFile, SAMPLE_CSV } from '../lib/csv';
import { store, hostKey } from '../lib/storage';
import { go } from '../lib/nav';
import { BrandMark, Icon, Modal, Warn } from '../components/ui';

// 프로젝트 최상위의 명단.csv 를 빌드에 포함 (로컬 전용. 파일이 없으면 기본 명단 기능만 숨김, 배포에는 .vercelignore 로 제외)
const PRESET_URL = Object.values(import.meta.glob('/명단.csv', { query: '?url', import: 'default', eager: true }))[0] || null;
const PRESET_NAME = '명단.csv';

const STATUS_LABEL = { filling: '판 작성 중', playing: '진행 중', ended: '판 끝남' };
const STATUS_PILL = { filling: 'pill', playing: 'pill pill-ok', ended: 'pill pill-muted' };

/**
 * 처음 화면 (2026-12-09 개편)
 * - / : 방 코드 검색(→ 참가자·사회자 고르기) · '방 찾기' · '새 게임'
 * - /rooms : 지금 있는 모든 방 목록 (list_rooms)
 * - /new : 새 게임 방 만들기 (기존 화면)
 */
export default function Home({ view = 'main' }) {
  if (view === 'new') return <NewRoom />;
  if (view === 'rooms') return <RoomList />;
  return <Main />;
}

function Main() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [found, setFound] = useState(null);

  const search = async (e) => {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    if (c.length !== 6) return setErr('방 코드 6자리를 넣어 주세요.');
    setErr('');
    setBusy(true);
    try {
      const s = await rpc('get_state', { p_room: c, p_token: null });
      const members = s.members.filter((m) => !m.removed);
      setFound({
        id: c, title: s.room.title, round_no: s.round?.round_no, status: s.round?.status,
        members: members.length, claimed: members.filter((m) => m.claimed).length,
      });
    } catch (e2) {
      setErr(errorMessage(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page narrow">
      <header className="hero">
        <BrandMark />
        <h1>교스빙고</h1>
        <p className="muted">QR로 모여 동료 이름으로 채우는 회식 빙고</p>
      </header>

      <section className="card">
        <h2>방 코드로 찾기</h2>
        <form className="inline-form" onSubmit={search}>
          <input className="input room-code-input" value={code} maxLength={6} autoComplete="off" autoCapitalize="characters"
            onChange={(e) => { setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); setErr(''); }}
            placeholder="방 코드 6자리" aria-label="방 코드" />
          <button className="btn btn-primary" type="submit" disabled={busy}>
            <Icon name="search" />{busy ? '찾는 중…' : '찾기'}
          </button>
        </form>
        {err && <p className="field-error">{err}</p>}
      </section>

      <nav className="nav-list">
        <button className="nav-row" onClick={() => go('/rooms')}>
          <span className="nav-icon"><Icon name="list" size={20} /></span>
          <span className="nav-text"><b>방 찾기</b><small>지금 있는 모든 방을 봐요</small></span>
          <Icon name="chevron-right" size={20} />
        </button>
        <button className="nav-row" onClick={() => go('/new')}>
          <span className="nav-icon"><Icon name="plus" size={20} /></span>
          <span className="nav-text"><b>새 게임</b><small>명단을 올리고 새 방을 만들어요</small></span>
          <Icon name="chevron-right" size={20} />
        </button>
      </nav>

      {found && <RoomChoice room={found} onClose={() => setFound(null)} />}
    </div>
  );
}

/* ---------------- 방 목록 ---------------- */
function RoomList() {
  const [rooms, setRooms] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(null);

  const load = async () => {
    setBusy(true);
    setErr('');
    try {
      setRooms(await rpc('list_rooms', {}));
    } catch {
      setErr('방 목록을 불러오지 못했어요. 잠시 뒤 새로고침해 주세요.');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { load(); }, []);

  return (
    <div className="page narrow">
      <BackLink />
      <div className="page-head">
        <h1 className="page-title">방 찾기</h1>
        <button className="btn btn-sm" onClick={load} disabled={busy}><Icon name="refresh" />새로고침</button>
      </div>
      {rooms && <p className="muted small">방 {rooms.length}개 · 최근에 움직인 방이 위에 있어요</p>}

      {err && <div className="alert">{err}</div>}
      {!rooms && !err && <p className="empty">불러오는 중…</p>}
      {rooms && rooms.length === 0 && <p className="empty">아직 만든 방이 없어요. 처음 화면의 '새 게임'에서 만들어요</p>}

      {rooms && rooms.length > 0 && (
        <ul className="room-list">
          {rooms.map((r) => (
            <li key={r.id}>
              <button className="room-item" onClick={() => setPick(r)}>
                <span className="ri-main">
                  <span className="ri-title">{r.title}</span>
                  <span className="ri-sub">
                    <span className="ri-code">{r.id}</span>
                    {r.round_no ? ` · ${r.round_no}판` : ''} · 접속 {r.claimed}/{r.members}명 · {ago(r.updated_at)}
                  </span>
                </span>
                {r.status && <span className={STATUS_PILL[r.status]}>{STATUS_LABEL[r.status]}</span>}
                <Icon name="chevron-right" size={20} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {pick && <RoomChoice room={pick} onClose={() => setPick(null)} />}
    </div>
  );
}

function ago(t) {
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}

/* ---------------- 방 고른 뒤: 참가자 / 사회자(PIN) ---------------- */
function RoomChoice({ room, onClose }) {
  const [mode, setMode] = useState('pick');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const hostLogin = async (e) => {
    e?.preventDefault();
    if (!pin) return setErr('PIN을 넣어 주세요.');
    setErr('');
    setBusy(true);
    try {
      const res = await rpc('host_login', { p_room: room.id, p_pin: pin });
      store.set(hostKey(room.id), res.host_token);
      go(`/host/${room.id}`);
    } catch (e2) {
      setErr(errorMessage(e2));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} closeX title={room.title} className="room-choice"
      actions={mode === 'pick' ? (
        <>
          <button className="btn" onClick={() => setMode('pin')}>사회자로 들어가기</button>
          <button className="btn btn-primary" onClick={() => go(`/r/${room.id}`)}>참가자로 들어가기</button>
        </>
      ) : (
        <>
          <button className="btn" onClick={() => { setMode('pick'); setErr(''); setPin(''); }}>뒤로</button>
          <button className="btn btn-primary" onClick={hostLogin} disabled={busy}>{busy ? '확인 중…' : '들어가기'}</button>
        </>
      )}>
      <p className="room-choice-meta">
        <span className="ri-code">{room.id}</span>
        {room.round_no ? ` · ${room.round_no}판 ${STATUS_LABEL[room.status] || ''}` : ''} · 접속 {room.claimed}/{room.members}명
      </p>
      {mode === 'pick' ? (
        <p className="muted small">어떻게 들어갈까요?</p>
      ) : (
        <form onSubmit={hostLogin}>
          <label className="field">
            <span>사회자 PIN</span>
            <input className="input" type="password" inputMode="numeric" autoFocus value={pin}
              onChange={(e) => { setPin(e.target.value.replace(/\D/g, '')); setErr(''); }} placeholder="숫자 4~8자리" />
          </label>
          {err && <p className="field-error">{err}</p>}
        </form>
      )}
    </Modal>
  );
}

function BackLink() {
  return (
    <button className="link-btn back-link" onClick={() => go('/')}>
      <Icon name="chevron-left" />처음으로
    </button>
  );
}

/* ---------------- 새 게임 방 만들기 ---------------- */
function NewRoom() {
  const [title, setTitle] = useState('');
  const [pin, setPin] = useState('');
  const [roster, setRoster] = useState(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const onFile = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = ''; // 같은 파일을 다시 골라도 반영되도록
    if (!f) return;
    setFileName(f.name);
    setErr('');
    setRoster(await parseRosterFile(f));
  };

  // 미리 넣어 둔 명단.csv 불러오기 (처음 화면에서 자동 선택)
  const loadPreset = async () => {
    if (!PRESET_URL) return;
    setErr('');
    try {
      const res = await fetch(PRESET_URL);
      if (!res.ok) throw new Error();
      setRoster(await parseRosterFile(await res.blob()));
      setFileName(PRESET_NAME);
    } catch {
      setErr('기본 명단을 불러오지 못했어요. CSV 파일을 직접 올려 주세요.');
    }
  };
  useEffect(() => { loadPreset(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const usingPreset = !!PRESET_URL && fileName === PRESET_NAME;

  const downloadSample = () => {
    const blob = new Blob(['﻿' + SAMPLE_CSV], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '명단_예시.csv';
    a.click();
  };

  const create = async () => {
    setErr('');
    if (!/^\d{4,8}$/.test(pin)) return setErr('사회자 PIN은 숫자 4~8자리로 정해 주세요.');
    if (!roster?.members.length) return setErr('명단 CSV를 올려 주세요.');
    if (roster.members.length < 9) return setErr('명단이 최소 9명은 있어야 해요. (3×3 판 기준)');
    setBusy(true);
    try {
      const res = await rpc('create_room', { p_title: title, p_pin: pin, p_members: roster.members });
      store.set(hostKey(res.room_id), res.host_token);
      go(`/host/${res.room_id}`);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page narrow">
      <BackLink />
      <h1 className="page-title">새 게임</h1>

      {err && <div className="alert">{err}</div>}

      <section className="card">
        <h2>새 게임 방 만들기</h2>
        <label className="field">
          <span>방 이름</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="비워 두면 '교스빙고'" />
        </label>
        <label className="field">
          <span>사회자 PIN (숫자 4~8자리)</span>
          <input className="input" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="다른 기기에서 사회자로 들어올 때 필요해요" />
        </label>
        <div className="field">
          <span>참석자 명단 CSV <small className="muted">(부서, 이름, 직급)</small></span>
          {usingPreset && (
            <div className="preset-box">
              <div>
                <div className="preset-title">기본 명단 사용 중</div>
                <div className="muted small">{PRESET_NAME}{roster ? ` · ${roster.members.length}명` : ' · 불러오는 중…'}</div>
              </div>
              <span className="pill pill-ok">선택됨</span>
            </div>
          )}
          <label className={`file-drop${usingPreset ? ' file-drop-sub' : ''}`}>
            <input type="file" accept=".csv,text/csv" onChange={onFile} hidden />
            {usingPreset ? '다른 CSV 파일로 바꾸기' : fileName ? <><Icon name="file" />{fileName}</> : 'CSV 파일 선택하기'}
          </label>
          <div className="btn-row">
            {PRESET_URL && !usingPreset && <button className="link-btn" onClick={loadPreset}>기본 명단({PRESET_NAME})으로 되돌리기</button>}
            <button className="link-btn" onClick={downloadSample}>예시 CSV 받기</button>
          </div>
        </div>

        {roster && (
          <div className="roster-preview">
            <div className="rp-head">
              <strong>{roster.members.length}명</strong> 불러옴
            </div>
            {roster.warnings.map((w) => <Warn key={w}>{w}</Warn>)}
            {roster.members.length < 16 && <Warn>4×4 판은 16명 이상 필요해요. 이 명단으로는 3×3 판만 할 수 있어요.</Warn>}
            <div className="rp-table">
              {roster.members.slice(0, 8).map((m, i) => (
                <div key={i} className="rp-row"><span>{m.dept}</span><span>{m.name}</span><span>{m.position}</span></div>
              ))}
              {roster.members.length > 8 && <div className="rp-more">… 외 {roster.members.length - 8}명</div>}
            </div>
          </div>
        )}

        <button className="btn btn-primary btn-block" onClick={create} disabled={busy}>
          {busy ? '만드는 중…' : '방 만들기'}
        </button>
      </section>
    </div>
  );
}
