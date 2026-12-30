// 한글 초성 검색: "ㄱㅁㅅ" → 김민수, "김ㅁ" → 김민수 처럼 섞어서도 검색
const CHO = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
const CHO_SET = new Set(CHO);

function chosungOf(ch) {
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return CHO[Math.floor((code - 0xac00) / 588)];
  return null;
}

function charMatch(q, t) {
  if (q === t) return true;
  if (CHO_SET.has(q)) return chosungOf(t) === q;
  return false;
}

export function matchQuery(text, query) {
  const q = query.replace(/\s+/g, '').toLowerCase();
  if (!q) return true;
  const t = text.replace(/\s+/g, '').toLowerCase();
  outer: for (let i = 0; i + q.length <= t.length; i++) {
    for (let j = 0; j < q.length; j++) {
      if (!charMatch(q[j], t[i + j])) continue outer;
    }
    return true;
  }
  return false;
}
