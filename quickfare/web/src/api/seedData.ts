// Starting data shared by local demo mode and supabase/seed.sql.
// Operators are fictional. Stop coordinates are approximate - check them on
// OpenStreetMap and adjust in Admin > Routes and Stops.
import type { Direction, FareConfig, Operator, Route, RouteStop, Stop, Vehicle } from '../core/types';

export const SEED_OPERATORS: Operator[] = [
  { id: 'op-bagmati', name: 'Bagmati Demo Yatayat' },
  { id: 'op-himal', name: 'Himal Demo Transport' },
  { id: 'op-valley', name: 'Valley Demo Micro' },
];

export const SEED_STOPS: Stop[] = [
  { id: 'st-kalanki', nameEn: 'Kalanki', nameNe: 'कलंकी', lat: 27.6936, lng: 85.2818 },
  { id: 'st-kalimati', nameEn: 'Kalimati', nameNe: 'कालीमाटी', lat: 27.6987, lng: 85.2985 },
  { id: 'st-teku', nameEn: 'Teku', nameNe: 'टेकु', lat: 27.6955, lng: 85.306 },
  { id: 'st-tripureshwor', nameEn: 'Tripureshwor', nameNe: 'त्रिपुरेश्वर', lat: 27.694, lng: 85.3125 },
  { id: 'st-thapathali', nameEn: 'Thapathali', nameNe: 'थापाथली', lat: 27.69, lng: 85.319 },
  { id: 'st-maitighar', nameEn: 'Maitighar', nameNe: 'माइतीघर', lat: 27.6945, lng: 85.3215 },
  { id: 'st-baneshwor', nameEn: 'New Baneshwor', nameNe: 'नयाँ बानेश्वर', lat: 27.689, lng: 85.3365 },
  { id: 'st-tinkune', nameEn: 'Tinkune', nameNe: 'तीनकुने', lat: 27.6855, lng: 85.347 },
  { id: 'st-koteshwor', nameEn: 'Koteshwor', nameNe: 'कोटेश्वर', lat: 27.678, lng: 85.3495 },
  { id: 'st-ratnapark', nameEn: 'Ratnapark', nameNe: 'रत्नपार्क', lat: 27.706, lng: 85.3155 },
  { id: 'st-jamal', nameEn: 'Jamal', nameNe: 'जमल', lat: 27.709, lng: 85.3155 },
  { id: 'st-lainchaur', nameEn: 'Lainchaur', nameNe: 'लैनचौर', lat: 27.717, lng: 85.315 },
  { id: 'st-lazimpat', nameEn: 'Lazimpat', nameNe: 'लाजिम्पाट', lat: 27.7215, lng: 85.32 },
  { id: 'st-balaju', nameEn: 'Balaju', nameNe: 'बालाजु', lat: 27.727, lng: 85.304 },
  { id: 'st-gongabu', nameEn: 'Gongabu Bus Park', nameNe: 'गोंगबु बसपार्क', lat: 27.735, lng: 85.314 },
  { id: 'st-pulchowk', nameEn: 'Pulchowk', nameNe: 'पुल्चोक', lat: 27.6785, lng: 85.3175 },
  { id: 'st-jawalakhel', nameEn: 'Jawalakhel', nameNe: 'जावलाखेल', lat: 27.673, lng: 85.313 },
  { id: 'st-lagankhel', nameEn: 'Lagankhel', nameNe: 'लगनखेल', lat: 27.6665, lng: 85.3225 },
  { id: 'st-chabahil', nameEn: 'Chabahil', nameNe: 'चाबहिल', lat: 27.7175, lng: 85.347 },
  { id: 'st-gaushala', nameEn: 'Gaushala', nameNe: 'गौशाला', lat: 27.708, lng: 85.344 },
  { id: 'st-sinamangal', nameEn: 'Sinamangal', nameNe: 'सिनामंगल', lat: 27.696, lng: 85.354 },
];

/** Build both directions from one ordered list of [stopId, km from first stop]. */
function bothWays(list: [string, number][]): Record<Direction, RouteStop[]> {
  const up: RouteStop[] = list.map(([stopId, km], i) => ({ stopId, seq: i + 1, cumM: Math.round(km * 1000) }));
  const total = up[up.length - 1].cumM;
  const down: RouteStop[] = [...up].reverse().map((s, i) => ({ stopId: s.stopId, seq: i + 1, cumM: total - s.cumM }));
  return { UP: up, DOWN: down };
}

export const SEED_ROUTES: Route[] = [
  {
    id: 'rt-kalanki-koteshwor',
    code: 'R1',
    name: 'Kalanki - Koteshwor',
    stops: bothWays([
      ['st-kalanki', 0], ['st-kalimati', 1.6], ['st-teku', 2.5], ['st-tripureshwor', 3.2], ['st-thapathali', 4.0],
      ['st-maitighar', 4.5], ['st-baneshwor', 6.0], ['st-tinkune', 7.2], ['st-koteshwor', 8.0],
    ]),
  },
  {
    id: 'rt-ratnapark-lagankhel',
    code: 'R2',
    name: 'Ratnapark - Lagankhel',
    stops: bothWays([
      ['st-ratnapark', 0], ['st-tripureshwor', 1.4], ['st-thapathali', 2.2], ['st-pulchowk', 3.6],
      ['st-jawalakhel', 4.4], ['st-lagankhel', 5.4],
    ]),
  },
  {
    id: 'rt-gongabu-ratnapark',
    code: 'R3',
    name: 'Gongabu - Ratnapark',
    stops: bothWays([
      ['st-gongabu', 0], ['st-balaju', 1.4], ['st-lainchaur', 3.0], ['st-jamal', 3.8], ['st-ratnapark', 4.3],
    ]),
  },
  {
    id: 'rt-chabahil-koteshwor',
    code: 'R4',
    name: 'Chabahil - Koteshwor',
    stops: bothWays([
      ['st-chabahil', 0], ['st-gaushala', 1.3], ['st-sinamangal', 2.6], ['st-tinkune', 3.8], ['st-koteshwor', 4.6],
    ]),
  },
];

