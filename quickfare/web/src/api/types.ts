// The single interface the screens talk to. Two implementations exist:
//  - LocalApi:    everything runs in the browser, data kept in localStorage (demo mode)
//  - SupabaseApi: data in Supabase Postgres, money logic in SQL functions (online mode)
import type {
  AuditEntry, Card, CardApplication, Correction, Direction, DiscountApplication, DiscountType, Dispute, FareConfig,
  FreeRideMode, Gateway, Journey, LedgerEntry, Operator, Payment, Profile, Role, Route, ScanMode, ScanResult,
  Settlement, Simulation, Stop, SuspiciousFlag, TripRun, Vehicle,
} from '../core/types';

export interface Paged<T> {
  rows: T[];
  total: number;
}

export interface TripView extends Journey {
  routeName: string;
  boardStopName: string;
  exitStopName: string | null;
  vehicleRegNo: string;
  disputeStatus: Dispute['status'] | null;
}

export interface CardDetail {
  card: Card;
  owner: Profile | null;
}

export interface QrToken {
  token: string;
  issuedAt: number; // ms epoch
  refreshInSec: number;
}

export type RechargeRedirect =
  | { kind: 'demo' } // local demo gateway page inside the app
  | { kind: 'form'; action: string; fields: Record<string, string> } // eSewa: POST form
  | { kind: 'url'; url: string }; // Khalti: redirect to payment_url

export interface RechargeStart {
  paymentId: string;
  redirect: RechargeRedirect;
}

export interface Receipt {
  paymentId: string;
  status: Payment['status'];
  amountPaisa: number;
  balancePaisa: number;
  cardNumber: string;
  gateway: string;
  at: string;
}

export interface PrintableCard {
  cardNumber: string;
  holderName: string;
  qrPayload: string; // QFP.<code> - shown only once, store safely
  activationCode: string;
}

export interface RunStopView {
  seq: number;
  stopId: string;
  nameEn: string;
  nameNe: string;
  cumM: number;
  lat: number;
  lng: number;
}

export interface RunView {
  run: TripRun;
  routeName: string;
  vehicleRegNo: string;
  stops: RunStopView[];
  onBoard: number;
  faresPaisa: number;
}

export interface LiveBus {
  vehicleId: string;
  regNo: string;
  operatorName: string;
  routeId: string;
  direction: Direction;
  lat: number;
  lng: number;
  source: 'GPS' | 'STOP' | 'SIM';
  updatedAt: string;
  currentSeq: number;
  onBoard: number;
  capacity: number;
  speedKmh?: number; // simulated buses
  progressM?: number; // simulated buses: metres from the first stop
  totalM?: number;
}

export interface FreeRideStatus {
  mode: FreeRideMode;
  spentTodayPaisa: number;
  thresholdPaisa: number;
  maxFreePaisa: number;
  freeRideUsedToday: boolean;
  nextRideFree: boolean;
}

export interface OperatorOverview {
  operator: Operator;
  vehicles: (Vehicle & { running: boolean })[];
  todayTrips: number;
  todayFaresPaisa: number;
  todayPenaltiesPaisa: number;
  recentTrips: TripView[];
  settlements: Settlement[];
}

export interface DiscountApplicationView extends DiscountApplication {
  holderName: string;
  cardNumber: string;
  applicantName: string;
  photoUrl: string;
}

export interface ReportFilter {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD inclusive
  routeId?: string;
  vehicleId?: string;
}

export interface Reports {
  revenueByDay: { date: string; fares: number; penalties: number; refunds: number; trips: number }[];
  boardingsByStop: { stopName: string; boardings: number; exits: number }[];
  recharges: { date: string; online: number; cash: number; count: number }[];
  revenueByVehicle: { regNo: string; operatorName: string; fares: number; trips: number }[];
}

export interface DashboardStats {
  todayFaresPaisa: number;
  todayRechargesPaisa: number;
  activeRuns: number;
  openJourneys: number;
  blockedCards: number;
  pendingApplications: number;
  openDisputes: number;
  pendingDiscounts: number;
  heldCorrections: number;
  openFlags: number;
}

export interface StaffView extends Profile {
  vehicleIds: string[];
}

export interface Api {
  mode: 'local' | 'supabase';

  // ---------- auth (P-01, P-02)
  currentUser(): Promise<Profile | null>;
  requestOtp(phone: string, purpose: 'REGISTER' | 'RESET' | 'UNBLOCK'): Promise<{ demoCode: string | null }>;
  register(input: { fullName: string; phone: string; password: string; otp: string }): Promise<Profile>;
  login(phone: string, password: string): Promise<Profile>;
  logout(): Promise<void>;
  resetPassword(phone: string, otp: string, newPassword: string): Promise<void>;

  // ---------- passenger
  myCards(): Promise<Card[]>;
  issueQrToken(cardId: string): Promise<QrToken>;
  ledger(cardId: string, page: number, pageSize: number): Promise<Paged<LedgerEntry>>;
  trips(cardId: string, page: number, pageSize: number): Promise<Paged<TripView>>;
  blockCard(cardId: string): Promise<void>;
  unblockCard(cardId: string, password: string, otp: string): Promise<void>;
  applyForCard(input: { holderName: string; holderPhone: string; pickupOffice: string }): Promise<CardApplication>;
  myApplications(): Promise<CardApplication[]>;
  reportDispute(journeyId: string, note: string): Promise<Dispute>;
  startRecharge(cardId: string, amountPaisa: number, gateway: Gateway): Promise<RechargeStart>;
  /** Local demo gateway only: simulate the gateway's answer (and duplicate callbacks). */
  demoGatewayCallback(paymentId: string, outcome: 'SUCCESS' | 'FAILED' | 'CANCELLED'): Promise<void>;
  /** Confirm a payment after returning from the gateway (verifies with the gateway in Supabase mode). */
  confirmRecharge(params: Record<string, string>): Promise<Receipt>;
  getReceipt(paymentId: string): Promise<Receipt>;

