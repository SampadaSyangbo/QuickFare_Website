-- QuickFare server logic. Every balance change happens inside these
-- SECURITY DEFINER functions, in one transaction, through qf_post().
-- Function results use camelCase JSON so the web app can use them directly.

-- ================================================================== helpers
create or replace function public.qf_me() returns public.profiles
language sql stable security definer set search_path = public as $$
  select * from public.profiles where id = auth.uid();
$$;

create or replace function public.qf_require_role(p_roles text[] default null) returns public.profiles
language plpgsql stable security definer set search_path = public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if not found then raise exception 'Please log in first'; end if;
  if p_roles is not null and not (v.role = any (p_roles)) then
    raise exception 'You do not have permission to do this';
  end if;
  return v;
end $$;

create or replace function public.qf_rs(p bigint) returns text
language sql immutable as $$
  select case when p < 0 then '-' else '' end || 'Rs. '
    || to_char(abs(p) / 100, 'FM999,999,990') || '.' || lpad((abs(p) % 100)::text, 2, '0');
$$;

create or replace function public.qf_normalise_phone(p text) returns text
language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '[\s\-()+]', '', 'g');
begin
  if length(d) = 13 and left(d, 3) = '977' then d := substr(d, 4); end if;
  if d !~ '^9[678][0-9]{8}$' then
    raise exception 'Enter a valid 10-digit Nepali mobile number (e.g. 98XXXXXXXX)';
  end if;
  return d;
end $$;

create or replace function public.qf_sha256(p text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(p, 'sha256'), 'hex');
$$;

