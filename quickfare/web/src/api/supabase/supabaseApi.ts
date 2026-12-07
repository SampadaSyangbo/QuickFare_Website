// Supabase mode: data in Postgres, money logic in SQL functions (supabase/migrations),
// payments through edge functions (supabase/functions). Phone numbers log in through
// Supabase Auth using an internal email address: <phone>@phone.quickfare.app
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  Api, CardDetail, DashboardStats, DiscountApplicationView, FreeRideStatus, LiveBus, OperatorOverview, Paged, PrintableCard,
  QrToken, RechargeStart, Receipt, ReportFilter, Reports, RunView, StaffView, TripView,
} from '../types';
import type {
  AuditEntry, Card, CardApplication, Correction, Direction, DiscountApplication, DiscountType, Dispute, FareConfig, Gateway,
  LedgerEntry, Operator, Profile, Role, Route, RouteStop, ScanMode, ScanResult, Settlement, Simulation, Stop, SuspiciousFlag, Vehicle,
} from '../../core/types';
import { uuid } from '../../core/crypto';
import { ApiError, normalisePhone } from '../util';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const phoneEmail = (phone: string) => `${phone}@phone.quickfare.app`;

const toProfile = (r: Row): Profile => ({
  id: r.id, fullName: r.full_name, phone: r.phone, role: r.role, operatorId: r.operator_id ?? null, createdAt: r.created_at,
});
const toLedger = (r: Row): LedgerEntry => ({
  id: r.id, cardId: r.card_id, type: r.type, amountPaisa: Number(r.amount_paisa), balanceAfterPaisa: Number(r.balance_after_paisa),
  note: r.note, journeyId: r.journey_id, paymentId: r.payment_id, createdBy: r.created_by, createdAt: r.created_at,
});
const toStop = (r: Row): Stop => ({ id: r.id, nameEn: r.name_en, nameNe: r.name_ne, lat: r.lat, lng: r.lng });
const toFare = (r: Row): FareConfig => ({
  id: r.id, baseFarePaisa: Number(r.base_fare_paisa), perKmPaisa: Number(r.per_km_paisa), minFarePaisa: Number(r.min_fare_paisa),
  maxFarePaisa: Number(r.max_fare_paisa), penaltyFarePaisa: Number(r.penalty_fare_paisa), rounding: r.rounding,
  minBoardingPaisa: Number(r.min_boarding_paisa), overdraftLimitPaisa: Number(r.overdraft_limit_paisa),
  maxBalancePaisa: Number(r.max_balance_paisa), studentDiscountPct: Number(r.student_discount_pct), seniorDiscountPct: Number(r.senior_discount_pct),
  freeRideMode: r.free_ride_mode, freeRideThresholdPaisa: Number(r.free_ride_threshold_paisa), freeRideMaxPaisa: Number(r.free_ride_max_paisa),
  correctionMaxPerMonth: Number(r.correction_max_per_month), correctionWindowDays: Number(r.correction_window_days),
  correctionReviewAbovePaisa: Number(r.correction_review_above_paisa), effectiveFrom: r.effective_from, createdAt: r.created_at,
});

