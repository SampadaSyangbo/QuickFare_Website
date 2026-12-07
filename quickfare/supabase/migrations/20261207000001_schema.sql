-- QuickFare schema. Money is always bigint paisa. Times are timestamptz (UTC);
-- "today" and settlement dates use Asia/Kathmandu.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------------ people
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (length(full_name) between 2 and 100),
  phone text not null unique check (phone ~ '^9[678][0-9]{8}$'),
  role text not null default 'PASSENGER' check (role in ('PASSENGER', 'CONDUCTOR', 'CASHIER', 'ADMIN')),
  created_at timestamptz not null default now()
);

create table public.otp_codes (
  id bigint generated always as identity primary key,
  phone text not null,
  purpose text not null check (purpose in ('REGISTER', 'RESET', 'UNBLOCK')),
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  verified_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.otp_codes (phone, purpose, created_at desc);

-- Server-side secrets (QR signing key). No policies: unreadable from the API.
create table public.app_secrets (
  key text primary key,
  value text not null
);
insert into public.app_secrets (key, value) values ('qr_hmac_key', encode(extensions.gen_random_bytes(32), 'hex'));

-- ------------------------------------------------------------------ network
create table public.operators (
  id text primary key default gen_random_uuid()::text,
  name text not null unique
);

create table public.stops (
  id text primary key default gen_random_uuid()::text,
  name_en text not null,
  name_ne text not null default '',
  lat double precision not null check (lat between 26 and 31),
  lng double precision not null check (lng between 79 and 89)
);

create table public.routes (
  id text primary key default gen_random_uuid()::text,
  code text not null unique,
  name text not null
);

create table public.route_stops (
  route_id text not null references public.routes (id) on delete cascade,
  direction text not null check (direction in ('UP', 'DOWN')),
  seq int not null check (seq >= 1),
  stop_id text not null references public.stops (id),
  cum_m int not null check (cum_m >= 0),
  primary key (route_id, direction, seq)
);

create table public.vehicles (
  id text primary key default gen_random_uuid()::text,
  reg_no text not null unique,
  operator_id text not null references public.operators (id),
  route_id text not null references public.routes (id),
  capacity int not null check (capacity between 1 and 199),
  active boolean not null default true
);

create table public.vehicle_conductors (
  vehicle_id text not null references public.vehicles (id) on delete cascade,
  conductor_id uuid not null references public.profiles (id) on delete cascade,
  primary key (vehicle_id, conductor_id)
);

create table public.fare_configs (
  id uuid primary key default gen_random_uuid(),
  base_fare_paisa bigint not null check (base_fare_paisa >= 0),
  per_km_paisa bigint not null check (per_km_paisa >= 0),
  min_fare_paisa bigint not null check (min_fare_paisa >= 0),
  max_fare_paisa bigint not null check (max_fare_paisa >= min_fare_paisa),
  penalty_fare_paisa bigint not null check (penalty_fare_paisa >= 0),
  rounding text not null check (rounding in ('NONE', 'NEAREST_1', 'NEAREST_5', 'UP_1')),
  min_boarding_paisa bigint not null check (min_boarding_paisa >= 0),
  overdraft_limit_paisa bigint not null check (overdraft_limit_paisa >= 0),
  max_balance_paisa bigint not null check (max_balance_paisa > 0),
  effective_from timestamptz not null,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ cards and money
create table public.cards (
  id uuid primary key default gen_random_uuid(),
  card_number text not null unique check (card_number ~ '^[0-9]{16}$'),
  kind text not null check (kind in ('DIGITAL', 'PHYSICAL')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'BLOCKED', 'REPLACED')),
  holder_name text not null,
  owner_id uuid references public.profiles (id) on delete set null,
  balance_paisa bigint not null default 0,
  qr_hash text unique,
  activation_hash text,
  replaced_by uuid references public.cards (id),
  created_at timestamptz not null default now()
);
create index on public.cards (owner_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  gateway text not null check (gateway in ('ESEWA', 'KHALTI', 'CASH')),
  gateway_ref text unique, -- E-03: one credit per gateway reference
  card_id uuid not null references public.cards (id),
  payer_id uuid not null references public.profiles (id),
  amount_paisa bigint not null check (amount_paisa > 0),
  status text not null default 'PENDING' check (status in ('PENDING', 'SUCCESS', 'FAILED', 'CANCELLED')),
  raw_response jsonb,
  created_at timestamptz not null default now()
);
create index on public.payments (status, created_at);

create table public.trip_runs (
  id uuid primary key default gen_random_uuid(),
  vehicle_id text not null references public.vehicles (id),
  route_id text not null references public.routes (id),
  direction text not null check (direction in ('UP', 'DOWN')),
  conductor_id uuid not null references public.profiles (id),
  current_seq int not null default 1,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'ENDED')),
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
-- C-02: only one active run per vehicle and per conductor
create unique index one_active_run_per_vehicle on public.trip_runs (vehicle_id) where status = 'ACTIVE';
create unique index one_active_run_per_conductor on public.trip_runs (conductor_id) where status = 'ACTIVE';

