\set ON_ERROR_STOP 1
\set QUIET 1
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if not coalesce(c, false) then raise exception 'ASSERT FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;

-- register users the way the app does: request OTP -> verify -> auth signUp (trigger makes profile + card)
create or replace function pg_temp.reg(p_phone text, p_name text) returns uuid language plpgsql as $$
declare c text; v uuid;
begin
  c := (public.request_otp(p_phone, 'REGISTER')) ->> 'demoCode';
  perform pg_temp.ok((public.verify_otp(p_phone, 'REGISTER', c) ->> 'ok')::boolean, 'OTP verified for ' || p_phone);
  insert into auth.users (email, raw_user_meta_data) values (p_phone || '@phone.quickfare.app', jsonb_build_object('phone', p_phone, 'full_name', p_name)) returning id into v;
  return v;
end $$;

select pg_temp.reg('9800000001', 'Admin User') as admin \gset
select pg_temp.reg('9800000002', 'Cashier') as cashier \gset
select pg_temp.reg('9800000003', 'Ram Conductor') as cond \gset
select pg_temp.reg('9800000010', 'Sita Passenger') as sita \gset
select pg_temp.reg('9800000011', 'Gita Passenger') as gita \gset
select public.qf_promote('9800000001', 'ADMIN'), public.qf_promote('9800000002', 'CASHIER'), public.qf_promote('9800000003', 'CONDUCTOR');

-- signup without OTP must fail (TC: P-01)
do $$ begin
  insert into auth.users (email, raw_user_meta_data) values ('x@phone.quickfare.app', '{"phone":"9812345678","full_name":"No Otp"}');
  raise exception 'should have failed';
exception when others then perform pg_temp.ok(sqlerrm like '%not verified%', 'signup without verified OTP refused'); end $$;
-- duplicate phone OTP refused (TC-02)
do $$ begin perform public.request_otp('9800000010', 'REGISTER'); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%already registered%', 'TC-02 duplicate phone refused'); end $$;

select id as sita_card, card_number as sita_num from public.cards where owner_id = :'sita' \gset
select id as gita_card from public.cards where owner_id = :'gita' \gset
select pg_temp.ok((select balance_paisa from public.cards where id = :'sita_card') = 0, 'TC-01 new digital card has Rs. 0');

-- ===== act as ADMIN: assign conductor to vehicle
set role authenticated;
select set_config('request.jwt.claim.sub', :'admin', false);
select public.save_vehicle(jsonb_build_object('id','vh-1','regNo','Ba 2 Kha 1101','operatorId','op-bagmati','routeId','rt-kalanki-koteshwor','capacity',45,'active',true,'conductorIds',jsonb_build_array(:'cond')));
select pg_temp.ok(jsonb_array_length(public.list_staff()) = 3, 'admin lists 3 staff');

-- ===== CASHIER top-ups (TC-09, TC-10)
select set_config('request.jwt.claim.sub', :'cashier', false);
select pg_temp.ok((public.cash_topup(:'sita_card', 50000) ->> 'balancePaisa')::bigint = 50000, 'TC-09 cash top-up Rs. 500');
select public.cash_topup(:'gita_card', 1500);
do $$ begin perform public.cash_topup((select id from public.cards where owner_id = current_setting('request.jwt.claim.sub')::uuid limit 1), 1); exception when others then null; end $$;
do $$ begin perform public.cash_topup((select c.id from public.cards c join public.profiles p on p.id = c.owner_id where p.phone='9800000010'), 500000); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%at most%', 'TC-10 max balance enforced'); end $$;
select pg_temp.ok(jsonb_array_length(public.find_cards('98000000')) >= 2, 'cashier finds cards by phone');

-- ===== PASSENGER: RLS and permissions
select set_config('request.jwt.claim.sub', :'sita', false);
select pg_temp.ok((select count(*) from public.cards) = 1, 'RLS: passenger sees only own card');
select pg_temp.ok((select count(*) from public.ledger_entries) = 1, 'RLS: passenger sees only own ledger');
do $$ begin perform public.cash_topup(gen_random_uuid(), 1000); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%permission%', 'passenger cannot call cash_topup'); end $$;
do $$ begin update public.cards set balance_paisa = 999999; raise exception 'x';
exception when insufficient_privilege then perform pg_temp.ok(true, 'passenger cannot change balances directly'); end $$;
do $$ begin perform public.my_vehicles(); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%permission%', 'TC-08 passenger cannot use the validator'); end $$;
select public.issue_qr_token(:'sita_card') ->> 'token' as tok1 \gset

