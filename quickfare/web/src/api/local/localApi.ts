// Local demo mode: the whole QuickFare backend running in the browser.
// Data lives in localStorage, so it works offline with `npm run dev` and no
// accounts. It is for demos and testing only - anyone with the browser can
// read or change the data. Use Supabase mode for real users.
import type {
  Api, CardDetail, DashboardStats, DiscountApplicationView, FreeRideStatus, LiveBus, OperatorOverview, Paged,
  PrintableCard, QrToken, RechargeStart, Receipt, ReportFilter, Reports, RunView, StaffView, TripView,
} from '../types';
import type {
  AuditEntry, Card, CardApplication, Correction, Direction, DiscountApplication, DiscountType, Dispute, FareConfig,
  FlagKind, Gateway, Journey, LedgerEntry, Operator, Payment, Profile, Role, Route, ScanMethod, ScanMode, ScanResult,
  Settlement, SettlementLine, Simulation, Stop, SuspiciousFlag, TripRun, TxnType, Vehicle, VehiclePosition,
} from '../../core/types';
import { calcFare, configAt, discountPct, distanceM, priceTrip } from '../../core/fare';
import { isValidCardNumber, makeCardNumber } from '../../core/cardNumber';
import { hmacHex, randomDigits, randomHex, sha256Hex, uuid } from '../../core/crypto';
import { formatRs } from '../../core/money';
import {
  AUTO_CLOSE_HOURS, DEMO_ID_PHOTO, DEMO_PASSWORD, DEMO_PHYSICAL_CARD, DEMO_UNLINKED_CARD, DEMO_USERS, DOUBLE_SCAN_SEC, OTP_MAX_ATTEMPTS,
  OTP_VALID_MIN, QR_MAX_AGE_SEC, QR_REFRESH_SEC, SEED_FARE, SEED_OPERATORS, SEED_ROUTES, SEED_STOPS,
  SEED_VEHICLES,
} from '../seedData';
import { ApiError, kathmanduDate, normalisePhone } from '../util';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

type UserRow = Profile & { passwordHash: string; salt: string };
type CardRow = Card & { qrHash: string | null; activationHash: string | null; replacedBy: string | null };
interface ScanRow {
  scanId: string;
  cardId: string | null;
  runId: string;
  conductorId: string;
  method: ScanMethod;
  result: ScanResult;
  createdAt: string;
}
interface OtpRow {
  phone: string;
  purpose: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  verified: boolean;
}
interface StopEvent {
  runId: string;
  fromSeq: number;
  toSeq: number;
  action: 'NEXT' | 'UNDO';
  at: string;
}

interface LocalDb {
  version: 1;
  secret: string;
  users: UserRow[];
  cards: CardRow[];
  ledger: LedgerEntry[];
  operators: Operator[];
  stops: Stop[];
  routes: Route[];
  vehicles: Vehicle[];
  fareConfigs: FareConfig[];
  runs: TripRun[];
  stopEvents: StopEvent[];
  journeys: Journey[];
  scans: ScanRow[];
  usedNonces: Record<string, number>;
  payments: Payment[];
  applications: CardApplication[];
  disputes: Dispute[];
  audit: AuditEntry[];
  positions: VehiclePosition[];
  otps: OtpRow[];
  discountApps: DiscountApplication[];
  corrections: Correction[];
  flags: SuspiciousFlag[];
  settlements: Settlement[];
  simulations: Simulation[];
}

const DB_KEY = 'quickfare-db-v1';
const SESSION_KEY = 'quickfare-session';
const CHANGE_EVENT = 'qf-local-change';

export class LocalApi implements Api {
  mode = 'local' as const;
  private ready: Promise<void> | null = null;

