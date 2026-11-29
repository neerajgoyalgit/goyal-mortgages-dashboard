-- Review and test before applying. No email is sent by this migration.
begin;
create table public.client_rate_alert_queue (
 id uuid primary key default gen_random_uuid(),
 observation_id uuid not null references public.client_rate_observations(id) on delete restrict,
 broker_client_id uuid not null references public.broker_clients(id) on delete restrict,
 lender_key text not null,
 product_key text not null,
 rate_percent numeric not null,
 product_fee_gbp numeric,
 booked_rate_percent numeric not null,
 status text not null default 'pending' check(status in ('pending','sending','sent','failed','dismissed')),
 created_at timestamptz not null default now(),
 sent_at timestamptz,
 unique nulls not distinct (broker_client_id,lender_key,product_key,rate_percent,product_fee_gbp,booked_rate_percent)
);
alter table public.client_rate_alert_queue enable row level security;
revoke all on public.client_rate_alert_queue from public,anon,authenticated;
grant select,insert,update on public.client_rate_alert_queue to service_role;
commit;
