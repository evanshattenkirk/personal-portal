-- Roof Leads: lead packs, the leads inside them, the companies to call and
-- the sales, for the /roofs dashboard. Additive and safe to run more than
-- once. The rest of the portal keeps working before this runs; /roofs shows a
-- "run the migration" notice.

create table if not exists public.roof_packs (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  state text not null,
  county text not null,
  area text,
  zip text,
  roofs_graded integer,
  lead_count integer not null default 0,
  confirmed_count integer not null default 0,
  likely_count integer not null default 0,
  price numeric,
  exclusive_days integer not null default 60,
  status text not null default 'draft' check (status in ('draft', 'hold', 'ready')),
  status_note text,
  notes text,
  -- Fields changed by hand on the page. An import never overwrites these.
  edited text[] not null default '{}',
  imported_at timestamptz,
  created_at timestamptz not null default now()
);

-- Keyed by pack and id, so importing one pack can't take a lead from another.
create table if not exists public.roof_leads (
  id text not null,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  pack_id text not null references public.roof_packs (id) on delete cascade,
  position integer not null default 0,
  tier text,
  address text not null,
  city text,
  zip text,
  owner text,
  mailing_address text,
  year_built integer,
  roof text,
  wear text,
  last_permit text,
  shows text,
  grader_notes text,
  owner_record text,
  sqft integer,
  just_value numeric,
  check_first text,
  map_url text,
  parcel_id text,
  import_batch text,
  created_at timestamptz not null default now(),
  primary key (pack_id, id)
);
create index if not exists roof_leads_pack on public.roof_leads (pack_id, position);

create table if not exists public.roofers (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  state text not null,
  county text not null,
  company text not null,
  contact_name text,
  office text,
  phone text,
  email text,
  website text,
  license text,
  license_status text,
  since text,
  rating text,
  priority integer not null default 2,
  why_call text,
  buying_signals text,
  red_flags text,
  research text,
  status text not null default 'not_called'
    check (status in ('not_called', 'voicemail', 'not_now', 'sample_sent', 'negotiating', 'sold', 'no')),
  last_contact timestamptz,
  next_on date,
  next_step text,
  notes text,
  edited text[] not null default '{}',
  imported_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists roofers_county on public.roofers (user_id, state, county);

-- A sold pack can't be deleted while its sale is on record.
create table if not exists public.roof_sales (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  pack_id text not null references public.roof_packs (id) on delete restrict,
  roofer_id text references public.roofers (id) on delete set null,
  buyer text not null,
  price numeric not null,
  status text not null default 'agreed'
    check (status in ('agreed', 'paid', 'delivered', 'refunded')),
  agreed_on date not null,
  paid_on date,
  delivered_on date,
  exclusive_until date,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists roof_sales_pack on public.roof_sales (pack_id);
-- Two tabs can't both promise the same pack.
create unique index if not exists roof_sales_one_agreed
  on public.roof_sales (pack_id) where status = 'agreed';

-- Same walls as every other table: per-user rows, plus the owner-only
-- restrictive policy from 0009, and no anon access.
do $$
declare
  t text;
begin
  foreach t in array array['roof_packs', 'roof_leads', 'roofers', 'roof_sales']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format(
      'create policy own_rows on public.%I for all to authenticated '
      'using (user_id = auth.uid()) with check (user_id = auth.uid())',
      t
    );
    execute format('drop policy if exists owner_only on public.%I', t);
    execute format(
      'create policy owner_only on public.%I as restrictive for all to public '
      'using (public.portal_is_owner()) with check (public.portal_is_owner())',
      t
    );
    execute format('revoke all on table public.%I from anon', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end;
$$;
