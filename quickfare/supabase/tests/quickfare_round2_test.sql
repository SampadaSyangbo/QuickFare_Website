-- Round 2 SQL tests. Run on a fresh database after the migrations and seed.sql
-- (see README "Tests"). Mirrors web/src/api/local/localApi.round2.test.ts.
\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if not coalesce(c, false) then raise exception 'ASSERT FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;

create or replace function pg_temp.reg(p_phone text, p_name text) returns uuid language plpgsql as $$
declare c text; v uuid;
begin
  c := (public.request_otp(p_phone, 'REGISTER')) ->> 'demoCode';
  perform public.verify_otp(p_phone, 'REGISTER', c);
  insert into auth.users (email, raw_user_meta_data) values (p_phone || '@phone.quickfare.app', jsonb_build_object('phone', p_phone, 'full_name', p_name)) returning id into v;
  return v;
end $$;

-- act as a user (database owner switches role and back, so tests can also move clocks)
create or replace function pg_temp.act(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', false);
  perform set_config('request.jwt.claim.sub', p_user::text, false);
end $$;
create or replace function pg_temp.owner() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', false); end $$;

-- One full ride on vh-1 (R1 UP): start run, tap in at stop 1, ride p_steps stops, tap out, end run.
create or replace function pg_temp.ride(p_cond uuid, p_card text, p_steps int, p_tap_out boolean default true) returns jsonb language plpgsql as $$
declare v_run uuid; v_res jsonb;
begin
  perform pg_temp.act(p_cond);
  v_run := (public.start_run('vh-1', 'UP') -> 'run' ->> 'id')::uuid;
  perform public.process_scan(gen_random_uuid()::text, v_run, p_card, 'AUTO', true);
  for i in 1 .. p_steps loop perform public.step_stop(v_run, 1); end loop;
  perform pg_temp.owner();
  update public.scans set created_at = created_at - interval '20 seconds';
  perform pg_temp.act(p_cond);
  if p_tap_out then v_res := public.process_scan(gen_random_uuid()::text, v_run, p_card, 'AUTO', true); end if;
  perform public.end_run(v_run);
  perform pg_temp.owner();
  update public.scans set created_at = created_at - interval '20 seconds';
  return v_res;
end $$;

select pg_temp.reg('9800000001', 'Admin User') as admin \gset
select pg_temp.reg('9800000003', 'Ram Conductor') as cond \gset
select pg_temp.reg('9800000004', 'Hari Conductor') as cond2 \gset
select pg_temp.reg('9800000005', 'Bagmati Manager') as mgr \gset
select pg_temp.reg('9800000010', 'Sita Passenger') as sita \gset
select pg_temp.reg('9800000011', 'Gita Passenger') as gita \gset
select pg_temp.reg('9800000012', 'Bikash Student') as bikash \gset
select public.qf_promote('9800000001', 'ADMIN'), public.qf_promote('9800000003', 'CONDUCTOR'), public.qf_promote('9800000004', 'CONDUCTOR');
select id as sita_card, card_number as sita_num from public.cards where owner_id = :'sita' \gset
select id as gita_card from public.cards where owner_id = :'gita' \gset
select id as bik_card, card_number as bik_num from public.cards where owner_id = :'bikash' \gset

select pg_temp.act(:'admin');
select public.save_vehicle(jsonb_build_object('id','vh-1','regNo','Ba 2 Kha 1101','operatorId','op-bagmati','routeId','rt-kalanki-koteshwor','capacity',45,'active',true,'conductorIds',jsonb_build_array(:'cond')));
select public.save_vehicle(jsonb_build_object('id','vh-3','regNo','Ba 3 Kha 2201','operatorId','op-himal','routeId','rt-ratnapark-lagankhel','capacity',40,'active',true,'conductorIds',jsonb_build_array(:'cond2')));
select public.adjust_balance(:'sita_card', 50000, 'Opening test balance');
select public.adjust_balance(:'bik_card', 30000, 'Opening test balance');
select public.adjust_balance(:'gita_card', 1500, 'Opening test balance');

-- ===== pricing function (F-01 to F-03, F-09)
select pg_temp.owner();
select pg_temp.ok((select fare_paisa from public.qf_price_trip(public.qf_fare_at(now()), 4000, 45, 0, false)) = 1375, 'TC-17 student 4 km = Rs. 13.75');
select pg_temp.ok((select fare_paisa from public.qf_price_trip(public.qf_fare_at(now()), 4000, 50, 0, false)) = 1250, 'senior 4 km = Rs. 12.50');
select pg_temp.ok((select free_paisa from public.qf_price_trip(public.qf_fare_at(now()), 4000, 0, 10000, false)) = 2500, 'single free ride after Rs. 100');
select pg_temp.ok((select fare_paisa from public.qf_price_trip(public.qf_fare_at(now()), 4000, 0, 10000, true)) = 2500, 'only one free ride a day');
do $$ declare c public.fare_configs := public.qf_fare_at(now()); begin
  c.free_ride_mode := 'DAILY_CAP';
  perform pg_temp.ok((select fare_paisa from public.qf_price_trip(c, 4000, 0, 9000, false)) = 1000, 'daily cap pays only the rest');
end $$;

-- ===== discounts (F-07, F-08, F-09, C-12)
select pg_temp.act(:'bikash');
do $$ begin perform public.apply_discount((select id from public.cards where owner_id = auth.uid()), 'STUDENT', 'TU-1', 'Tri-Chandra', current_date + 30, 'someone-else/x.jpg'); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%photo%', 'ID picture must be in your own folder'); end $$;
select public.apply_discount(:'bik_card', 'STUDENT', 'TU-2026-0457', 'Tri-Chandra Campus', current_date + 30, :'bikash' || '/id.jpg');
do $$ begin perform public.apply_discount((select id from public.cards where owner_id = auth.uid()), 'STUDENT', 'TU-1', 'Tri-Chandra', current_date + 30, auth.uid() || '/b.jpg'); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%waiting%', 'one pending application per card'); end $$;
do $$ begin perform public.list_discount_applications(null); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%permission%', 'passenger cannot review discounts'); end $$;
select pg_temp.act(:'admin');
select (public.list_discount_applications('PENDING') -> 0 ->> 'id') as disc \gset
select pg_temp.ok((public.list_discount_applications('PENDING') -> 0 ->> 'holderName') = 'Bikash Student', 'admin sees the application');
select public.review_discount(:'disc', true, '');
select pg_temp.act(:'bikash');
select pg_temp.ok((public.my_cards() -> 0 ->> 'discountType') = 'STUDENT', 'card shows the student discount');
select pg_temp.ride(:'cond', :'bik_num', 4) as bride \gset
select pg_temp.ok((:'bride'::jsonb ->> 'farePaisa')::int = 1375 and (:'bride'::jsonb ->> 'discountType') = 'STUDENT'
  and (:'bride'::jsonb ->> 'savedPaisa')::int = 1125, 'student is charged Rs. 13.75 and the validator sees STUDENT');
-- expired ID: discount stops by itself
select pg_temp.owner();
update public.discount_applications set expiry_date = current_date - 1;
select pg_temp.act(:'bikash');
select pg_temp.ok((public.my_cards() -> 0 ->> 'discountType') is null, 'expired discount no longer applies');
select pg_temp.owner();
update public.discount_applications set expiry_date = current_date + 30;

-- ===== daily free ride (F-01, F-02)
select pg_temp.ride(:'cond', :'sita_num', 4), pg_temp.ride(:'cond', :'sita_num', 4), pg_temp.ride(:'cond', :'sita_num', 4), pg_temp.ride(:'cond', :'sita_num', 4);
select pg_temp.act(:'sita');
select pg_temp.ok((public.free_ride_status(:'sita_card') ->> 'nextRideFree')::boolean, 'after Rs. 100 the next ride is free');
select pg_temp.ride(:'cond', :'sita_num', 4) as free \gset
select pg_temp.ok((:'free'::jsonb ->> 'code') = 'OK_FREE_RIDE' and (:'free'::jsonb ->> 'farePaisa')::int = 0, 'fifth ride is free');
select pg_temp.ride(:'cond', :'sita_num', 4) as after \gset
select pg_temp.ok((:'after'::jsonb ->> 'farePaisa')::int = 2500, 'only one free ride a day');

-- ===== self-correction (F-10, F-11)
select pg_temp.ride(:'cond', :'sita_num', 0, false);
select pg_temp.act(:'sita');
select (public.my_trips(:'sita_card', 1, 0) -> 'rows' -> 0 ->> 'id') as ptrip \gset
select pg_temp.ok((public.my_trips(:'sita_card', 1, 0) -> 'rows' -> 0 ->> 'status') = 'AUTO_CLOSED', 'forgotten tap-out charged the penalty');
select public.correct_trip(:'ptrip', 5) as corr \gset
select pg_temp.ok((:'corr'::jsonb ->> 'status') = 'REFUNDED' and (:'corr'::jsonb ->> 'refundPaisa')::int = 2000, 'F-10 correction refunds Rs. 20');
select pg_temp.ok((public.my_trips(:'sita_card', 1, 0) -> 'rows' -> 0 ->> 'status') = 'CORRECTED', 'trip is marked corrected');
do $$ begin perform public.correct_trip((select id from public.journeys where status = 'CORRECTED' limit 1), 4); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%Only trips%', 'a trip is corrected once'); end $$;
select pg_temp.ride(:'cond', :'bik_num', 0, false);
select pg_temp.act(:'bikash');
select public.correct_trip((public.my_trips(:'bik_card', 1, 0) -> 'rows' -> 0 ->> 'id')::uuid, 2) as held \gset
select pg_temp.ok((:'held'::jsonb ->> 'status') = 'HELD' and (:'held'::jsonb ->> 'refundPaisa')::int = 3400, 'F-11 refund above Rs. 30 is held');
select pg_temp.act(:'admin');
select public.review_correction((:'held'::jsonb ->> 'id')::uuid, true);
select pg_temp.ok((select status from public.journeys where id = (:'held'::jsonb ->> 'journeyId')::uuid) = 'CORRECTED', 'admin approves the held correction');
-- monthly limit: Sita has used 1, one more is allowed, the third is refused
select pg_temp.ride(:'cond', :'sita_num', 0, false);
select pg_temp.act(:'sita');
select public.correct_trip((public.my_trips(:'sita_card', 1, 0) -> 'rows' -> 0 ->> 'id')::uuid, 3);
select pg_temp.ride(:'cond', :'sita_num', 0, false);
select pg_temp.act(:'sita');
do $$ begin perform public.correct_trip((select id from public.journeys where status = 'AUTO_CLOSED' and card_id = (select id from public.cards where owner_id = auth.uid() limit 1) order by boarded_at desc limit 1), 3); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%at most 2%', 'F-11 at most 2 corrections a month'); end $$;
select pg_temp.owner();
update public.journeys set boarded_at = boarded_at - interval '8 days' where status = 'AUTO_CLOSED';
update public.corrections set created_at = created_at - interval '40 days';
select pg_temp.act(:'sita');
do $$ begin perform public.correct_trip((select id from public.journeys where status = 'AUTO_CLOSED' and card_id = (select id from public.cards where owner_id = auth.uid() limit 1) order by boarded_at desc limit 1), 3); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%within 7 days%', 'F-11 only within 7 days'); end $$;

-- ===== family cards (P-09) and replacement (P-10)
select pg_temp.act(:'admin');
select public.generate_card_batch(1) -> 0 as printed \gset
select pg_temp.act(:'sita');
do $$ begin perform public.link_card('1234123412341234', '123456'); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%card number%', 'bad card number refused'); end $$;
select pg_temp.ok((public.link_card(:'printed'::jsonb ->> 'cardNumber', :'printed'::jsonb ->> 'activationCode') ->> 'kind') = 'PHYSICAL', 'P-09 printed card linked');
select pg_temp.ok(jsonb_array_length(public.my_cards()) = 2, 'family manager sees 2 cards');
select pg_temp.act(:'gita');
select set_config('qf.printed', :'printed'::jsonb ->> 'cardNumber', false);
do $$ begin perform public.link_card(current_setting('qf.printed'), '000000'); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%wrong%', 'wrong activation code refused'); end $$;
select pg_temp.act(:'sita');
select public.unlink_card((select id from public.cards where card_number = :'printed'::jsonb ->> 'cardNumber'));
select pg_temp.ok(jsonb_array_length(public.my_cards()) = 1, 'unlinked card leaves the account');
select pg_temp.act(:'bikash');
select public.replace_my_card(:'bik_card');
select pg_temp.ok((public.my_cards() -> 0 ->> 'discountType') = 'STUDENT' and (public.my_cards() -> 0 ->> 'id') <> :'bik_card', 'P-10 replacement keeps the discount');
select id as bik_card, card_number as bik_num from public.cards where owner_id = :'bikash' and status = 'ACTIVE' \gset

-- ===== suspicious activity (A-12)
select pg_temp.act(:'cond');
select (public.start_run('vh-1', 'UP') -> 'run' ->> 'id') as run1 \gset
select public.process_scan('f1', :'run1', :'bik_num', 'AUTO', true);
select pg_temp.act(:'cond2');
select (public.start_run('vh-3', 'UP') -> 'run' ->> 'id') as run2 \gset
select public.process_scan('f2', :'run2', :'bik_num', 'AUTO', true);
select pg_temp.act(:'admin');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(public.list_flags('OPEN')) f where f ->> 'kind' = 'IMPOSSIBLE_TRAVEL'), 'A-12 two buses in 5 minutes is flagged');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(public.list_flags('OPEN')) f where f ->> 'kind' = 'LARGE_CORRECTION'), 'large correction is flagged');
select public.resolve_flag((select (f ->> 'id')::uuid from jsonb_array_elements(public.list_flags('OPEN')) f where f ->> 'kind' = 'IMPOSSIBLE_TRAVEL'), 'BLOCK_CARD');
select pg_temp.ok((select status from public.cards where id = :'bik_card') = 'BLOCKED', 'flag action blocks the card');

