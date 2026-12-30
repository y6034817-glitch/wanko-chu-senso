-- 遊んだ時間の記録(管理画面のタイムライン用)。30日分だけ保存する
create table public.play_sessions (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  started_at timestamptz not null default clock_timestamp(),
  last_at timestamptz not null default clock_timestamp(),
  active integer not null default 0,     -- 画面を表示していた秒数
  paused boolean not null default false  -- 画面を閉じている/裏にある
);
create index on public.play_sessions (player_id, last_at);
create index on public.play_sessions (last_at);
create table public.play_clears (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  stage_id text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index on public.play_clears (player_id);
create index on public.play_clears (created_at);
alter table public.play_sessions enable row level security;
alter table public.play_clears enable row level security;
revoke all on public.play_sessions, public.play_clears from anon, authenticated;
grant all on public.play_sessions, public.play_clears to service_role;

-- 遊んでいる端末が1分ごとに呼ぶ。3分以上あいたら別の回にする
create function public.w_ping(p_end boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := auth.uid();
  v public.play_sessions%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  perform 1 from public.players where id = v_id for update;
  if not found then return 'false'; end if;
  select * into v from public.play_sessions where player_id = v_id and last_at > v_now - interval '3 minutes' order by last_at desc limit 1;
  if found then
    update public.play_sessions set last_at = case when p_end and v.paused then v.last_at else v_now end,
      active = v.active + case when v.paused then 0 else least(round(extract(epoch from v_now - v.last_at))::integer, 90) end,
      paused = p_end where id = v.id;
  elsif not p_end then
    insert into public.play_sessions (player_id) values (v_id);
    delete from public.play_sessions where last_at < v_now - interval '30 days';
    delete from public.play_clears where created_at < v_now - interval '30 days';
  end if;
  return 'true';
end $$;

create function public.w_log_clear(p_id uuid, p_stage text) returns void language sql security definer set search_path = '' as $$
  insert into public.play_clears (player_id, stage_id) values (p_id, p_stage);
$$;

create function public.w_timeline(p_from timestamptz, p_to timestamptz) returns jsonb language sql stable security definer set search_path = '' as $$
  with s as (
    select * from public.play_sessions where last_at >= p_from and started_at < p_to
  ), who as (select distinct player_id as id from s)
  select jsonb_build_object(
    'names', coalesce((select jsonb_object_agg(p.id, p.save->>'name') from public.players p where p.id in (select id from who)), '{}'),
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('p', player_id, 's', floor(extract(epoch from started_at) * 1000),
      'e', floor(extract(epoch from last_at) * 1000), 'a', active) order by started_at) from s), '[]'),
    'gacha', coalesce((select jsonb_agg(jsonb_build_object('p', player_id, 't', floor(extract(epoch from created_at) * 1000), 'type', type, 'r', result) order by id)
      from public.gacha_history where player_id in (select id from who) and created_at >= p_from and created_at < p_to), '[]'),
    'clears', coalesce((select jsonb_agg(jsonb_build_object('p', player_id, 't', floor(extract(epoch from created_at) * 1000), 'stage', stage_id) order by id)
      from public.play_clears where player_id in (select id from who) and created_at >= p_from and created_at < p_to), '[]'),
    'matches', coalesce((select jsonb_agg(jsonb_build_object('p', who.id, 't', floor(extract(epoch from m.starts_at) * 1000), 'vs', o.save->>'name',
        'res', case when m.winner is null then 'draw' when m.winner = who.id then 'win' else 'lose' end) order by m.starts_at)
      from public.matches m join who on who.id in (m.left_id, m.right_id)
      join public.players o on o.id = case when m.left_id = who.id then m.right_id else m.left_id end
      where m.status = 'finished' and m.starts_at >= p_from and m.starts_at < p_to), '[]')
  );
$$;

revoke all on function public.w_ping(boolean), public.w_log_clear(uuid, text), public.w_timeline(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.w_ping(boolean) to authenticated;
grant execute on function public.w_log_clear(uuid, text), public.w_timeline(timestamptz, timestamptz) to service_role;

-- 引き継ぎで遊んだ記録も移す
create or replace function public.w_transfer(p_hash text, p_new uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_old uuid;
begin
  select player_id into v_old from public.transfer_codes where hash = p_hash for update;
  if not found or v_old = p_new then return 'false'; end if;
  perform 1 from public.players where id = v_old for update;
  delete from public.players where id = p_new;        -- 移る先で新しく始めていた分は置き換える
  insert into public.players (id, tier, save, version, created_at, updated_at)
    select p_new, tier, jsonb_set(save, '{playerId}', to_jsonb(p_new::text)), version + 1, created_at, now()
    from public.players where id = v_old;
  update public.gacha_history set player_id = p_new where player_id = v_old;
  update public.play_sessions set player_id = p_new where player_id = v_old;
  update public.play_clears set player_id = p_new where player_id = v_old;
  update public.matches set status = 'cancelled' where status = 'active' and (left_id = v_old or right_id = v_old);
  update public.matches set left_id = p_new where left_id = v_old;
  update public.matches set right_id = p_new where right_id = v_old;
  update public.matches set winner = p_new where winner = v_old;
  update public.dpr_codes set used_by = p_new where used_by = v_old;
  delete from public.players where id = v_old;
  return 'true';
end $$;
