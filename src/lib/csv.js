// 명단 CSV 파싱: 부서,이름,직급  (헤더 있어도/없어도 됨, UTF-8 · EUC-KR 모두 지원)

function decode(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('euc-kr').decode(buffer); // 엑셀에서 저장한 CSV
  }
}

function parseRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

const HEADER = { dept: ['부서', '팀', '소속', 'dept', 'department'], name: ['이름', '성명', 'name'], position: ['직급', '직위', '직책', 'position', 'title'] };

export async function parseRosterFile(file) {
  const text = decode(await file.arrayBuffer());
  const rows = parseRows(text);
  const warnings = [];
  if (!rows.length) return { members: [], warnings: ['빈 파일이에요.'] };

  // 헤더 감지
  let col = { dept: 0, name: 1, position: 2 };
  const first = rows[0].map((c) => c.toLowerCase());
  const isHeader = first.some((c) => HEADER.name.includes(c));
  if (isHeader) {
    const find = (keys) => first.findIndex((c) => keys.includes(c));
    col = { dept: find(HEADER.dept), name: find(HEADER.name), position: find(HEADER.position) };
    rows.shift();
  } else if (rows[0].length < 2) {
    warnings.push('열이 1개뿐이에요. "부서,이름,직급" 순서인지 확인해 주세요.');
  }

  const seen = new Set();
  const members = [];
  let emptyCount = 0;
  let dupCount = 0;
  rows.forEach((r) => {
    const m = {
      dept: col.dept >= 0 ? r[col.dept] || '' : '',
      name: col.name >= 0 ? r[col.name] || '' : '',
      position: col.position >= 0 ? r[col.position] || '' : '',
    };
    if (!m.name) { emptyCount++; return; }
    const key = `${m.dept}|${m.name}|${m.position}`;
    if (seen.has(key)) { dupCount++; return; }
    seen.add(key);
    members.push(m);
  });
  if (emptyCount) warnings.push(`이름이 비어 있는 ${emptyCount}행은 제외했어요.`);
  if (dupCount) warnings.push(`완전히 같은 중복 ${dupCount}행은 하나만 남겼어요.`);

  // 동명이인 안내 (부서·직급까지 같으면 구분 불가)
  const byName = {};
  members.forEach((m) => { (byName[m.name] ||= []).push(m); });
  const dupNames = Object.entries(byName).filter(([, list]) => list.length > 1);
  if (dupNames.length) {
    warnings.push(`동명이인 ${dupNames.length}명: ${dupNames.map(([n]) => n).slice(0, 5).join(', ')}${dupNames.length > 5 ? ' 외' : ''} — 부서·직급으로 구분해서 표시돼요.`);
  }
  return { members, warnings };
}

export const SAMPLE_CSV = '부서,이름,직급\nIT전략팀,김민수,과장\n여신심사팀,김민수,대리\n인사팀,이지은,차장\n';
