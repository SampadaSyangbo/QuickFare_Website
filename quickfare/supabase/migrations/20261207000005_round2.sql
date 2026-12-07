-- QuickFare round 2: family cards (P-09), self-service replacement (P-10), student and
-- senior discounts (F-07 to F-09, C-12), daily free ride (F-01 to F-03), self-correction
-- (F-10, F-11), settlement (F-05), operator manager portal (F-06), manual adjustment (A-08),
-- suspicious activity flags (A-12) and route simulation (A-14).
-- Mirrors web/src/api/local/localApi.ts. Run after migrations 1 to 4.

-- ================================================================== schema changes
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('PASSENGER', 'CONDUCTOR', 'CASHIER', 'ADMIN', 'OPERATOR_MANAGER'));
alter table public.profiles add column if not exists operator_id text references public.operators (id);
alter table public.profiles add constraint manager_has_operator check (role <> 'OPERATOR_MANAGER' or operator_id is not null);

alter table public.fare_configs
  add column if not exists student_discount_pct int not null default 45 check (student_discount_pct between 0 and 100),
  add column if not exists senior_discount_pct int not null default 50 check (senior_discount_pct between 0 and 100),
  add column if not exists free_ride_mode text not null default 'SINGLE_FREE_RIDE' check (free_ride_mode in ('OFF', 'SINGLE_FREE_RIDE', 'DAILY_CAP')),
  add column if not exists free_ride_threshold_paisa bigint not null default 10000 check (free_ride_threshold_paisa >= 0),
  add column if not exists free_ride_max_paisa bigint not null default 4500 check (free_ride_max_paisa >= 0),
  add column if not exists correction_max_per_month int not null default 2 check (correction_max_per_month >= 0),
  add column if not exists correction_window_days int not null default 7 check (correction_window_days >= 0),
  add column if not exists correction_review_above_paisa bigint not null default 3000 check (correction_review_above_paisa >= 0);

alter table public.journeys drop constraint if exists journeys_status_check;
alter table public.journeys add constraint journeys_status_check
  check (status in ('OPEN', 'COMPLETED', 'AUTO_CLOSED', 'CORRECTED', 'REFUNDED'));
alter table public.journeys
  add column if not exists base_fare_paisa bigint,
  add column if not exists discount_paisa bigint not null default 0,
  add column if not exists free_paisa bigint not null default 0,
  add column if not exists discount_type text check (discount_type in ('STUDENT', 'SENIOR'));
update public.journeys set base_fare_paisa = fare_paisa where base_fare_paisa is null and fare_paisa is not null;

create table public.discount_applications (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards (id),
  applicant_id uuid not null references public.profiles (id),
  type text not null check (type in ('STUDENT', 'SENIOR')),
  id_number text not null check (length(id_number) between 3 and 40),
  institution text not null default '',
  expiry_date date not null,
  photo_path text not null, -- object in the private storage bucket "discount-ids"
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  reject_reason text,
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.discount_applications (card_id, status);
create unique index one_pending_discount_per_card on public.discount_applications (card_id) where status = 'PENDING';

create table public.corrections (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references public.journeys (id),
  card_id uuid not null references public.cards (id),
  user_id uuid not null references public.profiles (id),
  exit_seq int not null,
  old_fare_paisa bigint not null,
  new_fare_paisa bigint not null,
  refund_paisa bigint not null check (refund_paisa >= 0),
  status text not null check (status in ('REFUNDED', 'HELD', 'REJECTED')),
  created_at timestamptz not null default now()
);
create unique index one_correction_per_journey on public.corrections (journey_id) where status <> 'REJECTED';

create table public.suspicious_flags (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards (id),
  kind text not null check (kind in ('IMPOSSIBLE_TRAVEL', 'BLOCKED_CARD_SCAN', 'QR_REPLAY', 'EXCESSIVE_PENALTIES', 'EXCESSIVE_CORRECTIONS', 'LARGE_CORRECTION')),
  detail text not null,
  status text not null default 'OPEN' check (status in ('OPEN', 'DISMISSED', 'ACTIONED')),
  created_at timestamptz not null default now()
);
create index on public.suspicious_flags (status, created_at);

create table public.settlements (
  id uuid primary key default gen_random_uuid(),
  settle_date date not null unique,
  status text not null default 'DRAFT' check (status in ('DRAFT', 'APPROVED')),
  lines jsonb not null,
  total_net_paisa bigint not null,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by text
);

-- An approved settlement can never change again.
create or replace function public.qf_lock_settlement() returns trigger
language plpgsql as $$
begin
  if old.status = 'APPROVED' then raise exception 'This settlement is approved and locked'; end if;
  return coalesce(new, old);
end $$;
create trigger settlements_locked before update or delete on public.settlements for each row execute function public.qf_lock_settlement();

create table public.simulations (
  id uuid primary key default gen_random_uuid(),
  route_id text not null references public.routes (id) on delete cascade,
  direction text not null check (direction in ('UP', 'DOWN')),
  speed_kmh numeric not null check (speed_kmh between 5 and 80),
  started_at timestamptz not null default now()
);

-- Private bucket for ID card pictures (only on a real Supabase project)
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('discount-ids', 'discount-ids', false) on conflict (id) do nothing;
    execute $p$create policy "passenger uploads own ID picture" on storage.objects for insert to authenticated
      with check (bucket_id = 'discount-ids' and (storage.foldername(name))[1] = auth.uid()::text)$p$;
    execute $p$create policy "owner or admin reads ID picture" on storage.objects for select to authenticated
      using (bucket_id = 'discount-ids' and ((storage.foldername(name))[1] = auth.uid()::text or public.qf_has_role(array['ADMIN'])))$p$;
  end if;
end $$;

-- ================================================================== helpers
-- Approved discount that has not expired (F-09). Expiry is checked in Nepal time.
create or replace function public.qf_active_discount(p_card uuid) returns public.discount_applications
language sql stable security definer set search_path = public as $$
  select * from public.discount_applications
  where card_id = p_card and status = 'APPROVED' and expiry_date >= (now() at time zone 'Asia/Kathmandu')::date
  order by created_at desc limit 1;
$$;

create or replace function public.qf_card_json(c public.cards) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'cardNumber', c.card_number, 'kind', c.kind, 'status', c.status,
    'holderName', c.holder_name, 'ownerId', c.owner_id, 'balancePaisa', c.balance_paisa, 'createdAt', c.created_at,
    'discountType', d.type, 'discountExpiry', d.expiry_date)
  from (select 1) one left join lateral (select * from public.qf_active_discount(c.id)) d on d.id is not null;
$$;

create or replace function public.qf_profile_json(p public.profiles) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', p.id, 'fullName', p.full_name, 'phone', p.phone, 'role', p.role,
    'operatorId', p.operator_id, 'createdAt', p.created_at);
$$;

create or replace function public.qf_trip_json(j public.journeys) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', j.id, 'cardId', j.card_id, 'runId', j.run_id, 'vehicleId', j.vehicle_id, 'operatorId', j.operator_id,
    'routeId', j.route_id, 'direction', j.direction, 'boardSeq', j.board_seq, 'exitSeq', j.exit_seq,
    'fareConfigId', j.fare_config_id, 'farePaisa', j.fare_paisa, 'status', j.status,
    'baseFarePaisa', j.base_fare_paisa, 'discountPaisa', j.discount_paisa, 'freePaisa', j.free_paisa, 'discountType', j.discount_type,
    'boardedAt', j.boarded_at, 'exitedAt', j.exited_at,
    'routeName', (select r.code || ' ' || r.name from public.routes r where r.id = j.route_id),
    'boardStopName', (select s.name_en from public.route_stops rs join public.stops s on s.id = rs.stop_id
                      where rs.route_id = j.route_id and rs.direction = j.direction and rs.seq = j.board_seq),
    'exitStopName', (select s.name_en from public.route_stops rs join public.stops s on s.id = rs.stop_id
                     where rs.route_id = j.route_id and rs.direction = j.direction and rs.seq = j.exit_seq),
    'vehicleRegNo', (select v.reg_no from public.vehicles v where v.id = j.vehicle_id),
    'disputeStatus', (select d.status from public.disputes d where d.journey_id = j.id order by d.created_at desc limit 1));