  constructor(
    private storage: StorageLike,
    private now: () => number = () => Date.now(),
    private notify: () => void = () => {
      if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE_EVENT));
    },
    /** Where the login is kept. Per-tab sessionStorage lets a passenger and a conductor use two tabs. */
    private session: StorageLike = storage,
  ) {}

  // ================================================================ storage
  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private load(): LocalDb {
    const raw = this.storage.getItem(DB_KEY);
    if (!raw) throw new ApiError('Demo database not ready');
    const db = JSON.parse(raw) as LocalDb;
    // data saved by the first release: add what round 2 needs
    db.discountApps ??= [];
    db.corrections ??= [];
    db.flags ??= [];
    db.settlements ??= [];
    db.simulations ??= [];
    for (const c of db.fareConfigs) {
      for (const [k, v] of Object.entries(SEED_FARE)) if (k !== 'effectiveFrom' && (c as unknown as Record<string, unknown>)[k] === undefined) (c as unknown as Record<string, unknown>)[k] = v;
    }
    for (const j of db.journeys) {
      if (j.baseFarePaisa === undefined) {
        j.baseFarePaisa = j.farePaisa;
        j.discountPaisa = 0;
        j.freePaisa = 0;
        j.discountType = null;
      }
    }
    return db;
  }

  private save(db: LocalDb) {
    this.storage.setItem(DB_KEY, JSON.stringify(db));
    this.notify();
  }

  private async init() {
    if (!this.ready) {
      this.ready = (async () => {
        if (!this.storage.getItem(DB_KEY)) {
          const db = await this.seed();
          this.storage.setItem(DB_KEY, JSON.stringify(db));
        }
      })();
    }
    return this.ready;
  }

  /** Read-only access (still runs the stale-journey sweep). */
  private async read<T>(fn: (db: LocalDb) => T | Promise<T>): Promise<T> {
    await this.init();
    const db = this.load();
    if (this.sweep(db)) this.save(db);
    return fn(db);
  }

  /** Read-modify-write. localStorage is synchronous, so each call is atomic within a tab. */
  private async write<T>(fn: (db: LocalDb) => T | Promise<T>): Promise<T> {
    await this.init();
    const db = this.load();
    this.sweep(db);
    const out = await fn(db);
    this.save(db);
    return out;
  }

  /** Reset the demo database to its starting state. */
  async resetDemo() {
    this.storage.removeItem(DB_KEY);
    this.session.removeItem(SESSION_KEY);
    this.ready = null;
    await this.init();
    this.notify();
  }

  // ================================================================ seed
  private async seed(): Promise<LocalDb> {
    const t0 = this.now();
    const db: LocalDb = {
      version: 1,
      secret: randomHex(32),
      users: [],
      cards: [],
      ledger: [],
      operators: structuredClone(SEED_OPERATORS),
      stops: structuredClone(SEED_STOPS),
      routes: structuredClone(SEED_ROUTES),
      vehicles: SEED_VEHICLES.map((v) => ({ ...v, conductorIds: [] })),
      fareConfigs: [{ ...SEED_FARE, id: 'fare-1', createdAt: new Date(t0).toISOString() }],
      runs: [],
      stopEvents: [],
      journeys: [],
      scans: [],
      usedNonces: {},
      payments: [],
      applications: [],
      disputes: [],
      audit: [],
      positions: [],
      otps: [],
      discountApps: [],
      corrections: [],
      flags: [],
      settlements: [],
      simulations: [],
    };
    for (const u of DEMO_USERS) {
      const salt = randomHex(8);
      const user: UserRow = {
        id: uuid(),
        fullName: u.fullName,
        phone: u.phone,
        role: u.role,
        operatorId: 'operatorId' in u ? u.operatorId : null,
        createdAt: new Date(t0 - 20 * 86400000).toISOString(),
        salt,
        passwordHash: await sha256Hex(salt + DEMO_PASSWORD),
      };
      db.users.push(user);
      if ('vehicles' in u && u.vehicles) {
        for (const vid of u.vehicles) db.vehicles.find((v) => v.id === vid)?.conductorIds.push(user.id);
      }
      if (u.role === 'PASSENGER') {
        const card = this.newCard(db, 'DIGITAL', u.fullName, user.id, user.createdAt);
        if ('balance' in u && u.balance) this.post(db, card, 'RECHARGE', u.balance, 'Opening demo balance', null, user.id, user.createdAt);
        if ('discount' in u && u.discount) {
          db.discountApps.push({
            id: uuid(), cardId: card.id, applicantId: user.id, type: u.discount, idNumber: 'TU-2026-0457', institution: 'Tri-Chandra Campus',
            expiryDate: new Date(t0 + 20 * 86400000).toISOString().slice(0, 10), photo: DEMO_ID_PHOTO, status: 'APPROVED', rejectReason: null,
            createdAt: user.createdAt,
          });
        }
      }
    }
    // Printed card for a passenger without a smartphone (P-11)
    const phys = this.newCard(db, 'PHYSICAL', DEMO_PHYSICAL_CARD.holderName, null, new Date(t0).toISOString());
    phys.qrHash = await sha256Hex(DEMO_PHYSICAL_CARD.qrCode);
    phys.activationHash = await sha256Hex(DEMO_PHYSICAL_CARD.activationCode);
    this.post(db, phys, 'RECHARGE', DEMO_PHYSICAL_CARD.balancePaisa, 'Cash top-up at counter (demo)', null, null);
    const loose = this.newCard(db, 'PHYSICAL', DEMO_UNLINKED_CARD.holderName, null, new Date(t0).toISOString());
    loose.cardNumber = makeCardNumber(DEMO_UNLINKED_CARD.elevenDigits);
    loose.qrHash = await sha256Hex(DEMO_UNLINKED_CARD.qrCode);
    loose.activationHash = await sha256Hex(DEMO_UNLINKED_CARD.activationCode);
    this.post(db, loose, 'RECHARGE', DEMO_UNLINKED_CARD.balancePaisa, 'Cash top-up at counter (demo)', null, null);

    // A week of past journeys so history, reports and the dashboard have data.
    const sita = db.users.find((u) => u.phone === '9800000010')!;
    const sitaCard = db.cards.find((c) => c.ownerId === sita.id)!;
    const ram = db.users.find((u) => u.phone === '9800000003')!;
    const route = db.routes[0];
    const trips: [number, number, number][] = [
      [6, 1, 7], [5, 2, 9], [4, 1, 4], [3, 3, 8], [2, 1, 6], [1, 2, 5],
    ];
    for (const [daysAgo, b, e] of trips) {
      const start = t0 - daysAgo * 86400000 - 3 * 3600000;
      const run: TripRun = {
        id: uuid(), vehicleId: 'vh-1', routeId: route.id, direction: 'UP', conductorId: ram.id,
        currentSeq: 9, status: 'ENDED', startedAt: new Date(start).toISOString(), endedAt: new Date(start + 3600000).toISOString(),
      };
      db.runs.push(run);
      const cfg = db.fareConfigs[0];
      const stops = route.stops.UP;
      const fare = calcFare(cfg, distanceM(stops[b - 1].cumM, stops[e - 1].cumM));
      const j: Journey = {
        id: uuid(), cardId: sitaCard.id, runId: run.id, vehicleId: 'vh-1', operatorId: 'op-bagmati', routeId: route.id,
        direction: 'UP', boardSeq: b, exitSeq: e, fareConfigId: cfg.id, farePaisa: fare, baseFarePaisa: fare, discountPaisa: 0,
        freePaisa: 0, discountType: null, status: 'COMPLETED',
        boardedAt: new Date(start + 600000).toISOString(), exitedAt: new Date(start + 2400000).toISOString(),
      };
      db.journeys.push(j);
      this.post(db, sitaCard, 'FARE', -fare, `Fare ${route.code}`, j.id, null, j.exitedAt!);
    }
    this.audit(db, null, 'SEED', 'database', 'demo', null, null, 'Demo data created');
    return db;
  }

  // ================================================================ helpers
  private today(): string {
    return kathmanduDate(this.iso());
  }

  /** Approved discount that has not expired (F-09: switches off by itself on expiry). */
  private activeDiscount(db: LocalDb, cardId: string): DiscountApplication | null {
    const today = this.today();
    return db.discountApps.filter((a) => a.cardId === cardId && a.status === 'APPROVED' && a.expiryDate >= today).at(-1) ?? null;
  }

  private cardView(db: LocalDb, c: CardRow): Card {
    const d = this.activeDiscount(db, c.id);
    return { ...stripCard(c), discountType: d?.type ?? null, discountExpiry: d?.expiryDate ?? null };
  }

  /** Fares paid today (Nepal time) - counts towards the free ride. */
  private spentToday(db: LocalDb, cardId: string): number {
    const today = this.today();
    return db.ledger.filter((e) => e.cardId === cardId && e.type === 'FARE' && kathmanduDate(e.createdAt) === today).reduce((s, e) => s - e.amountPaisa, 0);
  }

  private freeRideUsedToday(db: LocalDb, cardId: string): boolean {
    const today = this.today();
    return db.journeys.some((j) => j.cardId === cardId && j.freePaisa > 0 && j.exitedAt && kathmanduDate(j.exitedAt) === today);
  }

  /** A-12: record something unusual, at most one open flag of each kind per card per day. */
  private flag(db: LocalDb, cardId: string, kind: FlagKind, detail: string) {
    const dayAgo = this.now() - 86400000;
    if (db.flags.some((f) => f.cardId === cardId && f.kind === kind && f.status === 'OPEN' && new Date(f.createdAt).getTime() > dayAgo)) return;
    db.flags.push({ id: uuid(), cardId, kind, detail, status: 'OPEN', createdAt: this.iso() });
  }

  private newCard(db: LocalDb, kind: Card['kind'], holderName: string, ownerId: string | null, at?: string): CardRow {
    let num = makeCardNumber(randomDigits(11));
    while (db.cards.some((c) => c.cardNumber === num)) num = makeCardNumber(randomDigits(11));
    const card: CardRow = {
      id: uuid(), cardNumber: num, kind, status: 'ACTIVE', holderName, ownerId, balancePaisa: 0,
      createdAt: at ?? this.iso(), qrHash: null, activationHash: null, replacedBy: null,
    };
    db.cards.push(card);
    return card;
  }

  private async newPhysicalCard(db: LocalDb, holderName: string, ownerId: string | null): Promise<PrintableCard> {
    const card = this.newCard(db, 'PHYSICAL', holderName, ownerId);
    const code = randomHex(16); // 128-bit unguessable code
    const activation = randomDigits(6);
    card.qrHash = await sha256Hex(code);
    card.activationHash = await sha256Hex(activation);
    return { cardNumber: card.cardNumber, holderName, qrPayload: `QFP.${code}`, activationCode: activation };
  }

  /** The only place balances change: one ledger row per change, running balance kept exact. */
  private post(db: LocalDb, card: CardRow, type: TxnType, amount: number, note: string, journeyId: string | null, createdBy: string | null, at?: string, paymentId: string | null = null): LedgerEntry {
    if (!Number.isInteger(amount)) throw new ApiError('Amounts must be whole paisa');
    card.balancePaisa += amount;
    const e: LedgerEntry = {
      id: uuid(), cardId: card.id, type, amountPaisa: amount, balanceAfterPaisa: card.balancePaisa, note,
      journeyId, paymentId, createdBy, createdAt: at ?? this.iso(),
    };
    db.ledger.push(e);
    return e;
  }

  private audit(db: LocalDb, actor: UserRow | null, action: string, entity: string, entityId: string, before: unknown, after: unknown, reason: string | null) {
    db.audit.push({
      id: uuid(), actorId: actor?.id ?? null, actorName: actor ? `${actor.fullName} (${actor.role})` : 'System',
      action, entity, entityId, before, after, reason, at: this.iso(),
    });
  }

  private sessionUser(db: LocalDb): UserRow | null {
    const id = this.session.getItem(SESSION_KEY);
    return id ? db.users.find((u) => u.id === id) ?? null : null;
  }

  private requireUser(db: LocalDb, roles?: Role[]): UserRow {
    const u = this.sessionUser(db);
    if (!u) throw new ApiError('Please log in first');
    if (roles && !roles.includes(u.role)) throw new ApiError('You do not have permission to do this');
    return u;
  }

  private card(db: LocalDb, id: string): CardRow {
    const c = db.cards.find((x) => x.id === id);
    if (!c) throw new ApiError('Card not found');
    return c;
  }

  private ownCard(db: LocalDb, user: UserRow, id: string): CardRow {
    const c = this.card(db, id);
    if (c.ownerId !== user.id) throw new ApiError('This card is not linked to your account');
    return c;
  }

  private fareConfigAt(db: LocalDb, at: string): FareConfig {
    const cfg = configAt(db.fareConfigs, at);
    if (!cfg) throw new ApiError('No fare rules are in force yet');
    return cfg;
  }

  private stopName(db: LocalDb, id: string) {
    return db.stops.find((s) => s.id === id)?.nameEn ?? '?';
  }

  private routeStop(db: LocalDb, routeId: string, dir: Direction, seq: number) {
    const r = db.routes.find((x) => x.id === routeId);
    return r?.stops[dir].find((s) => s.seq === seq) ?? null;
  }

  private tripView(db: LocalDb, j: Journey): TripView {
    const route = db.routes.find((r) => r.id === j.routeId);
    const b = this.routeStop(db, j.routeId, j.direction, j.boardSeq);
    const e = j.exitSeq ? this.routeStop(db, j.routeId, j.direction, j.exitSeq) : null;
    const d = db.disputes.filter((x) => x.journeyId === j.id).at(-1);
    return {
      ...j,
      routeName: route ? `${route.code} ${route.name}` : '?',
      boardStopName: b ? this.stopName(db, b.stopId) : '?',
      exitStopName: e ? this.stopName(db, e.stopId) : null,
      vehicleRegNo: db.vehicles.find((v) => v.id === j.vehicleId)?.regNo ?? '?',
      disputeStatus: d?.status ?? null,
    };
  }

  /** Close one open journey with the penalty fare (E-01, C-11). */
  private autoClose(db: LocalDb, j: Journey, why: string) {
    const cfg = db.fareConfigs.find((c) => c.id === j.fareConfigId) ?? this.fareConfigAt(db, j.boardedAt);
    const card = this.card(db, j.cardId);
    j.status = 'AUTO_CLOSED';
    j.farePaisa = cfg.penaltyFarePaisa;
    j.baseFarePaisa = cfg.penaltyFarePaisa;
    j.discountPaisa = 0;
    j.freePaisa = 0;
    j.exitedAt = this.iso();
    this.post(db, card, 'PENALTY', -cfg.penaltyFarePaisa, `Penalty fare: ${why}`, j.id, null);
    const monthAgo = this.now() - 30 * 86400000;
    const recent = db.journeys.filter((x) => x.cardId === card.id && x.status === 'AUTO_CLOSED' && new Date(x.exitedAt ?? x.boardedAt).getTime() > monthAgo).length;
    if (recent >= 3) this.flag(db, card.id, 'EXCESSIVE_PENALTIES', `${recent} forgotten tap-outs in 30 days`);
  }

  /** Close journeys left open longer than the time limit. Returns true if anything changed. */
  private sweep(db: LocalDb): boolean {
    const limit = this.now() - AUTO_CLOSE_HOURS * 3600000;
    let changed = false;
    for (const j of db.journeys) {
      if (j.status === 'OPEN' && new Date(j.boardedAt).getTime() < limit) {
        this.autoClose(db, j, `no tap-out within ${AUTO_CLOSE_HOURS} hours`);
        changed = true;
      }
    }
    return changed;
  }

  private page<T>(rows: T[], page: number, size: number): Paged<T> {
    return { rows: rows.slice(page * size, page * size + size), total: rows.length };
  }

  private async checkOtp(db: LocalDb, phone: string, purpose: string, code: string) {
    const row = db.otps.filter((o) => o.phone === phone && o.purpose === purpose && !o.verified).at(-1);
    if (!row) throw new ApiError('Please request a new OTP');
    if (this.now() > row.expiresAt) throw new ApiError('This OTP has expired. Please request a new one.');
    if (row.attempts >= OTP_MAX_ATTEMPTS) throw new ApiError('Too many wrong attempts. Please request a new OTP.');
    row.attempts += 1;
    if ((await sha256Hex(code.trim())) !== row.codeHash) {
      this.save(db); // keep the attempt count
      throw new ApiError(`Wrong OTP. ${OTP_MAX_ATTEMPTS - row.attempts} attempts left.`);
    }
    row.verified = true;
  }

  private receipt(db: LocalDb, p: Payment): Receipt {
    const card = this.card(db, p.cardId);
    return {
      paymentId: p.id, status: p.status, amountPaisa: p.amountPaisa, balancePaisa: card.balancePaisa,
      cardNumber: card.cardNumber, gateway: p.gateway, at: p.createdAt,
    };
  }

  private runView(db: LocalDb, run: TripRun): RunView {
    const route = db.routes.find((r) => r.id === run.routeId)!;
    const vehicle = db.vehicles.find((v) => v.id === run.vehicleId)!;
    const js = db.journeys.filter((j) => j.runId === run.id);
    return {
      run,
      routeName: `${route.code} ${route.name}`,
      vehicleRegNo: vehicle.regNo,
      stops: route.stops[run.direction].map((rs) => {
        const s = db.stops.find((x) => x.id === rs.stopId)!;
        return { seq: rs.seq, stopId: s.id, nameEn: s.nameEn, nameNe: s.nameNe, cumM: rs.cumM, lat: s.lat, lng: s.lng };
      }),
      onBoard: js.filter((j) => j.status === 'OPEN').length,
      faresPaisa: js.reduce((sum, j) => sum + (j.status !== 'OPEN' ? j.farePaisa ?? 0 : 0), 0),
    };
  }

  // ================================================================ auth
  async currentUser(): Promise<Profile | null> {
    return this.read((db) => {
      const u = this.sessionUser(db);
      return u ? strip(u) : null;
    });
  }

  async requestOtp(phoneIn: string, purpose: 'REGISTER' | 'RESET' | 'UNBLOCK') {
    const phone = normalisePhone(phoneIn);
    return this.write(async (db) => {
      const exists = db.users.some((u) => u.phone === phone);
      if (purpose === 'REGISTER' && exists) throw new ApiError('This phone number is already registered. Please log in.');
      if (purpose !== 'REGISTER' && !exists) throw new ApiError('No account uses this phone number');
      const last = db.otps.filter((o) => o.phone === phone && o.purpose === purpose).at(-1);
      if (last && this.now() - (last.expiresAt - OTP_VALID_MIN * 60000) < 60000) {
        throw new ApiError('Please wait 60 seconds before asking for another OTP');
      }
      const code = randomDigits(6);
      db.otps.push({ phone, purpose, codeHash: await sha256Hex(code), expiresAt: this.now() + OTP_VALID_MIN * 60000, attempts: 0, verified: false });
      return { demoCode: code }; // demo mode: no SMS is sent, the code is shown on screen
    });
  }

  async register(input: { fullName: string; phone: string; password: string; otp: string }): Promise<Profile> {
    const phone = normalisePhone(input.phone);
    const fullName = input.fullName.trim();
    if (fullName.length < 2) throw new ApiError('Please enter your full name');
    if (input.password.length < 8) throw new ApiError('Password must be at least 8 characters');
    return this.write(async (db) => {
      if (db.users.some((u) => u.phone === phone)) throw new ApiError('This phone number is already registered');
      await this.checkOtp(db, phone, 'REGISTER', input.otp);
      const salt = randomHex(8);
      const user: UserRow = {
        id: uuid(), fullName, phone, role: 'PASSENGER', createdAt: this.iso(), salt,
        passwordHash: await sha256Hex(salt + input.password),
      };
      db.users.push(user);
      this.newCard(db, 'DIGITAL', fullName, user.id); // P-01: digital card with Rs. 0
      this.session.setItem(SESSION_KEY, user.id);
      return strip(user);
    });
  }

  async login(phoneIn: string, password: string): Promise<Profile> {
    const phone = normalisePhone(phoneIn);
    return this.read(async (db) => {
      const u = db.users.find((x) => x.phone === phone);
      if (!u || (await sha256Hex(u.salt + password)) !== u.passwordHash) throw new ApiError('Wrong phone number or password');
      this.session.setItem(SESSION_KEY, u.id);
      this.notify();
      return strip(u);
    });
  }

  async logout() {
    this.session.removeItem(SESSION_KEY);
    this.notify();
  }

  async resetPassword(phoneIn: string, otp: string, newPassword: string) {
    const phone = normalisePhone(phoneIn);
    if (newPassword.length < 8) throw new ApiError('Password must be at least 8 characters');
    return this.write(async (db) => {
      const u = db.users.find((x) => x.phone === phone);
      if (!u) throw new ApiError('No account uses this phone number');
      await this.checkOtp(db, phone, 'RESET', otp);
      u.salt = randomHex(8);
      u.passwordHash = await sha256Hex(u.salt + newPassword);
    });
  }

  // ================================================================ passenger
  async myCards(): Promise<Card[]> {
    return this.read((db) => {
      const u = this.requireUser(db);
      return db.cards.filter((c) => c.ownerId === u.id && c.status !== 'REPLACED').map((c) => this.cardView(db, c));
    });
  }

  async issueQrToken(cardId: string): Promise<QrToken> {
    return this.read(async (db) => {
      const u = this.requireUser(db);
      const card = this.ownCard(db, u, cardId);
      if (card.status !== 'ACTIVE') throw new ApiError('This card is blocked');
      const issuedAt = this.now();
      const nonce = randomHex(8);
      const sig = (await hmacHex(db.secret, `${card.id}.${issuedAt}.${nonce}`)).slice(0, 32);
      return { token: `QF1.${card.id}.${issuedAt}.${nonce}.${sig}`, issuedAt, refreshInSec: QR_REFRESH_SEC };
    });
  }

  async ledger(cardId: string, page: number, size: number) {
    return this.read((db) => {
      const u = this.requireUser(db);
      this.ownCard(db, u, cardId);
      return this.page(db.ledger.filter((e) => e.cardId === cardId).reverse(), page, size);
    });
  }

  async trips(cardId: string, page: number, size: number) {
    return this.read((db) => {
      const u = this.requireUser(db);
      this.ownCard(db, u, cardId);
      const rows = db.journeys.filter((j) => j.cardId === cardId).sort((a, b) => b.boardedAt.localeCompare(a.boardedAt));
      return this.page(rows.map((j) => this.tripView(db, j)), page, size);
    });
  }

  async blockCard(cardId: string) {
    return this.write((db) => {
      const u = this.requireUser(db);
      const card = this.ownCard(db, u, cardId);
      if (card.status !== 'ACTIVE') throw new ApiError('This card is not active');
      card.status = 'BLOCKED';
      this.audit(db, u, 'CARD_BLOCK', 'card', card.id, { status: 'ACTIVE' }, { status: 'BLOCKED' }, 'Blocked by card owner');
    });
  }

  async unblockCard(cardId: string, password: string, otp: string) {
    return this.write(async (db) => {
      const u = this.requireUser(db);
      const card = this.ownCard(db, u, cardId);
      if (card.status !== 'BLOCKED') throw new ApiError('This card is not blocked');
      if ((await sha256Hex(u.salt + password)) !== u.passwordHash) throw new ApiError('Wrong password');
      await this.checkOtp(db, u.phone, 'UNBLOCK', otp);
      card.status = 'ACTIVE';
      this.audit(db, u, 'CARD_UNBLOCK', 'card', card.id, { status: 'BLOCKED' }, { status: 'ACTIVE' }, 'Unblocked by owner after password and OTP');
    });
  }

  async applyForCard(input: { holderName: string; holderPhone: string; pickupOffice: string }) {
    const holderName = input.holderName.trim();
    const pickupOffice = input.pickupOffice.trim();
    if (holderName.length < 2) throw new ApiError('Please enter the cardholder name');
    if (!pickupOffice) throw new ApiError('Please choose a pickup office');
    const holderPhone = input.holderPhone.trim() ? normalisePhone(input.holderPhone) : '';
    return this.write((db) => {
      const u = this.requireUser(db);
      if (db.applications.filter((a) => a.applicantId === u.id && a.status === 'PENDING').length >= 3) {
        throw new ApiError('You already have 3 applications waiting for review');
      }
      const app: CardApplication = {
        id: uuid(), applicantId: u.id, holderName, holderPhone, pickupOffice, status: 'PENDING',
        rejectReason: null, cardId: null, createdAt: this.iso(),
      };
      db.applications.push(app);
      return app;
    });
  }

  async myApplications() {
    return this.read((db) => {
      const u = this.requireUser(db);
      return db.applications.filter((a) => a.applicantId === u.id).reverse();
    });
  }

  async reportDispute(journeyId: string, note: string) {
    if (note.trim().length < 5) throw new ApiError('Please describe the problem (at least 5 characters)');
    return this.write((db) => {
      const u = this.requireUser(db);
      const j = db.journeys.find((x) => x.id === journeyId);
      if (!j) throw new ApiError('Trip not found');
      this.ownCard(db, u, j.cardId);
      if (db.disputes.some((d) => d.journeyId === j.id && d.status === 'OPEN')) throw new ApiError('A report for this trip is already open');
      const d: Dispute = {
        id: uuid(), journeyId: j.id, cardId: j.cardId, userId: u.id, note: note.trim(), status: 'OPEN',
        resolution: null, refundPaisa: 0, createdAt: this.iso(),
      };
      db.disputes.push(d);
      return d;
    });
  }

  async startRecharge(cardId: string, amountPaisa: number, gateway: Gateway): Promise<RechargeStart> {
    return this.write((db) => {
      const u = this.requireUser(db);
      const card = this.ownCard(db, u, cardId);
      const cfg = this.fareConfigAt(db, this.iso());
      if (!Number.isInteger(amountPaisa) || amountPaisa < 1000) throw new ApiError('Minimum recharge is Rs. 10');
      if (card.balancePaisa + amountPaisa > cfg.maxBalancePaisa) {
        throw new ApiError(`A card can hold at most ${formatRs(cfg.maxBalancePaisa)}`);
      }
      const p: Payment = {
        id: uuid(), gateway, gatewayRef: `DEMO-${randomHex(6).toUpperCase()}`, cardId, payerId: u.id,
        amountPaisa, status: 'PENDING', createdAt: this.iso(),
      };
      db.payments.push(p);
      return { paymentId: p.id, redirect: { kind: 'demo' } };
    });
  }

  /** Simulated gateway callback. Safe to call twice: a payment is credited only once (E-03). */
  async demoGatewayCallback(paymentId: string, outcome: 'SUCCESS' | 'FAILED' | 'CANCELLED') {
    return this.write((db) => {
      const p = db.payments.find((x) => x.id === paymentId);
      if (!p) throw new ApiError('Payment not found');
      if (p.status !== 'PENDING') return; // duplicate callback: nothing happens
      if (outcome !== 'SUCCESS') {
        p.status = outcome;
        return;
      }
      const card = this.card(db, p.cardId);
      const cfg = this.fareConfigAt(db, this.iso());
      if (card.balancePaisa + p.amountPaisa > cfg.maxBalancePaisa) {
        p.status = 'FAILED';
        return;
      }
      p.status = 'SUCCESS';
      this.post(db, card, 'RECHARGE', p.amountPaisa, `Online recharge (${p.gateway} demo, ref ${p.gatewayRef})`, null, p.payerId, undefined, p.id);
    });
  }

  async confirmRecharge(params: Record<string, string>): Promise<Receipt> {
    return this.getReceipt(params.paymentId ?? '');
  }

  async getReceipt(paymentId: string): Promise<Receipt> {
    return this.read((db) => {
      const u = this.requireUser(db);
      const p = db.payments.find((x) => x.id === paymentId);
      if (!p) throw new ApiError('Payment not found');
      if (p.payerId !== u.id && !['ADMIN', 'CASHIER'].includes(u.role)) throw new ApiError('Payment not found');
      return this.receipt(db, p);
    });
  }

  // ================================================================ public
  async listStops() {
    return this.read((db) => [...db.stops].sort((a, b) => a.nameEn.localeCompare(b.nameEn)));
  }

  async listRoutes() {
    return this.read((db) => db.routes);
  }

  async listOperators() {
    return this.read((db) => db.operators);
  }

  async liveBuses(routeId?: string): Promise<LiveBus[]> {
    return this.read((db) => {
      const out: LiveBus[] = [];
      for (const run of db.runs.filter((r) => r.status === 'ACTIVE' && (!routeId || r.routeId === routeId))) {
        const v = db.vehicles.find((x) => x.id === run.vehicleId)!;
        const rs = this.routeStop(db, run.routeId, run.direction, run.currentSeq)!;
        const stop = db.stops.find((s) => s.id === rs.stopId)!;
        const gps = db.positions.find((p) => p.runId === run.id);
        const lastStep = db.stopEvents.filter((e) => e.runId === run.id).at(-1)?.at ?? run.startedAt;
        const gpsFresh = gps && this.now() - new Date(gps.updatedAt).getTime() < 60000;
        out.push({
          vehicleId: v.id, regNo: v.regNo, operatorName: db.operators.find((o) => o.id === v.operatorId)?.name ?? '',
          routeId: run.routeId, direction: run.direction,
          lat: gpsFresh ? gps!.lat : stop.lat, lng: gpsFresh ? gps!.lng : stop.lng,
          source: gpsFresh ? 'GPS' : 'STOP', updatedAt: gpsFresh ? gps!.updatedAt : lastStep,
          currentSeq: run.currentSeq, capacity: v.capacity,
          onBoard: db.journeys.filter((j) => j.runId === run.id && j.status === 'OPEN').length,
        });
      }
      for (const sim of db.simulations.filter((x) => !routeId || x.routeId === routeId)) {
        const p = this.simPosition(db, sim);
        if (p) out.push(p);
      }
      return out;
    });
  }

  // ================================================================ conductor
  async myVehicles() {
    return this.read((db) => {
      const u = this.requireUser(db, ['CONDUCTOR']);
      return db.vehicles.filter((v) => v.active && v.conductorIds.includes(u.id));
    });
  }

  async myActiveRun() {
    return this.read((db) => {
      const u = this.requireUser(db, ['CONDUCTOR']);
      const run = db.runs.find((r) => r.status === 'ACTIVE' && r.conductorId === u.id);
      return run ? this.runView(db, run) : null;
    });
  }

  async startRun(vehicleId: string, direction: Direction) {
    return this.write((db) => {
      const u = this.requireUser(db, ['CONDUCTOR']);
      const v = db.vehicles.find((x) => x.id === vehicleId && x.active);
      if (!v || !v.conductorIds.includes(u.id)) throw new ApiError('You are not assigned to this vehicle');
      if (db.runs.some((r) => r.status === 'ACTIVE' && r.vehicleId === v.id)) throw new ApiError('This vehicle already has a trip running');
      if (db.runs.some((r) => r.status === 'ACTIVE' && r.conductorId === u.id)) throw new ApiError('You already have a trip running');
      const run: TripRun = {
        id: uuid(), vehicleId: v.id, routeId: v.routeId, direction, conductorId: u.id, currentSeq: 1,
        status: 'ACTIVE', startedAt: this.iso(), endedAt: null,
      };
      db.runs.push(run);
      return this.runView(db, run);
    });
  }

  private ownRun(db: LocalDb, u: UserRow, runId: string): TripRun {
    const run = db.runs.find((r) => r.id === runId);
    if (!run || run.conductorId !== u.id) throw new ApiError('Trip not found');
    if (run.status !== 'ACTIVE') throw new ApiError('This trip has ended');
    return run;
  }

  async stepStop(runId: string, delta: 1 | -1) {
    return this.write((db) => {
      const u = this.requireUser(db, ['CONDUCTOR']);
      const run = this.ownRun(db, u, runId);
      const count = db.routes.find((r) => r.id === run.routeId)!.stops[run.direction].length;
      const to = run.currentSeq + delta;
      if (to < 1) throw new ApiError('Already at the first stop');
      if (to > count) throw new ApiError('Already at the final stop');
      db.stopEvents.push({ runId, fromSeq: run.currentSeq, toSeq: to, action: delta === 1 ? 'NEXT' : 'UNDO', at: this.iso() });
      run.currentSeq = to;
      return this.runView(db, run);
    });
  }

  async endRun(runId: string) {
    return this.write((db) => {
      const u = this.requireUser(db, ['CONDUCTOR']);
      const run = this.ownRun(db, u, runId);
      const open = db.journeys.filter((j) => j.runId === run.id && j.status === 'OPEN');
      for (const j of open) this.autoClose(db, j, 'no tap-out before the trip ended');
      run.status = 'ENDED';
      run.endedAt = this.iso();
      db.positions = db.positions.filter((p) => p.runId !== run.id);
      return { autoClosed: open.length };
    });
  }

  async postPosition(runId: string, lat: number, lng: number) {
    return this.write((db) => {
      const u = this.requireUser(db, ['CONDUCTOR']);
      const run = this.ownRun(db, u, runId);
      db.positions = db.positions.filter((p) => p.runId !== run.id);
      db.positions.push({ vehicleId: run.vehicleId, runId: run.id, lat, lng, source: 'GPS', updatedAt: this.iso() });
    });
  }

  /**
   * Every scan rule in one place (C-06 to C-08, E-01 to E-04, P-11, P-12).
   * Order: idempotent retry -> trip check -> read card -> 10 s double-scan guard ->
   * code age and reuse -> card status -> tap-in or tap-out.
   */
  async processScan(input: { scanId: string; runId: string; payload: string; mode: ScanMode; manual: boolean }): Promise<ScanResult> {
    return this.write(async (db) => {
      const u = this.requireUser(db, ['CONDUCTOR']);
      const earlier = db.scans.find((s) => s.scanId === input.scanId);
      if (earlier) return earlier.result; // E-04: retried request returns the original result
      const run = this.ownRun(db, u, input.runId);
      const nowIso = this.iso();
      const record = (cardId: string | null, method: ScanMethod, result: ScanResult) => {
        db.scans.push({ scanId: input.scanId, cardId, runId: run.id, conductorId: u.id, method, result, createdAt: nowIso });
        if (cardId) {
          // A-12: unusual card use
          if (result.code === 'BLOCKED') this.flag(db, cardId, 'BLOCKED_CARD_SCAN', `Blocked card shown on ${db.vehicles.find((v) => v.id === run.vehicleId)?.regNo}`);
          if (result.code === 'USED_CODE' || result.code === 'EXPIRED_CODE') this.flag(db, cardId, 'QR_REPLAY', `${result.code === 'USED_CODE' ? 'Reused' : 'Expired'} QR code shown (possible screenshot)`);
          if (result.ok && !result.alreadyScanned) {
            const other = db.scans.find((x) => x.cardId === cardId && x.result.ok && x.runId !== run.id && this.now() - new Date(x.createdAt).getTime() < 5 * 60000
              && db.runs.find((r) => r.id === x.runId)?.vehicleId !== run.vehicleId);
            if (other) this.flag(db, cardId, 'IMPOSSIBLE_TRAVEL', 'Card used on two different buses within 5 minutes');
          }
        }
        return result;
      };
      const reject = (code: string, message: string, extra: Partial<ScanResult> = {}): ScanResult => ({ ok: false, action: 'NONE', code, message, ...extra });

      // 1. read the card from the QR code or typed number
      const payload = input.payload.trim();
      let card: CardRow | undefined;
      let method: ScanMethod;
      let token: { issuedAt: number; nonce: string } | null = null;
      if (input.manual) {
        method = 'MANUAL';
        const digits = payload.replace(/\s/g, '');
        if (!isValidCardNumber(digits)) return record(null, method, reject('INVALID_CARD_NUMBER', 'Card number is not valid'));
        card = db.cards.find((c) => c.cardNumber === digits);
        if (!card) return record(null, method, reject('CARD_NOT_FOUND', 'No card has this number'));
      } else if (payload.startsWith('QF1.')) {
        method = 'QR_DYNAMIC';
        const parts = payload.split('.');
        if (parts.length !== 5) return record(null, method, reject('INVALID_CODE', 'This QR code is not a QuickFare code'));
        const [, cardId, issuedAtS, nonce, sig] = parts;
        const expected = (await hmacHex(db.secret, `${cardId}.${issuedAtS}.${nonce}`)).slice(0, 32);
        if (expected !== sig) return record(null, method, reject('INVALID_CODE', 'This QR code is not valid'));
        card = db.cards.find((c) => c.id === cardId);
        if (!card) return record(null, method, reject('CARD_NOT_FOUND', 'Card not found'));
        token = { issuedAt: Number(issuedAtS), nonce };
      } else if (payload.startsWith('QFP.')) {
        method = 'QR_PHYSICAL';
        const hash = await sha256Hex(payload.slice(4));
        card = db.cards.find((c) => c.qrHash === hash);
        if (!card) return record(null, method, reject('INVALID_CODE', 'This printed card is not recognised'));
      } else {
        return record(null, 'QR_PHYSICAL', reject('INVALID_CODE', 'This QR code is not a QuickFare code'));
      }

      // 2. same card accepted on this bus within 10 seconds -> earlier result, no new charge (C-08).
      //    Rejected scans do not count, so a passenger can refresh the code or recharge and try again.
      const recent = db.scans
        .filter((s) => s.cardId === card!.id && s.runId === run.id && s.result.ok && this.now() - new Date(s.createdAt).getTime() < DOUBLE_SCAN_SEC * 1000)
        .at(-1);
      if (recent) {
        return record(card.id, method, { ...recent.result, alreadyScanned: true, message: `Already scanned - ${recent.result.message}` });
      }

      // 3. dynamic code must be fresh and unused (E-02)
      if (token) {
        const age = this.now() - token.issuedAt;
        if (age > QR_MAX_AGE_SEC * 1000 || age < -30000) {
          return record(card.id, method, reject('EXPIRED_CODE', 'QR code expired - ask the passenger to refresh it', { cardNumber: card.cardNumber }));
        }
        if (db.usedNonces[token.nonce]) {
          return record(card.id, method, reject('USED_CODE', 'This QR code was already used', { cardNumber: card.cardNumber }));
        }
        db.usedNonces[token.nonce] = this.now();
        for (const [k, t] of Object.entries(db.usedNonces)) if (this.now() - t > 86400000) delete db.usedNonces[k];
      }

      // 4. card must be active (P-08)
      const disc = this.activeDiscount(db, card.id);
      const who = { cardNumber: card.cardNumber, holderName: card.holderName, balancePaisa: card.balancePaisa, discountType: disc?.type ?? null };
      if (card.status === 'BLOCKED') return record(card.id, method, reject('BLOCKED', 'Card is blocked', who));
      if (card.status === 'REPLACED') return record(card.id, method, reject('REPLACED', 'Card was replaced - not valid', who));

      // 5. decide tap-in or tap-out (C-07)
      const open = db.journeys.find((j) => j.cardId === card!.id && j.status === 'OPEN');
      const openHere = open && open.runId === run.id ? open : null;
      let action: 'BOARD' | 'ALIGHT' = openHere ? 'ALIGHT' : 'BOARD';
      if (input.mode === 'BOARD') action = 'BOARD';
      if (input.mode === 'ALIGHT') action = 'ALIGHT';
      if (action === 'BOARD' && openHere) return record(card.id, method, reject('ALREADY_ON_BOARD', 'Passenger is already on board', who));
      if (action === 'ALIGHT' && !openHere) return record(card.id, method, reject('NOT_ON_BOARD', 'This card did not tap in on this bus', who));

      if (action === 'BOARD') {
        let penalty: number | undefined;
        if (open && open.runId !== run.id) {
          // E-01: boarded another bus without tapping out of the previous one
          this.autoClose(db, open, 'boarded another bus without tapping out');
          penalty = open.farePaisa ?? undefined;
        }
        const cfg = this.fareConfigAt(db, nowIso);
        if (card.balancePaisa < cfg.minBoardingPaisa) {
          return record(card.id, method, reject('LOW_BALANCE', `Low balance - at least ${formatRs(cfg.minBoardingPaisa)} needed`, {
            ...who, balancePaisa: card.balancePaisa, requiredPaisa: cfg.minBoardingPaisa, autoClosedPreviousPaisa: penalty,
          }));
        }
        const v = db.vehicles.find((x) => x.id === run.vehicleId)!;
        const j: Journey = {
          id: uuid(), cardId: card.id, runId: run.id, vehicleId: v.id, operatorId: v.operatorId, routeId: run.routeId,
          direction: run.direction, boardSeq: run.currentSeq, exitSeq: null, fareConfigId: cfg.id, farePaisa: null,
          baseFarePaisa: null, discountPaisa: 0, freePaisa: 0, discountType: disc?.type ?? null,
          status: 'OPEN', boardedAt: nowIso, exitedAt: null,
        };
        db.journeys.push(j);
        return record(card.id, method, {
          ok: true, action: 'BOARD', code: 'OK_BOARDED', message: 'Boarded', ...who, journeyId: j.id, autoClosedPreviousPaisa: penalty,
        });
      }

      // ALIGHT: charge the distance fare
      const j = openHere!;
      const cfg = db.fareConfigs.find((c) => c.id === j.fareConfigId) ?? this.fareConfigAt(db, j.boardedAt);
      const b = this.routeStop(db, j.routeId, j.direction, j.boardSeq)!;
      const e = this.routeStop(db, j.routeId, j.direction, run.currentSeq)!;
      // F-09 then F-02: discount first, then the daily free ride
      const price = priceTrip(cfg, distanceM(b.cumM, e.cumM), discountPct(cfg, j.discountType), this.spentToday(db, card.id), this.freeRideUsedToday(db, card.id));
      const fare = price.farePaisa;
      j.exitSeq = run.currentSeq;
      j.farePaisa = fare;
      j.baseFarePaisa = price.baseFarePaisa;
      j.discountPaisa = price.discountPaisa;
      j.freePaisa = price.freePaisa;
      j.status = 'COMPLETED';
      j.exitedAt = nowIso;
      const route = db.routes.find((r) => r.id === j.routeId)!;
      const extras = [j.discountType && price.discountPaisa ? `${j.discountType.toLowerCase()} discount ${formatRs(price.discountPaisa)}` : '', price.freePaisa ? `free ride ${formatRs(price.freePaisa)}` : '']
        .filter(Boolean).join(', ');
      this.post(db, card, 'FARE', -fare, `Fare ${route.code}: ${this.stopName(db, b.stopId)} to ${this.stopName(db, e.stopId)}${extras ? ` (${extras})` : ''}`, j.id, null);
      const overdraft = card.balancePaisa < 0;
      return record(card.id, method, {
        ok: true, action: 'ALIGHT', code: overdraft ? 'OK_FARE_OVERDRAFT' : price.freePaisa && !fare ? 'OK_FREE_RIDE' : 'OK_FARE',
        message: overdraft ? 'Fare deducted - balance below zero, recharge needed' : price.freePaisa && !fare ? 'Free ride today' : 'Fare deducted',
        ...who, discountType: j.discountType, balancePaisa: card.balancePaisa, farePaisa: fare, journeyId: j.id,
        savedPaisa: price.discountPaisa + price.freePaisa, freePaisa: price.freePaisa,
      });
    });
  }

  // ================================================================ cashier and admin
  async findCards(query: string): Promise<CardDetail[]> {
    return this.read((db) => {
      this.requireUser(db, ['CASHIER', 'ADMIN']);
      const q = query.replace(/\s/g, '').toLowerCase();
      if (q.length < 3) return [];
      const phoneMatch = db.users.filter((u) => u.phone.includes(q)).map((u) => u.id);
      return db.cards
        .filter((c) => c.cardNumber.includes(q) || (c.ownerId && phoneMatch.includes(c.ownerId)) || c.holderName.toLowerCase().replace(/\s/g, '').includes(q))
        .slice(0, 20)
        .map((c) => {
          const o = c.ownerId ? db.users.find((u) => u.id === c.ownerId) : null;
          return { card: this.cardView(db, c), owner: o ? strip(o) : null };
        });
    });
  }

  async cardLedger(cardId: string, page: number, size: number) {
    return this.read((db) => {
      this.requireUser(db, ['CASHIER', 'ADMIN']);
      return this.page(db.ledger.filter((e) => e.cardId === cardId).reverse(), page, size);
    });
  }

  async cashTopup(cardId: string, amountPaisa: number): Promise<Receipt> {
    return this.write((db) => {
      const u = this.requireUser(db, ['CASHIER', 'ADMIN']);
      const card = this.card(db, cardId);
      if (card.status !== 'ACTIVE') throw new ApiError('Only active cards can be topped up');
      if (!Number.isInteger(amountPaisa) || amountPaisa < 1000) throw new ApiError('Minimum top-up is Rs. 10');
      const cfg = this.fareConfigAt(db, this.iso());
      if (card.balancePaisa + amountPaisa > cfg.maxBalancePaisa) throw new ApiError(`A card can hold at most ${formatRs(cfg.maxBalancePaisa)}`);
      const p: Payment = {
        id: uuid(), gateway: 'CASH', gatewayRef: `CASH-${randomHex(5).toUpperCase()}`, cardId, payerId: u.id,
        amountPaisa, status: 'SUCCESS', createdAt: this.iso(),
      };
      db.payments.push(p);
      const before = card.balancePaisa;
      this.post(db, card, 'RECHARGE', amountPaisa, `Cash top-up by ${u.fullName}`, null, u.id, undefined, p.id);
      this.audit(db, u, 'CASH_TOPUP', 'card', card.id, { balancePaisa: before }, { balancePaisa: card.balancePaisa }, null);
      return this.receipt(db, p);
    });
  }

  async adminCardAction(cardId: string, action: 'BLOCK' | 'UNBLOCK' | 'REPLACE', reason: string): Promise<PrintableCard | null> {
    if (reason.trim().length < 3) throw new ApiError('A reason is required');
    return this.write(async (db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const card = this.card(db, cardId);
      const before = { status: card.status, balancePaisa: card.balancePaisa };
      if (action === 'BLOCK') {
        if (card.status !== 'ACTIVE') throw new ApiError('Card is not active');
        card.status = 'BLOCKED';
      } else if (action === 'UNBLOCK') {
        if (card.status !== 'BLOCKED') throw new ApiError('Card is not blocked');
        card.status = 'ACTIVE';
      } else {
        return this.replaceCard(db, card, u, reason.trim());
      }
      this.audit(db, u, `CARD_${action}`, 'card', card.id, before, { status: card.status }, reason.trim());
      return null;
    });
  }

  /** P-10 and A-06: new card, old one REPLACED, balance moved with a TRANSFER pair. Discounts follow the card. */
  private async replaceCard(db: LocalDb, card: CardRow, actor: UserRow, reason: string): Promise<PrintableCard | null> {
    if (card.status === 'REPLACED') throw new ApiError('Card was already replaced');
    const before = { status: card.status, balancePaisa: card.balancePaisa };
    let printable: PrintableCard | null = null;
    let fresh: CardRow;
    if (card.kind === 'PHYSICAL') {
      printable = await this.newPhysicalCard(db, card.holderName, card.ownerId);
      fresh = db.cards.find((c) => c.cardNumber === printable!.cardNumber)!;
    } else {
      fresh = this.newCard(db, 'DIGITAL', card.holderName, card.ownerId);
    }
    const bal = card.balancePaisa;
    if (bal !== 0) {
      this.post(db, card, 'TRANSFER', -bal, `Balance moved to replacement card ${fresh.cardNumber}`, null, actor.id);
      this.post(db, fresh, 'TRANSFER', bal, `Balance moved from replaced card ${card.cardNumber}`, null, actor.id);
    }
    for (const a of db.discountApps.filter((x) => x.cardId === card.id && x.status === 'APPROVED')) {
      db.discountApps.push({ ...a, id: uuid(), cardId: fresh.id });
    }
    card.status = 'REPLACED';
    card.replacedBy = fresh.id;
    this.audit(db, actor, 'CARD_REPLACE', 'card', card.id, before, { status: 'REPLACED', newCard: fresh.cardNumber }, reason);
    return printable;
  }

  async listFareConfigs() {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return [...db.fareConfigs].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    });
  }

  async addFareConfig(cfg: Omit<FareConfig, 'id' | 'createdAt'>) {
    validateFare(cfg);
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const row: FareConfig = { ...cfg, id: uuid(), createdAt: this.iso() };
      db.fareConfigs.push(row);
      this.audit(db, u, 'FARE_CONFIG_ADD', 'fare_config', row.id, null, row, null);
      return row;
    });
  }

  async saveStop(stop: Omit<Stop, 'id'> & { id?: string }) {
    if (!stop.nameEn.trim()) throw new ApiError('Stop name is required');
    if (!(stop.lat > 26 && stop.lat < 31 && stop.lng > 79 && stop.lng < 89)) throw new ApiError('Location must be inside Nepal');
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const existing = stop.id ? db.stops.find((s) => s.id === stop.id) : undefined;
      const row: Stop = { id: existing?.id ?? uuid(), nameEn: stop.nameEn.trim(), nameNe: stop.nameNe.trim(), lat: stop.lat, lng: stop.lng };
      if (existing) Object.assign(existing, row);
      else db.stops.push(row);
      this.audit(db, u, existing ? 'STOP_EDIT' : 'STOP_ADD', 'stop', row.id, existing ? { ...existing } : null, row, null);
      return row;
    });
  }

  async saveRoute(route: Omit<Route, 'id'> & { id?: string }) {
    validateRoute(route);
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      for (const d of ['UP', 'DOWN'] as const) {
        for (const s of route.stops[d]) if (!db.stops.some((x) => x.id === s.stopId)) throw new ApiError('Unknown stop in route');
      }
      const existing = route.id ? db.routes.find((r) => r.id === route.id) : undefined;
      if (existing && db.runs.some((r) => r.routeId === existing.id && r.status === 'ACTIVE')) {
        throw new ApiError('Cannot change a route while a bus is running on it');
      }
      const row: Route = { id: existing?.id ?? uuid(), code: route.code.trim(), name: route.name.trim(), stops: route.stops };
      const before = existing ? structuredClone(existing) : null;
      if (existing) Object.assign(existing, row);
      else db.routes.push(row);
      this.audit(db, u, existing ? 'ROUTE_EDIT' : 'ROUTE_ADD', 'route', row.id, before, row, null);
      return row;
    });
  }

  async saveOperator(op: Omit<Operator, 'id'> & { id?: string }) {
    if (!op.name.trim()) throw new ApiError('Operator name is required');
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const existing = op.id ? db.operators.find((o) => o.id === op.id) : undefined;
      const row: Operator = { id: existing?.id ?? uuid(), name: op.name.trim() };
      if (existing) existing.name = row.name;
      else db.operators.push(row);
      this.audit(db, u, existing ? 'OPERATOR_EDIT' : 'OPERATOR_ADD', 'operator', row.id, null, row, null);
      return row;
    });
  }

  async listVehicles() {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return db.vehicles;
    });
  }

  async saveVehicle(v: Omit<Vehicle, 'id'> & { id?: string }) {
    if (!v.regNo.trim()) throw new ApiError('Registration number is required');
    if (!(v.capacity > 0 && v.capacity < 200)) throw new ApiError('Capacity must be between 1 and 199');
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      if (!db.routes.some((r) => r.id === v.routeId)) throw new ApiError('Choose a route');
      if (!db.operators.some((o) => o.id === v.operatorId)) throw new ApiError('Choose an operator');
      for (const cid of v.conductorIds) {
        if (db.users.find((x) => x.id === cid)?.role !== 'CONDUCTOR') throw new ApiError('Only conductors can be assigned to vehicles');
      }
      const existing = v.id ? db.vehicles.find((x) => x.id === v.id) : undefined;
      const row: Vehicle = { ...v, id: existing?.id ?? uuid(), regNo: v.regNo.trim() };
      const before = existing ? { ...existing } : null;
      if (existing) Object.assign(existing, row);
      else db.vehicles.push(row);
      this.audit(db, u, existing ? 'VEHICLE_EDIT' : 'VEHICLE_ADD', 'vehicle', row.id, before, row, null);
      return row;
    });
  }

  async listStaff(): Promise<StaffView[]> {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return db.users
        .filter((u) => u.role !== 'PASSENGER')
        .map((u) => ({ ...strip(u), vehicleIds: db.vehicles.filter((v) => v.conductorIds.includes(u.id)).map((v) => v.id) }));
    });
  }

  async setRole(phoneIn: string, role: Role, operatorId?: string) {
    const phone = normalisePhone(phoneIn);
    return this.write((db) => {
      const admin = this.requireUser(db, ['ADMIN']);
      const u = db.users.find((x) => x.phone === phone);
      if (!u) throw new ApiError('No account uses this phone number. Ask the person to register first.');
      if (u.id === admin.id && role !== 'ADMIN') throw new ApiError('You cannot remove your own admin role');
      if (role === 'OPERATOR_MANAGER' && !db.operators.some((o) => o.id === operatorId)) throw new ApiError('Choose the bus company this manager belongs to');
      const before = u.role;
      u.role = role;
      u.operatorId = role === 'OPERATOR_MANAGER' ? operatorId! : null;
      if (role !== 'CONDUCTOR') for (const v of db.vehicles) v.conductorIds = v.conductorIds.filter((id) => id !== u.id);
      this.audit(db, admin, 'ROLE_CHANGE', 'user', u.id, { role: before }, { role }, null);
      return strip(u);
    });
  }

  async listApplications(status?: CardApplication['status']) {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return db.applications
        .filter((a) => !status || a.status === status)
        .reverse()
        .map((a) => ({ ...a, applicantName: db.users.find((u) => u.id === a.applicantId)?.fullName ?? '?' }));
    });
  }

  async reviewApplication(id: string, approve: boolean, reason: string) {
    return this.write(async (db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const app = db.applications.find((a) => a.id === id);
      if (!app) throw new ApiError('Application not found');
      if (app.status !== 'PENDING') throw new ApiError('This application was already reviewed');
      if (!approve) {
        if (reason.trim().length < 3) throw new ApiError('Please give a reason for rejecting');
        app.status = 'REJECTED';
        app.rejectReason = reason.trim();
        this.audit(db, u, 'APPLICATION_REJECT', 'card_application', app.id, { status: 'PENDING' }, { status: 'REJECTED' }, reason.trim());
        return null;
      }
      const printable = await this.newPhysicalCard(db, app.holderName, app.applicantId);
      app.status = 'APPROVED';
      app.cardId = db.cards.find((c) => c.cardNumber === printable.cardNumber)!.id;
      this.audit(db, u, 'APPLICATION_APPROVE', 'card_application', app.id, { status: 'PENDING' }, { status: 'APPROVED', card: printable.cardNumber }, null);
      return printable;
    });
  }

  async generateCardBatch(count: number) {
    if (!Number.isInteger(count) || count < 1 || count > 100) throw new ApiError('Batch size must be 1 to 100');
    return this.write(async (db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const out: PrintableCard[] = [];
      for (let i = 0; i < count; i++) out.push(await this.newPhysicalCard(db, 'QuickFare Card', null));
      this.audit(db, u, 'CARD_BATCH', 'card_batch', uuid(), null, { count, first: out[0].cardNumber, last: out.at(-1)!.cardNumber }, null);
      return out;
    });
  }

  async listDisputes(status?: Dispute['status']) {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return db.disputes
        .filter((d) => !status || d.status === status)
        .reverse()
        .map((d) => {
          const j = db.journeys.find((x) => x.id === d.journeyId);
          return { ...d, trip: j ? this.tripView(db, j) : null, userName: db.users.find((u) => u.id === d.userId)?.fullName ?? '?' };
        });
    });
  }

  async resolveDispute(id: string, refundPaisa: number, resolution: string) {
    if (resolution.trim().length < 3) throw new ApiError('Please write the resolution');
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const d = db.disputes.find((x) => x.id === id);
      if (!d || d.status !== 'OPEN') throw new ApiError('This report is not open');
      const j = db.journeys.find((x) => x.id === d.journeyId)!;
      if (!Number.isInteger(refundPaisa) || refundPaisa < 0) throw new ApiError('Refund must be zero or more');
      if (refundPaisa > (j.farePaisa ?? 0)) throw new ApiError('Refund cannot be more than the fare charged');
      if (refundPaisa > 0) {
        this.post(db, this.card(db, d.cardId), 'REFUND', refundPaisa, `Refund for reported trip: ${resolution.trim()}`, j.id, u.id);
        j.status = 'REFUNDED';
        d.status = 'REFUNDED';
      } else {
        d.status = 'RESOLVED';
      }
      d.resolution = resolution.trim();
      d.refundPaisa = refundPaisa;
      this.audit(db, u, 'DISPUTE_RESOLVE', 'dispute', d.id, { status: 'OPEN' }, { status: d.status, refundPaisa }, resolution.trim());
    });
  }

  async reports(f: ReportFilter): Promise<Reports> {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      const inRange = (iso: string | null) => !!iso && kathmanduDate(iso) >= f.from && kathmanduDate(iso) <= f.to;
      const js = db.journeys.filter(
        (j) => j.status !== 'OPEN' && inRange(j.exitedAt) && (!f.routeId || j.routeId === f.routeId) && (!f.vehicleId || j.vehicleId === f.vehicleId),
      );
      const byDay = new Map<string, Reports['revenueByDay'][number]>();
      for (const j of js) {
        const k = kathmanduDate(j.exitedAt!);
        const row = byDay.get(k) ?? { date: k, fares: 0, penalties: 0, refunds: 0, trips: 0 };
        if (j.status === 'AUTO_CLOSED') row.penalties += j.farePaisa ?? 0;
        else row.fares += j.farePaisa ?? 0;
        row.refunds += db.disputes.filter((d) => d.journeyId === j.id).reduce((s, d) => s + d.refundPaisa, 0);
        row.trips += 1;
        byDay.set(k, row);
      }
      const stops = new Map<string, { stopName: string; boardings: number; exits: number }>();
      const bump = (name: string, key: 'boardings' | 'exits') => {
        const r = stops.get(name) ?? { stopName: name, boardings: 0, exits: 0 };
        r[key] += 1;
        stops.set(name, r);
      };
      for (const j of js) {
        const b = this.routeStop(db, j.routeId, j.direction, j.boardSeq);
        if (b) bump(this.stopName(db, b.stopId), 'boardings');
        const e = j.exitSeq ? this.routeStop(db, j.routeId, j.direction, j.exitSeq) : null;
        if (e) bump(this.stopName(db, e.stopId), 'exits');
      }
      const rech = new Map<string, Reports['recharges'][number]>();
      for (const p of db.payments.filter((x) => x.status === 'SUCCESS' && inRange(x.createdAt))) {
        const k = kathmanduDate(p.createdAt);
        const r = rech.get(k) ?? { date: k, online: 0, cash: 0, count: 0 };
        if (p.gateway === 'CASH') r.cash += p.amountPaisa;
        else r.online += p.amountPaisa;
        r.count += 1;
        rech.set(k, r);
      }
      const veh = new Map<string, Reports['revenueByVehicle'][number]>();
      for (const j of js) {
        const v = db.vehicles.find((x) => x.id === j.vehicleId);
        const key = v?.regNo ?? '?';
        const r = veh.get(key) ?? { regNo: key, operatorName: db.operators.find((o) => o.id === v?.operatorId)?.name ?? '', fares: 0, trips: 0 };
        r.fares += j.farePaisa ?? 0;
        r.trips += 1;
        veh.set(key, r);
      }
      const byDate = <T extends { date: string }>(a: T, b: T) => a.date.localeCompare(b.date);
      return {
        revenueByDay: [...byDay.values()].sort(byDate),
        boardingsByStop: [...stops.values()].sort((a, b) => b.boardings - a.boardings),
        recharges: [...rech.values()].sort(byDate),
        revenueByVehicle: [...veh.values()].sort((a, b) => b.fares - a.fares),
      };
    });
  }

  async dashboard(): Promise<DashboardStats> {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      const today = kathmanduDate(this.iso());
      return {
        todayFaresPaisa: db.journeys.filter((j) => j.status !== 'OPEN' && j.exitedAt && kathmanduDate(j.exitedAt) === today).reduce((s, j) => s + (j.farePaisa ?? 0), 0),
        todayRechargesPaisa: db.payments.filter((p) => p.status === 'SUCCESS' && kathmanduDate(p.createdAt) === today).reduce((s, p) => s + p.amountPaisa, 0),
        activeRuns: db.runs.filter((r) => r.status === 'ACTIVE').length,
        openJourneys: db.journeys.filter((j) => j.status === 'OPEN').length,
        blockedCards: db.cards.filter((c) => c.status === 'BLOCKED').length,
        pendingApplications: db.applications.filter((a) => a.status === 'PENDING').length,
        openDisputes: db.disputes.filter((d) => d.status === 'OPEN').length,
        pendingDiscounts: db.discountApps.filter((a) => a.status === 'PENDING').length,
        heldCorrections: db.corrections.filter((c) => c.status === 'HELD').length,
        openFlags: db.flags.filter((f) => f.status === 'OPEN').length,
      };
    });
  }

  async auditLog(page: number, size: number) {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return this.page([...db.audit].reverse(), page, size);
    });
  }

  // ================================================================ round 2: passenger
  /** P-09: link a printed card using its card number and the activation code from the card slip. */
  async linkCard(cardNumber: string, activationCode: string) {
    const num = cardNumber.replace(/\D/g, '');
    if (!isValidCardNumber(num)) throw new ApiError('Please check the 16-digit card number');
    if (!/^\d{6}$/.test(activationCode.trim())) throw new ApiError('The activation code has 6 digits');
    return this.write(async (db) => {
      const u = this.requireUser(db, ['PASSENGER']);
      const card = db.cards.find((c) => c.cardNumber === num);
      // same message for every failure, so card numbers cannot be probed
      const bad = 'Card number or activation code is wrong';
      if (!card || card.kind !== 'PHYSICAL' || !card.activationHash) throw new ApiError(bad);
      if ((await sha256Hex(activationCode.trim())) !== card.activationHash) throw new ApiError(bad);
      if (card.status === 'REPLACED') throw new ApiError('This card was replaced and cannot be linked');
      if (card.ownerId === u.id) throw new ApiError('This card is already linked to your account');
      if (card.ownerId) throw new ApiError('This card is already linked to another account');
      if (db.cards.filter((c) => c.ownerId === u.id && c.status !== 'REPLACED').length >= 6) throw new ApiError('An account can manage at most 6 cards');
      card.ownerId = u.id;
      this.audit(db, u, 'CARD_LINK', 'card', card.id, { ownerId: null }, { ownerId: u.id }, 'Linked by family manager');
      return this.cardView(db, card);
    });
  }

  /** P-09: stop managing a family card. The card and its balance stay with the cardholder. */
  async unlinkCard(cardId: string) {
    return this.write((db) => {
      const u = this.requireUser(db, ['PASSENGER']);
      const card = this.ownCard(db, u, cardId);
      if (card.kind !== 'PHYSICAL') throw new ApiError('Your own app card cannot be unlinked');
      if (db.journeys.some((j) => j.cardId === card.id && j.status === 'OPEN')) throw new ApiError('This card is on a bus right now. Try again after the trip.');
      card.ownerId = null;
      this.audit(db, u, 'CARD_UNLINK', 'card', card.id, { ownerId: u.id }, { ownerId: null }, `Unlinked, balance ${formatRs(card.balancePaisa)} stays on the card`);
    });
  }

  /** P-10: the owner replaces a lost or damaged card; the balance moves to the new card. */
  async replaceMyCard(cardId: string) {
    return this.write(async (db) => {
      const u = this.requireUser(db, ['PASSENGER']);
      const card = this.ownCard(db, u, cardId);
      if (card.status === 'REPLACED') throw new ApiError('Card was already replaced');
      if (db.journeys.some((j) => j.cardId === card.id && j.status === 'OPEN')) throw new ApiError('This card is on a bus right now. Try again after the trip.');
      return this.replaceCard(db, card, u, 'Replaced by card owner (lost or damaged)');
    });
  }

  /** F-07: apply for a student or senior discount on one of your cards. */
  async applyDiscount(input: { cardId: string; type: DiscountType; idNumber: string; institution: string; expiryDate: string; photo: string }) {
    const idNumber = input.idNumber.trim();
    const institution = input.institution.trim();
    if (!['STUDENT', 'SENIOR'].includes(input.type)) throw new ApiError('Choose student or senior citizen');
    if (idNumber.length < 3) throw new ApiError('Please enter the ID card number');
    if (input.type === 'STUDENT' && institution.length < 2) throw new ApiError('Please enter the school or college name');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiryDate)) throw new ApiError('Please enter the ID expiry date');
    if (!input.photo.startsWith('data:image/')) throw new ApiError('Please add a photo of the ID card');
    if (input.photo.length > 700_000) throw new ApiError('The photo is too large. Please use a smaller picture.');
    return this.write((db) => {
      const u = this.requireUser(db, ['PASSENGER']);
      const card = this.ownCard(db, u, input.cardId);
      if (card.status !== 'ACTIVE') throw new ApiError('This card is not active');
      if (input.expiryDate <= this.today()) throw new ApiError('This ID card has already expired');
      if (db.discountApps.some((a) => a.cardId === card.id && a.status === 'PENDING')) throw new ApiError('This card already has an application waiting for review');
      const app: DiscountApplication = {
        id: uuid(), cardId: card.id, applicantId: u.id, type: input.type, idNumber, institution: input.type === 'STUDENT' ? institution : '',
        expiryDate: input.expiryDate, photo: input.photo, status: 'PENDING', rejectReason: null, createdAt: this.iso(),
      };
      db.discountApps.push(app);
      return app;
    });
  }

  async myDiscountApplications() {
    return this.read((db) => {
      const u = this.requireUser(db);
      const mine = new Set(db.cards.filter((c) => c.ownerId === u.id).map((c) => c.id));
      return db.discountApps.filter((a) => mine.has(a.cardId)).reverse();
    });
  }

  /** F-01: how close the card is to today's free ride. */
  async freeRideStatus(cardId: string): Promise<FreeRideStatus> {
    return this.read((db) => {
      const u = this.requireUser(db);
      this.ownCard(db, u, cardId);
      const cfg = this.fareConfigAt(db, this.iso());
      const spent = this.spentToday(db, cardId);
      const used = this.freeRideUsedToday(db, cardId);
      return {
        mode: cfg.freeRideMode, spentTodayPaisa: spent, thresholdPaisa: cfg.freeRideThresholdPaisa, maxFreePaisa: cfg.freeRideMaxPaisa,
        freeRideUsedToday: used,
        nextRideFree: cfg.freeRideMode === 'DAILY_CAP' ? spent >= cfg.freeRideThresholdPaisa : cfg.freeRideMode === 'SINGLE_FREE_RIDE' && !used && spent >= cfg.freeRideThresholdPaisa,
      };
    });
  }

  /** F-10 and F-11: the passenger says where they got off after a forgotten tap-out. */
  async correctTrip(journeyId: string, exitSeq: number): Promise<Correction> {
    return this.write((db) => {
      const u = this.requireUser(db, ['PASSENGER']);
      const j = db.journeys.find((x) => x.id === journeyId);
      if (!j) throw new ApiError('Trip not found');
      const card = this.ownCard(db, u, j.cardId);
      if (j.status !== 'AUTO_CLOSED') throw new ApiError('Only trips charged the full penalty fare can be corrected');
      if (db.corrections.some((c) => c.journeyId === j.id && c.status !== 'REJECTED')) throw new ApiError('This trip was already corrected');
      const cfg = db.fareConfigs.find((c) => c.id === j.fareConfigId) ?? this.fareConfigAt(db, j.boardedAt);
      if (this.now() - new Date(j.boardedAt).getTime() > cfg.correctionWindowDays * 86400000) {
        throw new ApiError(`Trips can be corrected only within ${cfg.correctionWindowDays} days`);
      }
      const month = this.today().slice(0, 7);
      const used = db.corrections.filter((c) => c.cardId === card.id && c.status !== 'REJECTED' && kathmanduDate(c.createdAt).slice(0, 7) === month).length;
      if (used >= cfg.correctionMaxPerMonth) throw new ApiError(`A card can correct at most ${cfg.correctionMaxPerMonth} trips a month. Please use "Report a problem" instead.`);
      const stops = db.routes.find((r) => r.id === j.routeId)?.stops[j.direction] ?? [];
      const b = stops.find((s) => s.seq === j.boardSeq);
      const e = stops.find((s) => s.seq === exitSeq);
      if (!b || !e || exitSeq <= j.boardSeq) throw new ApiError('Choose a stop after the one where you got on');
      const newFare = priceTrip({ ...cfg, freeRideMode: 'OFF' }, distanceM(b.cumM, e.cumM), discountPct(cfg, j.discountType), 0, true).farePaisa;
      const oldFare = j.farePaisa ?? cfg.penaltyFarePaisa;
      const refund = Math.max(0, oldFare - newFare);
      const held = refund > cfg.correctionReviewAbovePaisa;
      const c: Correction = {
        id: uuid(), journeyId: j.id, cardId: card.id, userId: u.id, exitSeq, oldFarePaisa: oldFare, newFarePaisa: newFare,
        refundPaisa: refund, status: held ? 'HELD' : 'REFUNDED', createdAt: this.iso(),
      };
      db.corrections.push(c);
      if (held) this.flag(db, card.id, 'LARGE_CORRECTION', `Correction asks for ${formatRs(refund)} back - held for review`);
      else this.applyCorrection(db, c, null);
      if (used + 1 >= cfg.correctionMaxPerMonth) this.flag(db, card.id, 'EXCESSIVE_CORRECTIONS', `${used + 1} self-corrections this month`);
      return c;
    });
  }

  private applyCorrection(db: LocalDb, c: Correction, actor: UserRow | null) {
    const j = db.journeys.find((x) => x.id === c.journeyId)!;
    const stop = this.routeStop(db, j.routeId, j.direction, c.exitSeq);
    if (c.refundPaisa > 0) {
      this.post(db, this.card(db, c.cardId), 'REFUND', c.refundPaisa, `Trip corrected: got off at ${stop ? this.stopName(db, stop.stopId) : '?'}`, j.id, actor?.id ?? c.userId);
    }
    j.exitSeq = c.exitSeq;
    j.farePaisa = c.newFarePaisa;
    j.status = 'CORRECTED';
    c.status = 'REFUNDED';
  }

  // ================================================================ round 2: admin
  async listDiscountApplications(status?: DiscountApplication['status']): Promise<DiscountApplicationView[]> {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return db.discountApps.filter((a) => !status || a.status === status).reverse().map((a) => {
        const card = db.cards.find((c) => c.id === a.cardId);
        return {
          ...a, holderName: card?.holderName ?? '?', cardNumber: card?.cardNumber ?? '?',
          applicantName: db.users.find((x) => x.id === a.applicantId)?.fullName ?? '?', photoUrl: a.photo,
        };
      });
    });
  }

  /** F-08: approve or reject a discount after checking the ID picture. */
  async reviewDiscount(id: string, approve: boolean, reason: string) {
    if (!approve && reason.trim().length < 3) throw new ApiError('Please give a reason for rejecting');
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const a = db.discountApps.find((x) => x.id === id);
      if (!a || a.status !== 'PENDING') throw new ApiError('This application is not waiting for review');
      a.status = approve ? 'APPROVED' : 'REJECTED';
      a.rejectReason = approve ? null : reason.trim();
      this.audit(db, u, approve ? 'DISCOUNT_APPROVE' : 'DISCOUNT_REJECT', 'card', a.cardId, { status: 'PENDING' }, { status: a.status, type: a.type, expiry: a.expiryDate }, reason.trim() || null);
    });
  }

  async listCorrections(status?: Correction['status']) {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return db.corrections.filter((c) => !status || c.status === status).reverse().map((c) => {
        const j = db.journeys.find((x) => x.id === c.journeyId);
        return { ...c, trip: j ? this.tripView(db, j) : null, userName: db.users.find((x) => x.id === c.userId)?.fullName ?? '?' };
      });
    });
  }

  async reviewCorrection(id: string, approve: boolean) {
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const c = db.corrections.find((x) => x.id === id);
      if (!c || c.status !== 'HELD') throw new ApiError('This correction is not waiting for review');
      if (approve) this.applyCorrection(db, c, u);
      else c.status = 'REJECTED';
      this.audit(db, u, approve ? 'CORRECTION_APPROVE' : 'CORRECTION_REJECT', 'journey', c.journeyId, { status: 'HELD' }, { status: c.status, refundPaisa: c.refundPaisa }, null);
    });
  }

  async listFlags(status?: SuspiciousFlag['status']) {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return db.flags.filter((f) => !status || f.status === status).reverse().map((f) => {
        const card = db.cards.find((c) => c.id === f.cardId);
        return { ...f, cardNumber: card?.cardNumber ?? '?', holderName: card?.holderName ?? '?' };
      });
    });
  }

  async resolveFlag(id: string, action: 'DISMISS' | 'BLOCK_CARD') {
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const f = db.flags.find((x) => x.id === id);
      if (!f || f.status !== 'OPEN') throw new ApiError('This alert is not open');
      if (action === 'BLOCK_CARD') {
        const card = this.card(db, f.cardId);
        if (card.status === 'ACTIVE') {
          card.status = 'BLOCKED';
          this.audit(db, u, 'CARD_BLOCK', 'card', card.id, { status: 'ACTIVE' }, { status: 'BLOCKED' }, `Suspicious activity: ${f.kind}`);
        }
        f.status = 'ACTIONED';
      } else {
        f.status = 'DISMISSED';
      }
      this.audit(db, u, `FLAG_${f.status}`, 'flag', f.id, { status: 'OPEN' }, { status: f.status }, f.detail);
    });
  }

  /** A-08: manual credit or debit with a written reason. Never edits old ledger rows. */
  async adjustBalance(cardId: string, amountPaisa: number, reason: string) {
    if (!Number.isInteger(amountPaisa) || amountPaisa === 0) throw new ApiError('Enter an amount other than zero');
    if (reason.trim().length < 5) throw new ApiError('Please write a reason (at least 5 characters)');
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const card = this.card(db, cardId);
      if (card.status === 'REPLACED') throw new ApiError('This card was replaced. Adjust the new card instead.');
      const cfg = this.fareConfigAt(db, this.iso());
      if (card.balancePaisa + amountPaisa > cfg.maxBalancePaisa) throw new ApiError(`A card can hold at most ${formatRs(cfg.maxBalancePaisa)}`);
      if (card.balancePaisa + amountPaisa < -cfg.overdraftLimitPaisa) throw new ApiError('This would take the card below its overdraft limit');
      const before = card.balancePaisa;
      this.post(db, card, 'ADJUSTMENT', amountPaisa, `Manual adjustment: ${reason.trim()}`, null, u.id);
      this.audit(db, u, 'BALANCE_ADJUST', 'card', card.id, { balancePaisa: before }, { balancePaisa: card.balancePaisa }, reason.trim());
    });
  }

  // ---------------- F-05 settlement
  private buildLines(db: LocalDb, date: string, operatorId?: string): SettlementLine[] {
    return db.operators.filter((o) => !operatorId || o.id === operatorId).map((o) => {
      const js = db.journeys.filter((j) => j.operatorId === o.id && j.status !== 'OPEN' && j.exitedAt && kathmanduDate(j.exitedAt) === date);
      const fares = js.filter((j) => j.status !== 'AUTO_CLOSED').reduce((s, j) => s + (j.farePaisa ?? 0), 0);
      const penalties = js.filter((j) => j.status === 'AUTO_CLOSED').reduce((s, j) => s + (j.farePaisa ?? 0), 0);
      const ids = new Set(js.map((j) => j.id));
      const refunds = db.disputes.filter((d) => ids.has(d.journeyId)).reduce((s, d) => s + d.refundPaisa, 0);
      return {
        operatorId: o.id, operatorName: o.name, trips: js.length,
        grossPaisa: js.reduce((s, j) => s + (j.baseFarePaisa ?? j.farePaisa ?? 0), 0),
        discountPaisa: js.reduce((s, j) => s + j.discountPaisa, 0),
        freeRidePaisa: js.reduce((s, j) => s + j.freePaisa, 0),
        faresPaisa: fares, penaltiesPaisa: penalties, refundsPaisa: refunds, netPaisa: fares + penalties - refunds,
      };
    });
  }

  private upsertSettlement(db: LocalDb, date: string): Settlement {
    let st = db.settlements.find((x) => x.date === date);
    if (st?.status === 'APPROVED') return st;
    const lines = this.buildLines(db, date);
    if (!st) {
      st = { id: uuid(), date, status: 'DRAFT', lines, totalNetPaisa: 0, createdAt: this.iso(), approvedAt: null, approvedBy: null };
      db.settlements.push(st);
    }
    st.lines = lines;
    st.totalNetPaisa = lines.reduce((s, l) => s + l.netPaisa, 0);
    return st;
  }

  /**
   * The nightly job: yesterday's draft is made automatically (the server uses pg_cron).
   * Writes only when something is missing, so pages that reload on every change do not loop.
   */
  private async autoSettle() {
    const yesterday = kathmanduDate(new Date(this.now() - 86400000).toISOString());
    const missing = await this.read((db) => !db.settlements.some((x) => x.date === yesterday));
    if (missing) {
      await this.write((db) => {
        if (!db.settlements.some((x) => x.date === yesterday)) this.upsertSettlement(db, yesterday);
      });
    }
  }

  async listSettlements() {
    await this.read((db) => this.requireUser(db, ['ADMIN']));
    await this.autoSettle();
    return this.read((db) => [...db.settlements].sort((a, b) => b.date.localeCompare(a.date)));
  }

  async generateSettlement(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError('Choose a date');
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      if (date >= this.today()) throw new ApiError('Settlement can be made only for a day that has finished');
      if (db.settlements.find((x) => x.date === date)?.status === 'APPROVED') throw new ApiError('This day is approved and locked');
      const st = this.upsertSettlement(db, date);
      this.audit(db, u, 'SETTLEMENT_GENERATE', 'settlement', st.id, null, { date, totalNetPaisa: st.totalNetPaisa }, null);
      return st;
    });
  }

  async approveSettlement(id: string) {
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const st = db.settlements.find((x) => x.id === id);
      if (!st) throw new ApiError('Settlement not found');
      if (st.status === 'APPROVED') throw new ApiError('Already approved');
      this.upsertSettlement(db, st.date); // final numbers at the moment of approval
      st.status = 'APPROVED';
      st.approvedAt = this.iso();
      st.approvedBy = u.fullName;
      this.audit(db, u, 'SETTLEMENT_APPROVE', 'settlement', st.id, { status: 'DRAFT' }, { status: 'APPROVED', totalNetPaisa: st.totalNetPaisa }, null);
    });
  }

  // ---------------- A-14 route simulation
  private simPosition(db: LocalDb, sim: Simulation): LiveBus | null {
    const route = db.routes.find((r) => r.id === sim.routeId);
    const stops = route?.stops[sim.direction];
    if (!route || !stops || stops.length < 2) return null;
    const total = stops[stops.length - 1].cumM;
    const travelled = ((this.now() - new Date(sim.startedAt).getTime()) / 3600000) * sim.speedKmh * 1000;
    const at = travelled % total; // loops back to the start
    let i = 0;
    while (i < stops.length - 2 && stops[i + 1].cumM <= at) i++;
    const a = db.stops.find((s) => s.id === stops[i].stopId)!;
    const b = db.stops.find((s) => s.id === stops[i + 1].stopId)!;
    const f = (at - stops[i].cumM) / (stops[i + 1].cumM - stops[i].cumM);
    const n = db.simulations.indexOf(sim) + 1;
    return {
      vehicleId: `sim-${sim.id}`, regNo: `SIMULATED ${n}`, operatorName: 'Simulation', routeId: sim.routeId, direction: sim.direction,
      lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f, source: 'SIM', updatedAt: this.iso(),
      currentSeq: stops[i].seq, onBoard: 0, capacity: 0, speedKmh: sim.speedKmh, progressM: at, totalM: total,
    };
  }

  async listSimulations() {
    return this.read((db) => {
      this.requireUser(db, ['ADMIN']);
      return db.simulations;
    });
  }

  async startSimulation(routeId: string, direction: Direction, speedKmh: number) {
    if (!(speedKmh >= 5 && speedKmh <= 80)) throw new ApiError('Speed must be between 5 and 80 km/h');
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      if (!db.routes.some((r) => r.id === routeId)) throw new ApiError('Route not found');
      if (db.simulations.length >= 10) throw new ApiError('At most 10 simulated buses can run at once');
      const sim: Simulation = { id: uuid(), routeId, direction, speedKmh, startedAt: this.iso() };
      db.simulations.push(sim);
      this.audit(db, u, 'SIMULATION_START', 'route', routeId, null, { direction, speedKmh }, null);
      return sim;
    });
  }

  async stopSimulation(id: string) {
    return this.write((db) => {
      const u = this.requireUser(db, ['ADMIN']);
      const sim = db.simulations.find((x) => x.id === id);
      if (!sim) return;
      db.simulations = db.simulations.filter((x) => x.id !== id);
      this.audit(db, u, 'SIMULATION_STOP', 'route', sim.routeId, null, null, null);
    });
  }

  // ---------------- F-06 operator manager portal
  async operatorOverview(): Promise<OperatorOverview> {
    await this.read((db) => this.requireUser(db, ['OPERATOR_MANAGER']));
    await this.autoSettle();
    return this.read((db) => {
      const u = this.requireUser(db, ['OPERATOR_MANAGER']);
      const op = db.operators.find((o) => o.id === u.operatorId);
      if (!op) throw new ApiError('Your account is not linked to a bus company');
      const today = this.today();
      const mine = db.journeys.filter((j) => j.operatorId === op.id);
      const todayJs = mine.filter((j) => j.status !== 'OPEN' && j.exitedAt && kathmanduDate(j.exitedAt) === today);
      return {
        operator: op,
        vehicles: db.vehicles.filter((v) => v.operatorId === op.id).map((v) => ({ ...v, running: db.runs.some((r) => r.status === 'ACTIVE' && r.vehicleId === v.id) })),
        todayTrips: todayJs.length,
        todayFaresPaisa: todayJs.filter((j) => j.status !== 'AUTO_CLOSED').reduce((s, j) => s + (j.farePaisa ?? 0), 0),
        todayPenaltiesPaisa: todayJs.filter((j) => j.status === 'AUTO_CLOSED').reduce((s, j) => s + (j.farePaisa ?? 0), 0),
        recentTrips: [...mine].sort((a, b) => b.boardedAt.localeCompare(a.boardedAt)).slice(0, 30).map((j) => this.tripView(db, j)),
        settlements: [...db.settlements].sort((a, b) => b.date.localeCompare(a.date)).map((st) => {
          const lines = st.lines.filter((l) => l.operatorId === op.id);
          return { ...st, lines, totalNetPaisa: lines.reduce((s, l) => s + l.netPaisa, 0) };
        }),
      };
    });
  }

  subscribe(cb: () => void) {
    if (typeof window === 'undefined') return () => {};
    const onStorage = (e: StorageEvent) => {
      if (e.key === DB_KEY || e.key === SESSION_KEY) cb();
    };
    window.addEventListener(CHANGE_EVENT, cb);
    window.addEventListener('storage', onStorage); // changes made in other tabs
    return () => {
      window.removeEventListener(CHANGE_EVENT, cb);
      window.removeEventListener('storage', onStorage);
    };
  }
}

