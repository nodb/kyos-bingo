// Supabase 무료 플랜 일시 정지 방지용 깨우기 요청 (Vercel Cron 이 하루 한 번 호출, vercel.json 의 crons)
// 없는 방 코드로 get_state 를 불러 DB 에 가벼운 조회만 한다. 데이터는 만들거나 바꾸지 않는다.
// 응답 ROOM_NOT_FOUND = DB 가 깨어 있고 스키마도 정상.
export default async function handler(req, res) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return res.status(500).json({ ok: false, error: 'Supabase 환경변수가 없어요' });

  const started = Date.now();
  try {
    const r = await fetch(`${url}/rest/v1/rpc/get_state`, {
      method: 'POST',
      headers: { apikey: key, 'content-type': 'application/json' },
      body: JSON.stringify({ p_room: 'KEEPALIVE' }),
    });
    const body = await r.text();
    const ok = body.includes('ROOM_NOT_FOUND');
    return res.status(ok ? 200 : 502).json({ ok, status: r.status, ms: Date.now() - started, at: new Date().toISOString(), ...(ok ? {} : { body: body.slice(0, 200) }) });
  } catch (e) {
    return res.status(502).json({ ok: false, error: String(e?.message || e) });
  }
}
