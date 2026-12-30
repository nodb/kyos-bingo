-- =====================================================================
--  교스빙고 마이그레이션 (2026-12-07)
--  1) 참가자 재접속 코드 제거 → 같은 브라우저 자동 복귀 + 다른 기기 이어받기(takeover)
--  2) 빙고판에 본인과 같은 팀(부서)·같은 직급은 넣을 수 없게 (서버 검증 + 자동 채움)
--
--  이미 schema.sql 로 만든 Supabase 에서 SQL Editor 에 이 파일 전체를 붙여넣고 Run 하세요.
--  ※ 새 웹앱(프론트)을 배포하기 전에 먼저 실행해야 해요. (새 화면은 claim_member 의 p_takeover 인자를 씀)
--  ※ 기존 접속(토큰)과 판은 그대로 유지돼요.
-- =====================================================================

begin;

drop function if exists public.reclaim_member(text, bigint, text);
drop function if exists public.claim_member(text, bigint);

alter table public.claims drop column if exists code;
alter table public.claims drop column if exists fail_count;

-- 판에 넣을 수 없는 사람인가: 본인과 같은 팀(부서) 또는 같은 직급 (빈 값은 제한 없음)
create or replace function public._pick_blocked(p_me bigint, p_target bigint)
returns boolean language sql stable security definer set search_path = public, extensions as $$
  select exists (
    select 1 from members me join members t on t.id = p_target
     where me.id = p_me
       and ((me.dept <> '' and t.dept = me.dept) or (me.position <> '' and t.position = me.position)));
$$;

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
  end if;
  perform _bump(upper(p_room));
  return jsonb_build_object('token', v_token, 'member_id', p_member);
end $$;

create or replace function public.get_state(p_room text, p_token uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v_room rooms; v_round rounds; v_is_host boolean := false;
  v_claim claims; v_token_status text; v_res jsonb;
begin
  select * into v_room from rooms where id = upper(p_room);
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  select * into v_round from rounds where id = v_room.current_round_id;

  if p_token is not null then
    v_is_host := exists (select 1 from room_secrets where room_id = v_room.id and host_token = p_token);
    if not v_is_host then
      select * into v_claim from claims where room_id = v_room.id and token = p_token;
      v_token_status := case when v_claim.member_id is null then 'invalid' else 'ok' end;
    end if;
  end if;

  v_res := jsonb_build_object(
    'room', jsonb_build_object('id', v_room.id, 'title', v_room.title, 'version', v_room.version),
    'round', jsonb_build_object(
      'id', v_round.id, 'round_no', v_round.round_no, 'win_lines', v_round.win_lines,
      'board_size', v_round.board_size, 'status', v_round.status, 'end_reason', v_round.end_reason),
    'members', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', m.id, 'dept', m.dept, 'name', m.name, 'position', m.position,
               'claimed', c.member_id is not null, 'removed', m.removed) order by m.sort), '[]'::jsonb)
        from members m left join claims c on c.member_id = m.id
       where m.room_id = v_room.id),
    'calls', (
      select coalesce(jsonb_agg(jsonb_build_object('seq', seq, 'member_id', member_id, 'at', called_at)
               order by seq), '[]'::jsonb)
        from calls where round_id = v_round.id),
    'winners', (
      select coalesce(jsonb_agg(jsonb_build_object('member_id', member_id, 'place', place, 'call_seq', call_seq)
               order by place, member_id), '[]'::jsonb)
        from winners where round_id = v_round.id),
    'history', (
      select coalesce(jsonb_agg(s.x order by s.rn), '[]'::jsonb) from (
        select r.round_no as rn, jsonb_build_object(
                 'round_no', r.round_no, 'win_lines', r.win_lines, 'end_reason', r.end_reason,
                 'winners', (select coalesce(jsonb_agg(jsonb_build_object('member_id', w.member_id, 'place', w.place)
                                     order by w.place, w.member_id), '[]'::jsonb)
                               from winners w where w.round_id = r.id)) as x
          from rounds r where r.room_id = v_room.id and r.status = 'ended') s),
    'is_host', v_is_host,
    'token_status', v_token_status
  );

  if v_claim.member_id is not null then
    v_res := v_res || jsonb_build_object('me', jsonb_build_object(
      'member_id', v_claim.member_id,
      'board', (select jsonb_build_object('cells', to_jsonb(b.cells), 'ready', b.ready)
                  from boards b where b.round_id = v_round.id and b.member_id = v_claim.member_id)));
  end if;

  if v_is_host then
    v_res := v_res || jsonb_build_object('boards', (
      select coalesce(jsonb_agg(jsonb_build_object('member_id', b.member_id, 'cells', to_jsonb(b.cells), 'ready', b.ready)), '[]'::jsonb)
        from boards b where b.round_id = v_round.id));
  end if;

  return v_res;
