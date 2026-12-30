-- 2026-12-09 방 찾기: 모든 방 목록 RPC
-- 이미 배포된 Supabase 의 SQL Editor 에서 이 파일만 실행해요. 여러 번 실행해도 안전해요.
-- 비밀 없음: 방 코드·이름·인원·지금 판 상태만 돌려줘요 (rooms 테이블은 원래 공개 읽기)

create or replace function public.list_rooms()
returns jsonb language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(x order by upd desc), '[]'::jsonb)
    from (
      select r.updated_at as upd,
             jsonb_build_object(
               'id', r.id, 'title', r.title, 'created_at', r.created_at, 'updated_at', r.updated_at,
               'members', (select count(*) from members m where m.room_id = r.id and not m.removed),
               'claimed', (select count(*) from claims c where c.room_id = r.id),
               'round_no', rd.round_no, 'status', rd.status) as x
        from rooms r
        left join rounds rd on rd.id = r.current_round_id
    ) t;
$$;

revoke execute on function public.list_rooms() from public;
grant execute on function public.list_rooms() to anon, authenticated;