$$;

create or replace function public.qf_discount_pct(c public.fare_configs, p_type text) returns int
language sql immutable as $$
  select case p_type when 'STUDENT' then c.student_discount_pct when 'SENIOR' then c.senior_discount_pct else 0 end;
$$;

-- Same rules as priceTrip() in web/src/core/fare.ts: distance fare -> discount -> free ride.
create or replace function public.qf_price_trip(c public.fare_configs, p_metres int, p_pct int, p_spent bigint, p_used boolean,
  out base_paisa bigint, out discount_paisa bigint, out free_paisa bigint, out fare_paisa bigint)
language plpgsql immutable as $$
declare v_after bigint;
begin
  base_paisa := public.qf_calc_fare(c, p_metres);
  discount_paisa := round(base_paisa * p_pct / 100.0);
  v_after := base_paisa - discount_paisa;
  free_paisa := 0;
  if c.free_ride_mode = 'SINGLE_FREE_RIDE' then
    if not p_used and p_spent >= c.free_ride_threshold_paisa then free_paisa := least(v_after, c.free_ride_max_paisa); end if;
  elsif c.free_ride_mode = 'DAILY_CAP' then
    if p_spent >= c.free_ride_threshold_paisa then free_paisa := v_after;
    elsif p_spent + v_after > c.free_ride_threshold_paisa then free_paisa := p_spent + v_after - c.free_ride_threshold_paisa;
    end if;
  end if;
  fare_paisa := v_after - free_paisa;
end $$;

