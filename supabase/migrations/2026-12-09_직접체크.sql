-- =====================================================================
--  교스빙고 마이그레이션 (2026-12-09)
--  규칙 변경: 호출된 칸을 참가자가 직접 눌러야 체크돼요 (자동 체크 없음)
--  · 새 테이블 marks, 새 RPC mark_cell(체크 + 빙고 판정 + 순위)
--  · host_call 은 호출 기록만 (판정하지 않음)
--  · 순위는 먼저 누른 순서, 공동 순위 없음. 3등까지 정해지면 자동 종료
--  · get_state: me.marks, (사회자) boards[].marks, round.spin_seq
--  · 큰 화면 돌리기: rounds.spin_seq, host_stage('spin')
--  · 여러 번 실행해도 안전해요 (이미 실행했다면 이 파일을 한 번 더 실행하세요)
--
--  SQL Editor 에 이 파일 전체를 붙여넣고 Run 하세요. 새 웹앱 배포 "전에" 실행하고,
--  게임이 진행 중일 때는 실행하지 마세요 (진행 중인 판은 그때부터 직접 누르기로 바뀌어요).
-- =====================================================================

-- 참가자가 판에서 직접 누른(체크한) 칸. 불린 사람만 누를 수 있고, 빙고 판정·순위는 이 기록으로 해요 (2026-12-09)
create table if not exists public.marks (
  round_id   bigint not null references public.rounds(id) on delete cascade,
  member_id  bigint not null references public.members(id) on delete cascade,   -- 누른 참가자
  target_id  bigint not null references public.members(id) on delete cascade,   -- 판에서 누른 이름
  marked_at  timestamptz not null default clock_timestamp(),
  primary key (round_id, member_id, target_id)
);

alter table public.marks enable row level security;

-- 큰 화면: 사회자가 '확인'을 누르면 다음 호출 전까지 이름을 계속 돌려요 (2026-12-09)
alter table public.rounds add column if not exists spin_seq int not null default 0;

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
      'announced_place', v_round.announced_place, 'spin_seq', v_round.spin_seq,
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
                  from boards b where b.round_id = v_round.id and b.member_id = v_claim.member_id),
      'marks', (select coalesce(jsonb_agg(k.target_id), '[]'::jsonb)
                  from marks k where k.round_id = v_round.id and k.member_id = v_claim.member_id)));
  end if;

  if v_is_host then
    v_res := v_res || jsonb_build_object('boards', (
      select coalesce(jsonb_agg(jsonb_build_object('member_id', b.member_id, 'cells', to_jsonb(b.cells), 'ready', b.ready,
               'marks', (select coalesce(jsonb_agg(k.target_id), '[]'::jsonb)
                           from marks k where k.round_id = b.round_id and k.member_id = b.member_id))), '[]'::jsonb)
        from boards b where b.round_id = v_round.id));
  end if;

  return v_res;
end $$;

-- 이름 호출(확정). 판정은 하지 않아요: 참가자가 판에서 그 칸을 직접 눌러야(mark_cell) 체크돼요 (2026-12-09)
create or replace function public.host_call(p_room text, p_token uuid, p_member bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_room text := upper(p_room); r rounds; v_seq int;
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
  perform _bump(v_room);
  return jsonb_build_object('seq', v_seq);
end $$;

-- 참가자가 판에서 불린 칸을 눌러 체크. 이번 체크로 목표 줄에 닿으면 바로 우승
--  · 판(rounds) 행을 잠가서 순서대로 처리 → 먼저 도착한 사람이 높은 순위 (공동 순위 없음)
--  · 다음 등수 = 지금까지 순위 받은 인원 + 1, 3등까지 정해지면 자동 종료
--  · 체크만 할 때는 _bump 하지 않아요(100명 × 호출마다 전체 재조회 방지). 우승이 생길 때만 bump
--  · 취소는 없어요. 같은 칸을 다시 누르면 그대로 성공(멱등)
create or replace function public.mark_cell(p_room text, p_token uuid, p_target bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_room text := upper(p_room); v_me bigint; r rounds; v_cells bigint[]; v_marked bigint[];
  v_place int; v_seq int; v_ended boolean := false;
begin
  select member_id into v_me from claims where room_id = v_room and token = p_token;
  if v_me is null then raise exception 'INVALID_TOKEN'; end if;
  r := _current_round(v_room, true);
  if r.status <> 'playing' then raise exception 'ROUND_NOT_PLAYING'; end if;
  if r.countdown_until > now() then raise exception 'COUNTDOWN'; end if;
  select cells into v_cells from boards where round_id = r.id and member_id = v_me;
  if v_cells is null then raise exception 'NO_BOARD'; end if;
  if not (p_target = any(v_cells)) then raise exception 'NOT_ON_BOARD'; end if;
  if not exists (select 1 from calls where round_id = r.id and member_id = p_target) then
    raise exception 'NOT_CALLED';
  end if;

  insert into marks(round_id, member_id, target_id) values (r.id, v_me, p_target)
  on conflict do nothing;

  -- 이미 순위가 있으면 체크만 기록
  select place into v_place from winners where round_id = r.id and member_id = v_me;
  if v_place is not null then return jsonb_build_object('ok', true, 'place', null); end if;

  select array_agg(target_id) into v_marked from marks where round_id = r.id and member_id = v_me;
  if _count_lines(v_cells, v_marked, r.board_size) < r.win_lines then
    return jsonb_build_object('ok', true, 'place', null);
  end if;

  select count(*) + 1 into v_place from winners where round_id = r.id;
  select coalesce(max(seq), 0) into v_seq from calls where round_id = r.id;
  insert into winners(round_id, member_id, place, call_seq) values (r.id, v_me, v_place, v_seq);
  if v_place >= 3 then
    update rounds set status = 'ended', end_reason = 'complete', ended_at = now() where id = r.id;
    v_ended := true;
  end if;
  perform _bump(v_room);
  return jsonb_build_object('ok', true, 'place', v_place, 'ended', v_ended);
end $$;

-- 큰 화면 제어 (spin 추가)
create or replace function public.host_stage(p_room text, p_token uuid, p_cmd text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room);
begin
  perform _require_host(v_room, p_token);
  if p_cmd = 'replay' then
    update rooms set stage_replay = stage_replay + 1 where id = v_room;
  elsif p_cmd in ('auto','qr','rank') then
    update rooms set stage_view = p_cmd where id = v_room;
  elsif p_cmd = 'spin' then
    -- 빙고 당첨자를 확인했어요 → 무대가 다음 호출 전까지 이름을 계속 돌려요 (2026-12-09)
    update rounds r set spin_seq = coalesce((select max(seq) from calls c where c.round_id = r.id), 0)
     where r.id = (select current_round_id from rooms where id = v_room);
  else
    raise exception 'BAD_STAGE_CMD';
  end if;
  perform _bump(v_room);
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public.mark_cell(text, uuid, bigint) from public;
grant execute on function public.mark_cell(text, uuid, bigint) to anon, authenticated;
