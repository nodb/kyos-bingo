-- =====================================================================
--  교스빙고 마이그레이션 (2026-12-08)
--  큰 화면(무대) 페이지 /stage/:code
--  · rounds: countdown_until(시작 카운트다운), announced_place(무대에 발표한 등수)
--  · rooms : stage_view(auto/qr/rank), stage_replay(마지막 연출 다시 보기)
--  · host_start_round 에 p_countdown 추가, 카운트다운 중에는 host_call 거부(COUNTDOWN)
--  · 새 RPC: host_announce(다음 등수 발표), host_stage(무대 보기 전환·다시 보기)
--
--  SQL Editor 에 이 파일 전체를 붙여넣고 Run 하세요. 새 웹앱 배포 "전에" 실행해야 해요.
--  (먼저 배포하면 게임 시작·발표하기·무대 조작이 서버에서 실패해요)
-- =====================================================================

alter table public.rooms
  add column if not exists stage_view text not null default 'auto' check (stage_view in ('auto','qr','rank')),
  add column if not exists stage_replay int not null default 0;

alter table public.rounds
  add column if not exists countdown_until timestamptz,
  add column if not exists announced_place int not null default 0;

-- 이미 끝난 판은 발표를 마친 것으로 둬요 (지난 판 결과가 무대에 다시 뜨지 않게)
update public.rounds r set announced_place = coalesce((select max(place) from public.winners w where w.round_id = r.id), 0)
 where r.status = 'ended';

-- 시그니처가 바뀌는 함수는 옛 버전을 지워요
drop function if exists public.host_start_round(text, uuid);

-- 전체 상태 조회. p_token 이 사회자 토큰이면 모든 판 포함, 참가자 토큰이면 내 판 포함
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
    'room', jsonb_build_object('id', v_room.id, 'title', v_room.title, 'version', v_room.version,
      'stage_view', v_room.stage_view, 'stage_replay', v_room.stage_replay),
    'round', jsonb_build_object(
      'id', v_round.id, 'round_no', v_round.round_no, 'win_lines', v_round.win_lines,
      'board_size', v_round.board_size, 'status', v_round.status, 'end_reason', v_round.end_reason,
      'announced_place', v_round.announced_place,
      'countdown_ms', greatest(0, floor(extract(epoch from (v_round.countdown_until - now())) * 1000))::int),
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

-- 게임 시작: 판 잠금. 접속자 중 판이 미완성인 사람은 빈 칸을 랜덤으로 채움
--  · 다른 팀·다른 직급(권장)인 사람을 먼저 쓰고, 그래도 모자랄 때만 나머지에서 채움
--  · p_countdown 초(0~10) 동안 카운트다운: 큰 화면에 숫자를 보여 주고, 끝날 때까지 호출을 막음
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
  if (select count(*) from members where room_id = v_room and not removed) < n2 + 1 then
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
  update rounds set status = 'playing', started_at = now(),
         countdown_until = case when coalesce(p_countdown, 0) > 0
                                then now() + make_interval(secs => least(p_countdown, 10)) end
   where id = r.id;
  perform _bump(v_room);
  return jsonb_build_object('ok', true, 'players', v_players, 'auto_filled', v_filled);
end $$;

-- 이름 호출(확정). 빙고 판정 + 순위(공동 순위 다음 등수는 건너뜀, 3등까지 차면 자동 종료)
create or replace function public.host_call(p_room text, p_token uuid, p_member bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_room text := upper(p_room); r rounds; v_seq int; v_called bigint[];
  v_existing int; v_new bigint[]; v_place int; v_ended boolean := false;
begin
  perform _require_host(v_room, p_token);
  r := _current_round(v_room, true);
  if r.status <> 'playing' then raise exception 'ROUND_NOT_PLAYING'; end if;
  if r.countdown_until > now() then raise exception 'COUNTDOWN'; end if;
  if not exists (select 1 from members where id = p_member and room_id = v_room and not removed) then
    raise exception 'MEMBER_NOT_FOUND';
  end if;
  if exists (select 1 from calls where round_id = r.id and member_id = p_member) then
    raise exception 'ALREADY_CALLED';
  end if;

  select coalesce(max(seq), 0) + 1 into v_seq from calls where round_id = r.id;
  insert into calls(round_id, seq, member_id) values (r.id, v_seq, p_member);
  select array_agg(member_id) into v_called from calls where round_id = r.id;

  select count(*) into v_existing from winners where round_id = r.id;
  v_place := v_existing + 1;

  select coalesce(array_agg(b.member_id), '{}') into v_new
    from boards b
   where b.round_id = r.id
     and not exists (select 1 from winners w where w.round_id = r.id and w.member_id = b.member_id)
     and _count_lines(b.cells, v_called, r.board_size) >= r.win_lines;

  if array_length(v_new, 1) > 0 then
    insert into winners(round_id, member_id, place, call_seq)
    select r.id, x, v_place, v_seq from unnest(v_new) x;
    if v_existing + array_length(v_new, 1) >= 3 then
      update rounds set status = 'ended', end_reason = 'complete', ended_at = now() where id = r.id;
      v_ended := true;
    end if;
  end if;

  perform _bump(v_room);
  return jsonb_build_object('seq', v_seq,
                            'new_winners', to_jsonb(v_new),
                            'place', case when array_length(v_new, 1) > 0 then v_place end,
                            'ended', v_ended);
end $$;

-- 무대(큰 화면)에 다음 등수 발표. 아직 발표하지 않은 등수 중 가장 높은 등수를 공개
create or replace function public.host_announce(p_room text, p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room); r rounds; v_next int;
begin
  perform _require_host(v_room, p_token);
  r := _current_round(v_room, true);
  select min(place) into v_next from winners where round_id = r.id and place > r.announced_place;
  if v_next is null then raise exception 'NOTHING_TO_ANNOUNCE'; end if;
  update rounds set announced_place = v_next where id = r.id;
  perform _bump(v_room);
  return jsonb_build_object('ok', true, 'place', v_next);
end $$;

-- 무대(큰 화면) 조작: auto(자동) / qr(참가 QR 고정) / rank(순위 고정) / replay(마지막 연출 다시)
create or replace function public.host_stage(p_room text, p_token uuid, p_cmd text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room);
begin
  perform _require_host(v_room, p_token);
  if p_cmd = 'replay' then
    update rooms set stage_replay = stage_replay + 1 where id = v_room;
  elsif p_cmd in ('auto','qr','rank') then
    update rooms set stage_view = p_cmd where id = v_room;
  else
    raise exception 'BAD_STAGE_CMD';
  end if;
  perform _bump(v_room);
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public.host_start_round(text, uuid, int) from public;
revoke execute on function public.host_announce(text, uuid) from public;
revoke execute on function public.host_stage(text, uuid, text) from public;
grant execute on function
  public.host_start_round(text, uuid, int),
  public.host_announce(text, uuid),
  public.host_stage(text, uuid, text)
to anon, authenticated;