-- Fares paid today, Nepal time (counts towards the free ride)
create or replace function public.qf_spent_today(p_card uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(-sum(amount_paisa), 0)::bigint from public.ledger_entries
  where card_id = p_card and type = 'FARE'
    and (created_at at time zone 'Asia/Kathmandu')::date = (now() at time zone 'Asia/Kathmandu')::date;
$$;

create or replace function public.qf_free_used_today(p_card uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.journeys where card_id = p_card and free_paisa > 0
    and (exited_at at time zone 'Asia/Kathmandu')::date = (now() at time zone 'Asia/Kathmandu')::date);
$$;

-- A-12: at most one open flag of each kind per card per day
create or replace function public.qf_flag(p_card uuid, p_kind text, p_detail text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.suspicious_flags where card_id = p_card and kind = p_kind and status = 'OPEN'
             and created_at > now() - interval '1 day') then return; end if;
  insert into public.suspicious_flags (card_id, kind, detail) values (p_card, p_kind, p_detail);
end $$;

create or replace function public.qf_auto_close(p_journey uuid, p_why text) returns bigint
language plpgsql security definer set search_path = public as $$
declare j public.journeys; v_pen bigint; v_n int;
begin
  select * into j from public.journeys where id = p_journey and status = 'OPEN' for update;
  if not found then return 0; end if;
  select penalty_fare_paisa into v_pen from public.fare_configs where id = j.fare_config_id;
  update public.journeys set status = 'AUTO_CLOSED', fare_paisa = v_pen, base_fare_paisa = v_pen, discount_paisa = 0, free_paisa = 0,
    exited_at = clock_timestamp() where id = j.id;
  perform public.qf_post(j.card_id, 'PENALTY', -v_pen, 'Penalty fare: ' || p_why, j.id, null, null);
  select count(*) into v_n from public.journeys where card_id = j.card_id and status = 'AUTO_CLOSED' and exited_at > now() - interval '30 days';
  if v_n >= 3 then perform public.qf_flag(j.card_id, 'EXCESSIVE_PENALTIES', v_n || ' forgotten tap-outs in 30 days'); end if;
  return v_pen;
end $$;

create or replace function public.qf_record_scan(p_scan text, p_card uuid, p_run uuid, p_method text, p_result jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_vehicle text;
begin
  insert into public.scans (scan_id, card_id, run_id, conductor_id, method, result) values (p_scan, p_card, p_run, auth.uid(), p_method, p_result);
  if p_card is not null then
    select vehicle_id into v_vehicle from public.trip_runs where id = p_run;
    if p_result ->> 'code' = 'BLOCKED' then
      perform public.qf_flag(p_card, 'BLOCKED_CARD_SCAN', 'Blocked card shown on ' || (select reg_no from public.vehicles where id = v_vehicle));
    elsif p_result ->> 'code' in ('USED_CODE', 'EXPIRED_CODE') then
      perform public.qf_flag(p_card, 'QR_REPLAY', case when p_result ->> 'code' = 'USED_CODE' then 'Reused' else 'Expired' end || ' QR code shown (possible screenshot)');
    elsif (p_result ->> 'ok')::boolean and not coalesce((p_result ->> 'alreadyScanned')::boolean, false) then
      if exists (select 1 from public.scans s join public.trip_runs r on r.id = s.run_id
                 where s.card_id = p_card and (s.result ->> 'ok')::boolean and s.run_id <> p_run and r.vehicle_id <> v_vehicle
                   and s.created_at > now() - interval '5 minutes') then
        perform public.qf_flag(p_card, 'IMPOSSIBLE_TRAVEL', 'Card used on two different buses within 5 minutes');
      end if;
    end if;
  end if;
  return p_result;
end $$;
-- Every scan rule in one transaction (C-06 to C-08, E-01 to E-04, P-11, P-12).
-- Mirrors LocalApi.processScan in web/src/api/local/localApi.ts. Round 2 adds discounts and the free ride.
create or replace function public.process_scan(p_scan_id text, p_run uuid, p_payload text, p_mode text, p_manual boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  me public.profiles := public.qf_require_role(array['CONDUCTOR']);
  v_prev jsonb; r public.trip_runs; c public.cards; v_method text; v_payload text := btrim(coalesce(p_payload, ''));
  v_parts text[]; v_issued bigint; v_nonce text; v_key text; v_digits text; v_now_ms bigint; v_inserted int;
  v_recent public.scans; v_open public.journeys; v_open_here boolean; v_action text; cfg public.fare_configs;
  v_pen bigint; v public.vehicles; j public.journeys; b public.route_stops; e public.route_stops; v_fare bigint;
  v_who jsonb; v_bal bigint; v_route public.routes; v_bname text; v_ename text; v_card_id uuid;
  v_disc public.discount_applications; v_price record; v_extras text;
begin
  perform pg_advisory_xact_lock(hashtext(p_scan_id));
  select result into v_prev from public.scans where scan_id = p_scan_id;
  if found then return v_prev; end if; -- E-04: retried request
  r := public.qf_own_run(p_run);
  v_now_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;

  -- 1. read the card
  if p_manual then
    v_method := 'MANUAL';
    v_digits := regexp_replace(v_payload, '\s', '', 'g');
    if v_digits !~ '^[0-9]{16}$' or public.qf_luhn(left(v_digits, 15)) <> right(v_digits, 1)::int then
      return public.qf_record_scan(p_scan_id, null, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'INVALID_CARD_NUMBER', 'message', 'Card number is not valid'));
    end if;
    select id into v_card_id from public.cards where card_number = v_digits;
    if v_card_id is null then
      return public.qf_record_scan(p_scan_id, null, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'CARD_NOT_FOUND', 'message', 'No card has this number'));
    end if;
  elsif left(v_payload, 4) = 'QF1.' then
    v_method := 'QR_DYNAMIC';
    v_parts := string_to_array(v_payload, '.');
    if array_length(v_parts, 1) <> 5 or v_parts[3] !~ '^[0-9]{1,15}$' then
      return public.qf_record_scan(p_scan_id, null, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'INVALID_CODE', 'message', 'This QR code is not a QuickFare code'));
    end if;
    select value into v_key from public.app_secrets where key = 'qr_hmac_key';
    if left(encode(extensions.hmac(v_parts[2] || '.' || v_parts[3] || '.' || v_parts[4], v_key, 'sha256'), 'hex'), 32) <> v_parts[5] then
      return public.qf_record_scan(p_scan_id, null, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'INVALID_CODE', 'message', 'This QR code is not valid'));
    end if;
    v_card_id := v_parts[2]::uuid;
    v_issued := v_parts[3]::bigint;
    v_nonce := v_parts[4];
  elsif left(v_payload, 4) = 'QFP.' then
    v_method := 'QR_PHYSICAL';
    select id into v_card_id from public.cards where qr_hash = public.qf_sha256(substr(v_payload, 5));
    if v_card_id is null then
      return public.qf_record_scan(p_scan_id, null, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'INVALID_CODE', 'message', 'This printed card is not recognised'));
    end if;
  else
    return public.qf_record_scan(p_scan_id, null, r.id, 'QR_PHYSICAL', jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'INVALID_CODE', 'message', 'This QR code is not a QuickFare code'));
  end if;

  select * into c from public.cards where id = v_card_id for update;
  if not found then
    return public.qf_record_scan(p_scan_id, null, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'CARD_NOT_FOUND', 'message', 'Card not found'));
  end if;

  -- 2. same card accepted on this bus within the last 10 seconds (C-08)
  select * into v_recent from public.scans
  where card_id = c.id and run_id = r.id and (result ->> 'ok')::boolean
    and created_at > clock_timestamp() - interval '10 seconds'
  order by created_at desc limit 1;
  if found then
    return public.qf_record_scan(p_scan_id, c.id, r.id, v_method,
      v_recent.result || jsonb_build_object('alreadyScanned', true, 'message', 'Already scanned - ' || (v_recent.result ->> 'message')));
  end if;

  -- 3. dynamic code must be fresh and unused (E-02)
  if v_method = 'QR_DYNAMIC' then
    if v_now_ms - v_issued > 45000 or v_now_ms - v_issued < -30000 then
      return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'EXPIRED_CODE',
        'message', 'QR code expired - ask the passenger to refresh it', 'cardNumber', c.card_number));
    end if;
    insert into public.qr_nonces (nonce) values (v_nonce) on conflict do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted = 0 then
      return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'USED_CODE',
        'message', 'This QR code was already used', 'cardNumber', c.card_number));
    end if;
  end if;

  -- close this card's journeys that stayed open too long (E-01, also done by cron)
  for j in select * from public.journeys where card_id = c.id and status = 'OPEN' and boarded_at < now() - interval '3 hours' loop
    perform public.qf_auto_close(j.id, 'no tap-out within 3 hours');
  end loop;
  select * into c from public.cards where id = c.id;

  -- 4. card must be active (P-08)
  v_disc := public.qf_active_discount(c.id);
  v_who := jsonb_build_object('cardNumber', c.card_number, 'holderName', c.holder_name, 'balancePaisa', c.balance_paisa, 'discountType', v_disc.type);
  if c.status = 'BLOCKED' then
    return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'BLOCKED', 'message', 'Card is blocked') || v_who);
  end if;
  if c.status = 'REPLACED' then
    return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'REPLACED', 'message', 'Card was replaced - not valid') || v_who);
  end if;

  -- 5. tap-in or tap-out (C-07)
  select * into v_open from public.journeys where card_id = c.id and status = 'OPEN' for update;
  v_open_here := found and v_open.run_id = r.id;
  v_action := case when v_open_here then 'ALIGHT' else 'BOARD' end;
  if p_mode = 'BOARD' then v_action := 'BOARD'; elsif p_mode = 'ALIGHT' then v_action := 'ALIGHT'; end if;
  if v_action = 'BOARD' and v_open_here then
    return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'ALREADY_ON_BOARD', 'message', 'Passenger is already on board') || v_who);
  end if;
  if v_action = 'ALIGHT' and not coalesce(v_open_here, false) then
    return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'NOT_ON_BOARD', 'message', 'This card did not tap in on this bus') || v_who);
  end if;

  if v_action = 'BOARD' then
    if v_open.id is not null then
      v_pen := public.qf_auto_close(v_open.id, 'boarded another bus without tapping out');
      select balance_paisa into v_bal from public.cards where id = c.id;
      v_who := v_who || jsonb_build_object('balancePaisa', v_bal);
    else
      v_bal := c.balance_paisa;
    end if;
    cfg := public.qf_fare_at(now());
    if v_bal < cfg.min_boarding_paisa then
      return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, jsonb_strip_nulls(jsonb_build_object('ok', false, 'action', 'NONE', 'code', 'LOW_BALANCE',
        'message', 'Low balance - at least ' || public.qf_rs(cfg.min_boarding_paisa) || ' needed',
        'requiredPaisa', cfg.min_boarding_paisa, 'autoClosedPreviousPaisa', v_pen) || v_who));
    end if;
    select * into v from public.vehicles where id = r.vehicle_id;
    insert into public.journeys (card_id, run_id, vehicle_id, operator_id, route_id, direction, board_seq, fare_config_id, discount_type)
    values (c.id, r.id, v.id, v.operator_id, r.route_id, r.direction, r.current_seq, cfg.id, v_disc.type) returning * into j;
    return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, jsonb_strip_nulls(jsonb_build_object('ok', true, 'action', 'BOARD', 'code', 'OK_BOARDED',
      'message', 'Boarded', 'journeyId', j.id, 'autoClosedPreviousPaisa', v_pen) || v_who));
  end if;

  -- ALIGHT: charge the distance fare
  select * into cfg from public.fare_configs where id = v_open.fare_config_id;
  select * into b from public.route_stops where route_id = v_open.route_id and direction = v_open.direction and seq = v_open.board_seq;
  select * into e from public.route_stops where route_id = v_open.route_id and direction = v_open.direction and seq = r.current_seq;
  -- F-09 then F-02: discount fixed at boarding, then the daily free ride
  select * into v_price from public.qf_price_trip(cfg, abs(e.cum_m - b.cum_m), public.qf_discount_pct(cfg, v_open.discount_type),
    public.qf_spent_today(c.id), public.qf_free_used_today(c.id));
  v_fare := v_price.fare_paisa;
  update public.journeys set exit_seq = r.current_seq, fare_paisa = v_fare, base_fare_paisa = v_price.base_paisa,
    discount_paisa = v_price.discount_paisa, free_paisa = v_price.free_paisa, status = 'COMPLETED', exited_at = clock_timestamp()
  where id = v_open.id;
  v_extras := concat_ws(', ',
    case when v_open.discount_type is not null and v_price.discount_paisa > 0 then lower(v_open.discount_type) || ' discount ' || public.qf_rs(v_price.discount_paisa) end,
    case when v_price.free_paisa > 0 then 'free ride ' || public.qf_rs(v_price.free_paisa) end);
  select * into v_route from public.routes where id = v_open.route_id;
  select name_en into v_bname from public.stops where id = b.stop_id;
  select name_en into v_ename from public.stops where id = e.stop_id;
  v_bal := public.qf_post(c.id, 'FARE', -v_fare, 'Fare ' || v_route.code || ': ' || v_bname || ' to ' || v_ename
    || case when v_extras <> '' then ' (' || v_extras || ')' else '' end, v_open.id, null, null);
  return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, v_who || jsonb_build_object('ok', true, 'action', 'ALIGHT',
    'code', case when v_bal < 0 then 'OK_FARE_OVERDRAFT' when v_price.free_paisa > 0 and v_fare = 0 then 'OK_FREE_RIDE' else 'OK_FARE' end,
    'message', case when v_bal < 0 then 'Fare deducted - balance below zero, recharge needed'
                    when v_price.free_paisa > 0 and v_fare = 0 then 'Free ride today' else 'Fare deducted' end,
    'balancePaisa', v_bal, 'farePaisa', v_fare, 'journeyId', v_open.id, 'discountType', v_open.discount_type,
    'savedPaisa', v_price.discount_paisa + v_price.free_paisa, 'freePaisa', v_price.free_paisa));
