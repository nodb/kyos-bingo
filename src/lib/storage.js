// 접속 정보 저장. localStorage 가 기본이고, 같은 브라우저에서 localStorage 가 비거나 막혔을 때를 대비해
// 쿠키에도 같은 값을 둬요 (일부 인앱 브라우저·시크릿 모드는 localStorage 가 실패하거나 지워짐).
const COOKIE_DAYS = 3;
const cookieName = (k) => encodeURIComponent(k);

function cookieGet(k) {
  try {
    const name = `${cookieName(k)}=`;
    const hit = document.cookie.split('; ').find((c) => c.startsWith(name));
    return hit ? JSON.parse(decodeURIComponent(hit.slice(name.length))) : null;
  } catch { return null; }
}
function cookieSet(k, v) {
  try {
    document.cookie = `${cookieName(k)}=${encodeURIComponent(JSON.stringify(v))}; path=/; max-age=${COOKIE_DAYS * 86400}; SameSite=Lax`;
  } catch { /* ignore */ }
}
function cookieDel(k) {
  try { document.cookie = `${cookieName(k)}=; path=/; max-age=0; SameSite=Lax`; } catch { /* ignore */ }
}

export const store = {
  get(k) {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(k)); } catch { /* ignore */ }
    if (v == null) {
      v = cookieGet(k);
      if (v != null) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }
    }
    return v;
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ }
    cookieSet(k, v);
  },
  del(k) {
    try { localStorage.removeItem(k); } catch { /* ignore */ }
    cookieDel(k);
  },
};

export const hostKey = (room) => `bingo:${room}:host`;
export const playerKey = (room) => `bingo:${room}:player`;
