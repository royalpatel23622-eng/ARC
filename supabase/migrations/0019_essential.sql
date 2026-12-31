begin;
-- No customer receives a Supabase auth session or a private workspace seat.
create table public.essential_members (
  id uuid primary key default gen_random_uuid(),
  email text unique not null check (email = lower(trim(email))),
  invite_hash text unique,
  invite_until timestamptz,
  session_hash text unique,
  session_until timestamptz,
  started_at timestamptz,
  paid_until timestamptz,
  revision integer not null default 0,
  profile jsonb,
  tasks jsonb not null default '[]'::jsonb,
  subscription jsonb,
  next_push timestamptz,
  check ((started_at is null) = (profile is null))
);
create unique index essential_device on public.essential_members((subscription->>'endpoint')) where subscription is not null;
create index essential_due on public.essential_members(next_push) where subscription is not null;
create table public.essential_receipts (
  reference text primary key check (reference ~ '^[0-9]{12}$'),
  member_id uuid not null references public.essential_members(id),
  verified_by uuid not null references auth.users(id),
  amount_inr integer not null check (amount_inr = 199),
  verified_at timestamptz not null default now()
);
alter table public.essential_members enable row level security;
alter table public.essential_receipts enable row level security;
create policy essential_private on public.essential_members as restrictive for all to anon, authenticated using (false) with check (false);
create policy receipts_private on public.essential_receipts as restrictive for all to anon, authenticated using (false) with check (false);
revoke all on public.essential_members from public, anon, authenticated;
revoke all on public.essential_receipts from public, anon, authenticated;
grant select,insert,update on public.essential_members to service_role;
grant select,insert on public.essential_receipts to service_role;

-- Simultaneous renewals serialize. A reused UTR rolls the whole transaction back.
create function public.essential_renew(member uuid, utr text, verifier uuid)
returns timestamptz language plpgsql security invoker set search_path = '' as $$
declare expires timestamptz;
begin
  update public.essential_members set
    paid_until = greatest(now(), started_at + interval '48 hours', paid_until) + interval '1 month',
    revision = revision + 1
    where id = member and started_at is not null returning paid_until into expires;
  if not found then raise exception 'Activation required'; end if;
  insert into public.essential_receipts(reference,member_id,verified_by,amount_inr)
    values (utr,member,verifier,199);
  return expires;
end;
$$;
revoke all on function public.essential_renew(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.essential_renew(uuid,text,uuid) to service_role;
commit;