create or replace function public.qf_audit(p_action text, p_entity text, p_entity_id text, p_before jsonb, p_after jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  insert into public.audit_log (actor_id, actor_name, action, entity, entity_id, before, after, reason)
  values (v.id, coalesce(v.full_name || ' (' || v.role || ')', 'System'), p_action, p_entity, p_entity_id, p_before, p_after, p_reason);
end $$;

-- The only place balances change: one ledger row per change, with the running balance.
create or replace function public.qf_post(p_card uuid, p_type text, p_amount bigint, p_note text,
  p_journey uuid default null, p_payment uuid default null, p_by uuid default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_bal bigint;
begin
  update public.cards set balance_paisa = balance_paisa + p_amount where id = p_card returning balance_paisa into v_bal;
  if not found then raise exception 'Card not found'; end if;
  insert into public.ledger_entries (card_id, type, amount_paisa, balance_after_paisa, note, journey_id, payment_id, created_by)
  values (p_card, p_type, p_amount, v_bal, p_note, p_journey, p_payment, p_by);
  return v_bal;
end $$;

create or replace function public.qf_fare_at(p_at timestamptz) returns public.fare_configs
language plpgsql stable security definer set search_path = public as $$
declare v public.fare_configs;
begin
  select * into v from public.fare_configs where effective_from <= p_at order by effective_from desc limit 1;
  if not found then raise exception 'No fare rules are in force yet'; end if;
  return v;
end $$;

-- Same formula as web/src/core/fare.ts calcFare()
create or replace function public.qf_calc_fare(c public.fare_configs, p_metres int) returns bigint
language plpgsql immutable as $$
declare raw bigint; v bigint;
begin
  raw := c.base_fare_paisa + round(c.per_km_paisa * p_metres / 1000.0);
  v := least(greatest(raw, c.min_fare_paisa), c.max_fare_paisa);
  return case c.rounding
    when 'NEAREST_1' then round(v / 100.0) * 100
    when 'NEAREST_5' then round(v / 500.0) * 500
    when 'UP_1' then ceil(v / 100.0) * 100
    else v end;
end $$;

create or replace function public.qf_luhn(p_partial text) returns int
language plpgsql immutable as $$
declare s int := 0; d int; n int := length(p_partial);
begin
  for i in 0 .. n - 1 loop
    d := substr(p_partial, n - i, 1)::int;
    if i % 2 = 0 then d := d * 2; if d > 9 then d := d - 9; end if; end if;
    s := s + d;
  end loop;
  return (10 - s % 10) % 10;
end $$;

create or replace function public.qf_new_card(p_kind text, p_holder text, p_owner uuid) returns public.cards
language plpgsql security definer set search_path = public as $$
declare v_num text; v public.cards;
begin
  loop
    v_num := '9779' || (select string_agg(floor(random() * 10)::int::text, '') from generate_series(1, 11));
    v_num := v_num || public.qf_luhn(v_num);
    exit when not exists (select 1 from public.cards where card_number = v_num);
  end loop;
  insert into public.cards (card_number, kind, holder_name, owner_id) values (v_num, p_kind, p_holder, p_owner) returning * into v;
  return v;
end $$;

-- Printed card with a 128-bit QR code and 6-digit activation code. Only hashes are stored.
create or replace function public.qf_new_physical_card(p_holder text, p_owner uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v public.cards; v_code text; v_act text;
begin
  v := public.qf_new_card('PHYSICAL', p_holder, p_owner);
  v_code := encode(extensions.gen_random_bytes(16), 'hex');
  v_act := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  update public.cards set qr_hash = public.qf_sha256(v_code), activation_hash = public.qf_sha256(v_act) where id = v.id;
  return jsonb_build_object('cardNumber', v.card_number, 'holderName', p_holder, 'qrPayload', 'QFP.' || v_code, 'activationCode', v_act);
end $$;

create or replace function public.qf_card_json(c public.cards) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', c.id, 'cardNumber', c.card_number, 'kind', c.kind, 'status', c.status,
    'holderName', c.holder_name, 'ownerId', c.owner_id, 'balancePaisa', c.balance_paisa, 'createdAt', c.created_at);
$$;

create or replace function public.qf_profile_json(p public.profiles) returns jsonb
language sql stable as $$
  select jsonb_build_object('id', p.id, 'fullName', p.full_name, 'phone', p.phone, 'role', p.role, 'createdAt', p.created_at);
$$;

create or replace function public.qf_trip_json(j public.journeys) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', j.id, 'cardId', j.card_id, 'runId', j.run_id, 'vehicleId', j.vehicle_id, 'operatorId', j.operator_id,
    'routeId', j.route_id, 'direction', j.direction, 'boardSeq', j.board_seq, 'exitSeq', j.exit_seq,
    'fareConfigId', j.fare_config_id, 'farePaisa', j.fare_paisa, 'status', j.status,
    'boardedAt', j.boarded_at, 'exitedAt', j.exited_at,
    'routeName', (select r.code || ' ' || r.name from public.routes r where r.id = j.route_id),
    'boardStopName', (select s.name_en from public.route_stops rs join public.stops s on s.id = rs.stop_id
                      where rs.route_id = j.route_id and rs.direction = j.direction and rs.seq = j.board_seq),
    'exitStopName', (select s.name_en from public.route_stops rs join public.stops s on s.id = rs.stop_id
                     where rs.route_id = j.route_id and rs.direction = j.direction and rs.seq = j.exit_seq),
    'vehicleRegNo', (select v.reg_no from public.vehicles v where v.id = j.vehicle_id),
    'disputeStatus', (select d.status from public.disputes d where d.journey_id = j.id order by d.created_at desc limit 1));
$$;

create or replace function public.qf_receipt(p public.payments) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('paymentId', p.id, 'status', p.status, 'amountPaisa', p.amount_paisa,
    'balancePaisa', c.balance_paisa, 'cardNumber', c.card_number, 'gateway', p.gateway, 'at', p.created_at)
  from public.cards c where c.id = p.card_id;
$$;

-- Close an open journey with the penalty fare (E-01, C-11)
create or replace function public.qf_auto_close(p_journey uuid, p_why text) returns bigint
language plpgsql security definer set search_path = public as $$
declare j public.journeys; v_pen bigint;
begin
  select * into j from public.journeys where id = p_journey and status = 'OPEN' for update;
  if not found then return 0; end if;
  select penalty_fare_paisa into v_pen from public.fare_configs where id = j.fare_config_id;
  update public.journeys set status = 'AUTO_CLOSED', fare_paisa = v_pen, exited_at = clock_timestamp() where id = j.id;
  perform public.qf_post(j.card_id, 'PENALTY', -v_pen, 'Penalty fare: ' || p_why, j.id, null, null);
  return v_pen;
end $$;

-- ================================================================== auth (P-01, P-02)
create or replace function public.request_otp(p_phone text, p_purpose text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_phone text := public.qf_normalise_phone(p_phone); v_code text; v_exists boolean;
begin
  if p_purpose not in ('REGISTER', 'RESET', 'UNBLOCK') then raise exception 'Unknown OTP purpose'; end if;
  v_exists := exists (select 1 from public.profiles where phone = v_phone);
  if p_purpose = 'REGISTER' and v_exists then raise exception 'This phone number is already registered. Please log in.'; end if;
  if p_purpose <> 'REGISTER' and not v_exists then raise exception 'No account uses this phone number'; end if;
  if exists (select 1 from public.otp_codes where phone = v_phone and purpose = p_purpose and created_at > now() - interval '60 seconds') then
    raise exception 'Please wait 60 seconds before asking for another OTP';
  end if;
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into public.otp_codes (phone, purpose, code_hash, expires_at)
  values (v_phone, p_purpose, public.qf_sha256(v_code), now() + interval '5 minutes');
  -- DEMO SMS mode: no SMS is sent and the code goes back to the screen.
  -- When an SMS gateway is connected, send v_code by SMS here and return null.
  return jsonb_build_object('demoCode', v_code);
end $$;

-- Returns {ok, message} instead of raising so failed attempts are still counted.
create or replace function public.qf_check_otp(p_phone text, p_purpose text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.otp_codes;
begin
  select * into o from public.otp_codes
  where phone = p_phone and purpose = p_purpose and verified_at is null order by created_at desc limit 1 for update;
  if not found then return jsonb_build_object('ok', false, 'message', 'Please request a new OTP'); end if;
  if now() > o.expires_at then return jsonb_build_object('ok', false, 'message', 'This OTP has expired. Please request a new one.'); end if;
  if o.attempts >= 5 then return jsonb_build_object('ok', false, 'message', 'Too many wrong attempts. Please request a new OTP.'); end if;
  update public.otp_codes set attempts = attempts + 1 where id = o.id;
  if public.qf_sha256(btrim(p_code)) <> o.code_hash then
    return jsonb_build_object('ok', false, 'message', 'Wrong OTP. ' || (4 - o.attempts) || ' attempts left.');
  end if;
  update public.otp_codes set verified_at = now() where id = o.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.verify_otp(p_phone text, p_purpose text, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  return public.qf_check_otp(public.qf_normalise_phone(p_phone), p_purpose, p_code);
end $$;

-- Runs when supabase.auth.signUp() creates a user. Requires a verified REGISTER OTP.
create or replace function public.qf_handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_phone text := public.qf_normalise_phone(new.raw_user_meta_data ->> 'phone');
  v_name text := btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')); v_otp bigint;
begin
  select id into v_otp from public.otp_codes
  where phone = v_phone and purpose = 'REGISTER' and verified_at > now() - interval '15 minutes' and consumed_at is null
  order by verified_at desc limit 1;
  if v_otp is null then raise exception 'Phone number not verified. Please complete the OTP step.'; end if;
  update public.otp_codes set consumed_at = now() where id = v_otp;
  insert into public.profiles (id, full_name, phone) values (new.id, v_name, v_phone);
  perform public.qf_new_card('DIGITAL', v_name, new.id); -- P-01: digital card with Rs. 0
  return new;
end $$;

create trigger qf_on_auth_user_created after insert on auth.users
  for each row execute function public.qf_handle_new_user();

create or replace function public.reset_password(p_phone text, p_code text, p_new_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := public.qf_normalise_phone(p_phone); v_res jsonb; v_id uuid;
begin
  if length(p_new_password) < 8 then raise exception 'Password must be at least 8 characters'; end if;
  select id into v_id from public.profiles where phone = v_phone;
  if v_id is null then raise exception 'No account uses this phone number'; end if;
  v_res := public.qf_check_otp(v_phone, 'RESET', p_code);
  if not (v_res ->> 'ok')::boolean then return v_res; end if;
  update auth.users set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf')), updated_at = now() where id = v_id;
  return v_res;
end $$;

-- ================================================================== passenger
create or replace function public.issue_qr_token(p_card uuid) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare me public.profiles := public.qf_require_role(); c public.cards; v_ms bigint; v_nonce text; v_key text; v_sig text;
begin
  select * into c from public.cards where id = p_card;
  if not found or c.owner_id <> me.id then raise exception 'This card is not linked to your account'; end if;
  if c.status <> 'ACTIVE' then raise exception 'This card is blocked'; end if;
  v_ms := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_nonce := encode(extensions.gen_random_bytes(8), 'hex');
  select value into v_key from public.app_secrets where key = 'qr_hmac_key';
  v_sig := left(encode(extensions.hmac(c.id || '.' || v_ms || '.' || v_nonce, v_key, 'sha256'), 'hex'), 32);
  return jsonb_build_object('token', 'QF1.' || c.id || '.' || v_ms || '.' || v_nonce || '.' || v_sig, 'issuedAt', v_ms, 'refreshInSec', 30);
end $$;

create or replace function public.my_trips(p_card uuid, p_limit int, p_offset int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role();
begin
  if not exists (select 1 from public.cards where id = p_card and owner_id = me.id) then
    raise exception 'This card is not linked to your account';
  end if;
  return jsonb_build_object(
    'total', (select count(*) from public.journeys where card_id = p_card),
    'rows', coalesce((select jsonb_agg(public.qf_trip_json(j) order by j.boarded_at desc)
      from (select * from public.journeys where card_id = p_card order by boarded_at desc limit p_limit offset p_offset) j), '[]'));
end $$;

create or replace function public.block_card(p_card uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(); c public.cards;
begin
  select * into c from public.cards where id = p_card for update;
  if not found or c.owner_id <> me.id then raise exception 'This card is not linked to your account'; end if;
  if c.status <> 'ACTIVE' then raise exception 'This card is not active'; end if;
  update public.cards set status = 'BLOCKED' where id = c.id;
  perform public.qf_audit('CARD_BLOCK', 'card', c.id::text, '{"status":"ACTIVE"}', '{"status":"BLOCKED"}', 'Blocked by card owner');
end $$;

-- The app checks the password by signing in again before calling this.
create or replace function public.unblock_card(p_card uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(); c public.cards; v_res jsonb;
begin
  select * into c from public.cards where id = p_card for update;
  if not found or c.owner_id <> me.id then raise exception 'This card is not linked to your account'; end if;
  if c.status <> 'BLOCKED' then raise exception 'This card is not blocked'; end if;
  v_res := public.qf_check_otp(me.phone, 'UNBLOCK', p_code);
  if not (v_res ->> 'ok')::boolean then return v_res; end if;
  update public.cards set status = 'ACTIVE' where id = c.id;
  perform public.qf_audit('CARD_UNBLOCK', 'card', c.id::text, '{"status":"BLOCKED"}', '{"status":"ACTIVE"}', 'Unblocked by owner after password and OTP');
  return v_res;
end $$;

create or replace function public.apply_for_card(p_holder text, p_holder_phone text, p_office text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(); a public.card_applications;
begin
  if length(btrim(coalesce(p_holder, ''))) < 2 then raise exception 'Please enter the cardholder name'; end if;
  if btrim(coalesce(p_office, '')) = '' then raise exception 'Please choose a pickup office'; end if;
  if (select count(*) from public.card_applications where applicant_id = me.id and status = 'PENDING') >= 3 then
    raise exception 'You already have 3 applications waiting for review';
  end if;
  insert into public.card_applications (applicant_id, holder_name, holder_phone, pickup_office)
  values (me.id, btrim(p_holder), case when btrim(coalesce(p_holder_phone, '')) = '' then '' else public.qf_normalise_phone(p_holder_phone) end, btrim(p_office))
  returning * into a;
  return jsonb_build_object('id', a.id, 'applicantId', a.applicant_id, 'holderName', a.holder_name, 'holderPhone', a.holder_phone,
    'pickupOffice', a.pickup_office, 'status', a.status, 'rejectReason', a.reject_reason, 'cardId', a.card_id, 'createdAt', a.created_at);
end $$;

create or replace function public.report_dispute(p_journey uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(); j public.journeys; d public.disputes;
begin
  if length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'Please describe the problem (at least 5 characters)'; end if;
  select * into j from public.journeys where id = p_journey;
  if not found or not exists (select 1 from public.cards where id = j.card_id and owner_id = me.id) then raise exception 'Trip not found'; end if;
  if exists (select 1 from public.disputes where journey_id = j.id and status = 'OPEN') then raise exception 'A report for this trip is already open'; end if;
  insert into public.disputes (journey_id, card_id, user_id, note) values (j.id, j.card_id, me.id, btrim(p_note)) returning * into d;
  return jsonb_build_object('id', d.id, 'journeyId', d.journey_id, 'cardId', d.card_id, 'userId', d.user_id, 'note', d.note,
    'status', d.status, 'resolution', d.resolution, 'refundPaisa', d.refund_paisa, 'createdAt', d.created_at);
end $$;

-- Payments: the edge function payment-init calls this with the passenger's login.
create or replace function public.start_recharge(p_card uuid, p_amount bigint, p_gateway text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(); c public.cards; cfg public.fare_configs := public.qf_fare_at(now()); p public.payments;
begin
  if p_gateway not in ('ESEWA', 'KHALTI') then raise exception 'Unknown payment gateway'; end if;
  select * into c from public.cards where id = p_card;
  if not found or c.owner_id <> me.id then raise exception 'This card is not linked to your account'; end if;
  if p_amount < 1000 then raise exception 'Minimum recharge is Rs. 10'; end if;
  if c.balance_paisa + p_amount > cfg.max_balance_paisa then raise exception 'A card can hold at most %', public.qf_rs(cfg.max_balance_paisa); end if;
  insert into public.payments (gateway, card_id, payer_id, amount_paisa) values (p_gateway, c.id, me.id, p_amount) returning * into p;
  update public.payments set gateway_ref = p.id::text where id = p.id;
  return jsonb_build_object('paymentId', p.id, 'amountPaisa', p.amount_paisa, 'gateway', p.gateway);
end $$;

-- Service role only (called by the payment-verify edge function after checking with the gateway).
-- Safe to call many times: a payment is credited at most once (E-03).
create or replace function public.qf_settle_payment(p_payment uuid, p_status text, p_gateway_ref text, p_raw jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.payments; c public.cards; cfg public.fare_configs := public.qf_fare_at(now());
begin
  select * into p from public.payments where id = p_payment for update;
  if not found then raise exception 'Payment not found'; end if;
  if p.status <> 'PENDING' then return public.qf_receipt(p); end if; -- duplicate callback
  if p_status = 'SUCCESS' then
    select * into c from public.cards where id = p.card_id for update;
    if c.balance_paisa + p.amount_paisa > cfg.max_balance_paisa then p_status := 'FAILED'; end if;
  end if;
  update public.payments set status = p_status, gateway_ref = coalesce(p_gateway_ref, gateway_ref), raw_response = p_raw
  where id = p.id returning * into p;
  if p.status = 'SUCCESS' then
    perform public.qf_post(p.card_id, 'RECHARGE', p.amount_paisa,
      'Online recharge (' || p.gateway || ', ref ' || coalesce(p.gateway_ref, '') || ')', null, p.id, p.payer_id);
  end if;
  return public.qf_receipt(p);
end $$;

create or replace function public.get_receipt(p_payment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(); p public.payments;
begin
  select * into p from public.payments where id = p_payment;
  if not found or (p.payer_id <> me.id and me.role not in ('ADMIN', 'CASHIER')) then raise exception 'Payment not found'; end if;
  return public.qf_receipt(p);
end $$;

-- ================================================================== public map (P-15)
create or replace function public.live_buses(p_route text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(b), '[]') from (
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
  ) x;
$$;

-- ================================================================== conductor
create or replace function public.qf_run_view(p_run uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'run', jsonb_build_object('id', r.id, 'vehicleId', r.vehicle_id, 'routeId', r.route_id, 'direction', r.direction,
      'conductorId', r.conductor_id, 'currentSeq', r.current_seq, 'status', r.status, 'startedAt', r.started_at, 'endedAt', r.ended_at),
    'routeName', (select rt.code || ' ' || rt.name from public.routes rt where rt.id = r.route_id),
    'vehicleRegNo', (select v.reg_no from public.vehicles v where v.id = r.vehicle_id),
    'stops', (select jsonb_agg(jsonb_build_object('seq', rs.seq, 'stopId', s.id, 'nameEn', s.name_en, 'nameNe', s.name_ne,
                'cumM', rs.cum_m, 'lat', s.lat, 'lng', s.lng) order by rs.seq)
              from public.route_stops rs join public.stops s on s.id = rs.stop_id
              where rs.route_id = r.route_id and rs.direction = r.direction),
    'onBoard', (select count(*) from public.journeys j where j.run_id = r.id and j.status = 'OPEN'),
    'faresPaisa', (select coalesce(sum(fare_paisa), 0) from public.journeys j where j.run_id = r.id and j.status <> 'OPEN'))
  from public.trip_runs r where r.id = p_run;
$$;

create or replace function public.my_vehicles() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['CONDUCTOR']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'regNo', v.reg_no, 'operatorId', v.operator_id,
      'routeId', v.route_id, 'capacity', v.capacity, 'active', v.active, 'conductorIds', jsonb_build_array(me.id)) order by v.reg_no)
    from public.vehicles v join public.vehicle_conductors vc on vc.vehicle_id = v.id
    where vc.conductor_id = me.id and v.active), '[]');
end $$;

create or replace function public.my_active_run() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['CONDUCTOR']); v_id uuid;
begin
  select id into v_id from public.trip_runs where conductor_id = me.id and status = 'ACTIVE';
  return case when v_id is null then null else public.qf_run_view(v_id) end;
end $$;

create or replace function public.start_run(p_vehicle text, p_direction text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['CONDUCTOR']); v public.vehicles; r public.trip_runs;
begin
  if p_direction not in ('UP', 'DOWN') then raise exception 'Choose a direction'; end if;
  select * into v from public.vehicles where id = p_vehicle and active;
  if not found or not exists (select 1 from public.vehicle_conductors where vehicle_id = v.id and conductor_id = me.id) then
    raise exception 'You are not assigned to this vehicle';
  end if;
  if exists (select 1 from public.trip_runs where vehicle_id = v.id and status = 'ACTIVE') then raise exception 'This vehicle already has a trip running'; end if;
  if exists (select 1 from public.trip_runs where conductor_id = me.id and status = 'ACTIVE') then raise exception 'You already have a trip running'; end if;
  insert into public.trip_runs (vehicle_id, route_id, direction, conductor_id) values (v.id, v.route_id, p_direction, me.id) returning * into r;
  return public.qf_run_view(r.id);
end $$;

create or replace function public.qf_own_run(p_run uuid) returns public.trip_runs
language plpgsql security definer set search_path = public as $$
declare r public.trip_runs;
begin
  select * into r from public.trip_runs where id = p_run for update;
  if not found or r.conductor_id <> auth.uid() then raise exception 'Trip not found'; end if;
  if r.status <> 'ACTIVE' then raise exception 'This trip has ended'; end if;
  return r;
end $$;

create or replace function public.step_stop(p_run uuid, p_delta int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['CONDUCTOR']); r public.trip_runs := public.qf_own_run(p_run); v_count int; v_to int;
begin
  if p_delta not in (1, -1) then raise exception 'Step must be 1 or -1'; end if;
  select count(*) into v_count from public.route_stops where route_id = r.route_id and direction = r.direction;
  v_to := r.current_seq + p_delta;
  if v_to < 1 then raise exception 'Already at the first stop'; end if;
  if v_to > v_count then raise exception 'Already at the final stop'; end if;
  insert into public.stop_events (run_id, from_seq, to_seq, action) values (r.id, r.current_seq, v_to, case when p_delta = 1 then 'NEXT' else 'UNDO' end);
  update public.trip_runs set current_seq = v_to where id = r.id;
  return public.qf_run_view(r.id);
end $$;

create or replace function public.end_run(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['CONDUCTOR']); r public.trip_runs := public.qf_own_run(p_run); j record; n int := 0;
begin
  for j in select id from public.journeys where run_id = r.id and status = 'OPEN' loop
    perform public.qf_auto_close(j.id, 'no tap-out before the trip ended');
    n := n + 1;
  end loop;
  update public.trip_runs set status = 'ENDED', ended_at = now() where id = r.id;
  delete from public.vehicle_positions where run_id = r.id;
  return jsonb_build_object('autoClosed', n);
end $$;

create or replace function public.post_position(p_run uuid, p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['CONDUCTOR']); r public.trip_runs := public.qf_own_run(p_run);
begin
  if not (p_lat between 26 and 31 and p_lng between 79 and 89) then return; end if; -- outside Nepal: ignore
  insert into public.vehicle_positions (run_id, vehicle_id, lat, lng, updated_at) values (r.id, r.vehicle_id, p_lat, p_lng, now())
  on conflict (run_id) do update set lat = excluded.lat, lng = excluded.lng, updated_at = excluded.updated_at
  where public.vehicle_positions.updated_at < now() - interval '3 seconds'; -- simple rate limit
end $$;

create or replace function public.qf_record_scan(p_scan text, p_card uuid, p_run uuid, p_method text, p_result jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  insert into public.scans (scan_id, card_id, run_id, conductor_id, method, result) values (p_scan, p_card, p_run, auth.uid(), p_method, p_result);
  return p_result;
end $$;

-- Every scan rule in one transaction (C-06 to C-08, E-01 to E-04, P-11, P-12).
-- Mirrors LocalApi.processScan in web/src/api/local/localApi.ts.
create or replace function public.process_scan(p_scan_id text, p_run uuid, p_payload text, p_mode text, p_manual boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  me public.profiles := public.qf_require_role(array['CONDUCTOR']);
  v_prev jsonb; r public.trip_runs; c public.cards; v_method text; v_payload text := btrim(coalesce(p_payload, ''));
  v_parts text[]; v_issued bigint; v_nonce text; v_key text; v_digits text; v_now_ms bigint; v_inserted int;
  v_recent public.scans; v_open public.journeys; v_open_here boolean; v_action text; cfg public.fare_configs;
  v_pen bigint; v public.vehicles; j public.journeys; b public.route_stops; e public.route_stops; v_fare bigint;
  v_who jsonb; v_bal bigint; v_route public.routes; v_bname text; v_ename text; v_card_id uuid;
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
  v_who := jsonb_build_object('cardNumber', c.card_number, 'holderName', c.holder_name, 'balancePaisa', c.balance_paisa);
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
    insert into public.journeys (card_id, run_id, vehicle_id, operator_id, route_id, direction, board_seq, fare_config_id)
    values (c.id, r.id, v.id, v.operator_id, r.route_id, r.direction, r.current_seq, cfg.id) returning * into j;
    return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, jsonb_strip_nulls(jsonb_build_object('ok', true, 'action', 'BOARD', 'code', 'OK_BOARDED',
      'message', 'Boarded', 'journeyId', j.id, 'autoClosedPreviousPaisa', v_pen) || v_who));
  end if;

  -- ALIGHT: charge the distance fare
  select * into cfg from public.fare_configs where id = v_open.fare_config_id;
  select * into b from public.route_stops where route_id = v_open.route_id and direction = v_open.direction and seq = v_open.board_seq;
  select * into e from public.route_stops where route_id = v_open.route_id and direction = v_open.direction and seq = r.current_seq;
  v_fare := public.qf_calc_fare(cfg, abs(e.cum_m - b.cum_m));
  update public.journeys set exit_seq = r.current_seq, fare_paisa = v_fare, status = 'COMPLETED', exited_at = clock_timestamp() where id = v_open.id;
  select * into v_route from public.routes where id = v_open.route_id;
  select name_en into v_bname from public.stops where id = b.stop_id;
  select name_en into v_ename from public.stops where id = e.stop_id;
  v_bal := public.qf_post(c.id, 'FARE', -v_fare, 'Fare ' || v_route.code || ': ' || v_bname || ' to ' || v_ename, v_open.id, null, null);
  return public.qf_record_scan(p_scan_id, c.id, r.id, v_method, v_who || jsonb_build_object('ok', true, 'action', 'ALIGHT',
    'code', case when v_bal < 0 then 'OK_FARE_OVERDRAFT' else 'OK_FARE' end,
    'message', case when v_bal < 0 then 'Fare deducted - balance below zero, recharge needed' else 'Fare deducted' end,
    'balancePaisa', v_bal, 'farePaisa', v_fare, 'journeyId', v_open.id));
end $$;

-- ================================================================== cashier and admin
create or replace function public.find_cards(p_query text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['CASHIER', 'ADMIN']); q text := lower(regexp_replace(coalesce(p_query, ''), '\s', '', 'g'));
begin
  if length(q) < 3 then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('card', public.qf_card_json(c),
      'owner', case when p.id is null then null else public.qf_profile_json(p) end))
    from (select c.* from public.cards c left join public.profiles p on p.id = c.owner_id
          where c.card_number like '%' || q || '%' or p.phone like '%' || q || '%'
             or lower(replace(c.holder_name, ' ', '')) like '%' || q || '%'
          order by c.created_at limit 20) c
    left join public.profiles p on p.id = c.owner_id), '[]');
end $$;

create or replace function public.cash_topup(p_card uuid, p_amount bigint) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare me public.profiles := public.qf_require_role(array['CASHIER', 'ADMIN']); c public.cards; cfg public.fare_configs := public.qf_fare_at(now()); p public.payments; v_before bigint;
begin
  select * into c from public.cards where id = p_card for update;
  if not found then raise exception 'Card not found'; end if;
  if c.status <> 'ACTIVE' then raise exception 'Only active cards can be topped up'; end if;
  if p_amount < 1000 then raise exception 'Minimum top-up is Rs. 10'; end if;
  if c.balance_paisa + p_amount > cfg.max_balance_paisa then raise exception 'A card can hold at most %', public.qf_rs(cfg.max_balance_paisa); end if;
  v_before := c.balance_paisa;
  insert into public.payments (gateway, gateway_ref, card_id, payer_id, amount_paisa, status)
  values ('CASH', 'CASH-' || upper(encode(extensions.gen_random_bytes(5), 'hex')), c.id, me.id, p_amount, 'SUCCESS') returning * into p;
  perform public.qf_post(c.id, 'RECHARGE', p_amount, 'Cash top-up by ' || me.full_name, null, p.id, me.id);
  perform public.qf_audit('CASH_TOPUP', 'card', c.id::text, jsonb_build_object('balancePaisa', v_before),
    jsonb_build_object('balancePaisa', v_before + p_amount), null);
  return public.qf_receipt(p);
end $$;

create or replace function public.admin_card_action(p_card uuid, p_action text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); c public.cards; n public.cards; v_print jsonb; v_before jsonb;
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
    if c.status = 'REPLACED' then raise exception 'Card was already replaced'; end if;
    if c.kind = 'PHYSICAL' then
      v_print := public.qf_new_physical_card(c.holder_name, c.owner_id);
      select * into n from public.cards where card_number = v_print ->> 'cardNumber';
    else
      n := public.qf_new_card('DIGITAL', c.holder_name, c.owner_id);
    end if;
    if c.balance_paisa <> 0 then
      perform public.qf_post(c.id, 'TRANSFER', -c.balance_paisa, 'Balance moved to replacement card ' || n.card_number, null, null, me.id);
      perform public.qf_post(n.id, 'TRANSFER', c.balance_paisa, 'Balance moved from replaced card ' || c.card_number, null, null, me.id);
    end if;
    update public.cards set status = 'REPLACED', replaced_by = n.id where id = c.id;
    perform public.qf_audit('CARD_REPLACE', 'card', c.id::text, v_before, jsonb_build_object('status', 'REPLACED', 'newCard', n.card_number), btrim(p_reason));
    return v_print;
  else
    raise exception 'Unknown action';
  end if;
  perform public.qf_audit('CARD_' || p_action, 'card', c.id::text, v_before,
    jsonb_build_object('status', (select status from public.cards where id = c.id)), btrim(p_reason));
  return null;
end $$;

create or replace function public.save_route(p_route jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); v_id text := nullif(p_route ->> 'id', ''); v_before jsonb;
  d text; s jsonb; i int; prev int;
begin
  if btrim(coalesce(p_route ->> 'code', '')) = '' or btrim(coalesce(p_route ->> 'name', '')) = '' then raise exception 'Route code and name are required'; end if;
  foreach d in array array['UP', 'DOWN'] loop
    if jsonb_array_length(p_route -> 'stops' -> d) < 2 then raise exception 'Each direction needs at least 2 stops'; end if;
    i := 0; prev := -1;
    for s in select * from jsonb_array_elements(p_route -> 'stops' -> d) loop
      i := i + 1;
      if (s ->> 'seq')::int <> i then raise exception 'Stops must be numbered 1, 2, 3...'; end if;
      if i = 1 and (s ->> 'cumM')::int <> 0 then raise exception 'The first stop must be at 0 km'; end if;
      if (s ->> 'cumM')::int <= prev then raise exception 'Distances must increase along the route'; end if;
      prev := (s ->> 'cumM')::int;
    end loop;
  end loop;
  if v_id is not null and exists (select 1 from public.trip_runs where route_id = v_id and status = 'ACTIVE') then
    raise exception 'Cannot change a route while a bus is running on it';
  end if;
  if v_id is null then
    insert into public.routes (code, name) values (btrim(p_route ->> 'code'), btrim(p_route ->> 'name')) returning id into v_id;
  else
    select to_jsonb(r) into v_before from public.routes r where r.id = v_id;
    update public.routes set code = btrim(p_route ->> 'code'), name = btrim(p_route ->> 'name') where id = v_id;
    if not found then raise exception 'Route not found'; end if;
    delete from public.route_stops where route_id = v_id;
  end if;
  foreach d in array array['UP', 'DOWN'] loop
    insert into public.route_stops (route_id, direction, seq, stop_id, cum_m)
    select v_id, d, (x ->> 'seq')::int, x ->> 'stopId', (x ->> 'cumM')::int from jsonb_array_elements(p_route -> 'stops' -> d) x;
  end loop;
  perform public.qf_audit(case when v_before is null then 'ROUTE_ADD' else 'ROUTE_EDIT' end, 'route', v_id, v_before, p_route, null);
  return jsonb_build_object('id', v_id, 'code', btrim(p_route ->> 'code'), 'name', btrim(p_route ->> 'name'), 'stops', p_route -> 'stops');
end $$;

create or replace function public.save_vehicle(p_vehicle jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); v_id text := nullif(p_vehicle ->> 'id', ''); v_before jsonb; v public.vehicles; cid text;
begin
  for cid in select jsonb_array_elements_text(coalesce(p_vehicle -> 'conductorIds', '[]')) loop
    if not exists (select 1 from public.profiles where id = cid::uuid and role = 'CONDUCTOR') then
      raise exception 'Only conductors can be assigned to vehicles';
    end if;
  end loop;
  if v_id is null then
    insert into public.vehicles (reg_no, operator_id, route_id, capacity, active)
    values (btrim(p_vehicle ->> 'regNo'), p_vehicle ->> 'operatorId', p_vehicle ->> 'routeId', (p_vehicle ->> 'capacity')::int, coalesce((p_vehicle ->> 'active')::boolean, true))
    returning * into v;
  else
    select to_jsonb(x) into v_before from public.vehicles x where x.id = v_id;
    update public.vehicles set reg_no = btrim(p_vehicle ->> 'regNo'), operator_id = p_vehicle ->> 'operatorId', route_id = p_vehicle ->> 'routeId',
      capacity = (p_vehicle ->> 'capacity')::int, active = coalesce((p_vehicle ->> 'active')::boolean, true)
    where id = v_id returning * into v;
    if not found then raise exception 'Vehicle not found'; end if;
  end if;
  delete from public.vehicle_conductors where vehicle_id = v.id;
  insert into public.vehicle_conductors (vehicle_id, conductor_id)
  select v.id, x::uuid from jsonb_array_elements_text(coalesce(p_vehicle -> 'conductorIds', '[]')) x;
  perform public.qf_audit(case when v_before is null then 'VEHICLE_ADD' else 'VEHICLE_EDIT' end, 'vehicle', v.id, v_before, p_vehicle, null);
  return jsonb_build_object('id', v.id, 'regNo', v.reg_no, 'operatorId', v.operator_id, 'routeId', v.route_id, 'capacity', v.capacity,
    'active', v.active, 'conductorIds', coalesce(p_vehicle -> 'conductorIds', '[]'));
end $$;

create or replace function public.list_vehicles() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'regNo', v.reg_no, 'operatorId', v.operator_id, 'routeId', v.route_id,
      'capacity', v.capacity, 'active', v.active,
      'conductorIds', coalesce((select jsonb_agg(vc.conductor_id) from public.vehicle_conductors vc where vc.vehicle_id = v.id), '[]')) order by v.reg_no)
    from public.vehicles v), '[]');
end $$;

create or replace function public.list_staff() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  return coalesce((select jsonb_agg(public.qf_profile_json(p) || jsonb_build_object('vehicleIds',
      coalesce((select jsonb_agg(vc.vehicle_id) from public.vehicle_conductors vc where vc.conductor_id = p.id), '[]')) order by p.role, p.full_name)
    from public.profiles p where p.role <> 'PASSENGER'), '[]');
end $$;

create or replace function public.set_role(p_phone text, p_role text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); u public.profiles; v_before text;
begin
  if p_role not in ('PASSENGER', 'CONDUCTOR', 'CASHIER', 'ADMIN') then raise exception 'Unknown role'; end if;
  select * into u from public.profiles where phone = public.qf_normalise_phone(p_phone) for update;
  if not found then raise exception 'No account uses this phone number. Ask the person to register first.'; end if;
  if u.id = me.id and p_role <> 'ADMIN' then raise exception 'You cannot remove your own admin role'; end if;
  v_before := u.role;
  update public.profiles set role = p_role where id = u.id returning * into u;
  if p_role <> 'CONDUCTOR' then delete from public.vehicle_conductors where conductor_id = u.id; end if;
  perform public.qf_audit('ROLE_CHANGE', 'user', u.id::text, jsonb_build_object('role', v_before), jsonb_build_object('role', p_role), null);
  return public.qf_profile_json(u);
end $$;

-- First admin: run in the Supabase SQL editor (not callable from the app):
--   select public.qf_promote('98XXXXXXXX', 'ADMIN');
create or replace function public.qf_promote(p_phone text, p_role text) returns text
language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set role = p_role where phone = public.qf_normalise_phone(p_phone);
  if not found then return 'No account with that phone. Register it in the app first.'; end if;
  return 'Done: ' || p_phone || ' is now ' || p_role;
end $$;

create or replace function public.list_applications(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'applicantId', a.applicant_id, 'holderName', a.holder_name,
      'holderPhone', a.holder_phone, 'pickupOffice', a.pickup_office, 'status', a.status, 'rejectReason', a.reject_reason,
      'cardId', a.card_id, 'createdAt', a.created_at, 'applicantName', p.full_name) order by a.created_at desc)
    from public.card_applications a join public.profiles p on p.id = a.applicant_id
    where p_status is null or a.status = p_status), '[]');
