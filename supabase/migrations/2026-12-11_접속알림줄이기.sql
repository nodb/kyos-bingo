-- 2026-12-11 처음 접속(claim_member)할 때는 전체 알림(rooms.version)을 올리지 않아요. 이어받기만 알림
-- 부하 테스트(60명)에서 접속이 몰릴 때 get_state 요청이 수천 건 몰려 느려졌어요
-- Supabase SQL Editor 에서 이 파일 전체를 한 번 실행하세요. 데이터는 바뀌지 않아요.

create or replace function public.claim_member(p_room text, p_member bigint, p_takeover boolean default false)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_token uuid;
begin
  if not exists (select 1 from members where id = p_member and room_id = upper(p_room) and not removed) then
    raise exception 'MEMBER_NOT_FOUND';
  end if;
  insert into claims(member_id, room_id) values (p_member, upper(p_room))
    on conflict (member_id) do nothing
    returning token into v_token;
  if v_token is null then
    if not coalesce(p_takeover, false) then
      return jsonb_build_object('error', 'ALREADY_CLAIMED');
    end if;
    v_token := gen_random_uuid();
    update claims set token = v_token, claimed_at = now() where member_id = p_member;
    -- 이어받기만 알림: 예전 기기가 바로 끊기도록
    perform _bump(upper(p_room));
  end if;
  -- 처음 접속은 전체 알림(version)을 올리지 않아요 (2026-12-11 부하 테스트: 60명이 몰려 접속하면
  -- 한 명마다 전원이 get_state 를 다시 불러 요청이 수천 건 몰렸어요). 사회자 3초·무대 2초·참가자 8초 폴링으로 반영돼요
  return jsonb_build_object('token', v_token, 'member_id', p_member);
end $$;