/** "data:image/jpeg;base64,..." -> Blob for the storage upload */
function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(',');
  const type = /data:([^;]+)/.exec(head)?.[1] ?? 'image/jpeg';
  const bin = atob(body ?? '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
const toApp = (r: Row): CardApplication => ({
  id: r.id, applicantId: r.applicant_id, holderName: r.holder_name, holderPhone: r.holder_phone, pickupOffice: r.pickup_office,
  status: r.status, rejectReason: r.reject_reason, cardId: r.card_id, createdAt: r.created_at,
});
const toAudit = (r: Row): AuditEntry => ({
  id: String(r.id), actorId: r.actor_id, actorName: r.actor_name, action: r.action, entity: r.entity, entityId: r.entity_id,
  before: r.before, after: r.after, reason: r.reason, at: r.at,
});

export class SupabaseApi implements Api {
  mode = 'supabase' as const;
  private sb: SupabaseClient;
  private profileCache: Profile | null = null;

  constructor(url: string, anonKey: string) {
    this.sb = createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    this.sb.auth.onAuthStateChange(() => {
      this.profileCache = null;
    });
  }

  private fail(error: { message: string } | null): void {
    if (error) throw new ApiError(error.message.replace(/^.*?ERROR:\s*/, ''));
  }

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await this.sb.rpc(fn, args);
    this.fail(error);
    return data as T;
  }

  private async uid(): Promise<string> {
    const { data } = await this.sb.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw new ApiError('Please log in first');
    return id;
  }

  private async fn<T>(name: string, body: unknown): Promise<T> {
    const { data, error } = await this.sb.functions.invoke(name, { body });
    if (error) {
      let msg = error.message;
      try {
        const ctx = (error as { context?: Response }).context;
        if (ctx) msg = (await ctx.json()).error ?? msg;
      } catch {
        /* keep the original message */
      }
      throw new ApiError(msg);
    }
    if (data?.error) throw new ApiError(data.error);
    return data as T;
  }

  // ================================================================ auth
  async currentUser(): Promise<Profile | null> {
    if (this.profileCache) return this.profileCache;
    const { data } = await this.sb.auth.getSession();
    if (!data.session) return null;
    const { data: p, error } = await this.sb.from('profiles').select('*').eq('id', data.session.user.id).maybeSingle();
    this.fail(error);
    this.profileCache = p ? toProfile(p) : null;
    return this.profileCache;
  }

  requestOtp(phone: string, purpose: 'REGISTER' | 'RESET' | 'UNBLOCK') {
    return this.rpc<{ demoCode: string | null }>('request_otp', { p_phone: normalisePhone(phone), p_purpose: purpose });
  }

  async register(input: { fullName: string; phone: string; password: string; otp: string }): Promise<Profile> {
    const phone = normalisePhone(input.phone);
    if (input.fullName.trim().length < 2) throw new ApiError('Please enter your full name');
    if (input.password.length < 8) throw new ApiError('Password must be at least 8 characters');
    const check = await this.rpc<{ ok: boolean; message?: string }>('verify_otp', { p_phone: phone, p_purpose: 'REGISTER', p_code: input.otp });
    if (!check.ok) throw new ApiError(check.message ?? 'Wrong OTP');
    const { data, error } = await this.sb.auth.signUp({
      email: phoneEmail(phone), password: input.password, options: { data: { phone, full_name: input.fullName.trim() } },
    });
    this.fail(error);
    if (!data.session) throw new ApiError('Account created, but Supabase wants an email confirmation. Turn off "Confirm email" in Supabase Auth settings (see README).');
    const p = await this.currentUser();
    if (!p) throw new ApiError('Account created but the profile was not found');
    return p;
  }

  async login(phone: string, password: string): Promise<Profile> {
    const { error } = await this.sb.auth.signInWithPassword({ email: phoneEmail(normalisePhone(phone)), password });
    if (error) throw new ApiError('Wrong phone number or password');
    this.profileCache = null;
    const p = await this.currentUser();
    if (!p) throw new ApiError('Profile not found');
    return p;
  }

  async logout() {
    await this.sb.auth.signOut();
    this.profileCache = null;
  }

  async resetPassword(phone: string, otp: string, newPassword: string) {
    const r = await this.rpc<{ ok: boolean; message?: string }>('reset_password', { p_phone: normalisePhone(phone), p_code: otp, p_new_password: newPassword });
    if (!r.ok) throw new ApiError(r.message ?? 'Wrong OTP');
  }

  // ================================================================ passenger
  myCards(): Promise<Card[]> {
    return this.rpc<Card[]>('my_cards'); // includes the active discount
  }

  issueQrToken(cardId: string) {
    return this.rpc<QrToken>('issue_qr_token', { p_card: cardId });
  }

  async ledger(cardId: string, page: number, size: number): Promise<Paged<LedgerEntry>> {
    return this.cardLedger(cardId, page, size);
  }

  trips(cardId: string, page: number, size: number) {
    return this.rpc<Paged<TripView>>('my_trips', { p_card: cardId, p_limit: size, p_offset: page * size });
  }

  async blockCard(cardId: string) {
    await this.rpc('block_card', { p_card: cardId });
  }

  async unblockCard(cardId: string, password: string, otp: string) {
    const me = await this.currentUser();
    if (!me) throw new ApiError('Please log in first');
    const { error } = await this.sb.auth.signInWithPassword({ email: phoneEmail(me.phone), password });
    if (error) throw new ApiError('Wrong password');
    const r = await this.rpc<{ ok: boolean; message?: string }>('unblock_card', { p_card: cardId, p_code: otp });
    if (!r.ok) throw new ApiError(r.message ?? 'Wrong OTP');
  }

  applyForCard(input: { holderName: string; holderPhone: string; pickupOffice: string }) {
    return this.rpc<CardApplication>('apply_for_card', { p_holder: input.holderName, p_holder_phone: input.holderPhone, p_office: input.pickupOffice });
  }

  async myApplications(): Promise<CardApplication[]> {
    const id = await this.uid();
    const { data, error } = await this.sb.from('card_applications').select('*').eq('applicant_id', id).order('created_at', { ascending: false });
    this.fail(error);
    return (data ?? []).map(toApp);
  }

  reportDispute(journeyId: string, note: string) {
    return this.rpc<Dispute>('report_dispute', { p_journey: journeyId, p_note: note });
  }

  startRecharge(cardId: string, amountPaisa: number, gateway: Gateway) {
    return this.fn<RechargeStart>('payment-init', { cardId, amountPaisa, gateway });
  }

  async demoGatewayCallback(): Promise<void> {
    throw new ApiError('The demo gateway only exists in local demo mode');
  }

  confirmRecharge(params: Record<string, string>) {
    return this.fn<Receipt>('payment-verify', { paymentId: params.paymentId });
  }

  getReceipt(paymentId: string) {
    return this.rpc<Receipt>('get_receipt', { p_payment: paymentId });
  }

  // ================================================================ round 2: passenger
  linkCard(cardNumber: string, activationCode: string) {
    return this.rpc<Card>('link_card', { p_card_number: cardNumber, p_activation: activationCode });
  }

  async unlinkCard(cardId: string) {
    await this.rpc('unlink_card', { p_card: cardId });
  }

  replaceMyCard(cardId: string) {
    return this.rpc<PrintableCard | null>('replace_my_card', { p_card: cardId });
  }

  /** The ID picture goes to the private "discount-ids" bucket under the user's own folder. */
  async applyDiscount(input: { cardId: string; type: DiscountType; idNumber: string; institution: string; expiryDate: string; photo: string }) {
    if (!input.photo.startsWith('data:image/')) throw new ApiError('Please add a photo of the ID card');
    const path = `${await this.uid()}/${uuid()}.jpg`;
    const { error } = await this.sb.storage.from('discount-ids').upload(path, dataUrlToBlob(input.photo), { contentType: 'image/jpeg' });
    if (error) throw new ApiError(`Could not upload the picture: ${error.message}`);
    return this.rpc<DiscountApplication>('apply_discount', {
      p_card: input.cardId, p_type: input.type, p_id_number: input.idNumber, p_institution: input.institution,
      p_expiry: input.expiryDate || null, p_photo_path: path,
    });
  }

  myDiscountApplications() {
    return this.rpc<DiscountApplication[]>('my_discount_applications');
  }

  freeRideStatus(cardId: string) {
    return this.rpc<FreeRideStatus>('free_ride_status', { p_card: cardId });
  }

  correctTrip(journeyId: string, exitSeq: number) {
    return this.rpc<Correction>('correct_trip', { p_journey: journeyId, p_exit_seq: exitSeq });
  }

  // ================================================================ public
  async listStops(): Promise<Stop[]> {
    const { data, error } = await this.sb.from('stops').select('*').order('name_en');
    this.fail(error);
    return (data ?? []).map(toStop);
  }

  async listRoutes(): Promise<Route[]> {
    const [{ data: routes, error: e1 }, { data: rs, error: e2 }] = await Promise.all([
      this.sb.from('routes').select('*').order('code'),
      this.sb.from('route_stops').select('*').order('seq'),
    ]);
    this.fail(e1);
    this.fail(e2);
    return (routes ?? []).map((r: Row) => {
      const pick = (d: Direction): RouteStop[] =>
        (rs ?? []).filter((x: Row) => x.route_id === r.id && x.direction === d).map((x: Row) => ({ stopId: x.stop_id, seq: x.seq, cumM: x.cum_m }));
      return { id: r.id, code: r.code, name: r.name, stops: { UP: pick('UP'), DOWN: pick('DOWN') } };
    });
  }

  async listOperators(): Promise<Operator[]> {
    const { data, error } = await this.sb.from('operators').select('*').order('name');
    this.fail(error);
    return (data ?? []) as Operator[];
  }

  liveBuses(routeId?: string) {
    return this.rpc<LiveBus[]>('live_buses', { p_route: routeId ?? null });
  }

  // ================================================================ conductor
  myVehicles() {
    return this.rpc<Vehicle[]>('my_vehicles');
  }

  myActiveRun() {
    return this.rpc<RunView | null>('my_active_run');
  }

  startRun(vehicleId: string, direction: Direction) {
    return this.rpc<RunView>('start_run', { p_vehicle: vehicleId, p_direction: direction });
  }

  stepStop(runId: string, delta: 1 | -1) {
    return this.rpc<RunView>('step_stop', { p_run: runId, p_delta: delta });
  }

  processScan(input: { scanId: string; runId: string; payload: string; mode: ScanMode; manual: boolean }) {
    return this.rpc<ScanResult>('process_scan', {
      p_scan_id: input.scanId, p_run: input.runId, p_payload: input.payload, p_mode: input.mode, p_manual: input.manual,
    });
  }

  endRun(runId: string) {
    return this.rpc<{ autoClosed: number }>('end_run', { p_run: runId });
  }

  async postPosition(runId: string, lat: number, lng: number) {
    await this.rpc('post_position', { p_run: runId, p_lat: lat, p_lng: lng });
  }

  // ================================================================ cashier and admin
  findCards(query: string) {
    return this.rpc<CardDetail[]>('find_cards', { p_query: query });
  }

  async cardLedger(cardId: string, page: number, size: number): Promise<Paged<LedgerEntry>> {
    const { data, error, count } = await this.sb
      .from('ledger_entries').select('*', { count: 'exact' }).eq('card_id', cardId)
      .order('created_at', { ascending: false }).range(page * size, page * size + size - 1);
    this.fail(error);
    return { rows: (data ?? []).map(toLedger), total: count ?? 0 };
  }

  cashTopup(cardId: string, amountPaisa: number) {
    return this.rpc<Receipt>('cash_topup', { p_card: cardId, p_amount: amountPaisa });
  }

  adminCardAction(cardId: string, action: 'BLOCK' | 'UNBLOCK' | 'REPLACE', reason: string) {
    return this.rpc<PrintableCard | null>('admin_card_action', { p_card: cardId, p_action: action, p_reason: reason });
  }

  async listFareConfigs(): Promise<FareConfig[]> {
    const { data, error } = await this.sb.from('fare_configs').select('*').order('effective_from', { ascending: false });
    this.fail(error);
    return (data ?? []).map(toFare);
  }

  async addFareConfig(c: Omit<FareConfig, 'id' | 'createdAt'>): Promise<FareConfig> {
    const { data, error } = await this.sb.from('fare_configs').insert({
      base_fare_paisa: c.baseFarePaisa, per_km_paisa: c.perKmPaisa, min_fare_paisa: c.minFarePaisa, max_fare_paisa: c.maxFarePaisa,
      penalty_fare_paisa: c.penaltyFarePaisa, rounding: c.rounding, min_boarding_paisa: c.minBoardingPaisa,
      overdraft_limit_paisa: c.overdraftLimitPaisa, max_balance_paisa: c.maxBalancePaisa,
      student_discount_pct: c.studentDiscountPct, senior_discount_pct: c.seniorDiscountPct, free_ride_mode: c.freeRideMode,
      free_ride_threshold_paisa: c.freeRideThresholdPaisa, free_ride_max_paisa: c.freeRideMaxPaisa,
      correction_max_per_month: c.correctionMaxPerMonth, correction_window_days: c.correctionWindowDays,
      correction_review_above_paisa: c.correctionReviewAbovePaisa, effective_from: c.effectiveFrom,
    }).select().single();
    this.fail(error);
    return toFare(data!);
  }

  async saveStop(s: Omit<Stop, 'id'> & { id?: string }): Promise<Stop> {
    const row: Row = { name_en: s.nameEn.trim(), name_ne: s.nameNe.trim(), lat: s.lat, lng: s.lng };
    if (s.id) row.id = s.id;
    const { data, error } = await this.sb.from('stops').upsert(row).select().single();
    this.fail(error);
    return toStop(data!);
  }

  saveRoute(route: Omit<Route, 'id'> & { id?: string }) {
    return this.rpc<Route>('save_route', { p_route: route });
  }

  async saveOperator(op: Omit<Operator, 'id'> & { id?: string }): Promise<Operator> {
    const row: Row = { name: op.name.trim() };
    if (op.id) row.id = op.id;
    const { data, error } = await this.sb.from('operators').upsert(row).select().single();
    this.fail(error);
    return data as Operator;
  }

  listVehicles() {
    return this.rpc<Vehicle[]>('list_vehicles');
  }

  saveVehicle(v: Omit<Vehicle, 'id'> & { id?: string }) {
    return this.rpc<Vehicle>('save_vehicle', { p_vehicle: v });
  }

  listStaff() {
    return this.rpc<StaffView[]>('list_staff');
  }

  setRole(phone: string, role: Role, operatorId?: string) {
    return this.rpc<Profile>('set_role', { p_phone: phone, p_role: role, p_operator: operatorId ?? null });
  }

  listApplications(status?: CardApplication['status']) {
    return this.rpc<(CardApplication & { applicantName: string })[]>('list_applications', { p_status: status ?? null });
  }

  reviewApplication(id: string, approve: boolean, reason: string) {
    return this.rpc<PrintableCard | null>('review_application', { p_id: id, p_approve: approve, p_reason: reason });
  }

  generateCardBatch(count: number) {
    return this.rpc<PrintableCard[]>('generate_card_batch', { p_count: count });
  }

  listDisputes(status?: Dispute['status']) {
    return this.rpc<(Dispute & { trip: TripView | null; userName: string })[]>('list_disputes', { p_status: status ?? null });
  }

  async resolveDispute(id: string, refundPaisa: number, resolution: string) {
    await this.rpc('resolve_dispute', { p_id: id, p_refund: refundPaisa, p_resolution: resolution });
  }

  // ================================================================ round 2: admin and operator
  async listDiscountApplications(status?: DiscountApplication['status']) {
    const rows = await this.rpc<DiscountApplicationView[]>('list_discount_applications', { p_status: status ?? null });
    const paths = rows.map((r) => r.photo);
    if (paths.length) {
      const { data } = await this.sb.storage.from('discount-ids').createSignedUrls(paths, 600);
      for (const r of rows) r.photoUrl = data?.find((d: { path: string | null; signedUrl: string }) => d.path === r.photo)?.signedUrl ?? '';
    }
    return rows;
  }

  async reviewDiscount(id: string, approve: boolean, reason: string) {
    await this.rpc('review_discount', { p_id: id, p_approve: approve, p_reason: reason });
  }

  listCorrections(status?: Correction['status']) {
    return this.rpc<(Correction & { trip: TripView | null; userName: string })[]>('list_corrections', { p_status: status ?? null });
  }

  async reviewCorrection(id: string, approve: boolean) {
    await this.rpc('review_correction', { p_id: id, p_approve: approve });
  }

  listFlags(status?: SuspiciousFlag['status']) {
    return this.rpc<(SuspiciousFlag & { cardNumber: string; holderName: string })[]>('list_flags', { p_status: status ?? null });
  }

  async resolveFlag(id: string, action: 'DISMISS' | 'BLOCK_CARD') {
    await this.rpc('resolve_flag', { p_id: id, p_action: action });
  }

  async adjustBalance(cardId: string, amountPaisa: number, reason: string) {
    await this.rpc('adjust_balance', { p_card: cardId, p_amount: amountPaisa, p_reason: reason });
  }

  listSettlements() {
    return this.rpc<Settlement[]>('list_settlements');
  }

  generateSettlement(date: string) {
    return this.rpc<Settlement>('generate_settlement', { p_date: date });
  }

  async approveSettlement(id: string) {
    await this.rpc('approve_settlement', { p_id: id });
  }

  listSimulations() {
    return this.rpc<Simulation[]>('list_simulations');
  }

  startSimulation(routeId: string, direction: Direction, speedKmh: number) {
    return this.rpc<Simulation>('start_simulation', { p_route: routeId, p_direction: direction, p_speed: speedKmh });
  }

  async stopSimulation(id: string) {
    await this.rpc('stop_simulation', { p_id: id });
  }

  operatorOverview() {
    return this.rpc<OperatorOverview>('operator_overview');
  }

  reports(f: ReportFilter) {
    return this.rpc<Reports>('reports', { p_from: f.from, p_to: f.to, p_route: f.routeId ?? null, p_vehicle: f.vehicleId ?? null });
  }

  dashboard() {
    return this.rpc<DashboardStats>('dashboard');
  }

  async auditLog(page: number, size: number): Promise<Paged<AuditEntry>> {
    const { data, error, count } = await this.sb
      .from('audit_log').select('*', { count: 'exact' }).order('at', { ascending: false }).range(page * size, page * size + size - 1);
    this.fail(error);
    return { rows: (data ?? []).map(toAudit), total: count ?? 0 };
  }

  // ---------------------------------------------------------------- live updates
  // One shared realtime channel for the whole app. Supabase returns the existing channel
  // when the same name is asked for again, and subscribing a channel twice throws, which
  // blanked every page that uses live data. So pages only add a listener to this hub.
  private listeners = new Set<() => void>();
  private liveOff: (() => void) | null = null;
  private liveTimer = 0;

  private emit() {
    // many rows can change in one action (fare + ledger + journey): reload once
    window.clearTimeout(this.liveTimer);
    this.liveTimer = window.setTimeout(() => this.listeners.forEach((f) => f()), 250);
  }

  private startLive() {
    const emit = () => this.emit();
    const { data: auth } = this.sb.auth.onAuthStateChange((event: string) => {
      if (event !== 'INITIAL_SESSION') emit();
    });
    const channel = this.sb.channel(`quickfare-live-${Math.random().toString(36).slice(2)}`);
    for (const table of ['cards', 'ledger_entries', 'vehicle_positions', 'trip_runs', 'simulations']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, emit);
    }
    channel.subscribe();
    this.liveOff = () => {
      auth.subscription.unsubscribe();
      void this.sb.removeChannel(channel);
    };
  }

  subscribe(cb: () => void) {
    this.listeners.add(cb);
    if (!this.liveOff) {
      try {
        this.startLive();
      } catch (e) {
        // live updates are a bonus: pages still load and also refresh on a timer
        console.warn('Live updates unavailable', e);
      }
    }
    return () => {
      this.listeners.delete(cb);
      if (!this.listeners.size && this.liveOff) {
        this.liveOff();
        this.liveOff = null;
      }
    };
  }
}
