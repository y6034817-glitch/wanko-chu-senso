-- P2P対戦。操作は端末どうしで送り合い、DBには勝敗の確認のときに記録を1回だけ送る。
-- 直接つながらないときは、途中からでも今までの1秒同期に切り替える。
alter table public.matches add column left_log jsonb, add column right_log jsonb,
  add column logged_at timestamptz, add column switched_at timestamptz;

-- p_log は両者ぶんの操作 [side, tick, type, idx]。p_switch はサーバー経由への切り替え
create function public.w_match_submit(p_match uuid, p_log jsonb, p_switch boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.matches%rowtype;
  v_uid uuid := auth.uid();
  v_side smallint;
  v_now timestamptz;
  v_tick integer;
  v_cmd jsonb;
  v_idx integer;
  v_count integer;
begin
  select * into m from public.matches where id = p_match for update;
  if not found or v_uid is null or (v_uid <> m.left_id and v_uid <> m.right_id) then
    raise exception 'not a participant' using errcode = '42501';
  end if;
  if m.status <> 'active' then return jsonb_build_object('status', m.status); end if;
  if jsonb_typeof(p_log) is distinct from 'array' or jsonb_array_length(p_log) > 3000 then
    raise exception 'bad log';
  end if;
  v_now := clock_timestamp();
  v_side := case when v_uid = m.left_id then 0 else 1 end;
  v_tick := floor(extract(epoch from (v_now - m.starts_at)) * 20);
  if v_side = 0 then update public.matches set left_log = p_log, left_seen = v_now where id = p_match;
  else update public.matches set right_log = p_log, right_seen = v_now where id = p_match; end if;
  if not p_switch then
    update public.matches set logged_at = coalesce(logged_at, v_now) where id = p_match;
  else
    -- 最初に切り替えた時点から、相手にも同じだけ猶予を与える
    update public.matches set switched_at = v_now, left_seen = v_now, right_seen = v_now where id = p_match and switched_at is null;
    select count(*) into v_count from public.match_commands where match_id = p_match and side = v_side;
    for v_cmd in select value from jsonb_array_elements(p_log) loop
      continue when v_cmd ->> 0 is distinct from v_side::text
        or coalesce(v_cmd ->> 1, '') !~ '^[0-9]{1,4}$' or coalesce(v_cmd ->> 2, '') not in ('spawn', 'upgrade');
      continue when (v_cmd ->> 1)::integer > v_tick + 40;
      v_idx := null;
      if v_cmd ->> 2 = 'spawn' then
        continue when coalesce(v_cmd ->> 3, '') !~ '^[0-9]$';
        v_idx := (v_cmd ->> 3)::integer;
      end if;
      continue when exists (select 1 from public.match_commands where match_id = p_match and side = v_side
        and tick = (v_cmd ->> 1)::integer and type = v_cmd ->> 2 and idx is not distinct from v_idx);
      exit when v_count >= 1500;
      v_count := v_count + 1;
      m.cmd_count := m.cmd_count + 1;
      insert into public.match_commands values (p_match, m.cmd_count, v_side, (v_cmd ->> 1)::integer, v_cmd ->> 2, v_idx);
    end loop;
    update public.matches set cmd_count = m.cmd_count where id = p_match;
  end if;
  return jsonb_build_object('status', m.status);
end $$;
revoke all on function public.w_match_submit(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.w_match_submit(uuid, jsonb, boolean) to authenticated, service_role;

create or replace function public.w_get_match(p_id uuid, p_match uuid default null) returns jsonb language sql security definer set search_path = '' as
$$ select jsonb_build_object('id', m.id, 'left', m.left_id, 'right', m.right_id, 'setup', m.setup, 'status', m.status,
     'outcome', m.outcome, 'reason', m.reason,
     'now', public.w_ms(clock_timestamp()), 'starts', public.w_ms(m.starts_at),
     'seen', jsonb_build_array(public.w_ms(m.left_seen), public.w_ms(m.right_seen)),
     'logs', jsonb_build_array(m.left_log, m.right_log),
     'loggedAt', public.w_ms(m.logged_at), 'switchedAt', public.w_ms(m.switched_at),
     'cmds', coalesce((select jsonb_agg(jsonb_build_array(seq, side, tick, type, idx) order by seq) from public.match_commands c where c.match_id = m.id), '[]'::jsonb))
   from public.matches m
   where (m.left_id = p_id or m.right_id = p_id)
     and case when p_match is null then m.status = 'active' else m.id = p_match end
   order by m.created_at desc limit 1 $$;

-- 決着した試合の操作の記録は残さない(容量の節約)
create function public.w_clear_logs() returns trigger language plpgsql set search_path = '' as $$
begin
  new.left_log := null;
  new.right_log := null;
  return new;
end $$;
create trigger clear_logs before update of status on public.matches for each row when (new.status <> 'active') execute function public.w_clear_logs();
revoke all on function public.w_clear_logs() from public, anon, authenticated;