end $$;

-- ================================================================== passenger (round 2)
create or replace function public.my_cards() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role();
begin
  return coalesce((select jsonb_agg(public.qf_card_json(c) order by c.created_at)
    from public.cards c where c.owner_id = me.id and c.status <> 'REPLACED'), '[]');
end $$;

-- P-09: link a printed card with its card number and activation code
create or replace function public.link_card(p_card_number text, p_activation text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['PASSENGER']); v_num text := regexp_replace(coalesce(p_card_number, ''), '\D', '', 'g'); c public.cards;
begin
  if v_num !~ '^[0-9]{16}$' or public.qf_luhn(left(v_num, 15)) <> right(v_num, 1)::int then raise exception 'Please check the 16-digit card number'; end if;
  if btrim(coalesce(p_activation, '')) !~ '^[0-9]{6}$' then raise exception 'The activation code has 6 digits'; end if;
  select * into c from public.cards where card_number = v_num for update;
  -- one message for every failure, so card numbers cannot be probed
  if not found or c.kind <> 'PHYSICAL' or c.activation_hash is null or c.activation_hash <> public.qf_sha256(btrim(p_activation)) then
    raise exception 'Card number or activation code is wrong';
  end if;
  if c.status = 'REPLACED' then raise exception 'This card was replaced and cannot be linked'; end if;
  if c.owner_id = me.id then raise exception 'This card is already linked to your account'; end if;
  if c.owner_id is not null then raise exception 'This card is already linked to another account'; end if;
  if (select count(*) from public.cards where owner_id = me.id and status <> 'REPLACED') >= 6 then raise exception 'An account can manage at most 6 cards'; end if;
  update public.cards set owner_id = me.id where id = c.id returning * into c;
  perform public.qf_audit('CARD_LINK', 'card', c.id::text, '{"ownerId":null}', jsonb_build_object('ownerId', me.id), 'Linked by family manager');
  return public.qf_card_json(c);
end $$;

create or replace function public.unlink_card(p_card uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['PASSENGER']); c public.cards;
begin
  select * into c from public.cards where id = p_card for update;
  if not found or c.owner_id is distinct from me.id then raise exception 'This card is not linked to your account'; end if;
  if c.kind <> 'PHYSICAL' then raise exception 'Your own app card cannot be unlinked'; end if;
  if exists (select 1 from public.journeys where card_id = c.id and status = 'OPEN') then raise exception 'This card is on a bus right now. Try again after the trip.'; end if;
  update public.cards set owner_id = null where id = c.id;
  perform public.qf_audit('CARD_UNLINK', 'card', c.id::text, jsonb_build_object('ownerId', me.id), '{"ownerId":null}',
    'Unlinked, balance ' || public.qf_rs(c.balance_paisa) || ' stays on the card');
end $$;

-- P-10 and A-06 share this: new card, balance moved by a TRANSFER pair, discount follows the card
create or replace function public.qf_replace_card(p_card uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.cards; n public.cards; v_print jsonb;
begin
  select * into c from public.cards where id = p_card for update;
  if c.status = 'REPLACED' then raise exception 'Card was already replaced'; end if;
  if c.kind = 'PHYSICAL' then
    v_print := public.qf_new_physical_card(c.holder_name, c.owner_id);
    select * into n from public.cards where card_number = v_print ->> 'cardNumber';
  else
    n := public.qf_new_card('DIGITAL', c.holder_name, c.owner_id);
  end if;
  if c.balance_paisa <> 0 then
    perform public.qf_post(c.id, 'TRANSFER', -c.balance_paisa, 'Balance moved to replacement card ' || n.card_number, null, null, auth.uid());
    perform public.qf_post(n.id, 'TRANSFER', c.balance_paisa, 'Balance moved from replaced card ' || c.card_number, null, null, auth.uid());
  end if;
  insert into public.discount_applications (card_id, applicant_id, type, id_number, institution, expiry_date, photo_path, status, reviewed_by, reviewed_at)
  select n.id, applicant_id, type, id_number, institution, expiry_date, photo_path, 'APPROVED', reviewed_by, reviewed_at
  from public.discount_applications where card_id = c.id and status = 'APPROVED';
  update public.cards set status = 'REPLACED', replaced_by = n.id where id = c.id;
  perform public.qf_audit('CARD_REPLACE', 'card', c.id::text, jsonb_build_object('status', c.status, 'balancePaisa', c.balance_paisa),
    jsonb_build_object('status', 'REPLACED', 'newCard', n.card_number), p_reason);
  return v_print;
end $$;

create or replace function public.replace_my_card(p_card uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['PASSENGER']); c public.cards;
begin
  select * into c from public.cards where id = p_card for update;
  if not found or c.owner_id is distinct from me.id then raise exception 'This card is not linked to your account'; end if;
  if c.status = 'REPLACED' then raise exception 'Card was already replaced'; end if;
  if exists (select 1 from public.journeys where card_id = c.id and status = 'OPEN') then raise exception 'This card is on a bus right now. Try again after the trip.'; end if;
  return public.qf_replace_card(c.id, 'Replaced by card owner (lost or damaged)');
end $$;

create or replace function public.admin_card_action(p_card uuid, p_action text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); c public.cards; v_before jsonb;
begin
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'A reason is required'; end if;
  select * into c from public.cards where id = p_card for update;
  if not found then raise exception 'Card not found'; end if;
  v_before := jsonb_build_object('status', c.status, 'balancePaisa', c.balance_paisa);
  if p_action = 'BLOCK' then
    if c.status <> 'ACTIVE' then raise exception 'Card is not active'; end if;
    update public.cards set status = 'BLOCKED' where id = c.id;
  elsif p_action = 'UNBLOCK' then
    if c.status <> 'BLOCKED' then raise exception 'Card is not blocked'; end if;
    update public.cards set status = 'ACTIVE' where id = c.id;
  elsif p_action = 'REPLACE' then
    return public.qf_replace_card(c.id, btrim(p_reason));
  else
    raise exception 'Unknown action';
  end if;
  perform public.qf_audit('CARD_' || p_action, 'card', c.id::text, v_before,
    jsonb_build_object('status', (select status from public.cards where id = c.id)), btrim(p_reason));
  return null;
end $$;

-- F-07: the app uploads the ID picture to storage first, then calls this with its path
create or replace function public.apply_discount(p_card uuid, p_type text, p_id_number text, p_institution text, p_expiry date, p_photo_path text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['PASSENGER']); c public.cards; a public.discount_applications;
begin
  if p_type not in ('STUDENT', 'SENIOR') then raise exception 'Choose student or senior citizen'; end if;
  if length(btrim(coalesce(p_id_number, ''))) < 3 then raise exception 'Please enter the ID card number'; end if;
  if p_type = 'STUDENT' and length(btrim(coalesce(p_institution, ''))) < 2 then raise exception 'Please enter the school or college name'; end if;
  if p_expiry is null then raise exception 'Please enter the ID expiry date'; end if;
  if p_expiry <= (now() at time zone 'Asia/Kathmandu')::date then raise exception 'This ID card has already expired'; end if;
  if coalesce(p_photo_path, '') not like me.id::text || '/%' then raise exception 'Please add a photo of the ID card'; end if;
  select * into c from public.cards where id = p_card;
  if not found or c.owner_id is distinct from me.id then raise exception 'This card is not linked to your account'; end if;
  if c.status <> 'ACTIVE' then raise exception 'This card is not active'; end if;
  if exists (select 1 from public.discount_applications where card_id = c.id and status = 'PENDING') then
    raise exception 'This card already has an application waiting for review';
  end if;
  insert into public.discount_applications (card_id, applicant_id, type, id_number, institution, expiry_date, photo_path)
  values (c.id, me.id, p_type, btrim(p_id_number), case when p_type = 'STUDENT' then btrim(p_institution) else '' end, p_expiry, p_photo_path)
  returning * into a;
  return public.qf_discount_json(a);
end $$;

create or replace function public.qf_discount_json(a public.discount_applications) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', a.id, 'cardId', a.card_id, 'applicantId', a.applicant_id, 'type', a.type, 'idNumber', a.id_number,
    'institution', a.institution, 'expiryDate', a.expiry_date, 'photo', a.photo_path, 'status', a.status,
    'rejectReason', a.reject_reason, 'createdAt', a.created_at);