end $$;

create or replace function public.save_board(p_room text, p_token uuid, p_cells bigint[], p_ready boolean)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_room text := upper(p_room); v_me bigint; r rounds; n2 int; v_vals bigint[];
begin
  select member_id into v_me from claims where room_id = v_room and token = p_token;
  if v_me is null then raise exception 'INVALID_TOKEN'; end if;
  r := _current_round(v_room);
  if r.status <> 'filling' then raise exception 'ROUND_LOCKED'; end if;

  n2 := r.board_size * r.board_size;
  if coalesce(array_length(p_cells, 1), 0) <> n2 then raise exception 'BAD_BOARD_SIZE'; end if;

  select coalesce(array_agg(x), '{}') into v_vals from unnest(p_cells) x where x is not null;
  if v_me = any(v_vals) then raise exception 'SELF_NOT_ALLOWED'; end if;
  if (select count(distinct x) from unnest(v_vals) x) <> coalesce(array_length(v_vals, 1), 0) then
    raise exception 'DUPLICATE_NAME';
  end if;
  if exists (select 1 from unnest(v_vals) x
              where not exists (select 1 from members m where m.id = x and m.room_id = v_room and not m.removed)) then
    raise exception 'MEMBER_NOT_FOUND';
  end if;
  if exists (select 1 from unnest(v_vals) x where _pick_blocked(v_me, x)) then
    raise exception 'PICK_NOT_ALLOWED';
  end if;
  if p_ready and coalesce(array_length(v_vals, 1), 0) <> n2 then raise exception 'BOARD_INCOMPLETE'; end if;

  insert into boards(round_id, member_id, cells, ready, updated_at)
  values (r.id, v_me, p_cells, p_ready, now())
  on conflict (round_id, member_id) do update
    set cells = excluded.cells, ready = excluded.ready, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.host_start_round(p_room text, p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_room text := upper(p_room); r rounds; n2 int; rec record;
  v_cells bigint[]; v_fill bigint[]; k int; i int; v_filled int := 0; v_players int;
begin
  perform _require_host(v_room, p_token);
  r := _current_round(v_room, true);
  if r.status <> 'filling' then raise exception 'ROUND_LOCKED'; end if;
  n2 := r.board_size * r.board_size;
  if (select count(*) from members where room_id = v_room and not removed) < n2 + 1 then
    raise exception 'TOO_FEW_MEMBERS';
  end if;

  insert into boards(round_id, member_id, cells)
  select r.id, c.member_id, array_fill(null::bigint, array[n2])
    from claims c
   where c.room_id = v_room
     and not exists (select 1 from boards b where b.round_id = r.id and b.member_id = c.member_id);

  for rec in select * from boards where round_id = r.id for update loop
    v_cells := rec.cells;
    if array_position(v_cells, null) is null then continue; end if;
    select array_agg(id) into v_fill from (
      select m.id from members m
       where m.room_id = v_room and not m.removed and m.id <> rec.member_id
         and not (m.id = any(array_remove(v_cells, null)))
       order by _pick_blocked(rec.member_id, m.id), random()
       limit n2) s;
    k := 1;
    for i in 1..n2 loop
      if v_cells[i] is null then v_cells[i] := v_fill[k]; k := k + 1; end if;
    end loop;
    update boards set cells = v_cells, ready = true, updated_at = now()
     where round_id = r.id and member_id = rec.member_id;
    v_filled := v_filled + 1;
  end loop;

  update boards set ready = true where round_id = r.id;
  select count(*) into v_players from boards where round_id = r.id;
  update rounds set status = 'playing', started_at = now() where id = r.id;
  perform _bump(v_room);
  return jsonb_build_object('ok', true, 'players', v_players, 'auto_filled', v_filled);
end $$;

revoke execute on function public._pick_blocked(bigint, bigint) from public, anon, authenticated;
revoke execute on function public.claim_member(text, bigint, boolean) from public;
grant execute on function public.claim_member(text, bigint, boolean) to anon, authenticated;

commit;
