-- わんこ中戦争 Supabaseスキーマ
-- 書き込みはすべて関数経由。ブラウザは自分のデータの参照と w_match_sync だけができる。

create table public.players (
  id uuid primary key references auth.users(id) on delete cascade,
  tier integer not null default 1,
  save jsonb not null,               -- 名前・XP・わんこ缶・所持キャラ・進行状況(既存のセーブ構造)
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.stage_sessions (
  player_id uuid primary key references public.players(id) on delete cascade,
  id uuid not null,
  setup jsonb not null,
  started_at timestamptz not null default clock_timestamp()
);
create table public.gacha_history (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  type text not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index on public.gacha_history (player_id);
create table public.matches (
  id uuid primary key default gen_random_uuid(),
  left_id uuid not null references public.players(id) on delete cascade,
  right_id uuid not null references public.players(id) on delete cascade,
  setup jsonb not null,
  status text not null default 'active' check (status in ('active','finished','cancelled')),
  winner uuid,
  reason text,
  outcome jsonb,
  starts_at timestamptz not null,
  left_seen timestamptz not null default clock_timestamp(),
  right_seen timestamptz not null default clock_timestamp(),
  left_batch timestamptz,
  right_batch timestamptz,
  left_batch_no integer not null default 0,
  right_batch_no integer not null default 0,
  cmd_count integer not null default 0,
  created_at timestamptz not null default now()
);
create index on public.matches (left_id) where status = 'active';
create index on public.matches (right_id) where status = 'active';
create table public.match_commands (
  match_id uuid not null references public.matches(id) on delete cascade,
  seq integer not null,
  side smallint not null,
  tick integer not null,
  type text not null,
  idx smallint,
  primary key (match_id, seq)
);
create table public.match_queue (
  player_id uuid primary key references public.players(id) on delete cascade,
  seen_at timestamptz not null default clock_timestamp()
);
create table public.content_release (
  id integer primary key check (id = 1),
  manifest jsonb not null,
  texts jsonb not null
);

create table public.dpr_codes (
  hash text primary key,
  hint text not null,
  memo text not null default '',
  used_by uuid,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.gifts (
  id uuid primary key default gen_random_uuid(),
  cans integer not null check (cans between 1 and 1000000),
  message text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.players enable row level security;
alter table public.stage_sessions enable row level security;
alter table public.gacha_history enable row level security;
alter table public.matches enable row level security;
alter table public.match_commands enable row level security;
alter table public.match_queue enable row level security;
alter table public.content_release enable row level security;
alter table public.dpr_codes enable row level security;
alter table public.gifts enable row level security;
revoke all on public.dpr_codes, public.gifts from anon, authenticated;
grant all on public.dpr_codes, public.gifts to service_role;

revoke all on public.players, public.stage_sessions, public.gacha_history, public.matches,
  public.match_commands, public.match_queue, public.content_release from anon, authenticated;
grant select on public.players, public.gacha_history to authenticated;
grant select on public.content_release to anon, authenticated;
grant all on public.players, public.stage_sessions, public.gacha_history, public.matches,
  public.match_commands, public.match_queue, public.content_release to service_role;

create policy "own player" on public.players for select to authenticated using (id = (select auth.uid()));
create policy "own history" on public.gacha_history for select to authenticated using (player_id = (select auth.uid()));
create policy "public content" on public.content_release for select to anon, authenticated using (true);

create function public.w_ms(t timestamptz) returns bigint language sql immutable set search_path = '' as
$$ select floor(extract(epoch from t) * 1000)::bigint $$;

-- ===== 対戦の1秒同期(ブラウザから呼ぶ唯一の関数) =====
create function public.w_match_sync(p_match uuid, p_after integer default 0, p_cmds jsonb default '[]', p_batch integer default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.matches%rowtype;
  v_uid uuid := auth.uid();
  v_side smallint;
  v_now timestamptz;
  v_tick integer;
  v_cmd jsonb;
  v_type text;
  v_idx integer;
  v_batch timestamptz;
  v_last integer;
  v_count integer;
  v_accepted boolean := true;
begin
  select * into m from public.matches where id = p_match for update;
  if not found or v_uid is null or (v_uid <> m.left_id and v_uid <> m.right_id) then
    raise exception 'not a participant' using errcode = '42501';
  end if;
  v_now := clock_timestamp();
  v_side := case when v_uid = m.left_id then 0 else 1 end;
  v_tick := floor(extract(epoch from (v_now - m.starts_at)) * 20);
  if m.status = 'active' then
    if v_side = 0 then update public.matches set left_seen = v_now where id = p_match;
    else update public.matches set right_seen = v_now where id = p_match; end if;

    v_batch := case when v_side = 0 then m.left_batch else m.right_batch end;
    v_last := case when v_side = 0 then m.left_batch_no else m.right_batch_no end;
    -- 操作の実行時刻はサーバーが決める(1.5秒後)。送信は約1秒に1回まで。
    -- 同じ番号の再送は二重実行しない。
    if v_tick >= 0 and v_tick + 30 < 6000 and jsonb_typeof(p_cmds) = 'array' and jsonb_array_length(p_cmds) between 1 and 6 and p_batch > v_last then
      if v_batch is not null and v_now - v_batch <= interval '600 milliseconds' then
        v_accepted := false;          -- 早すぎる。ブラウザは次の同期で送り直す
      else
        select count(*) into v_count from public.match_commands where match_id = p_match and side = v_side;
        for v_cmd in select value from jsonb_array_elements(p_cmds) loop
          v_type := v_cmd ->> 0;
          v_idx := null;
          if v_type = 'spawn' and coalesce(v_cmd ->> 1, '') ~ '^[0-9]$' then v_idx := (v_cmd ->> 1)::integer;
          elsif v_type is distinct from 'upgrade' then continue;
          end if;
          exit when v_count >= 1500;  -- 上限はプレイヤーごと
          v_count := v_count + 1;
          m.cmd_count := m.cmd_count + 1;
          insert into public.match_commands values (p_match, m.cmd_count, v_side, v_tick + 30, v_type, v_idx);
        end loop;
        update public.matches set cmd_count = m.cmd_count,
          left_batch = case when v_side = 0 then v_now else left_batch end,
          right_batch = case when v_side = 1 then v_now else right_batch end,
          left_batch_no = case when v_side = 0 then p_batch else left_batch_no end,
          right_batch_no = case when v_side = 1 then p_batch else right_batch_no end
        where id = p_match;
      end if;
    end if;
  end if;
  return jsonb_build_object(
    'now', public.w_ms(v_now),
    'status', m.status,
    'accepted', v_accepted,
    'idle', public.w_ms(v_now) - public.w_ms(case when v_side = 0 then m.right_seen else m.left_seen end),
    'cmds', coalesce((select jsonb_agg(jsonb_build_array(seq, side, tick, type, idx) order by seq)
                      from public.match_commands where match_id = p_match and seq > p_after), '[]'::jsonb));
end $$;

-- ===== 以下は Edge Function(service_role)専用 =====
create function public.w_get_player(p_id uuid) returns jsonb language sql security definer set search_path = '' as
$$ select jsonb_build_object('save', save, 'tier', tier, 'version', version) from public.players where id = p_id $$;

create function public.w_create_player(p_id uuid, p_save jsonb) returns jsonb language sql security definer set search_path = '' as
$$ insert into public.players (id, tier, save) values (p_id, (p_save ->> 'tier')::integer, p_save) on conflict (id) do nothing;
   select 'true'::jsonb $$;

-- 版番号が一致するときだけ保存(同時更新の上書き防止)
create function public.w_commit_save(p_id uuid, p_save jsonb, p_version integer, p_gacha_type text default null, p_gacha jsonb default '[]')
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  update public.players set save = p_save, tier = (p_save ->> 'tier')::integer, version = version + 1, updated_at = now()
    where id = p_id and version = p_version;
  if not found then return 'false'; end if;
  if p_gacha_type is not null then
    insert into public.gacha_history (player_id, type, result) select p_id, p_gacha_type, value from jsonb_array_elements(p_gacha);
  end if;
  return 'true';
end $$;

create function public.w_start_stage(p_id uuid, p_session uuid, p_setup jsonb) returns jsonb language sql security definer set search_path = '' as
$$ insert into public.stage_sessions (player_id, id, setup) values (p_id, p_session, p_setup)
   on conflict (player_id) do update set id = excluded.id, setup = excluded.setup, started_at = clock_timestamp();
   select 'true'::jsonb $$;

create function public.w_get_stage(p_id uuid, p_session uuid) returns jsonb language sql security definer set search_path = '' as
$$ select jsonb_build_object('setup', setup, 'elapsed', public.w_ms(clock_timestamp()) - public.w_ms(started_at))
   from public.stage_sessions where player_id = p_id and id = p_session $$;

-- セッション消費と報酬の保存を1つの処理にする(二重受け取り防止)
create function public.w_finish_stage(p_id uuid, p_session uuid, p_save jsonb, p_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.players where id = p_id and version = p_version for update;
  if not found then return 'false'; end if;
  delete from public.stage_sessions where player_id = p_id and id = p_session;
  if not found then return 'false'; end if;
  update public.players set save = p_save, tier = (p_save ->> 'tier')::integer, version = version + 1, updated_at = now() where id = p_id;
  return 'true';
end $$;

create function public.w_get_match(p_id uuid, p_match uuid default null) returns jsonb language sql security definer set search_path = '' as
$$ select jsonb_build_object('id', m.id, 'left', m.left_id, 'right', m.right_id, 'setup', m.setup, 'status', m.status,
     'outcome', m.outcome, 'reason', m.reason,
     'now', public.w_ms(clock_timestamp()), 'starts', public.w_ms(m.starts_at),
     'seen', jsonb_build_array(public.w_ms(m.left_seen), public.w_ms(m.right_seen)),
     'cmds', coalesce((select jsonb_agg(jsonb_build_array(seq, side, tick, type, idx) order by seq) from public.match_commands c where c.match_id = m.id), '[]'::jsonb))
   from public.matches m
   where (m.left_id = p_id or m.right_id = p_id)
     and case when p_match is null then m.status = 'active' else m.id = p_match end
   order by m.created_at desc limit 1 $$;

-- 待機列から相手を1人取り出す。いなければ自分が並ぶ。
create function public.w_pair(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_other uuid;
begin
  perform pg_advisory_xact_lock(7241);
  delete from public.match_queue where seen_at < clock_timestamp() - interval '6 seconds';
  select player_id into v_other from public.match_queue where player_id <> p_id order by seen_at limit 1;
  if v_other is null then
    insert into public.match_queue (player_id) values (p_id) on conflict (player_id) do update set seen_at = clock_timestamp();
  else
    delete from public.match_queue where player_id in (p_id, v_other);
  end if;
  return jsonb_build_object('opponent', v_other);
end $$;

create function public.w_cancel_queue(p_id uuid) returns jsonb language sql security definer set search_path = '' as
$$ delete from public.match_queue where player_id = p_id; select 'true'::jsonb $$;

create function public.w_create_match(p_left uuid, p_right uuid, p_setup jsonb, p_prep_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(7241);
  if exists (select 1 from public.matches where status = 'active' and (left_id in (p_left, p_right) or right_id in (p_left, p_right))) then
    return jsonb_build_object('id', null);
  end if;
  delete from public.match_queue where player_id in (p_left, p_right);
  delete from public.matches where created_at < now() - interval '7 days';
  insert into public.matches (left_id, right_id, setup, starts_at)
    values (p_left, p_right, p_setup, clock_timestamp() + p_prep_ms * interval '1 millisecond') returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- 試合確定と両者の報酬を同時に反映(1試合につき1回だけ)
create function public.w_finish_match(p_match uuid, p_status text, p_winner uuid, p_reason text, p_outcome jsonb,
  p_left jsonb default null, p_left_version integer default null, p_right jsonb default null, p_right_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.matches%rowtype;
begin
  select * into m from public.matches where id = p_match for update;
  if not found or m.status <> 'active' then return 'false'; end if;
  if p_status = 'finished' then
    perform 1 from public.players where id in (m.left_id, m.right_id) order by id for update;
    if (select version from public.players where id = m.left_id) <> p_left_version
       or (select version from public.players where id = m.right_id) <> p_right_version then return 'false'; end if;
    update public.players set save = p_left, tier = (p_left ->> 'tier')::integer, version = version + 1, updated_at = now() where id = m.left_id;
    update public.players set save = p_right, tier = (p_right ->> 'tier')::integer, version = version + 1, updated_at = now() where id = m.right_id;
  end if;
  update public.matches set status = p_status, winner = p_winner, reason = p_reason, outcome = p_outcome where id = p_match;
  return 'true';
end $$;

-- コードの消費とDPRアカウントの作成を1つの処理にする(二重使用を防ぐ)
create function public.w_create_player_code(p_id uuid, p_save jsonb, p_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.players where id = p_id) then return 'false'; end if;
  update public.dpr_codes set used_by = p_id, used_at = now() where hash = p_hash and used_by is null;
  if not found then return 'false'; end if;
  insert into public.players (id, tier, save) values (p_id, (p_save ->> 'tier')::integer, p_save);
  return 'true';
end $$;

create function public.w_add_code(p_hash text, p_hint text, p_memo text) returns jsonb language sql security definer set search_path = '' as
$$ insert into public.dpr_codes (hash, hint, memo) values (p_hash, p_hint, p_memo); select 'true'::jsonb $$;
create function public.w_list_codes() returns jsonb language sql security definer set search_path = '' as
$$ select coalesce(jsonb_agg(jsonb_build_object('hash', c.hash, 'hint', c.hint, 'memo', c.memo,
     'usedBy', c.used_by, 'name', p.save ->> 'name', 'usedAt', c.used_at) order by c.created_at desc), '[]'::jsonb)
   from public.dpr_codes c left join public.players p on p.id = c.used_by $$;
create function public.w_revive_code(p_hash text) returns jsonb language sql security definer set search_path = '' as
$$ update public.dpr_codes set used_by = null, used_at = null where hash = p_hash; select 'true'::jsonb $$;
create function public.w_delete_code(p_hash text) returns jsonb language sql security definer set search_path = '' as
$$ delete from public.dpr_codes where hash = p_hash; select 'true'::jsonb $$;

create function public.w_add_gift(p_cans integer, p_message text) returns jsonb language sql security definer set search_path = '' as
$$ insert into public.gifts (cans, message) values (p_cans, p_message); select 'true'::jsonb $$;
create function public.w_list_gifts(p_active boolean) returns jsonb language sql security definer set search_path = '' as
$$ select coalesce(jsonb_agg(jsonb_build_object('id', id, 'cans', cans, 'message', message, 'active', active, 'createdAt', created_at) order by created_at desc), '[]'::jsonb)
   from public.gifts where active or not p_active $$;
create function public.w_stop_gift(p_id uuid) returns jsonb language sql security definer set search_path = '' as
$$ update public.gifts set active = false where id = p_id; select 'true'::jsonb $$;

-- ランキング(上位50人と自分の順位)。公開するのは名前・TIER・クリア数だけ
create function public.w_ranking(p_id uuid, p_kind text) returns jsonb language sql security definer set search_path = '' as
$$ with ranked as (
     select id, save ->> 'name' as name, tier, jsonb_array_length(save -> 'cleared') as cleared,
       rank() over (order by case when p_kind = 'cleared' then jsonb_array_length(save -> 'cleared') else tier end desc) as pos,
       created_at
     from public.players where coalesce(save ->> 'name', '') <> ''
   )
   select jsonb_build_object(
     'top', coalesce((select jsonb_agg(jsonb_build_object('rank', pos, 'name', name, 'tier', tier, 'cleared', cleared, 'me', id = p_id) order by pos, created_at)
                      from (select * from ranked order by pos, created_at limit 50) t), '[]'::jsonb),
     'me', (select jsonb_build_object('rank', pos, 'name', name, 'tier', tier, 'cleared', cleared) from ranked where id = p_id),
     'total', (select count(*) from ranked)) $$;

-- 実行権限: いったん全員から外し、必要な相手にだけ付ける
do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname like 'w\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
grant execute on function public.w_match_sync(uuid, integer, jsonb, integer) to authenticated;