$$;

create or replace function public.my_discount_applications() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role();
begin
  return coalesce((select jsonb_agg(public.qf_discount_json(a) order by a.created_at desc)
    from public.discount_applications a join public.cards c on c.id = a.card_id where c.owner_id = me.id), '[]');
end $$;

-- F-01: how close the card is to today's free ride
create or replace function public.free_ride_status(p_card uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(); cfg public.fare_configs := public.qf_fare_at(now()); v_spent bigint; v_used boolean;
begin
  if not exists (select 1 from public.cards where id = p_card and owner_id = me.id) then raise exception 'This card is not linked to your account'; end if;
  v_spent := public.qf_spent_today(p_card);
  v_used := public.qf_free_used_today(p_card);
  return jsonb_build_object('mode', cfg.free_ride_mode, 'spentTodayPaisa', v_spent, 'thresholdPaisa', cfg.free_ride_threshold_paisa,
    'maxFreePaisa', cfg.free_ride_max_paisa, 'freeRideUsedToday', v_used,
    'nextRideFree', case cfg.free_ride_mode when 'DAILY_CAP' then v_spent >= cfg.free_ride_threshold_paisa
                      when 'SINGLE_FREE_RIDE' then not v_used and v_spent >= cfg.free_ride_threshold_paisa else false end);
end $$;

create or replace function public.qf_correction_json(c public.corrections) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', c.id, 'journeyId', c.journey_id, 'cardId', c.card_id, 'userId', c.user_id, 'exitSeq', c.exit_seq,
    'oldFarePaisa', c.old_fare_paisa, 'newFarePaisa', c.new_fare_paisa, 'refundPaisa', c.refund_paisa, 'status', c.status, 'createdAt', c.created_at);
$$;

create or replace function public.qf_apply_correction(p_id uuid, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.corrections; j public.journeys; v_stop text;
begin
  select * into c from public.corrections where id = p_id for update;
  select * into j from public.journeys where id = c.journey_id for update;
  select s.name_en into v_stop from public.route_stops rs join public.stops s on s.id = rs.stop_id
  where rs.route_id = j.route_id and rs.direction = j.direction and rs.seq = c.exit_seq;
  if c.refund_paisa > 0 then
    perform public.qf_post(c.card_id, 'REFUND', c.refund_paisa, 'Trip corrected: got off at ' || coalesce(v_stop, '?'), j.id, null, p_by);
  end if;
  update public.journeys set exit_seq = c.exit_seq, fare_paisa = c.new_fare_paisa, status = 'CORRECTED' where id = j.id;
  update public.corrections set status = 'REFUNDED' where id = c.id;
end $$;

-- F-10 and F-11: the passenger says where they got off after a forgotten tap-out
create or replace function public.correct_trip(p_journey uuid, p_exit_seq int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['PASSENGER']); j public.journeys; cfg public.fare_configs;
  v_used int; b public.route_stops; e public.route_stops; v_new bigint; v_old bigint; v_refund bigint; v_held boolean; c public.corrections;
begin
  select * into j from public.journeys where id = p_journey for update;
  if not found then raise exception 'Trip not found'; end if;
  if not exists (select 1 from public.cards where id = j.card_id and owner_id = me.id) then raise exception 'This card is not linked to your account'; end if;
  if j.status <> 'AUTO_CLOSED' then raise exception 'Only trips charged the full penalty fare can be corrected'; end if;
  if exists (select 1 from public.corrections where journey_id = j.id and status <> 'REJECTED') then raise exception 'This trip was already corrected'; end if;
  select * into cfg from public.fare_configs where id = j.fare_config_id;
  if now() - j.boarded_at > make_interval(days => cfg.correction_window_days) then
    raise exception 'Trips can be corrected only within % days', cfg.correction_window_days;
  end if;
  perform pg_advisory_xact_lock(hashtext('correction' || j.card_id));
  select count(*) into v_used from public.corrections where card_id = j.card_id and status <> 'REJECTED'
    and date_trunc('month', created_at at time zone 'Asia/Kathmandu') = date_trunc('month', now() at time zone 'Asia/Kathmandu');
  if v_used >= cfg.correction_max_per_month then
    raise exception 'A card can correct at most % trips a month. Please use "Report a problem" instead.', cfg.correction_max_per_month;
  end if;
  select * into b from public.route_stops where route_id = j.route_id and direction = j.direction and seq = j.board_seq;
  select * into e from public.route_stops where route_id = j.route_id and direction = j.direction and seq = p_exit_seq;
  if e.seq is null or p_exit_seq <= j.board_seq then raise exception 'Choose a stop after the one where you got on'; end if;
  cfg.free_ride_mode := 'OFF';
  select fare_paisa into v_new from public.qf_price_trip(cfg, e.cum_m - b.cum_m, public.qf_discount_pct(cfg, j.discount_type), 0, true);
  v_old := coalesce(j.fare_paisa, cfg.penalty_fare_paisa);
  v_refund := greatest(0, v_old - v_new);
  v_held := v_refund > cfg.correction_review_above_paisa;
  insert into public.corrections (journey_id, card_id, user_id, exit_seq, old_fare_paisa, new_fare_paisa, refund_paisa, status)
  values (j.id, j.card_id, me.id, p_exit_seq, v_old, v_new, v_refund, case when v_held then 'HELD' else 'REFUNDED' end) returning * into c;
  if v_held then
    perform public.qf_flag(j.card_id, 'LARGE_CORRECTION', 'Correction asks for ' || public.qf_rs(v_refund) || ' back - held for review');
  else
    perform public.qf_apply_correction(c.id, me.id);
    select * into c from public.corrections where id = c.id;
  end if;
  if v_used + 1 >= cfg.correction_max_per_month then
    perform public.qf_flag(j.card_id, 'EXCESSIVE_CORRECTIONS', (v_used + 1) || ' self-corrections this month');
  end if;
  return public.qf_correction_json(c);
end $$;

-- ================================================================== admin (round 2)
-- photoUrl is filled in by the app with a short-lived signed storage URL
create or replace function public.list_discount_applications(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  return coalesce((select jsonb_agg(public.qf_discount_json(a) || jsonb_build_object('holderName', c.holder_name, 'cardNumber', c.card_number,
      'applicantName', p.full_name, 'photoUrl', '') order by a.created_at desc)
    from public.discount_applications a join public.cards c on c.id = a.card_id join public.profiles p on p.id = a.applicant_id
    where p_status is null or a.status = p_status), '[]');
end $$;

create or replace function public.review_discount(p_id uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); a public.discount_applications;
begin
  if not p_approve and length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Please give a reason for rejecting'; end if;
  select * into a from public.discount_applications where id = p_id for update;
  if not found or a.status <> 'PENDING' then raise exception 'This application is not waiting for review'; end if;
  update public.discount_applications set status = case when p_approve then 'APPROVED' else 'REJECTED' end,
    reject_reason = case when p_approve then null else btrim(p_reason) end, reviewed_by = me.id, reviewed_at = now()
  where id = a.id returning * into a;
  perform public.qf_audit(case when p_approve then 'DISCOUNT_APPROVE' else 'DISCOUNT_REJECT' end, 'card', a.card_id::text,
    '{"status":"PENDING"}', jsonb_build_object('status', a.status, 'type', a.type, 'expiry', a.expiry_date), nullif(btrim(coalesce(p_reason, '')), ''));
end $$;

create or replace function public.list_corrections(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  return coalesce((select jsonb_agg(public.qf_correction_json(c) || jsonb_build_object('trip', public.qf_trip_json(j), 'userName', p.full_name)
      order by c.created_at desc)
    from public.corrections c join public.journeys j on j.id = c.journey_id join public.profiles p on p.id = c.user_id
    where p_status is null or c.status = p_status), '[]');
end $$;

create or replace function public.review_correction(p_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); c public.corrections;
begin
  select * into c from public.corrections where id = p_id for update;
  if not found or c.status <> 'HELD' then raise exception 'This correction is not waiting for review'; end if;
  if p_approve then perform public.qf_apply_correction(c.id, me.id);
  else update public.corrections set status = 'REJECTED' where id = c.id; end if;
  perform public.qf_audit(case when p_approve then 'CORRECTION_APPROVE' else 'CORRECTION_REJECT' end, 'journey', c.journey_id::text,
    '{"status":"HELD"}', jsonb_build_object('status', case when p_approve then 'REFUNDED' else 'REJECTED' end, 'refundPaisa', c.refund_paisa), null);
end $$;

create or replace function public.list_flags(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'cardId', f.card_id, 'kind', f.kind, 'detail', f.detail, 'status', f.status,
      'createdAt', f.created_at, 'cardNumber', c.card_number, 'holderName', c.holder_name) order by f.created_at desc)
    from public.suspicious_flags f join public.cards c on c.id = f.card_id
    where p_status is null or f.status = p_status), '[]');