export const SEED_VEHICLES: Omit<Vehicle, 'conductorIds'>[] = [
  { id: 'vh-1', regNo: 'Ba 2 Kha 1101', operatorId: 'op-bagmati', routeId: 'rt-kalanki-koteshwor', capacity: 45, active: true },
  { id: 'vh-2', regNo: 'Ba 2 Kha 1102', operatorId: 'op-bagmati', routeId: 'rt-kalanki-koteshwor', capacity: 45, active: true },
  { id: 'vh-3', regNo: 'Ba 3 Kha 2201', operatorId: 'op-himal', routeId: 'rt-ratnapark-lagankhel', capacity: 40, active: true },
  { id: 'vh-4', regNo: 'Ba 3 Kha 2202', operatorId: 'op-himal', routeId: 'rt-gongabu-ratnapark', capacity: 40, active: true },
  { id: 'vh-5', regNo: 'Ba 4 Kha 3301', operatorId: 'op-valley', routeId: 'rt-chabahil-koteshwor', capacity: 20, active: true },
  { id: 'vh-6', regNo: 'Ba 4 Kha 3302', operatorId: 'op-valley', routeId: 'rt-gongabu-ratnapark', capacity: 20, active: true },
];

/** Sample fare values - admins can change them in Admin > Fare Rules. */
export const SEED_FARE: Omit<FareConfig, 'id' | 'createdAt'> = {
  baseFarePaisa: 1500,
  perKmPaisa: 250,
  minFarePaisa: 2000,
  maxFarePaisa: 4500,
  penaltyFarePaisa: 4500,
  rounding: 'NEAREST_1',
  minBoardingPaisa: 2000,
  overdraftLimitPaisa: 3000,
  maxBalancePaisa: 500000,
  studentDiscountPct: 45, // government student concession
  seniorDiscountPct: 50, // senior citizen concession
  freeRideMode: 'SINGLE_FREE_RIDE',
  freeRideThresholdPaisa: 10000, // Rs. 100 spent today -> next ride free
  freeRideMaxPaisa: 4500,
  correctionMaxPerMonth: 2,
  correctionWindowDays: 7,
  correctionReviewAbovePaisa: 3000,
  effectiveFrom: '2026-01-01T00:00:00.000Z',
};

export const AUTO_CLOSE_HOURS = 3;
export const QR_REFRESH_SEC = 30;
export const QR_MAX_AGE_SEC = 45;
export const DOUBLE_SCAN_SEC = 10;
export const OTP_VALID_MIN = 5;
export const OTP_MAX_ATTEMPTS = 5;

/** Demo accounts created in local mode. Password for all: demo1234 */
export const DEMO_PASSWORD = 'demo1234';
export const DEMO_USERS = [
  { phone: '9800000001', fullName: 'Admin User', role: 'ADMIN' as const },
  { phone: '9800000002', fullName: 'Cashier Counter', role: 'CASHIER' as const },
  { phone: '9800000003', fullName: 'Ram Conductor', role: 'CONDUCTOR' as const, vehicles: ['vh-1', 'vh-2'] },
  { phone: '9800000004', fullName: 'Hari Conductor', role: 'CONDUCTOR' as const, vehicles: ['vh-3', 'vh-4', 'vh-5', 'vh-6'] },
  { phone: '9800000010', fullName: 'Sita Passenger', role: 'PASSENGER' as const, balance: 50000 },
  { phone: '9800000011', fullName: 'Gita Passenger', role: 'PASSENGER' as const, balance: 1500 },
  { phone: '9800000012', fullName: 'Bikash Student', role: 'PASSENGER' as const, balance: 30000, discount: 'STUDENT' as const },
  { phone: '9800000005', fullName: 'Bagmati Manager', role: 'OPERATOR_MANAGER' as const, operatorId: 'op-bagmati' },
];

/** A printed card that exists in the demo data so scanning can be tested without printing. */
export const DEMO_PHYSICAL_CARD = {
  qrCode: '0f1e2d3c4b5a69788796a5b4c3d2e1f0',
  activationCode: '482913',
  holderName: 'Hari Bahadur (no smartphone)',
  balancePaisa: 30000,
};

/** Second printed card: not linked to anyone, so it can be linked from a family account (P-09). */
export const DEMO_UNLINKED_CARD = {
  elevenDigits: '20261207001', // card number = 9779 + these + Luhn check digit
  qrCode: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
  activationCode: '135790',
  holderName: 'Grandfather (printed card)',
  balancePaisa: 10000,
};

/** Placeholder ID-card picture for the seeded student discount (no real person). */
export const DEMO_ID_PHOTO =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" rx="14" fill="#e0f2fe"/><rect x="18" y="40" width="90" height="110" rx="8" fill="#bae6fd"/><circle cx="63" cy="80" r="22" fill="#7dd3fc"/><rect x="38" y="108" width="50" height="30" rx="12" fill="#7dd3fc"/><text x="125" y="30" font-family="sans-serif" font-size="16" font-weight="700" fill="#0c4a6e">SAMPLE STUDENT ID</text><text x="125" y="70" font-family="sans-serif" font-size="13" fill="#075985">Demo picture only</text><text x="125" y="95" font-family="sans-serif" font-size="13" fill="#075985">No: TU-2026-0457</text></svg>',
  );