end $$;

create or replace function public.review_application(p_id uuid, p_approve boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); a public.card_applications; v_print jsonb;
begin
  select * into a from public.card_applications where id = p_id for update;
  if not found then raise exception 'Application not found'; end if;
  if a.status <> 'PENDING' then raise exception 'This application was already reviewed'; end if;
  if not p_approve then
    if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Please give a reason for rejecting'; end if;
    update public.card_applications set status = 'REJECTED', reject_reason = btrim(p_reason) where id = a.id;
    perform public.qf_audit('APPLICATION_REJECT', 'card_application', a.id::text, '{"status":"PENDING"}', '{"status":"REJECTED"}', btrim(p_reason));
    return null;
  end if;
  v_print := public.qf_new_physical_card(a.holder_name, a.applicant_id);
  update public.card_applications set status = 'APPROVED', card_id = (select id from public.cards where card_number = v_print ->> 'cardNumber') where id = a.id;
  perform public.qf_audit('APPLICATION_APPROVE', 'card_application', a.id::text, '{"status":"PENDING"}',
    jsonb_build_object('status', 'APPROVED', 'card', v_print ->> 'cardNumber'), null);
  return v_print;
end $$;

create or replace function public.generate_card_batch(p_count int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); v_out jsonb := '[]';
begin
  if p_count < 1 or p_count > 100 then raise exception 'Batch size must be 1 to 100'; end if;
  for i in 1 .. p_count loop
    v_out := v_out || jsonb_build_array(public.qf_new_physical_card('QuickFare Card', null));
  end loop;
  perform public.qf_audit('CARD_BATCH', 'card_batch', gen_random_uuid()::text, null,
    jsonb_build_object('count', p_count, 'first', v_out -> 0 ->> 'cardNumber', 'last', v_out -> -1 ->> 'cardNumber'), null);
  return v_out;
