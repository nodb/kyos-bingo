import { useEffect, useMemo, useRef, useState } from 'react';
import { analyze } from './bingo';

/**
 * 사회자 토큰으로 받은 상태(get_state, 모든 판 포함)를 화면에서 쓰기 좋게 정리해요.
 * 사회자 휴대폰(Host)과 큰 화면(Stage)이 같은 계산을 써요. 판정·순위 자체는 서버 결과(winners)예요.
 * - 줄 수·우승 근접은 참가자가 직접 누른 칸(marks) 기준이에요 (2026-12-09 규칙 변경)
 * - near: 우승 근접(목표 줄까지 한 칸 남은 사람) 수
 * - checkedBy: 이름별로 판에서 눌러 체크한 사람 수, pending: 불렸는데 아직 안 누른 칸 수
 */
export function deriveRoom(state) {
  const { round } = state;
  const n = round.board_size;
  const allMembers = state.members;
  const members = allMembers.filter((m) => !m.removed);
  const byId = new Map(allMembers.map((m) => [Number(m.id), m]));
  const calledSet = new Set(state.calls.map((c) => Number(c.member_id)));
  const seqById = new Map(state.calls.map((c) => [Number(c.member_id), c.seq]));
  const placeById = new Map(state.winners.map((w) => [Number(w.member_id), w.place]));
  const boards = (state.boards || []).map((b) => ({
    ...b, member_id: Number(b.member_id),
    cells: b.cells.map((x) => (x == null ? null : Number(x))),
    marks: new Set((b.marks || []).map(Number)),
  }));
  const checkedBy = new Map();
  boards.forEach((b) => b.marks.forEach((x) => checkedBy.set(x, (checkedBy.get(x) || 0) + 1)));
  const boardById = new Map(boards.map((b) => [b.member_id, b]));
  const onBoards = new Map();
  boards.forEach((b) => b.cells.forEach((x) => x != null && onBoards.set(x, (onBoards.get(x) || 0) + 1)));
  const claimedCount = members.filter((m) => m.claimed).length;
  const participants = members.filter((m) => m.claimed || boardById.has(Number(m.id)));
  const rows = participants.map((m) => {
    const id = Number(m.id);
    const b = boardById.get(id);
    const filled = b ? b.cells.filter((x) => x != null).length : 0;
    const a = b && round.status !== 'filling' ? analyze(b.cells, b.marks, n) : null;
    const pendingCells = b && round.status === 'playing' ? b.cells.filter((x) => x != null && calledSet.has(x) && !b.marks.has(x)).length : 0;
    const lines = a?.lines ?? 0;
    const nearest = a?.nearest ?? 0;
    const place = placeById.get(id);
    const near = !place && !!b && round.status === 'playing' && lines === round.win_lines - 1 && nearest === 1;
    return { m, id, b, filled, lines, nearest, place, near, pending: pendingCells };
  });
  const near = rows.filter((r) => r.near).length;
  // 아직 큰 화면에 발표하지 않은 다음 등수 (없으면 null)
  const announced = round.announced_place || 0;
  const pending = state.winners.map((w) => w.place).filter((p) => p > announced);
  const nextPlace = pending.length ? Math.min(...pending) : null;
  return { members, byId, calledSet, seqById, placeById, boards, boardById, onBoards, checkedBy, claimedCount, rows, near, nextPlace };
}

export const useDerived = (state) => useMemo(() => deriveRoom(state), [state]);

/**
 * 시작 카운트다운 남은 초. 서버가 계산한 countdown_ms(남은 밀리초)를 받은 순간부터 기기 시계로 줄여 가요.
 * 기기 시계가 서버와 달라도 "남은 시간"만 쓰므로 어긋나지 않아요. 다시 받을 때 0.4초 넘게 차이 날 때만 맞춰요.
 * state 가 바뀔 때마다(새로 받을 때마다) 다시 맞춰 봐요.
 */
export function useCountdown(state) {
  const endRef = useRef(0);
  const seenRef = useRef(null);
  if (state !== seenRef.current) { // 새로 받은 상태일 때만 맞춰요
    seenRef.current = state;
    const ms = state?.round?.countdown_ms || 0;
    const cand = ms > 0 ? Date.now() + ms : 0;
    if (!cand) endRef.current = 0;
    else if (Math.abs(cand - endRef.current) > 400) endRef.current = cand;
  }
  const end = endRef.current;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!end) return undefined;
    setNow(Date.now());
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= end) clearInterval(id);
    }, 100);
    return () => clearInterval(id);
  }, [end]);
  if (!end) return 0;
  return Math.max(0, Math.ceil((end - now) / 1000));
}
