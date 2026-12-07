// Shared data types used by both the local demo mode and the Supabase mode.
// All money values are whole paisa (Rs. 1 = 100 paisa). Never use floats for money.

export type Role = 'PASSENGER' | 'CONDUCTOR' | 'CASHIER' | 'ADMIN' | 'OPERATOR_MANAGER';
export type CardKind = 'DIGITAL' | 'PHYSICAL';
export type CardStatus = 'ACTIVE' | 'BLOCKED' | 'REPLACED';
export type TxnType = 'RECHARGE' | 'FARE' | 'PENALTY' | 'REFUND' | 'ADJUSTMENT' | 'TRANSFER';
export type Direction = 'UP' | 'DOWN';
export type JourneyStatus = 'OPEN' | 'COMPLETED' | 'AUTO_CLOSED' | 'CORRECTED' | 'REFUNDED';
export type DiscountType = 'STUDENT' | 'SENIOR';
export type FreeRideMode = 'OFF' | 'SINGLE_FREE_RIDE' | 'DAILY_CAP';
export type FlagKind = 'IMPOSSIBLE_TRAVEL' | 'BLOCKED_CARD_SCAN' | 'QR_REPLAY' | 'EXCESSIVE_PENALTIES' | 'EXCESSIVE_CORRECTIONS' | 'LARGE_CORRECTION';
export type RunStatus = 'ACTIVE' | 'ENDED';
export type Rounding = 'NONE' | 'NEAREST_1' | 'NEAREST_5' | 'UP_1';
export type ScanMethod = 'QR_DYNAMIC' | 'QR_PHYSICAL' | 'MANUAL';
export type ScanMode = 'AUTO' | 'BOARD' | 'ALIGHT';
export type Gateway = 'ESEWA' | 'KHALTI';
export type PaymentStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';
export type ApplicationStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type DisputeStatus = 'OPEN' | 'RESOLVED' | 'REFUNDED';

export interface Profile {
  id: string;
  fullName: string;
  phone: string;
  role: Role;
  operatorId?: string | null; // OPERATOR_MANAGER only
  createdAt: string;
}

export interface Card {
  id: string;
  cardNumber: string;
  kind: CardKind;
  status: CardStatus;
  holderName: string;
  ownerId: string | null;
  balancePaisa: number;
  createdAt: string;
  discountType?: DiscountType | null; // approved and not expired
  discountExpiry?: string | null; // YYYY-MM-DD
}