end $$;

create or replace function public.list_disputes(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'journeyId', d.journey_id, 'cardId', d.card_id, 'userId', d.user_id,
      'note', d.note, 'status', d.status, 'resolution', d.resolution, 'refundPaisa', d.refund_paisa, 'createdAt', d.created_at,
      'trip', public.qf_trip_json(j), 'userName', p.full_name) order by d.created_at desc)
    from public.disputes d join public.journeys j on j.id = d.journey_id join public.profiles p on p.id = d.user_id
    where p_status is null or d.status = p_status), '[]');
end $$;

create or replace function public.resolve_dispute(p_id uuid, p_refund bigint, p_resolution text) returns void
language plpgsql security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']); d public.disputes; j public.journeys; v_status text;
begin
  if length(btrim(coalesce(p_resolution, ''))) < 3 then raise exception 'Please write the resolution'; end if;
  select * into d from public.disputes where id = p_id for update;
  if not found or d.status <> 'OPEN' then raise exception 'This report is not open'; end if;
  select * into j from public.journeys where id = d.journey_id for update;
  if p_refund < 0 then raise exception 'Refund must be zero or more'; end if;
  if p_refund > coalesce(j.fare_paisa, 0) then raise exception 'Refund cannot be more than the fare charged'; end if;
  if p_refund > 0 then
    perform public.qf_post(d.card_id, 'REFUND', p_refund, 'Refund for reported trip: ' || btrim(p_resolution), j.id, null, me.id);
    update public.journeys set status = 'REFUNDED' where id = j.id;
    v_status := 'REFUNDED';
  else
    v_status := 'RESOLVED';
  end if;
  update public.disputes set status = v_status, resolution = btrim(p_resolution), refund_paisa = p_refund where id = d.id;
  perform public.qf_audit('DISPUTE_RESOLVE', 'dispute', d.id::text, '{"status":"OPEN"}',
    jsonb_build_object('status', v_status, 'refundPaisa', p_refund), btrim(p_resolution));
