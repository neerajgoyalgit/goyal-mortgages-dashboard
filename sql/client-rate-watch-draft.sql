-- Draft for review; do not apply before testing existing admin policies.
begin;
alter table public.broker_clients add column if not exists booked_product_code text;
alter table public.broker_clients add column if not exists mortgage_term_months integer check (mortgage_term_months between 1 and 600);
create table public.client_rate_observations (
 id uuid primary key default gen_random_uuid(),
 broker_client_id uuid not null references public.broker_clients(id) on delete restrict,
 lender text not null check (length(trim(lender)) > 0),
 product_code text not null check (length(trim(product_code)) > 0),
 rate_percent numeric not null check (rate_percent between 0 and 30),
 product_fee_gbp numeric check (product_fee_gbp >= 0),
 observed_at timestamptz not null default now(),
 source_note text not null check (length(trim(source_note)) > 0),
 recorded_by uuid not null default auth.uid() references auth.users(id),
 review_status text not null default 'pending' check (review_status in ('pending','reviewed','dismissed'))
);
create index client_rate_observations_client_date_idx on public.client_rate_observations(broker_client_id, observed_at desc);
alter table public.client_rate_observations enable row level security;
revoke all on public.client_rate_observations from public, anon, authenticated;
grant select, insert on public.client_rate_observations to authenticated;
grant update(review_status) on public.client_rate_observations to authenticated;
create policy watch_read on public.client_rate_observations for select to authenticated using (exists (select 1 from public.dashboard_admins a where a.user_id = (select auth.uid())));
create policy watch_insert on public.client_rate_observations for insert to authenticated with check (recorded_by = (select auth.uid()) and review_status = 'pending' and exists (select 1 from public.dashboard_admins a where a.user_id = (select auth.uid())));
create policy watch_review on public.client_rate_observations for update to authenticated using (exists (select 1 from public.dashboard_admins a where a.user_id = (select auth.uid()))) with check (exists (select 1 from public.dashboard_admins a where a.user_id = (select auth.uid())));
commit;
