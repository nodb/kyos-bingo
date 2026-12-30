// 줄 목록(인덱스) — 가로, 세로, 대각선 2
export function lineIndexes(n) {
  const lines = [];
  for (let i = 0; i < n; i++) {
    lines.push(Array.from({ length: n }, (_, j) => i * n + j));
    lines.push(Array.from({ length: n }, (_, j) => j * n + i));
  }
  lines.push(Array.from({ length: n }, (_, i) => i * n + i));
  lines.push(Array.from({ length: n }, (_, i) => i * n + (n - 1 - i)));
  return lines;
}

// 완성 줄 수, 다음 줄까지 남은 최소 칸, 완성된 칸 인덱스
export function analyze(cells, calledSet, n) {
  const marked = cells.map((id) => id != null && calledSet.has(Number(id)));
  let lines = 0;
  let nearest = Infinity;
  const lineCells = new Set();
  for (const idx of lineIndexes(n)) {
    const missing = idx.filter((i) => !marked[i]).length;
    if (missing === 0) {
      lines++;
      idx.forEach((i) => lineCells.add(i));
    } else {
      nearest = Math.min(nearest, missing);
    }
  }
  return { marked, lines, nearest: nearest === Infinity ? 0 : nearest, lineCells };
}

export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 권장하지 않는 선택: 본인과 같은 팀(부서) 또는 같은 직급. 빈 값은 해당 없음 (서버 _pick_blocked 와 같은 규칙). 막지는 않고 순서·안내에만 씀 */
export function pickBlocked(me, m) {
  if (!me || !m) return false;
  return (!!me.dept && m.dept === me.dept) || (!!me.position && m.position === me.position);
}

export const PLACE_LABEL = { 1: '1등', 2: '2등', 3: '3등' };
