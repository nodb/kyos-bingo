-- =====================================================================
--  교스빙고 마이그레이션 (2026-12-07 #2)
--  같은 팀·같은 직급 선택을 "금지"에서 "권장"으로 변경
--  · save_board 가 더 이상 PICK_NOT_ALLOWED 로 거부하지 않음
--  · 게임 시작 때 자동 채움은 그대로 다른 팀·다른 직급을 먼저 사용 (_pick_blocked 유지)
--
--  SQL Editor 에 이 파일 전체를 붙여넣고 Run 하세요. 새 웹앱 배포 "전에" 실행해야 해요.
--  (먼저 배포하면 같은 팀·같은 직급을 넣은 판 저장이 서버에서 거부돼요)
-- =====================================================================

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
  if v_me = any(v_vals) then raise exception 'SELF_NOT_ALLOWED'; end if;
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