-- ===== CONDUCTOR: run and scans
select set_config('request.jwt.claim.sub', :'cond', false);
select (public.start_run('vh-1', 'UP') -> 'run' ->> 'id') as run \gset
select public.process_scan('s1', :'run', :'tok1', 'AUTO', false) as r1 \gset
select pg_temp.ok((:'r1'::jsonb ->> 'code') = 'OK_BOARDED', 'TC-13 tap-in boards');
select public.process_scan('s1', :'run', :'tok1', 'AUTO', false) as r1b \gset
select pg_temp.ok(:'r1b'::jsonb = :'r1'::jsonb, 'TC-19 same scanId returns the original result');
select public.process_scan('s2', :'run', :'tok1', 'AUTO', false) as r2 \gset
select pg_temp.ok((:'r2'::jsonb ->> 'alreadyScanned')::boolean and (:'r2'::jsonb ->> 'code') = 'OK_BOARDED', 'TC-18 repeat within 10 s is Already scanned');
select public.step_stop(:'run', 1), public.step_stop(:'run', 1), public.step_stop(:'run', 1), public.step_stop(:'run', 1);
select pg_temp.ok((public.step_stop(:'run', 1) -> 'run' ->> 'currentSeq')::int = 6, 'step forward');
select pg_temp.ok((public.step_stop(:'run', -1) -> 'run' ->> 'currentSeq')::int = 5, 'TC-22 undo goes back one stop');
reset role;
update public.scans set created_at = created_at - interval '20 seconds';  -- move past the 10-second window
set role authenticated;
select public.process_scan('s3', :'run', :'tok1', 'AUTO', false) as r3 \gset
select pg_temp.ok((:'r3'::jsonb ->> 'code') = 'USED_CODE', 'reused (screenshot) QR code rejected');
select set_config('request.jwt.claim.sub', :'sita', false);
select public.issue_qr_token(:'sita_card') ->> 'token' as tok2 \gset
select set_config('request.jwt.claim.sub', :'cond', false);
select public.process_scan('s4', :'run', :'tok2', 'AUTO', false) as r4 \gset
select pg_temp.ok((:'r4'::jsonb ->> 'code') = 'OK_FARE' and (:'r4'::jsonb ->> 'farePaisa')::int = 2500, 'TC-14 4 km fare Rs. 25.00 (got ' || (:'r4'::jsonb ->> 'farePaisa') || ')');
select pg_temp.ok((:'r4'::jsonb ->> 'balancePaisa')::int = 47500, 'balance after fare is Rs. 475');

-- expired token (TC-12): forge an old but correctly signed token as the database owner
reset role;
select 'QF1.' || :'sita_card' || '.' || ms || '.' || 'abcd1234abcd1234' || '.' ||
  left(encode(extensions.hmac(:'sita_card' || '.' || ms || '.abcd1234abcd1234', (select value from public.app_secrets), 'sha256'), 'hex'), 32) as oldtok
from (select ((extract(epoch from now()) - 60) * 1000)::bigint as ms) x \gset
update public.scans set created_at = created_at - interval '20 seconds';
set role authenticated;
select public.process_scan('s5', :'run', :'oldtok', 'AUTO', false) as r5 \gset
select pg_temp.ok((:'r5'::jsonb ->> 'code') = 'EXPIRED_CODE', 'TC-12 QR older than 45 s rejected');
select public.process_scan('s6', :'run', 'QF1.' || :'sita_card' || '.1.aa.bb', 'AUTO', false) as r6 \gset
select pg_temp.ok((:'r6'::jsonb ->> 'code') = 'INVALID_CODE', 'forged signature rejected');

-- low balance (TC-20): Gita has Rs. 15
select set_config('request.jwt.claim.sub', :'gita', false);
select public.issue_qr_token(:'gita_card') ->> 'token' as gtok \gset
select set_config('request.jwt.claim.sub', :'cond', false);
select public.process_scan('s7', :'run', :'gtok', 'AUTO', false) as r7 \gset
select pg_temp.ok((:'r7'::jsonb ->> 'code') = 'LOW_BALANCE' and (:'r7'::jsonb ->> 'requiredPaisa')::int = 2000, 'TC-20 low balance shows Rs. 20 needed');

