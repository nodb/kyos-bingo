-- 2026-12-10 내 이름도 빙고판에 넣을 수 있게 (사용자 결정)
-- · save_board: SELF_NOT_ALLOWED 없앰
-- · host_start_round: 자동 채움에 내 이름도 후보(권장 순서상 맨 뒤), 필요한 명단 인원 = 칸 수 (예전 칸 수 + 1)
-- · create_room: 최소 명단 9명 (예전 10명)
-- Supabase SQL Editor 에서 이 파일 전체를 한 번 실행하세요. 데이터는 바뀌지 않아요.

create or replace function public.create_room(p_title text, p_pin text, p_members jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_id text; v_round bigint; v_token uuid; v_count int;
begin
  if coalesce(length(trim(p_pin)), 0) < 4 then raise exception 'PIN_TOO_SHORT'; end if;
  if jsonb_typeof(p_members) <> 'array' then raise exception 'BAD_MEMBERS'; end if;
  v_count := jsonb_array_length(p_members);
  if v_count < 9 then raise exception 'TOO_FEW_MEMBERS'; end if; -- 3×3 판 칸 수 (내 이름도 넣을 수 있어서 +1 없음)
  if v_count > 1000 then raise exception 'TOO_MANY_MEMBERS'; end if;

  loop
    v_id := _random_code(6);
    exit when not exists (select 1 from rooms where id = v_id);
  end loop;

  insert into rooms(id, title) values (v_id, coalesce(nullif(trim(p_title), ''), '교스빙고'));
  insert into room_secrets(room_id, pin_hash) values (v_id, crypt(trim(p_pin), gen_salt('bf')))
    returning host_token into v_token;

  insert into members(room_id, dept, name, position, sort)
  select v_id,
         coalesce(trim(e->>'dept'), ''),
         trim(e->>'name'),
         coalesce(trim(e->>'position'), ''),
         (ord - 1)::int
    from jsonb_array_elements(p_members) with ordinality as t(e, ord)
   where coalesce(trim(e->>'name'), '') <> '';

  insert into rounds(room_id, round_no) values (v_id, 1) returning id into v_round;
  update rooms set current_round_id = v_round where id = v_id;

  return jsonb_build_object('room_id', v_id, 'host_token', v_token);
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
  -- 내 이름도 넣을 수 있어요 (2026-12-10 사용자 결정, 예전 SELF_NOT_ALLOWED 없앰)
  if (select count(distinct x) from unnest(v_vals) x) <> coalesce(array_length(v_vals, 1), 0) then
    raise exception 'DUPLICATE_NAME';
  end if;
  if exists (select 1 from unnest(v_vals) x
              where not exists (select 1 from members m where m.id = x and m.room_id = v_room and not m.removed)) then
    raise exception 'MEMBER_NOT_FOUND';
  end if;
  if p_ready and coalesce(array_length(v_vals, 1), 0) <> n2 then raise exception 'BOARD_INCOMPLETE'; end if;

  insert into boards(round_id, member_id, cells, ready, updated_at)
  values (r.id, v_me, p_cells, p_ready, now())
  on conflict (round_id, member_id) do update
    set cells = excluded.cells, ready = excluded.ready, updated_at = now();
  -- 참가자 판 저장은 전체 알림(version)을 올리지 않음 → 사회자는 주기적으로 조회
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.host_start_round(p_room text, p_token uuid, p_countdown int default 0)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_room text := upper(p_room); r rounds; n2 int; rec record;
  v_cells bigint[]; v_fill bigint[]; k int; i int; v_filled int := 0; v_players int;
begin
  perform _require_host(v_room, p_token);
  r := _current_round(v_room, true);
  if r.status <> 'filling' then raise exception 'ROUND_LOCKED'; end if;
  n2 := r.board_size * r.board_size;
  if (select count(*) from members where room_id = v_room and not removed) < n2 then
    raise exception 'TOO_FEW_MEMBERS';
  end if;

  -- 접속했지만 판이 없는 사람 → 빈 판 생성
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
       where m.room_id = v_room and not m.removed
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
  update rounds set status = 'playing', started_at = now(),
         countdown_until = case when coalesce(p_countdown, 0) > 0
                                then now() + make_interval(secs => least(p_countdown, 10)) end
   where id = r.id;
  perform _bump(v_room);
  return jsonb_build_object('ok', true, 'players', v_players, 'auto_filled', v_filled);
end $$;