-- ===== manual adjustment (A-08)
do $$ begin perform public.adjust_balance((select id from public.cards where card_number like '9779%' limit 1), 100, 'x'); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%reason%', 'A-08 needs a reason'); end $$;
do $$ begin perform public.adjust_balance((select c.id from public.cards c join public.profiles p on p.id = c.owner_id where p.phone = '9800000011'), -10000, 'Reverse wrong top-up'); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%overdraft%', 'A-08 cannot go below the overdraft limit'); end $$;
select pg_temp.ok((select type from public.ledger_entries where card_id = :'gita_card' order by created_at desc limit 1) = 'ADJUSTMENT', 'adjustment is a ledger entry');

-- ===== settlement (F-05) and operator manager (F-06)
do $$ begin perform public.generate_settlement((now() at time zone 'Asia/Kathmandu')::date); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%finished%', 'today cannot be settled yet'); end $$;
select pg_temp.owner();
update public.journeys set exited_at = exited_at - interval '1 day', boarded_at = boarded_at - interval '1 day' where status <> 'OPEN';
select pg_temp.act(:'admin');
select public.list_settlements() -> 0 as st \gset
select pg_temp.ok((:'st'::jsonb ->> 'status') = 'DRAFT' and (:'st'::jsonb ->> 'date')::date = (now() at time zone 'Asia/Kathmandu')::date - 1, 'F-05 yesterday drafted automatically');
select pg_temp.ok((:'st'::jsonb ->> 'totalNetPaisa')::bigint = (select coalesce(sum(fare_paisa), 0) from public.journeys where status <> 'OPEN'), 'settlement total equals charged fares');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'st'::jsonb -> 'lines') l where l ->> 'operatorId' = 'op-bagmati' and (l ->> 'freeRidePaisa')::int = 2500), 'free ride shown in the settlement');
select public.approve_settlement((:'st'::jsonb ->> 'id')::uuid);
do $$ begin perform public.generate_settlement((now() at time zone 'Asia/Kathmandu')::date - 1); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%locked%', 'approved day is locked'); end $$;
select pg_temp.owner();
do $$ begin update public.settlements set total_net_paisa = 0; raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%locked%', 'locked even for the database owner'); end $$;
select pg_temp.act(:'admin');
do $$ begin perform public.set_role('9800000005', 'OPERATOR_MANAGER'); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%bus company%', 'manager needs a bus company'); end $$;
select public.set_role('9800000005', 'OPERATOR_MANAGER', 'op-bagmati');
select pg_temp.act(:'mgr');
select public.operator_overview() as ov \gset
select pg_temp.ok((:'ov'::jsonb -> 'operator' ->> 'id') = 'op-bagmati' and jsonb_array_length(:'ov'::jsonb -> 'vehicles') = 2, 'F-06 manager sees own buses');
select pg_temp.ok(jsonb_array_length(:'ov'::jsonb -> 'settlements' -> 0 -> 'lines') = 1, 'manager sees only own settlement line');
do $$ begin perform public.list_settlements(); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%permission%', 'manager cannot see other companies'); end $$;

-- ===== route simulation (A-14)
select pg_temp.act(:'admin');
select public.start_simulation('rt-kalanki-koteshwor', 'UP', 30) ->> 'id' as sim \gset
select pg_temp.owner();
update public.simulations set started_at = now() - interval '2 minutes';
set role anon;
select pg_temp.ok(exists (select 1 from jsonb_array_elements(public.live_buses(null)) b where b ->> 'source' = 'SIM' and abs((b ->> 'progressM')::numeric - 1000) < 5), 'A-14 simulated bus 1 km along after 2 min at 30 km/h');
reset role;
select pg_temp.act(:'admin');
select public.stop_simulation(:'sim');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.live_buses(null)) b where b ->> 'source' = 'SIM'), 'simulation stopped');

-- ===== ledger integrity after everything
select pg_temp.owner();
select pg_temp.ok(not exists (
  select 1 from public.cards c where c.balance_paisa <> coalesce((select sum(amount_paisa) from public.ledger_entries l where l.card_id = c.id), 0)
), 'every balance equals the sum of its ledger');
\echo ALL ROUND 2 SQL TESTS PASSED