export interface LedgerEntry {
  id: string;
  cardId: string;
  type: TxnType;
  amountPaisa: number; // signed: + credit, - debit
  balanceAfterPaisa: number;
  note: string;
  journeyId: string | null;
  paymentId: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface Operator {
  id: string;
  name: string;
}

export interface Stop {
  id: string;
  nameEn: string;
  nameNe: string;
  lat: number;
  lng: number;
}

export interface RouteStop {
  stopId: string;
  seq: number; // 1-based order in this direction
  cumM: number; // cumulative distance from the first stop, in metres
}

export interface Route {
  id: string;
  code: string;
  name: string;
  stops: Record<Direction, RouteStop[]>;
}

export interface Vehicle {
  id: string;
  regNo: string;
  operatorId: string;
  routeId: string;
  capacity: number;
  active: boolean;
  conductorIds: string[];
}

export interface FareConfig {
  id: string;
  baseFarePaisa: number;
  perKmPaisa: number;
  minFarePaisa: number;
  maxFarePaisa: number;
  penaltyFarePaisa: number;
  rounding: Rounding;
  minBoardingPaisa: number;
  overdraftLimitPaisa: number;
  maxBalancePaisa: number;
  studentDiscountPct: number; // F-09
  seniorDiscountPct: number;
  freeRideMode: FreeRideMode; // F-01 to F-03
  freeRideThresholdPaisa: number;
  freeRideMaxPaisa: number;
  correctionMaxPerMonth: number; // F-11
  correctionWindowDays: number;
  correctionReviewAbovePaisa: number;
  effectiveFrom: string; // ISO date-time
  createdAt: string;
}

export interface TripRun {
  id: string;
  vehicleId: string;
  routeId: string;
  direction: Direction;
  conductorId: string;
  currentSeq: number;
  status: RunStatus;
  startedAt: string;
  endedAt: string | null;
}

export interface Journey {
  id: string;
  cardId: string;
  runId: string;
  vehicleId: string;
  operatorId: string;
  routeId: string;
  direction: Direction;
  boardSeq: number;
  exitSeq: number | null;
  fareConfigId: string;
  farePaisa: number | null; // what the passenger was charged
  baseFarePaisa: number | null; // distance fare before discount and free ride
  discountPaisa: number;
  freePaisa: number;
  discountType: DiscountType | null;
  status: JourneyStatus;
  boardedAt: string;
  exitedAt: string | null;
}

export interface ScanResult {
  ok: boolean;
  action: 'BOARD' | 'ALIGHT' | 'NONE';
  code: string; // OK_BOARDED, OK_FARE, LOW_BALANCE, BLOCKED, EXPIRED_CODE, ...
  message: string;
  alreadyScanned?: boolean;
  cardNumber?: string;
  holderName?: string;
  farePaisa?: number;
  balancePaisa?: number;
  requiredPaisa?: number;
  journeyId?: string;
  autoClosedPreviousPaisa?: number;
  discountType?: DiscountType | null; // C-12 badge
  savedPaisa?: number;
  freePaisa?: number;
}

export interface Payment {
  id: string;
  gateway: Gateway | 'CASH';
  gatewayRef: string | null;
  cardId: string;
  payerId: string;
  amountPaisa: number;
  status: PaymentStatus;
  createdAt: string;
}

export interface CardApplication {
  id: string;
  applicantId: string;
  holderName: string;
  holderPhone: string;
  pickupOffice: string;
  status: ApplicationStatus;
  rejectReason: string | null;
  cardId: string | null;
  createdAt: string;
}

export interface Dispute {
  id: string;
  journeyId: string;
  cardId: string;
  userId: string;
  note: string;
  status: DisputeStatus;
  resolution: string | null;
  refundPaisa: number;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  actorId: string | null;
  actorName: string;
  action: string;
  entity: string;
  entityId: string;
  before: unknown;
  after: unknown;
  reason: string | null;
  at: string;
}

export interface VehiclePosition {
  vehicleId: string;
  runId: string;
  lat: number;
  lng: number;
  source: 'GPS' | 'STOP';
  updatedAt: string;
}

export interface DiscountApplication {
  id: string;
  cardId: string;
  applicantId: string;
  type: DiscountType;
  idNumber: string;
  institution: string;
  expiryDate: string; // YYYY-MM-DD
  photo: string; // data URL (local mode) or storage path (Supabase)
  status: ApplicationStatus;
  rejectReason: string | null;
  createdAt: string;
}

export interface Correction {
  id: string;
  journeyId: string;
  cardId: string;
  userId: string;
  exitSeq: number;
  oldFarePaisa: number;
  newFarePaisa: number;
  refundPaisa: number;
  status: 'REFUNDED' | 'HELD' | 'REJECTED';
  createdAt: string;
}

export interface SuspiciousFlag {
  id: string;
  cardId: string;
  kind: FlagKind;
  detail: string;
  status: 'OPEN' | 'DISMISSED' | 'ACTIONED';
  createdAt: string;
}

export interface SettlementLine {
  operatorId: string;
  operatorName: string;
  trips: number;
  grossPaisa: number; // distance fares before discounts and free rides
  discountPaisa: number;
  freeRidePaisa: number;
  faresPaisa: number; // charged on completed trips
  penaltiesPaisa: number;
  refundsPaisa: number;
  netPaisa: number; // fares + penalties - refunds
}

export interface Settlement {
  id: string;
  date: string; // YYYY-MM-DD, Nepal time
  status: 'DRAFT' | 'APPROVED';
  lines: SettlementLine[];
  totalNetPaisa: number;
  createdAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
}

export interface Simulation {
  id: string;
  routeId: string;
  direction: Direction;
  speedKmh: number;
  startedAt: string;
}