end $$;

create or replace function public.resolve_flag(p_id uuid, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); f public.suspicious_flags; v_status text;
begin
  select * into f from public.suspicious_flags where id = p_id for update;
  if not found or f.status <> 'OPEN' then raise exception 'This alert is not open'; end if;
  if p_action = 'BLOCK_CARD' then
    if exists (select 1 from public.cards where id = f.card_id and status = 'ACTIVE') then
      update public.cards set status = 'BLOCKED' where id = f.card_id;
      perform public.qf_audit('CARD_BLOCK', 'card', f.card_id::text, '{"status":"ACTIVE"}', '{"status":"BLOCKED"}', 'Suspicious activity: ' || f.kind);
    end if;
    v_status := 'ACTIONED';
  elsif p_action = 'DISMISS' then
    v_status := 'DISMISSED';
  else
    raise exception 'Unknown action';
  end if;
  update public.suspicious_flags set status = v_status where id = f.id;
  perform public.qf_audit('FLAG_' || v_status, 'flag', f.id::text, '{"status":"OPEN"}', jsonb_build_object('status', v_status), f.detail);
end $$;

-- A-08: manual credit or debit with a written reason; old ledger rows are never edited
create or replace function public.adjust_balance(p_card uuid, p_amount bigint, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); c public.cards; cfg public.fare_configs := public.qf_fare_at(now());
begin
  if p_amount is null or p_amount = 0 then raise exception 'Enter an amount other than zero'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Please write a reason (at least 5 characters)'; end if;
  select * into c from public.cards where id = p_card for update;
  if not found then raise exception 'Card not found'; end if;
  if c.status = 'REPLACED' then raise exception 'This card was replaced. Adjust the new card instead.'; end if;
  if c.balance_paisa + p_amount > cfg.max_balance_paisa then raise exception 'A card can hold at most %', public.qf_rs(cfg.max_balance_paisa); end if;
  if c.balance_paisa + p_amount < -cfg.overdraft_limit_paisa then raise exception 'This would take the card below its overdraft limit'; end if;
  perform public.qf_post(c.id, 'ADJUSTMENT', p_amount, 'Manual adjustment: ' || btrim(p_reason), null, null, me.id);
  perform public.qf_audit('BALANCE_ADJUST', 'card', c.id::text, jsonb_build_object('balancePaisa', c.balance_paisa),
    jsonb_build_object('balancePaisa', c.balance_paisa + p_amount), btrim(p_reason));
end $$;

-- ================================================================== F-05 settlement
create or replace function public.qf_settlement_lines(p_date date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('operatorId', o.id, 'operatorName', o.name, 'trips', t.trips,
      'grossPaisa', t.gross, 'discountPaisa', t.disc, 'freeRidePaisa', t.free, 'faresPaisa', t.fares,
      'penaltiesPaisa', t.pens, 'refundsPaisa', t.refunds, 'netPaisa', t.fares + t.pens - t.refunds) order by o.name), '[]')
  from public.operators o
  cross join lateral (
    select count(*) as trips,
      coalesce(sum(coalesce(j.base_fare_paisa, j.fare_paisa)), 0) as gross,
      coalesce(sum(j.discount_paisa), 0) as disc, coalesce(sum(j.free_paisa), 0) as free,
      coalesce(sum(j.fare_paisa) filter (where j.status <> 'AUTO_CLOSED'), 0) as fares,
      coalesce(sum(j.fare_paisa) filter (where j.status = 'AUTO_CLOSED'), 0) as pens,
      coalesce((select sum(d.refund_paisa) from public.disputes d where d.journey_id = any (array_agg(j.id))), 0) as refunds
    from public.journeys j
    where j.operator_id = o.id and j.status <> 'OPEN' and (j.exited_at at time zone 'Asia/Kathmandu')::date = p_date) t;
$$;

create or replace function public.qf_settlement_json(s public.settlements) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', s.id, 'date', s.settle_date, 'status', s.status, 'lines', s.lines, 'totalNetPaisa', s.total_net_paisa,
    'createdAt', s.created_at, 'approvedAt', s.approved_at, 'approvedBy', s.approved_by);
$$;

create or replace function public.qf_upsert_settlement(p_date date) returns public.settlements
language plpgsql security definer set search_path = public as $$
declare s public.settlements; v_lines jsonb := public.qf_settlement_lines(p_date);
  v_total bigint := (select coalesce(sum((l ->> 'netPaisa')::bigint), 0) from jsonb_array_elements(public.qf_settlement_lines(p_date)) l);