  // ---------- round 2: family cards, replacement, discounts, free ride, self-correction
  linkCard(cardNumber: string, activationCode: string): Promise<Card>; // P-09
  unlinkCard(cardId: string): Promise<void>;
  replaceMyCard(cardId: string): Promise<PrintableCard | null>; // P-10
  applyDiscount(input: { cardId: string; type: DiscountType; idNumber: string; institution: string; expiryDate: string; photo: string }): Promise<DiscountApplication>; // F-07
  myDiscountApplications(): Promise<DiscountApplication[]>;
  freeRideStatus(cardId: string): Promise<FreeRideStatus>; // F-01
  correctTrip(journeyId: string, exitSeq: number): Promise<Correction>; // F-10, F-11

  // ---------- public
  listStops(): Promise<Stop[]>;
  listRoutes(): Promise<Route[]>;
  listOperators(): Promise<Operator[]>;
  liveBuses(routeId?: string): Promise<LiveBus[]>;

  // ---------- conductor (C-01 to C-11)
  myVehicles(): Promise<Vehicle[]>;
  myActiveRun(): Promise<RunView | null>;
  startRun(vehicleId: string, direction: Direction): Promise<RunView>;
  stepStop(runId: string, delta: 1 | -1): Promise<RunView>;
  processScan(input: { scanId: string; runId: string; payload: string; mode: ScanMode; manual: boolean }): Promise<ScanResult>;
  endRun(runId: string): Promise<{ autoClosed: number }>;
  postPosition(runId: string, lat: number, lng: number): Promise<void>;

  // ---------- cashier and admin
  findCards(query: string): Promise<CardDetail[]>;
  cardLedger(cardId: string, page: number, pageSize: number): Promise<Paged<LedgerEntry>>;
  cashTopup(cardId: string, amountPaisa: number): Promise<Receipt>;
  adminCardAction(cardId: string, action: 'BLOCK' | 'UNBLOCK' | 'REPLACE', reason: string): Promise<PrintableCard | null>;

  listFareConfigs(): Promise<FareConfig[]>;
  addFareConfig(cfg: Omit<FareConfig, 'id' | 'createdAt'>): Promise<FareConfig>;
  saveStop(stop: Omit<Stop, 'id'> & { id?: string }): Promise<Stop>;
  saveRoute(route: Omit<Route, 'id'> & { id?: string }): Promise<Route>;
  saveOperator(op: Omit<Operator, 'id'> & { id?: string }): Promise<Operator>;
  listVehicles(): Promise<Vehicle[]>;
  saveVehicle(v: Omit<Vehicle, 'id'> & { id?: string }): Promise<Vehicle>;
  listStaff(): Promise<StaffView[]>;
  setRole(phone: string, role: Role, operatorId?: string): Promise<Profile>;

  listApplications(status?: CardApplication['status']): Promise<(CardApplication & { applicantName: string })[]>;
  reviewApplication(id: string, approve: boolean, reason: string): Promise<PrintableCard | null>;
  generateCardBatch(count: number): Promise<PrintableCard[]>;

  listDisputes(status?: Dispute['status']): Promise<(Dispute & { trip: TripView | null; userName: string })[]>;
  resolveDispute(id: string, refundPaisa: number, resolution: string): Promise<void>;

  listDiscountApplications(status?: DiscountApplication['status']): Promise<DiscountApplicationView[]>; // F-08
  reviewDiscount(id: string, approve: boolean, reason: string): Promise<void>;
  listCorrections(status?: Correction['status']): Promise<(Correction & { trip: TripView | null; userName: string })[]>;
  reviewCorrection(id: string, approve: boolean): Promise<void>;
  listFlags(status?: SuspiciousFlag['status']): Promise<(SuspiciousFlag & { cardNumber: string; holderName: string })[]>; // A-12
  resolveFlag(id: string, action: 'DISMISS' | 'BLOCK_CARD'): Promise<void>;
  adjustBalance(cardId: string, amountPaisa: number, reason: string): Promise<void>; // A-08
  listSettlements(): Promise<Settlement[]>; // F-05
  generateSettlement(date: string): Promise<Settlement>;
  approveSettlement(id: string): Promise<void>;
  listSimulations(): Promise<Simulation[]>; // A-14
  startSimulation(routeId: string, direction: Direction, speedKmh: number): Promise<Simulation>;
  stopSimulation(id: string): Promise<void>;
  operatorOverview(): Promise<OperatorOverview>; // F-06

  reports(filter: ReportFilter): Promise<Reports>;
  dashboard(): Promise<DashboardStats>;
  auditLog(page: number, pageSize: number): Promise<Paged<AuditEntry>>;

  /** Called when data may have changed (other tab, realtime push). Returns unsubscribe. */
  subscribe(cb: () => void): () => void;
}