// ================================================================ validation helpers
function strip(u: UserRow): Profile {
  return { id: u.id, fullName: u.fullName, phone: u.phone, role: u.role, operatorId: u.operatorId ?? null, createdAt: u.createdAt };
}

function stripCard(c: CardRow): Card {
  return {
    id: c.id, cardNumber: c.cardNumber, kind: c.kind, status: c.status, holderName: c.holderName,
    ownerId: c.ownerId, balancePaisa: c.balancePaisa, createdAt: c.createdAt,
  };
}

export function validateFare(c: Omit<FareConfig, 'id' | 'createdAt'>) {
  const ints = [c.baseFarePaisa, c.perKmPaisa, c.minFarePaisa, c.maxFarePaisa, c.penaltyFarePaisa, c.minBoardingPaisa, c.overdraftLimitPaisa, c.maxBalancePaisa];
  if (ints.some((n) => !Number.isInteger(n) || n < 0)) throw new ApiError('All amounts must be zero or more');
  if (c.minFarePaisa > c.maxFarePaisa) throw new ApiError('Minimum fare cannot be more than maximum fare');
  for (const p of [c.studentDiscountPct, c.seniorDiscountPct]) if (!Number.isInteger(p) || p < 0 || p > 100) throw new ApiError('Discounts must be whole percentages from 0 to 100');
  if (!['OFF', 'SINGLE_FREE_RIDE', 'DAILY_CAP'].includes(c.freeRideMode)) throw new ApiError('Choose a free ride rule');
  const more = [c.freeRideThresholdPaisa, c.freeRideMaxPaisa, c.correctionMaxPerMonth, c.correctionWindowDays, c.correctionReviewAbovePaisa];
  if (more.some((n) => !Number.isInteger(n) || n < 0)) throw new ApiError('All amounts must be zero or more');
  if (Number.isNaN(new Date(c.effectiveFrom).getTime())) throw new ApiError('Choose a valid start date');
}

export function validateRoute(r: Omit<Route, 'id'>) {
  if (!r.code.trim() || !r.name.trim()) throw new ApiError('Route code and name are required');
  for (const d of ['UP', 'DOWN'] as const) {
    const s = r.stops[d];
    if (s.length < 2) throw new ApiError('Each direction needs at least 2 stops');
    if (s[0].cumM !== 0) throw new ApiError('The first stop must be at 0 km');
    for (let i = 0; i < s.length; i++) {
      if (s[i].seq !== i + 1) throw new ApiError('Stops must be numbered 1, 2, 3...');
      if (i > 0 && s[i].cumM <= s[i - 1].cumM) throw new ApiError('Distances must increase along the route');
    }
  }
}