end $$;

create or replace function public.reports(p_from date, p_to date, p_route text default null, p_vehicle text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me public.profiles := public.qf_require_role(array['ADMIN']);
begin
  return (
    with js as (
      select j.*, (j.exited_at at time zone 'Asia/Kathmandu')::date as d
      from public.journeys j
      where j.status <> 'OPEN' and (j.exited_at at time zone 'Asia/Kathmandu')::date between p_from and p_to
        and (p_route is null or j.route_id = p_route) and (p_vehicle is null or j.vehicle_id = p_vehicle)
    )
    select jsonb_build_object(
      'revenueByDay', coalesce((select jsonb_agg(x order by x ->> 'date') from (
          select jsonb_build_object('date', d,
            'fares', coalesce(sum(fare_paisa) filter (where status <> 'AUTO_CLOSED'), 0),
            'penalties', coalesce(sum(fare_paisa) filter (where status = 'AUTO_CLOSED'), 0),
            'refunds', coalesce((select sum(refund_paisa) from public.disputes dd where dd.journey_id = any (array_agg(js.id))), 0),
            'trips', count(*)) x
          from js group by d) t), '[]'),
      'boardingsByStop', coalesce((select jsonb_agg(x order by (x ->> 'boardings')::int desc) from (
          select jsonb_build_object('stopName', s.name_en,
            'boardings', count(*) filter (where rs.seq = js.board_seq),
            'exits', count(*) filter (where rs.seq = js.exit_seq)) x
          from js join public.route_stops rs on rs.route_id = js.route_id and rs.direction = js.direction and rs.seq in (js.board_seq, js.exit_seq)
          join public.stops s on s.id = rs.stop_id group by s.name_en) t), '[]'),
      'recharges', coalesce((select jsonb_agg(x order by x ->> 'date') from (
          select jsonb_build_object('date', (created_at at time zone 'Asia/Kathmandu')::date,
            'online', coalesce(sum(amount_paisa) filter (where gateway <> 'CASH'), 0),
            'cash', coalesce(sum(amount_paisa) filter (where gateway = 'CASH'), 0),
            'count', count(*)) x
          from public.payments where status = 'SUCCESS' and (created_at at time zone 'Asia/Kathmandu')::date between p_from and p_to
          group by (created_at at time zone 'Asia/Kathmandu')::date) t), '[]'),
      'revenueByVehicle', coalesce((select jsonb_agg(x order by (x ->> 'fares')::bigint desc) from (
          select jsonb_build_object('regNo', v.reg_no, 'operatorName', o.name, 'fares', coalesce(sum(js.fare_paisa), 0), 'trips', count(*)) x
          from js join public.vehicles v on v.id = js.vehicle_id join public.operators o on o.id = v.operator_id
          group by v.reg_no, o.name) t), '[]')));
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
    'openDisputes', (select count(*) from public.disputes where status = 'OPEN'));
