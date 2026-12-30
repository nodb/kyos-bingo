import { useMemo, useState } from 'react';
import { matchQuery } from '../lib/hangul';
import { teamVars, useTeamColor } from '../lib/teams';

/**
 * 명단 검색 리스트 (초성 검색 지원)
 * - status(m): { disabled, label } 를 돌려주면 오른쪽에 상태 표시
 * - right(m): 오른쪽 추가 정보
 */
export default function MemberSearch({
  members, onPick, status, right, selectedId, placeholder = '이름·부서 검색 (초성 가능)',
  autoFocus = false, filters = null, emptyText = '검색 결과가 없어요.', limit = 150, sortByName = false,
}) {
  const [q, setQ] = useState('');
  const teamColor = useTeamColor();
  const list = useMemo(() => {
    const found = members.filter((m) => matchQuery(`${m.name} ${m.position} ${m.dept}`, q));
    // sortByName: 이름 가나다순 (동명이인은 부서·직급 순)
    return sortByName
      ? [...found].sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.dept.localeCompare(b.dept, 'ko') || a.position.localeCompare(b.position, 'ko'))
      : found;
  }, [members, q, sortByName]);
  return (
    <div className="member-search">
      <div className="search-row">
        <input
          className="input search-input"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          autoFocus={autoFocus}
          autoComplete="off"
        />
        {q && <button className="btn btn-ghost btn-sm" onClick={() => setQ('')}>지우기</button>}
      </div>
      {filters}
      <div className="member-list">
        {list.slice(0, limit).map((m) => {
          const s = status ? status(m) : null;
          return (
            <button
              key={m.id}
              className={`member-item${selectedId === m.id ? ' selected' : ''}${s?.disabled ? ' disabled' : ''}`}
              onClick={() => !s?.hardDisabled && onPick(m)}
              disabled={s?.hardDisabled}
            >
              <span className="mi-main">
                <span className="mi-name">{m.name}{m.position && <span className="mi-pos"> {m.position}</span>}</span>
                <span className="mi-dept" style={teamVars(teamColor(m.dept))}><i className="team-dot" />{m.dept}</span>
              </span>
              <span className="mi-right">
                {right && right(m)}
                {s?.label && <span className={`pill ${s.pill || ''}`}>{s.label}</span>}
              </span>
            </button>
          );
        })}
        {list.length === 0 && <div className="empty">{emptyText}</div>}
        {list.length > limit && <div className="empty">{list.length - limit}명 더 있어요. 검색어를 입력해 주세요.</div>}
      </div>
    </div>
  );
}