-- manual entry: board Sita again, then end trip -> auto-close with penalty (TC-23)
select public.process_scan('s8', :'run', :'sita_num', 'AUTO', true) as r8 \gset
select pg_temp.ok((:'r8'::jsonb ->> 'code') = 'OK_BOARDED', 'C-09 manual card number boards');
select public.process_scan('s9', :'run', '1234123412341234', 'AUTO', true) as r9 \gset
select pg_temp.ok((:'r9'::jsonb ->> 'code') = 'INVALID_CARD_NUMBER', 'bad card number rejected');
select pg_temp.ok((public.end_run(:'run') ->> 'autoClosed')::int = 1, 'TC-23 end trip auto-closes 1 open journey');
do $$ begin perform public.step_stop((select id from public.trip_runs limit 1), 1); raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%ended%', 'ended run is locked'); end $$;

-- ===== ledger integrity (NFR-03) and append-only (A-13)
reset role;
select pg_temp.ok(not exists (
  select 1 from public.cards c where c.balance_paisa <> coalesce((select sum(amount_paisa) from public.ledger_entries l where l.card_id = c.id), 0)
), 'every balance equals the sum of its ledger');
select pg_temp.ok((select balance_paisa from public.cards where id = :'sita_card') = 50000 - 2500 - 4500, 'Sita balance after fare and penalty is Rs. 430');
do $$ begin update public.ledger_entries set amount_paisa = 0; raise exception 'x';
exception when others then perform pg_temp.ok(sqlerrm like '%cannot be changed%', 'ledger is append-only even for the owner'); end $$;

-- ===== disputes, applications, admin card actions, reports
set role authenticated;
select set_config('request.jwt.claim.sub', :'sita', false);
select (public.my_trips(:'sita_card', 10, 0) -> 'rows' -> 1 ->> 'id') as trip \gset
select pg_temp.ok((public.my_trips(:'sita_card', 10, 0) ->> 'total')::int = 2, 'trip history has 2 trips');
select public.report_dispute(:'trip', 'Got off one stop earlier');
select (public.apply_for_card('Ama', '', 'Ratnapark counter') ->> 'id') as app \gset
select set_config('request.jwt.claim.sub', :'admin', false);
select (public.list_disputes('OPEN') -> 0 ->> 'id') as disp \gset
select public.resolve_dispute(:'disp', 500, 'Refunded Rs. 5');
select pg_temp.ok(public.review_application(:'app', true, '') ->> 'qrPayload' like 'QFP.%', 'TC-06 approved application issues a printed card');
select pg_temp.ok(jsonb_array_length(public.generate_card_batch(3)) = 3, 'A-04 batch of 3 cards');
select pg_temp.ok((select count(*) from public.cards where qr_hash is not null and owner_id is null) = 3, 'batch stores only hashes');
select public.admin_card_action(:'gita_card', 'REPLACE', 'Lost card');
select pg_temp.ok((public.dashboard() ->> 'openDisputes')::int = 0, 'dashboard works');
select pg_temp.ok(jsonb_array_length(public.reports(current_date - 1, current_date + 1, null, null) -> 'revenueByDay') = 1, 'reports work');
select public.reports(current_date - 1, current_date + 1, null, null) -> 'revenueByDay' -> 0 as rep \gset
\echo :rep
select pg_temp.ok((select count(*) from public.audit_log) >= 5, 'audit log has entries');

-- ===== payments idempotency (E-03)
select set_config('request.jwt.claim.sub', :'sita', false);
select (public.start_recharge(:'sita_card', 20000, 'ESEWA') ->> 'paymentId') as pay \gset
reset role;
set role service_role;
select public.qf_settle_payment(:'pay', 'SUCCESS', null, '{}'), public.qf_settle_payment(:'pay', 'SUCCESS', null, '{}');
reset role;
select pg_temp.ok((select count(*) from public.ledger_entries where payment_id = :'pay') = 1, 'TC-11 duplicate settlement credits once');

-- ===== password reset
select (public.request_otp('9800000010', 'RESET') ->> 'demoCode') as rc \gset
select pg_temp.ok((public.reset_password('9800000010', :'rc', 'newpassword1') ->> 'ok')::boolean, 'password reset with OTP');
select pg_temp.ok((public.verify_otp('9800000011', 'REGISTER', '000000') ->> 'ok') = 'false', 'wrong OTP returns ok=false');

-- anon can read the map but not cards
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.ok(jsonb_typeof(public.live_buses(null)) = 'array', 'anon reads live buses');
select pg_temp.ok((select count(*) from public.cards) = 0, 'anon sees no cards');
reset role;
\echo ALL SQL TESTS PASSED
