import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { matchQuery } from '../lib/hangul';
import { teamVars, useTeamColor } from '../lib/teams';
import { Icon } from './ui';

/**
 * 빙고 칸에 넣을 사람 고르기: 팀(부서)별로 묶어 +/− 로 접고 펼쳐요.
 * - 고를 수 있는 사람은 흰 이름표, 이미 다른 칸에 넣은 사람은 회색 이름표('사용 중')
 * - 같은 팀·같은 직급은 막지 않고 권장 문구만 보여요. 순서만 권장 대상(다른 팀·다른 직급)을 위로, 내 팀을 맨 아래로
 * - 검색어가 있으면 맞는 사람이 있는 팀을 모두 펼쳐 보여요
 * - 펼친 팀(open)과 스크롤 위치(scrollMemo)는 부모가 들고 있어서 다른 칸을 고를 때도 그대로 유지돼요
 *
 * blocked(m) → null(고를 수 있음) | '사용 중' 같은 짧은 사유(회색 이름표 아래 표시)
 * notRecommended(m) → true 면 같은 팀·같은 직급 (정렬에만 사용)
 * scrollMemo → { current: number } 감싼 창(.modal-body)의 스크롤 위치를 기억해요
 */
export default function TeamPicker({ members, blocked, notRecommended = () => false, selectedId, onPick, open, setOpen, myDept, scrollMemo }) {
  const [q, setQ] = useState('');
  const root = useRef(null);

  // 창을 다시 열면 지난번 스크롤 위치부터 보여 줘요
  useLayoutEffect(() => {
    const el = root.current?.closest('.modal-body');
    if (!el || !scrollMemo) return undefined;
    el.scrollTop = scrollMemo.current || 0;
    const onScroll = () => { scrollMemo.current = el.scrollTop; };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [scrollMemo]);
  const teamColor = useTeamColor();

  const groups = useMemo(() => {
    const map = new Map();
    for (const m of members) {
      if (!matchQuery(`${m.name} ${m.position} ${m.dept}`, q)) continue;
      const d = m.dept || '부서 없음';
      if (!map.has(d)) map.set(d, []);
      map.get(d).push(m);
    }
    // 가나다순, 내 팀은 맨 아래
    return [...map.entries()]
      .sort(([a], [b]) => (a === myDept) - (b === myDept) || a.localeCompare(b, 'ko'))
      // 팀 안에서는 권장 대상(다른 직급)을 위로
      .map(([dept, list]) => ({
        dept,
        list: [...list].sort((a, b) => notRecommended(a) - notRecommended(b)),
      }));
  }, [members, q, notRecommended, myDept]);

  const searching = q.trim() !== '';
  const toggle = (d) => setOpen((o) => ({ ...o, [d]: !o[d] }));
  const allOpen = groups.length > 0 && groups.every((g) => open[g.dept]);
  const setAll = (v) => setOpen(Object.fromEntries(groups.map((g) => [g.dept, v])));

  return (
    <div className="team-picker" ref={root}>
      <div className="search-row">
        <input className="input search-input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="이름 검색" autoComplete="off" />
        {q
          ? <button className="btn btn-ghost btn-sm" onClick={() => setQ('')}>지우기</button>
          : <button className="btn btn-ghost btn-sm" onClick={() => setAll(!allOpen)}>{allOpen ? '모두 접기' : '모두 펼치기'}</button>}
      </div>
      <p className="tp-hint">회색은 이미 넣은 사람이에요</p>

      {groups.map(({ dept, list }) => {
        const expanded = searching || !!open[dept];
        return (
          <section key={dept} className="tp-group">
            <button className="tp-head" onClick={() => toggle(dept)} aria-expanded={expanded} disabled={searching}>
              <Icon name={expanded ? 'minus' : 'plus'} />
              <i className="team-dot" style={teamVars(teamColor(dept))} />
              <span className="tp-dept">{dept}</span>
              <span className="tp-count">{list.length}명</span>
            </button>
            {expanded && (
              <div className="tp-grid">
                {list.map((m) => {
                  const reason = blocked(m);
                  const off = reason != null;
                  return (
                    <button key={m.id} className={`tp-item${selectedId === Number(m.id) ? ' selected' : ''}`}
                      disabled={off} onClick={() => onPick(m)}>
                      <span className="tp-name">{m.name}</span>
                      <span className="tp-pos">{m.position}{reason ? ` · ${reason}` : ''}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
      {groups.length === 0 && <div className="empty">검색 결과가 없어요.</div>}
    </div>
  );
}
