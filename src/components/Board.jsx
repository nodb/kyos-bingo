import { teamVars, useTeamColor } from '../lib/teams';

/**
 * 빙고판
 * cells: member id 배열 (null = 빈 칸)
 * marked / lineCells: 체크한 칸(참가자가 직접 누른 칸), 줄 완성 칸
 * callable: 불렸는데 아직 안 누른 칸 → 반짝이며 "눌러요" 표시 (2026-12-09 직접 체크 규칙)
 * shake: 잘못 누른 칸(아직 안 불림) 인덱스 → 짧게 흔들림
 * 칸 배경은 팀(부서) 색. 체크한 칸은 같은 팀 색을 진하게 + 체크 표시
 */
export default function Board({ n, cells, byId, dupNames, marked, lineCells, callable, shake, highlight, onCellClick, editable }) {
  const teamColor = useTeamColor();
  return (
    <div className={`board board-${n}${editable ? ' editable' : ''}`} style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>
      {cells.map((id, i) => {
        const m = id != null ? byId.get(Number(id)) : null;
        const cls = [
          'cell',
          m ? 'team' : 'empty',
          marked?.[i] && 'marked',
          !marked?.[i] && callable?.[i] && 'callable',
          shake?.i === i && 'shake',
          lineCells?.has(i) && 'in-line',
          highlight != null && Number(id) === highlight && 'pulse',
        ].filter(Boolean).join(' ');
        return (
          <button key={shake?.i === i ? `${i}-${shake.k}` : i} className={cls} style={m ? { ...teamVars(teamColor(m.dept)), '--rnd': `${(Number(id) * 137) % 360}deg` } : undefined}
            onClick={() => onCellClick?.(i)} disabled={!onCellClick}>
            {m ? (
              <>
                {!marked?.[i] && callable?.[i] && <span className="cell-tap" aria-hidden="true">눌러요</span>}
                <span className="cell-name">{m.name}</span>
                <span className="cell-sub">
                  {m.position}
                  {dupNames?.has(m.name) && m.dept ? ` · ${m.dept}` : ''}
                </span>
              </>
            ) : (
              <span className="cell-plus">{editable ? '+' : ''}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** 판에 들어 있는 팀 색상 안내 */
export function TeamLegend({ cells, byId }) {
  const teamColor = useTeamColor();
  const depts = [...new Set(cells.filter((x) => x != null).map((id) => byId.get(Number(id))?.dept).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'ko'));
  if (!depts.length) return null;
  return (
    <div className="team-legend">
      {depts.map((d) => (
        <span key={d} className="legend-item" style={teamVars(teamColor(d))}><i />{d}</span>
      ))}
    </div>
  );
}
