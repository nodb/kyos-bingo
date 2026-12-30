-- 2026-12-09 사회자 PIN 잠금 없애기 (5번 틀리면 1분 잠그던 규칙 삭제)
-- 이미 배포된 Supabase 의 SQL Editor 에서 이 파일만 실행해요. 여러 번 실행해도 안전해요.
-- 지금 잠겨 있는 방도 바로 풀려요.

create or replace function public.host_login(p_room text, p_pin text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
-- PIN 을 여러 번 틀려도 잠그지 않아요 (2026-12-09 사용자 결정 — 예전 5회 실패 1분 잠금 없앰.
-- room_secrets.fail_count·locked_until 컬럼은 남아 있지만 더 쓰지 않아요)
declare s room_secrets;
begin
  select * into s from room_secrets where room_id = upper(p_room);
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if s.pin_hash <> crypt(trim(p_pin), s.pin_hash) then
    return jsonb_build_object('error', 'WRONG_PIN');
  end if;
  return jsonb_build_object('host_token', s.host_token);
end $$;

revoke execute on function public.host_login(text, text) from public;
grant execute on function public.host_login(text, text) to anon, authenticated;

-- 남아 있던 잠금 기록도 지워요 (함수가 더는 보지 않지만 정리용)
update public.room_secrets set fail_count = 0, locked_until = null where locked_until is not null or fail_count <> 0;
