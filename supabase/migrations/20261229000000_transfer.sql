-- 引き継ぎコードとセーブデータの消去
create table public.transfer_codes (
  player_id uuid primary key references public.players(id) on delete cascade,
  hash text not null unique,               -- コードそのものは保存しない
  created_at timestamptz not null default now()
);
alter table public.transfer_codes enable row level security;
revoke all on public.transfer_codes from anon, authenticated;
grant all on public.transfer_codes to service_role;

create function public.w_issue_transfer(p_id uuid, p_hash text) returns jsonb language sql security definer set search_path = '' as
$$ insert into public.transfer_codes (player_id, hash) values (p_id, p_hash)
     on conflict (player_id) do update set hash = excluded.hash, created_at = now();
   select 'true'::jsonb $$;

-- データを新しいアカウントIDへ移す。コードは1回で無効になり、元の端末にはデータが残らない
create function public.w_transfer(p_hash text, p_new uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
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
  update public.matches set status = 'cancelled' where status = 'active' and (left_id = v_old or right_id = v_old);
  update public.matches set left_id = p_new where left_id = v_old;
  update public.matches set right_id = p_new where right_id = v_old;
  update public.matches set winner = p_new where winner = v_old;
  update public.dpr_codes set used_by = p_new where used_by = v_old;
  delete from public.players where id = v_old;
  return 'true';
end $$;

create function public.w_delete_player(p_id uuid) returns jsonb language sql security definer set search_path = '' as
$$ delete from public.players where id = p_id; select 'true'::jsonb $$;

revoke all on function public.w_issue_transfer(uuid, text), public.w_transfer(text, uuid), public.w_delete_player(uuid) from public, anon, authenticated;
grant execute on function public.w_issue_transfer(uuid, text), public.w_transfer(text, uuid), public.w_delete_player(uuid) to service_role;
