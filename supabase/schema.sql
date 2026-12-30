-- =====================================================================
--  교스빙고 — Supabase 스키마
--  Supabase 대시보드 > SQL Editor 에 이 파일 전체를 붙여넣고 Run 하세요.
--  모든 쓰기는 아래 RPC 함수(security definer)로만 가능하고,
--  테이블은 RLS 로 막혀 있어 anon 키로 직접 읽기/쓰기가 안 됩니다.
--  (rooms 테이블만 실시간 알림용으로 읽기 허용 — 비밀 정보 없음)
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 테이블
-- ---------------------------------------------------------------------
create table public.rooms (
  id                text primary key,
  title             text not null,
  current_round_id  bigint,
  version           bigint not null default 0,
  stage_view        text not null default 'auto' check (stage_view in ('auto','qr','rank')),  -- 큰 화면(무대) 고정 보기
  stage_replay      int  not null default 0,     -- 올릴 때마다 무대가 마지막 연출을 다시 보여 줌
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table public.room_secrets (
  room_id       text primary key references public.rooms(id) on delete cascade,
  pin_hash      text not null,
  host_token    uuid not null default gen_random_uuid(),
  fail_count    int  not null default 0,
  locked_until  timestamptz
);

create table public.members (
  id        bigint generated always as identity primary key,
  room_id   text not null references public.rooms(id) on delete cascade,
  dept      text not null default '',
  name      text not null,
  position  text not null default '',
  sort      int  not null,
  removed   boolean not null default false   -- 사회자가 명단에서 제외 (지난 판 기록 보존용 소프트 삭제)
);
create index members_room_idx on public.members(room_id);

-- 이름 1개당 1명만 접속 (member_id 가 PK → 중복 접속 원천 차단)
-- 같은 브라우저는 저장된 토큰으로 자동 복귀, 다른 기기에서는 이어받기(takeover)로 토큰 교체
create table public.claims (
  member_id   bigint primary key references public.members(id) on delete cascade,
  room_id     text not null references public.rooms(id) on delete cascade,
  token       uuid not null unique default gen_random_uuid(),
  claimed_at  timestamptz not null default now()
);
create index claims_room_idx on public.claims(room_id);

create table public.rounds (
  id          bigint generated always as identity primary key,
  room_id     text not null references public.rooms(id) on delete cascade,
  round_no    int  not null,
  win_lines   int  not null default 1 check (win_lines between 1 and 3),
  board_size  int  not null default 4 check (board_size between 3 and 5),
  status      text not null default 'filling' check (status in ('filling','playing','ended')),
  end_reason  text check (end_reason in ('complete','early')),
  countdown_until timestamptz,                   -- 시작 카운트다운이 끝나는 시각 (이때까지 호출 불가)
  announced_place int not null default 0,        -- 무대에 발표한 등수 (이 등수까지 공개)
  spin_seq    int  not null default 0,           -- 사회자가 '확인'을 누른 호출 번호. 이 번호가 마지막 호출 이상이면 무대가 이름을 계속 돌려요 (2026-12-09)
  started_at  timestamptz,
  ended_at    timestamptz,
  created_at  timestamptz not null default now(),
  unique (room_id, round_no)
);

create table public.boards (
  round_id    bigint not null references public.rounds(id) on delete cascade,
  member_id   bigint not null references public.members(id) on delete cascade,
  cells       bigint[] not null,
  ready       boolean not null default false,
  updated_at  timestamptz not null default now(),
  primary key (round_id, member_id)
);

create table public.calls (
  round_id   bigint not null references public.rounds(id) on delete cascade,
  seq        int    not null,
  member_id  bigint not null references public.members(id) on delete cascade,
  called_at  timestamptz not null default now(),
  primary key (round_id, seq),
  unique (round_id, member_id)
);

-- 참가자가 판에서 직접 누른(체크한) 칸. 불린 사람만 누를 수 있고, 빙고 판정·순위는 이 기록으로 해요 (2026-12-09)
create table public.marks (
  round_id   bigint not null references public.rounds(id) on delete cascade,
  member_id  bigint not null references public.members(id) on delete cascade,   -- 누른 참가자
  target_id  bigint not null references public.members(id) on delete cascade,   -- 판에서 누른 이름
  marked_at  timestamptz not null default clock_timestamp(),
  primary key (round_id, member_id, target_id)
);

create table public.winners (
  round_id   bigint not null references public.rounds(id) on delete cascade,
  member_id  bigint not null references public.members(id) on delete cascade,
  place      int    not null,
  call_seq   int    not null,
  primary key (round_id, member_id)
);

-- ---------------------------------------------------------------------
-- RLS: 직접 접근 차단. rooms 만 select 허용(실시간 변경 알림 수신용)
-- ---------------------------------------------------------------------
alter table public.rooms        enable row level security;
alter table public.room_secrets enable row level security;
alter table public.members      enable row level security;
alter table public.claims       enable row level security;
alter table public.rounds       enable row level security;
alter table public.boards       enable row level security;
alter table public.calls        enable row level security;
alter table public.winners      enable row level security;
alter table public.marks        enable row level security;

create policy rooms_read on public.rooms for select to anon, authenticated using (true);
-- Realtime 알림용 읽기 권한 (프로젝트의 "새 테이블 API 자동 권한" 설정과 무관하게 동작하도록 명시)
grant select on public.rooms to anon, authenticated;

alter publication supabase_realtime add table public.rooms;

-- ---------------------------------------------------------------------
-- 내부 헬퍼 (anon 에 노출 안 함)
-- ---------------------------------------------------------------------
create or replace function public._bump(p_room text)
returns void language sql security definer set search_path = public, extensions as $$
  update rooms set version = version + 1, updated_at = now() where id = p_room;
$$;

create or replace function public._require_host(p_room text, p_token uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_token is null or not exists (
    select 1 from room_secrets where room_id = p_room and host_token = p_token
  ) then
    raise exception 'NOT_HOST';
  end if;
end $$;

create or replace function public._current_round(p_room text, p_lock boolean default false)
returns rounds language plpgsql security definer set search_path = public, extensions as $$
declare v rounds;
begin
  if p_lock then
    select r.* into v from rounds r join rooms o on o.current_round_id = r.id
     where o.id = p_room for update of r;
  else
    select r.* into v from rounds r join rooms o on o.current_round_id = r.id
     where o.id = p_room;
  end if;
  if v.id is null then raise exception 'ROOM_NOT_FOUND'; end if;
  return v;
end $$;

-- 완성된 줄 수 (가로 n + 세로 n + 대각선 2)
create or replace function public._count_lines(p_cells bigint[], p_called bigint[], n int)
returns int language plpgsql immutable set search_path = public as $$
declare
  cnt int := 0; i int; j int; ok boolean; d1 boolean := true; d2 boolean := true;
begin
  for i in 0..n-1 loop
    ok := true;
    for j in 0..n-1 loop
      if not coalesce(p_cells[i*n + j + 1] = any(p_called), false) then ok := false; exit; end if;
    end loop;
    if ok then cnt := cnt + 1; end if;

    ok := true;
    for j in 0..n-1 loop
      if not coalesce(p_cells[j*n + i + 1] = any(p_called), false) then ok := false; exit; end if;
    end loop;
    if ok then cnt := cnt + 1; end if;

    if not coalesce(p_cells[i*n + i + 1] = any(p_called), false) then d1 := false; end if;
    if not coalesce(p_cells[i*n + (n-1-i) + 1] = any(p_called), false) then d2 := false; end if;
  end loop;
  if d1 then cnt := cnt + 1; end if;
  if d2 then cnt := cnt + 1; end if;
  return cnt;
end $$;

-- 권장하지 않는 선택인가: 본인과 같은 팀(부서) 또는 같은 직급 (빈 값은 해당 없음)
-- 막지는 않고(2026-12-07 권장으로 변경), 게임 시작 때 자동 채움에서 다른 팀·다른 직급을 먼저 쓰는 데만 사용
create or replace function public._pick_blocked(p_me bigint, p_target bigint)
returns boolean language sql stable security definer set search_path = public, extensions as $$
  select exists (
    select 1 from members me join members t on t.id = p_target
     where me.id = p_me
       and ((me.dept <> '' and t.dept = me.dept) or (me.position <> '' and t.position = me.position)));
$$;

create or replace function public._random_code(len int)
returns text language plpgsql volatile set search_path = public as $$
declare
  alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  s text := '';
begin
  for i in 1..len loop
    s := s || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  return s;
end $$;

-- ---------------------------------------------------------------------
-- 공개 RPC
-- ---------------------------------------------------------------------

-- 방 만들기: p_members = [{"dept":"..","name":"..","position":".."}, ...]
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

-- 사회자 재로그인 (다른 기기 / 브라우저)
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

-- 방 찾기: 모든 방 목록 (2026-12-09). 비밀 없음 — 코드·이름·인원·지금 판 상태만 (rooms 는 원래 공개 읽기)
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

-- 본인 이름으로 접속
--  · 이미 접속된 이름이면 ALREADY_CLAIMED (화면에서 "이 기기로 이어서 할까요?" 확인)
--  · p_takeover = true 면 새 토큰을 발급해 이어받음 → 예전 기기는 토큰이 무효가 되어 자동으로 끊김. 판은 유지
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

-- 판 저장 (채우는 중에만). 빈 칸은 null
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

-- 판 설정 변경 (채우는 중에만). 판 크기가 바뀌면 작성한 판은 초기화
create or replace function public.host_set_round(p_room text, p_token uuid, p_win_lines int, p_board_size int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room); r rounds;
begin
  perform _require_host(v_room, p_token);
  r := _current_round(v_room, true);
  if r.status <> 'filling' then raise exception 'ROUND_LOCKED'; end if;
  if p_board_size <> r.board_size then
    delete from boards where round_id = r.id;
  end if;
  update rounds set win_lines = p_win_lines, board_size = p_board_size where id = r.id;
  perform _bump(v_room);
  return jsonb_build_object('ok', true);
end $$;

-- 게임 시작: 판 잠금. 접속자 중 판이 미완성인 사람은 빈 칸을 랜덤으로 채움
--  · 다른 팀·다른 직급(권장)인 사람을 먼저 쓰고, 그래도 모자랄 때만 나머지(내 이름 포함)에서 채움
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

-- 판 조기 종료 (1등이 나온 뒤에만). 남은 등수는 없음
create or replace function public.host_end_round(p_room text, p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room); r rounds;
begin
  perform _require_host(v_room, p_token);
  r := _current_round(v_room, true);
  if r.status <> 'playing' then raise exception 'ROUND_NOT_PLAYING'; end if;
  if not exists (select 1 from winners where round_id = r.id) then raise exception 'NO_WINNER_YET'; end if;
  update rounds set status = 'ended', end_reason = 'early', ended_at = now() where id = r.id;
  perform _bump(v_room);
  return jsonb_build_object('ok', true);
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

-- 다음 판 시작 (빈 판으로 새로 채우기)
create or replace function public.host_next_round(p_room text, p_token uuid, p_win_lines int, p_board_size int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room); r rounds; v_new bigint;
begin
  perform _require_host(v_room, p_token);
  r := _current_round(v_room, true);
  if r.status <> 'ended' then raise exception 'ROUND_NOT_ENDED'; end if;
  insert into rounds(room_id, round_no, win_lines, board_size)
  values (v_room, r.round_no + 1, p_win_lines, p_board_size) returning id into v_new;
  update rooms set current_round_id = v_new where id = v_room;
  perform _bump(v_room);
  return jsonb_build_object('ok', true, 'round_no', r.round_no + 1);
end $$;

-- 특정 사람 접속 초기화 (판은 유지, 다시 이름 검색해서 접속하면 같은 판으로 복귀)
create or replace function public.host_reset_claim(p_room text, p_token uuid, p_member bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room);
begin
  perform _require_host(v_room, p_token);
  delete from claims where member_id = p_member and room_id = v_room;
  perform _bump(v_room);
  return jsonb_build_object('ok', true);
end $$;

-- 명단에 참가자 추가 (판 작성 중에만)
create or replace function public.host_add_member(p_room text, p_token uuid, p_dept text, p_name text, p_position text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room); r rounds; v_id bigint;
begin
  perform _require_host(v_room, p_token);
  r := _current_round(v_room, true);
  if r.status <> 'filling' then raise exception 'ROSTER_LOCKED'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'NAME_REQUIRED'; end if;
  if exists (select 1 from members
              where room_id = v_room and not removed
                and dept = coalesce(trim(p_dept), '') and name = trim(p_name)
                and position = coalesce(trim(p_position), '')) then
    raise exception 'DUPLICATE_MEMBER';
  end if;
  insert into members(room_id, dept, name, position, sort)
  values (v_room, coalesce(trim(p_dept), ''), trim(p_name), coalesce(trim(p_position), ''),
          (select coalesce(max(sort), -1) + 1 from members where room_id = v_room))
  returning id into v_id;
  perform _bump(v_room);
  return jsonb_build_object('ok', true, 'member_id', v_id);
end $$;

-- 명단에서 참가자 삭제 (판 작성 중에만)
--  · 접속 중이면 접속 해제, 본인 판 삭제
--  · 다른 사람 판에 들어간 그 이름은 빈 칸으로 바뀌고 해당 판은 '작성 완료'가 풀림
--  · 지난 판 기록(우승자 등)은 남기기 위해 소프트 삭제
create or replace function public.host_remove_member(p_room text, p_token uuid, p_member bigint)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room); r rounds; v_affected int;
begin
  perform _require_host(v_room, p_token);
  r := _current_round(v_room, true);
  if r.status <> 'filling' then raise exception 'ROSTER_LOCKED'; end if;
  update members set removed = true where id = p_member and room_id = v_room and not removed;
  if not found then raise exception 'MEMBER_NOT_FOUND'; end if;
  delete from claims where member_id = p_member;
  delete from boards where round_id = r.id and member_id = p_member;
  update boards set cells = array_replace(cells, p_member, null), ready = false, updated_at = now()
   where round_id = r.id and p_member = any(cells);
  get diagnostics v_affected = row_count;
  perform _bump(v_room);
  return jsonb_build_object('ok', true, 'boards_affected', v_affected);
end $$;

-- 회식 종료 후 방 전체 삭제 (명단 포함)
create or replace function public.host_delete_room(p_room text, p_token uuid)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_room text := upper(p_room);
begin
  perform _require_host(v_room, p_token);
  delete from rooms where id = v_room;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
-- 권한: 내부 헬퍼는 숨기고 공개 RPC 만 anon 에 허용
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.create_room(text, text, jsonb),
  public.host_login(text, text),
  public.list_rooms(),
  public.get_state(text, uuid),
  public.claim_member(text, bigint, boolean),
  public.save_board(text, uuid, bigint[], boolean),
  public.host_set_round(text, uuid, int, int),
  public.host_start_round(text, uuid, int),
  public.host_call(text, uuid, bigint),
  public.mark_cell(text, uuid, bigint),
  public.host_end_round(text, uuid),
  public.host_next_round(text, uuid, int, int),
  public.host_reset_claim(text, uuid, bigint),
  public.host_add_member(text, uuid, text, text, text),
  public.host_remove_member(text, uuid, bigint),
  public.host_delete_room(text, uuid),
  public.host_announce(text, uuid),
  public.host_stage(text, uuid, text)
to anon, authenticated;
