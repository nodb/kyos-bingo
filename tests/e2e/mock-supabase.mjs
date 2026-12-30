// 테스트용 가짜 Supabase: PostgREST 의 /rest/v1/rpc/* 만 흉내 내는 서버 (PGlite, 메모리 DB)
// Realtime 은 없음 → 앱은 폴링(참가자 8초, 사회자 3초)으로 동작
// 실행: npm run mock  →  다른 터미널에서
//   VITE_SUPABASE_URL=http://localhost:54321 VITE_SUPABASE_ANON_KEY=test npm run dev
import http from 'node:http';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`create schema if not exists extensions; create role anon; create role authenticated; create publication supabase_realtime;`);
await db.exec(fs.readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8'));

const toPg = (v) => {
  if (Array.isArray(v) && v.some((x) => x && typeof x === 'object')) return JSON.stringify(v);
  if (Array.isArray(v)) return '{' + v.map((x) => (x == null ? 'NULL' : String(x))).join(',') + '}';
  if (v && typeof v === 'object') return JSON.stringify(v);
  return v;
};
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};
http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  // 큰 화면의 가벼운 변경 감지: GET /rest/v1/rooms?select=version&id=eq.XXX (maybeSingle)
  const rooms = req.method === 'GET' && req.url.match(/^\/rest\/v1\/rooms\?.*id=eq\.(\w+)/);
  if (rooms) {
    const r = await db.query('select version from public.rooms where id = $1', [rooms[1]]);
    const single = (req.headers.accept || '').includes('vnd.pgrst.object');
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(single ? (r.rows[0] || null) : r.rows));
  }
  const m = req.url.match(/^\/rest\/v1\/rpc\/(\w+)/);
  if (!m) { res.writeHead(404, cors); return res.end(); }
  let body = '';
  for await (const c of req) body += c;
  const args = body ? JSON.parse(body) : {};
  const keys = Object.keys(args);
  const sql = `select public.${m[1]}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  try {
    const r = await db.query(sql, keys.map((k) => toPg(args[k])));
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
    res.end(JSON.stringify(r.rows[0].r));
  } catch (e) {
    console.log('ERR', m[1], e.message, JSON.stringify(args).slice(0,200));
    res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: 'P0001', message: e.message }));
  }
}).listen(54321, () => console.log('mock on 54321'));
