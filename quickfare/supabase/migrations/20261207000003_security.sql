-- Row Level Security: the browser can only read what each role is allowed to see.
-- All money changes go through the SECURITY DEFINER functions, never direct writes.

create or replace function public.qf_has_role(p_roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = any (p_roles));
$$;

alter table public.profiles enable row level security;
alter table public.otp_codes enable row level security;
alter table public.app_secrets enable row level security;
alter table public.operators enable row level security;
alter table public.stops enable row level security;
alter table public.routes enable row level security;
alter table public.route_stops enable row level security;
alter table public.vehicles enable row level security;
alter table public.vehicle_conductors enable row level security;
alter table public.fare_configs enable row level security;
alter table public.cards enable row level security;
alter table public.payments enable row level security;
alter table public.trip_runs enable row level security;
alter table public.stop_events enable row level security;
alter table public.journeys enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.scans enable row level security;
alter table public.qr_nonces enable row level security;
alter table public.vehicle_positions enable row level security;
alter table public.card_applications enable row level security;
alter table public.disputes enable row level security;
alter table public.audit_log enable row level security;

-- Public network data (live map works without login)
create policy "anyone reads operators" on public.operators for select using (true);
create policy "anyone reads stops" on public.stops for select using (true);
create policy "anyone reads routes" on public.routes for select using (true);
create policy "anyone reads route stops" on public.route_stops for select using (true);
create policy "anyone reads vehicles" on public.vehicles for select using (true);
create policy "logged in reads fare rules" on public.fare_configs for select to authenticated using (true);

-- Admin edits network data directly (audited by triggers); routes and vehicles go through save_route / save_vehicle
create policy "admin writes operators" on public.operators for all to authenticated using (public.qf_has_role(array['ADMIN'])) with check (public.qf_has_role(array['ADMIN']));
create policy "admin writes stops" on public.stops for all to authenticated using (public.qf_has_role(array['ADMIN'])) with check (public.qf_has_role(array['ADMIN']));
create policy "admin adds fare rules" on public.fare_configs for insert to authenticated with check (public.qf_has_role(array['ADMIN']));

-- People
create policy "read own profile" on public.profiles for select to authenticated
  using (id = auth.uid() or public.qf_has_role(array['ADMIN', 'CASHIER']));
create policy "conductor reads own vehicles" on public.vehicle_conductors for select to authenticated
  using (conductor_id = auth.uid() or public.qf_has_role(array['ADMIN']));

-- Cards and money: owners read their own, staff read all
create policy "read own cards" on public.cards for select to authenticated
  using (owner_id = auth.uid() or public.qf_has_role(array['ADMIN', 'CASHIER']));
create policy "read own ledger" on public.ledger_entries for select to authenticated
  using (exists (select 1 from public.cards c where c.id = card_id and c.owner_id = auth.uid()) or public.qf_has_role(array['ADMIN', 'CASHIER']));
create policy "read own payments" on public.payments for select to authenticated
  using (payer_id = auth.uid() or public.qf_has_role(array['ADMIN', 'CASHIER']));
create policy "read own journeys" on public.journeys for select to authenticated
  using (exists (select 1 from public.cards c where c.id = card_id and c.owner_id = auth.uid()) or public.qf_has_role(array['ADMIN']));
create policy "read own runs" on public.trip_runs for select to authenticated
  using (conductor_id = auth.uid() or public.qf_has_role(array['ADMIN']));
create policy "read own applications" on public.card_applications for select to authenticated
  using (applicant_id = auth.uid() or public.qf_has_role(array['ADMIN']));
create policy "read own disputes" on public.disputes for select to authenticated
  using (user_id = auth.uid() or public.qf_has_role(array['ADMIN']));
create policy "admin reads audit log" on public.audit_log for select to authenticated
  using (public.qf_has_role(array['ADMIN']));
-- otp_codes, app_secrets, scans, qr_nonces, stop_events, vehicle_positions: no policies = no direct access.

-- Direct table writes are blocked except the admin policies above.
revoke insert, update, delete on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to anon, authenticated;
grant insert, update, delete on public.operators, public.stops to authenticated;
grant insert on public.fare_configs to authenticated;
revoke all on public.app_secrets, public.otp_codes, public.scans, public.qr_nonces from anon, authenticated;

-- Functions: only the API functions can be called from the app.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.request_otp(text, text) to anon, authenticated;
grant execute on function public.verify_otp(text, text, text) to anon, authenticated;
grant execute on function public.reset_password(text, text, text) to anon, authenticated;
grant execute on function public.live_buses(text) to anon, authenticated;

grant execute on function
  public.issue_qr_token(uuid), public.my_trips(uuid, int, int), public.block_card(uuid), public.unblock_card(uuid, text),
  public.apply_for_card(text, text, text), public.report_dispute(uuid, text), public.start_recharge(uuid, bigint, text),
  public.get_receipt(uuid),
  public.my_vehicles(), public.my_active_run(), public.start_run(text, text), public.step_stop(uuid, int), public.end_run(uuid),
  public.post_position(uuid, double precision, double precision), public.process_scan(text, uuid, text, text, boolean),
  public.find_cards(text), public.cash_topup(uuid, bigint), public.admin_card_action(uuid, text, text),
  public.save_route(jsonb), public.save_vehicle(jsonb), public.list_vehicles(), public.list_staff(), public.set_role(text, text),
  public.list_applications(text), public.review_application(uuid, boolean, text), public.generate_card_batch(int),
  public.list_disputes(text), public.resolve_dispute(uuid, bigint, text), public.reports(date, date, text, text), public.dashboard()
to authenticated;

-- RLS policies call this helper, so logged-in users must be able to run it.
grant execute on function public.qf_has_role(text[]) to anon, authenticated;
-- Edge functions use the service role for payment settlement.
grant execute on function public.qf_settle_payment(uuid, text, text, jsonb) to service_role;

-- Live updates for balances and the bus map
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.cards, public.ledger_entries, public.vehicle_positions, public.trip_runs;
  end if;
end $$;