begin
  select * into s from public.settlements where settle_date = p_date for update;
  if found and s.status = 'APPROVED' then return s; end if;
  insert into public.settlements (settle_date, lines, total_net_paisa) values (p_date, v_lines, v_total)
  on conflict (settle_date) do update set lines = excluded.lines, total_net_paisa = excluded.total_net_paisa
  returning * into s;
  return s;
end $$;

-- Nightly job (pg_cron, just after midnight Nepal time): draft for the day that just ended
create or replace function public.qf_nightly_settlement() returns void
language plpgsql security definer set search_path = public as $$
declare v_day date := (now() at time zone 'Asia/Kathmandu')::date - 1;
begin
  if not exists (select 1 from public.settlements where settle_date = v_day) then perform public.qf_upsert_settlement(v_day); end if;
end $$;

create or replace function public.list_settlements() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  perform public.qf_nightly_settlement(); -- in case the scheduled job has not run yet
  return coalesce((select jsonb_agg(public.qf_settlement_json(s) order by s.settle_date desc) from public.settlements s), '[]');
end $$;

create or replace function public.generate_settlement(p_date date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); s public.settlements;
begin
  if p_date is null then raise exception 'Choose a date'; end if;
  if p_date >= (now() at time zone 'Asia/Kathmandu')::date then raise exception 'Settlement can be made only for a day that has finished'; end if;
  if exists (select 1 from public.settlements where settle_date = p_date and status = 'APPROVED') then raise exception 'This day is approved and locked'; end if;
  s := public.qf_upsert_settlement(p_date);
  perform public.qf_audit('SETTLEMENT_GENERATE', 'settlement', s.id::text, null, jsonb_build_object('date', p_date, 'totalNetPaisa', s.total_net_paisa), null);
  return public.qf_settlement_json(s);
end $$;

create or replace function public.approve_settlement(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); s public.settlements;
begin
  select * into s from public.settlements where id = p_id for update;
  if not found then raise exception 'Settlement not found'; end if;
  if s.status = 'APPROVED' then raise exception 'Already approved'; end if;
  s := public.qf_upsert_settlement(s.settle_date); -- final numbers at the moment of approval
  update public.settlements set status = 'APPROVED', approved_at = now(), approved_by = me.full_name where id = s.id;
  perform public.qf_audit('SETTLEMENT_APPROVE', 'settlement', s.id::text, '{"status":"DRAFT"}',
    jsonb_build_object('status', 'APPROVED', 'totalNetPaisa', s.total_net_paisa), null);
end $$;

-- ================================================================== A-14 route simulation
create or replace function public.qf_sim_buses(p_route text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'vehicleId', 'sim-' || x.id, 'regNo', 'SIMULATED ' || x.n, 'operatorName', 'Simulation', 'routeId', x.route_id, 'direction', x.direction,
      'lat', sa.lat + (sb.lat - sa.lat) * x.f, 'lng', sa.lng + (sb.lng - sa.lng) * x.f, 'source', 'SIM', 'updatedAt', now(),
      'currentSeq', x.a_seq, 'onBoard', 0, 'capacity', 0, 'speedKmh', x.speed_kmh, 'progressM', round(x.at_m), 'totalM', x.total)), '[]')
  from (
    select s.*, t.total, t.at_m, a.seq as a_seq, a.stop_id as a_stop, b.stop_id as b_stop,
      (t.at_m - a.cum_m) / nullif(b.cum_m - a.cum_m, 0) as f
    from (select s.*, row_number() over (order by s.started_at) as n from public.simulations s) s
    cross join lateral (
      select max(cum_m) as total, max(seq) as last_seq,
        mod((extract(epoch from now() - s.started_at) / 3600.0 * s.speed_kmh * 1000)::numeric, nullif(max(cum_m), 0)) as at_m
      from public.route_stops where route_id = s.route_id and direction = s.direction) t
    cross join lateral (
      select * from public.route_stops where route_id = s.route_id and direction = s.direction and cum_m <= t.at_m and seq < t.last_seq
      order by seq desc limit 1) a
    join public.route_stops b on b.route_id = s.route_id and b.direction = s.direction and b.seq = a.seq + 1
    where p_route is null or s.route_id = p_route
  ) x
  join public.stops sa on sa.id = x.a_stop
  join public.stops sb on sb.id = x.b_stop;
$$;

create or replace function public.live_buses(p_route text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select (select coalesce(jsonb_agg(b), '[]') from (
    select jsonb_build_object(
      'vehicleId', v.id, 'regNo', v.reg_no, 'operatorName', o.name, 'routeId', r.route_id, 'direction', r.direction,
      'lat', case when fresh then vp.lat else s.lat end,
      'lng', case when fresh then vp.lng else s.lng end,
      'source', case when fresh then 'GPS' else 'STOP' end,
      'updatedAt', case when fresh then vp.updated_at else coalesce(
         (select max(e.at) from public.stop_events e where e.run_id = r.id), r.started_at) end,
      'currentSeq', r.current_seq, 'capacity', v.capacity,
      'onBoard', (select count(*) from public.journeys j where j.run_id = r.id and j.status = 'OPEN')) as b
    from public.trip_runs r
    join public.vehicles v on v.id = r.vehicle_id
    join public.operators o on o.id = v.operator_id
    join public.route_stops rs on rs.route_id = r.route_id and rs.direction = r.direction and rs.seq = r.current_seq
    join public.stops s on s.id = rs.stop_id
    left join public.vehicle_positions vp on vp.run_id = r.id
    cross join lateral (select vp.updated_at is not null and vp.updated_at > now() - interval '60 seconds' as fresh) f
    where r.status = 'ACTIVE' and (p_route is null or r.route_id = p_route)
  ) x) || public.qf_sim_buses(p_route);
$$;

create or replace function public.list_simulations() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'routeId', route_id, 'direction', direction, 'speedKmh', speed_kmh,
    'startedAt', started_at) order by started_at) from public.simulations), '[]');
end $$;

create or replace function public.start_simulation(p_route text, p_direction text, p_speed numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); s public.simulations;
begin
  if p_speed is null or p_speed < 5 or p_speed > 80 then raise exception 'Speed must be between 5 and 80 km/h'; end if;
  if not exists (select 1 from public.routes where id = p_route) then raise exception 'Route not found'; end if;
  if (select count(*) from public.simulations) >= 10 then raise exception 'At most 10 simulated buses can run at once'; end if;
  insert into public.simulations (route_id, direction, speed_kmh) values (p_route, p_direction, p_speed) returning * into s;
  perform public.qf_audit('SIMULATION_START', 'route', p_route, null, jsonb_build_object('direction', p_direction, 'speedKmh', p_speed), null);
  return jsonb_build_object('id', s.id, 'routeId', s.route_id, 'direction', s.direction, 'speedKmh', s.speed_kmh, 'startedAt', s.started_at);
end $$;

create or replace function public.stop_simulation(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); v_route text;
begin
  delete from public.simulations where id = p_id returning route_id into v_route;
  if v_route is not null then perform public.qf_audit('SIMULATION_STOP', 'route', v_route, null, null, null); end if;
end $$;

-- ================================================================== F-06 operator manager portal
create or replace function public.operator_overview() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['OPERATOR_MANAGER']); op public.operators;
  today date := (now() at time zone 'Asia/Kathmandu')::date;