end $$;

-- Scheduled job (E-01): close journeys open longer than 3 hours, tidy old QR nonces.
create or replace function public.qf_auto_close_stale() returns int
language plpgsql security definer set search_path = public as $$
declare j record; n int := 0;
begin
  for j in select id from public.journeys where status = 'OPEN' and boarded_at < now() - interval '3 hours' loop
    perform public.qf_auto_close(j.id, 'no tap-out within 3 hours');
    n := n + 1;
  end loop;
  delete from public.qr_nonces where used_at < now() - interval '1 day';
  return n;
end $$;

-- Audit trigger for tables the admin edits directly (stops, operators, fare rules).
create or replace function public.qf_audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.qf_audit(tg_op || '_' || upper(tg_table_name), tg_table_name,
    coalesce((to_jsonb(new) ->> 'id'), (to_jsonb(old) ->> 'id')),
    case when tg_op = 'INSERT' then null else to_jsonb(old) end,
    case when tg_op = 'DELETE' then null else to_jsonb(new) end, null);
  return coalesce(new, old);
end $$;

create trigger audit_stops after insert or update or delete on public.stops for each row execute function public.qf_audit_row();
create trigger audit_operators after insert or update or delete on public.operators for each row execute function public.qf_audit_row();
create trigger audit_fare_configs after insert or update or delete on public.fare_configs for each row execute function public.qf_audit_row();