create table public.stop_events (
  id bigint generated always as identity primary key,
  run_id uuid not null references public.trip_runs (id) on delete cascade,
  from_seq int not null,
  to_seq int not null,
  action text not null check (action in ('NEXT', 'UNDO')),
  at timestamptz not null default now()
);

create table public.journeys (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards (id),
  run_id uuid not null references public.trip_runs (id),
  vehicle_id text not null references public.vehicles (id),
  operator_id text not null references public.operators (id),
  route_id text not null references public.routes (id),
  direction text not null,
  board_seq int not null,
  exit_seq int,
  fare_config_id uuid not null references public.fare_configs (id),
  fare_paisa bigint,
  status text not null default 'OPEN' check (status in ('OPEN', 'COMPLETED', 'AUTO_CLOSED', 'REFUNDED')),
  boarded_at timestamptz not null default now(),
  exited_at timestamptz
);
-- a card can have only one open journey at a time
create unique index one_open_journey_per_card on public.journeys (card_id) where status = 'OPEN';
create index on public.journeys (run_id);
create index on public.journeys (exited_at);

create table public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards (id),
  type text not null check (type in ('RECHARGE', 'FARE', 'PENALTY', 'REFUND', 'ADJUSTMENT', 'TRANSFER')),
  amount_paisa bigint not null,
  balance_after_paisa bigint not null,
  note text not null default '',
  journey_id uuid references public.journeys (id),
  payment_id uuid references public.payments (id),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default clock_timestamp()
);
create index on public.ledger_entries (card_id, created_at desc);

create table public.scans (
  scan_id text primary key, -- E-04: client-generated id, a retry returns the stored result
  card_id uuid references public.cards (id),
  run_id uuid not null references public.trip_runs (id),
  conductor_id uuid not null references public.profiles (id),
  method text not null check (method in ('QR_DYNAMIC', 'QR_PHYSICAL', 'MANUAL')),
  result jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create index on public.scans (card_id, run_id, created_at desc);

create table public.qr_nonces (
  nonce text primary key,
  used_at timestamptz not null default now()
);

create table public.vehicle_positions (
  run_id uuid primary key references public.trip_runs (id) on delete cascade,
  vehicle_id text not null references public.vehicles (id),
  lat double precision not null,
  lng double precision not null,
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ requests and records
create table public.card_applications (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references public.profiles (id) on delete cascade,
  holder_name text not null check (length(holder_name) >= 2),
  holder_phone text not null default '',
  pickup_office text not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  reject_reason text,
  card_id uuid references public.cards (id),
  created_at timestamptz not null default now()
);

create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references public.journeys (id),
  card_id uuid not null references public.cards (id),
  user_id uuid not null references public.profiles (id),
  note text not null,
  status text not null default 'OPEN' check (status in ('OPEN', 'RESOLVED', 'REFUNDED')),
  resolution text,
  refund_paisa bigint not null default 0,
  created_at timestamptz not null default now()
);
create unique index one_open_dispute_per_journey on public.disputes (journey_id) where status = 'OPEN';

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_name text not null default 'System',
  action text not null,
  entity text not null,
  entity_id text not null,
  before jsonb,
  after jsonb,
  reason text,
  at timestamptz not null default clock_timestamp()
);

-- ------------------------------------------------------------------ append-only protection (A-13, NFR-03)
create or replace function public.qf_forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception '% rows cannot be changed or deleted', tg_table_name;
end $$;

create trigger ledger_append_only before update or delete on public.ledger_entries
  for each row execute function public.qf_forbid_change();
create trigger audit_append_only before update or delete on public.audit_log
  for each row execute function public.qf_forbid_change();
