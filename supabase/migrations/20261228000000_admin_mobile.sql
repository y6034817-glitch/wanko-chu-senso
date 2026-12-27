-- スマホ管理: お知らせと管理パスワード
create table public.notices (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  notice text not null default '',
  changes text not null default '',
  published boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.notices enable row level security;
revoke all on public.notices from anon, authenticated;
grant select on public.notices to anon, authenticated;
grant all on public.notices to service_role;
create policy "published notices" on public.notices for select to anon, authenticated using (published);

-- パスワードはハッシュだけを保存する
create table public.admin_auth (
  id integer primary key default 1 check (id = 1),
  salt text not null,
  hash text not null,
  fails integer not null default 0,
  locked_until timestamptz
);
alter table public.admin_auth enable row level security;
revoke all on public.admin_auth from anon, authenticated;
grant all on public.admin_auth to service_role;

-- 試すたびに先に1回数える(同時に大量に試されても回数が抜けないように)。5回で5分ロック
create function public.w_admin_begin() returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.admin_auth;
begin
  select * into a from public.admin_auth where id = 1 for update;
  if not found then return null; end if;
  if a.locked_until > clock_timestamp() then return jsonb_build_object('locked', true); end if;
  update public.admin_auth set
    fails = case when a.fails + 1 >= 5 then 0 else a.fails + 1 end,
    locked_until = case when a.fails + 1 >= 5 then clock_timestamp() + interval '5 minutes' end
    where id = 1;
  return jsonb_build_object('salt', a.salt, 'hash', a.hash);
end $$;
create function public.w_admin_ok() returns jsonb language sql security definer set search_path = '' as
$$ update public.admin_auth set fails = 0, locked_until = null where id = 1; select 'true'::jsonb $$;
revoke all on function public.w_admin_begin(), public.w_admin_ok() from public, anon, authenticated;
grant execute on function public.w_admin_begin(), public.w_admin_ok() to service_role;