begin
  select * into op from public.operators where id = me.operator_id;
  if not found then raise exception 'Your account is not linked to a bus company'; end if;
  perform public.qf_nightly_settlement();
  return jsonb_build_object(
    'operator', jsonb_build_object('id', op.id, 'name', op.name),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'regNo', v.reg_no, 'operatorId', v.operator_id, 'routeId', v.route_id,
        'capacity', v.capacity, 'active', v.active,
        'running', exists (select 1 from public.trip_runs r where r.vehicle_id = v.id and r.status = 'ACTIVE')) order by v.reg_no)
      from public.vehicles v where v.operator_id = op.id), '[]'),
    'todayTrips', (select count(*) from public.journeys where operator_id = op.id and status <> 'OPEN' and (exited_at at time zone 'Asia/Kathmandu')::date = today),
    'todayFaresPaisa', (select coalesce(sum(fare_paisa), 0) from public.journeys where operator_id = op.id and status not in ('OPEN', 'AUTO_CLOSED')
      and (exited_at at time zone 'Asia/Kathmandu')::date = today),
    'todayPenaltiesPaisa', (select coalesce(sum(fare_paisa), 0) from public.journeys where operator_id = op.id and status = 'AUTO_CLOSED'
      and (exited_at at time zone 'Asia/Kathmandu')::date = today),
    'recentTrips', coalesce((select jsonb_agg(public.qf_trip_json(j) order by j.boarded_at desc)
      from (select * from public.journeys where operator_id = op.id order by boarded_at desc limit 30) j), '[]'),
    'settlements', coalesce((select jsonb_agg(public.qf_settlement_json(s) || jsonb_build_object(
        'lines', coalesce((select jsonb_agg(l) from jsonb_array_elements(s.lines) l where l ->> 'operatorId' = op.id), '[]'),
        'totalNetPaisa', coalesce((select sum((l ->> 'netPaisa')::bigint) from jsonb_array_elements(s.lines) l where l ->> 'operatorId' = op.id), 0))
      order by s.settle_date desc) from public.settlements s), '[]'));
end $$;

-- ================================================================== roles and dashboard
drop function if exists public.set_role(text, text);
create or replace function public.set_role(p_phone text, p_role text, p_operator text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); u public.profiles; v_before text;
begin
  if p_role not in ('PASSENGER', 'CONDUCTOR', 'CASHIER', 'ADMIN', 'OPERATOR_MANAGER') then raise exception 'Unknown role'; end if;
  if p_role = 'OPERATOR_MANAGER' and not exists (select 1 from public.operators where id = p_operator) then
    raise exception 'Choose the bus company this manager belongs to';
  end if;
  select * into u from public.profiles where phone = public.qf_normalise_phone(p_phone) for update;
  if not found then raise exception 'No account uses this phone number. Ask the person to register first.'; end if;
  if u.id = me.id and p_role <> 'ADMIN' then raise exception 'You cannot remove your own admin role'; end if;
  v_before := u.role;
  update public.profiles set role = p_role, operator_id = case when p_role = 'OPERATOR_MANAGER' then p_operator end
  where id = u.id returning * into u;
  if p_role <> 'CONDUCTOR' then delete from public.vehicle_conductors where conductor_id = u.id; end if;
  perform public.qf_audit('ROLE_CHANGE', 'user', u.id::text, jsonb_build_object('role', v_before),
    jsonb_build_object('role', p_role, 'operatorId', u.operator_id), null);
  return public.qf_profile_json(u);
end $$;

create or replace function public.dashboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); today date := (now() at time zone 'Asia/Kathmandu')::date;
begin
  return jsonb_build_object(
    'todayFaresPaisa', (select coalesce(sum(fare_paisa), 0) from public.journeys where status <> 'OPEN' and (exited_at at time zone 'Asia/Kathmandu')::date = today),
    'todayRechargesPaisa', (select coalesce(sum(amount_paisa), 0) from public.payments where status = 'SUCCESS' and (created_at at time zone 'Asia/Kathmandu')::date = today),
    'activeRuns', (select count(*) from public.trip_runs where status = 'ACTIVE'),
    'openJourneys', (select count(*) from public.journeys where status = 'OPEN'),
    'blockedCards', (select count(*) from public.cards where status = 'BLOCKED'),
    'pendingApplications', (select count(*) from public.card_applications where status = 'PENDING'),
    'openDisputes', (select count(*) from public.disputes where status = 'OPEN'),
    'pendingDiscounts', (select count(*) from public.discount_applications where status = 'PENDING'),
    'heldCorrections', (select count(*) from public.corrections where status = 'HELD'),
    'openFlags', (select count(*) from public.suspicious_flags where status = 'OPEN'));
end $$;

-- ================================================================== security for round 2
alter table public.discount_applications enable row level security;
alter table public.corrections enable row level security;
alter table public.suspicious_flags enable row level security;
alter table public.settlements enable row level security;
alter table public.simulations enable row level security;
-- No direct policies: everything goes through the functions above.
revoke all on public.discount_applications, public.corrections, public.suspicious_flags, public.settlements, public.simulations from anon, authenticated;

-- New functions are executable by PUBLIC by default: close them again, then open the API.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.request_otp(text, text) to anon, authenticated;
grant execute on function public.verify_otp(text, text, text) to anon, authenticated;
grant execute on function public.reset_password(text, text, text) to anon, authenticated;
grant execute on function public.live_buses(text) to anon, authenticated;
grant execute on function public.qf_has_role(text[]) to anon, authenticated;
grant execute on function public.qf_settle_payment(uuid, text, text, jsonb) to service_role;

grant execute on function
  public.issue_qr_token(uuid), public.my_trips(uuid, int, int), public.block_card(uuid), public.unblock_card(uuid, text),
  public.apply_for_card(text, text, text), public.report_dispute(uuid, text), public.start_recharge(uuid, bigint, text),
  public.get_receipt(uuid),
  public.my_vehicles(), public.my_active_run(), public.start_run(text, text), public.step_stop(uuid, int), public.end_run(uuid),
  public.post_position(uuid, double precision, double precision), public.process_scan(text, uuid, text, text, boolean),
  public.find_cards(text), public.cash_topup(uuid, bigint), public.admin_card_action(uuid, text, text),
  public.save_route(jsonb), public.save_vehicle(jsonb), public.list_vehicles(), public.list_staff(), public.set_role(text, text, text),
  public.list_applications(text), public.review_application(uuid, boolean, text), public.generate_card_batch(int),
  public.list_disputes(text), public.resolve_dispute(uuid, bigint, text), public.reports(date, date, text, text), public.dashboard(),
  -- round 2
  public.my_cards(), public.link_card(text, text), public.unlink_card(uuid), public.replace_my_card(uuid),
  public.apply_discount(uuid, text, text, text, date, text), public.my_discount_applications(), public.free_ride_status(uuid),
  public.correct_trip(uuid, int), public.list_discount_applications(text), public.review_discount(uuid, boolean, text),
  public.list_corrections(text), public.review_correction(uuid, boolean), public.list_flags(text), public.resolve_flag(uuid, text),
  public.adjust_balance(uuid, bigint, text), public.list_settlements(), public.generate_settlement(date), public.approve_settlement(uuid),
  public.list_simulations(), public.start_simulation(text, text, numeric), public.stop_simulation(uuid), public.operator_overview()
to authenticated;

-- Nightly settlement draft at 00:15 Nepal time (18:30 UTC)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('quickfare-settlement', '30 18 * * *', 'select public.qf_nightly_settlement()');
  else
    raise notice 'pg_cron not available - run later: select cron.schedule(''quickfare-settlement'', ''30 18 * * *'', ''select public.qf_nightly_settlement()'');';
  end if;
end $$;

-- Live updates for the map (simulated buses) and admin queues
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.simulations, public.suspicious_flags;
  end if;
end $$;
