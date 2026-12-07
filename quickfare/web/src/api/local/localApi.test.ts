// Tests named after the test cases in the project report (TC-xx) and the story IDs.
import { beforeEach, describe, expect, it } from 'vitest';
import { LocalApi, type StorageLike } from './localApi';
import { calcFare } from '../../core/fare';
import { isValidCardNumber, makeCardNumber } from '../../core/cardNumber';
import { SEED_FARE, DEMO_PHYSICAL_CARD } from '../seedData';

class MemoryStorage implements StorageLike {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

let clock = Date.parse('2026-12-07T06:00:00Z');
let api: LocalApi;
let store: MemoryStorage;
let scanN = 0;
const scanId = () => `scan-${++scanN}`;

async function asConductor() {
  await api.login('9800000003', 'demo1234');
  const vehicles = await api.myVehicles();
  return api.startRun(vehicles[0].id, 'UP'); // R1 Kalanki -> Koteshwor
}

async function sitaToken() {
  await api.login('9800000010', 'demo1234');
  const [card] = await api.myCards();
  const t = await api.issueQrToken(card.id);
  return { card, token: t.token };
}

async function ledgerMatches() {
  // Every card's balance must equal the sum of its ledger entries (NFR-03).
  const db = JSON.parse(store.getItem('quickfare-db-v1')!);
  for (const c of db.cards) {
    const sum = db.ledger.filter((e: { cardId: string }) => e.cardId === c.id).reduce((s: number, e: { amountPaisa: number }) => s + e.amountPaisa, 0);
    expect(sum).toBe(c.balancePaisa);
  }
}

beforeEach(() => {
  clock = Date.parse('2026-12-07T06:00:00Z');
  store = new MemoryStorage();
  api = new LocalApi(store, () => clock, () => {});
});

describe('fare engine (A-02)', () => {
  it('TC-14 4 km costs Rs. 25.00', () => expect(calcFare(SEED_FARE, 4000)).toBe(2500));
  it('TC-15 0.5 km is raised to the minimum Rs. 20.00', () => expect(calcFare(SEED_FARE, 500)).toBe(2000));
  it('TC-16 14 km is capped at the maximum Rs. 45.00', () => expect(calcFare(SEED_FARE, 14000)).toBe(4500));
  it('rounds to the nearest rupee', () => expect(calcFare(SEED_FARE, 1100)).toBe(2000)); // 15 + 2.75 -> min 20
  it('rounds 2.3 km (Rs. 20.75) to Rs. 21', () => expect(calcFare(SEED_FARE, 2300)).toBe(2100));
});

describe('card numbers', () => {
  it('generates valid Luhn numbers', () => {
    for (let i = 0; i < 50; i++) expect(isValidCardNumber(makeCardNumber(String(10000000000 + i * 7919)))).toBe(true);
  });
  it('rejects a changed digit', () => {
    const n = makeCardNumber('12345678901');
    const bad = n.slice(0, 15) + ((Number(n[15]) + 1) % 10);
    expect(isValidCardNumber(bad)).toBe(false);
  });
});

describe('registration and login (P-01, P-02)', () => {
  it('TC-01 registers with a correct OTP and creates a Rs. 0 card', async () => {
    const { demoCode } = await api.requestOtp('9811111111', 'REGISTER');
    const user = await api.register({ fullName: 'Test User', phone: '9811111111', password: 'password1', otp: demoCode! });
    expect(user.role).toBe('PASSENGER');
    const cards = await api.myCards();
    expect(cards).toHaveLength(1);
    expect(cards[0].balancePaisa).toBe(0);
  });
  it('TC-02 refuses a phone number that is already registered', async () => {
    await expect(api.requestOtp('9800000010', 'REGISTER')).rejects.toThrow(/already registered/);
  });
  it('TC-03 refuses an expired OTP', async () => {
    const { demoCode } = await api.requestOtp('9811111112', 'REGISTER');
    clock += 6 * 60000;
    await expect(api.register({ fullName: 'Late', phone: '9811111112', password: 'password1', otp: demoCode! })).rejects.toThrow(/expired/);
  });
  it('refuses a wrong OTP and counts attempts', async () => {
    await api.requestOtp('9811111113', 'REGISTER');
    await expect(api.register({ fullName: 'Wrong', phone: '9811111113', password: 'password1', otp: '000000' })).rejects.toThrow(/4 attempts left/);
  });
  it('TC-04 refuses a wrong password', async () => {
    await expect(api.login('9800000010', 'nope12345')).rejects.toThrow(/Wrong phone number or password/);
  });
  it('TC-05 refuses a 9-digit phone number', async () => {
    await expect(api.requestOtp('980000001', 'REGISTER')).rejects.toThrow(/10-digit/);
  });
  it('resets a password with OTP', async () => {
    const { demoCode } = await api.requestOtp('9800000010', 'RESET');
    await api.resetPassword('9800000010', demoCode!, 'newpassword');
    await expect(api.login('9800000010', 'demo1234')).rejects.toThrow();
    await api.login('9800000010', 'newpassword');
  });
});

describe('card application (P-16)', () => {
  it('TC-06 application goes Pending -> Approved and links a printed card', async () => {
    await api.login('9800000010', 'demo1234');
    const app = await api.applyForCard({ holderName: 'Ama', holderPhone: '', pickupOffice: 'Ratnapark counter' });
    expect(app.status).toBe('PENDING');
    await api.login('9800000001', 'demo1234');
    const printable = await api.reviewApplication(app.id, true, '');
    expect(printable!.qrPayload.startsWith('QFP.')).toBe(true);
    await api.login('9800000010', 'demo1234');
    const cards = await api.myCards();
    expect(cards.map((c) => c.holderName)).toContain('Ama');
  });
  it('TC-07 needs a cardholder name', async () => {
    await api.login('9800000010', 'demo1234');
    await expect(api.applyForCard({ holderName: '', holderPhone: '', pickupOffice: 'Ratnapark counter' })).rejects.toThrow(/cardholder name/);
  });
  it('TC-08 a passenger cannot use the validator', async () => {
    await api.login('9800000010', 'demo1234');
    await expect(api.myVehicles()).rejects.toThrow(/permission/);
  });
});

describe('cash and online top-up (A-07, P-05, E-03)', () => {
  it('TC-09 cashier adds Rs. 500', async () => {
    await api.login('9800000002', 'demo1234');
    const [found] = await api.findCards('9800000011');
    const r = await api.cashTopup(found.card.id, 50000);
    expect(r.balancePaisa).toBe(1500 + 50000);
    await ledgerMatches();
  });
  it('TC-10 refuses a top-up above the maximum balance', async () => {
    await api.login('9800000002', 'demo1234');
    const [found] = await api.findCards('9800000010');
    await expect(api.cashTopup(found.card.id, 500000)).rejects.toThrow(/at most/);
  });
  it('TC-11 a duplicate gateway callback credits only once', async () => {
    await api.login('9800000011', 'demo1234');
    const [card] = await api.myCards();
    const { paymentId } = await api.startRecharge(card.id, 20000, 'ESEWA');
    await api.demoGatewayCallback(paymentId, 'SUCCESS');
    await api.demoGatewayCallback(paymentId, 'SUCCESS');
    const [after] = await api.myCards();
    expect(after.balancePaisa).toBe(1500 + 20000);
    await ledgerMatches();
  });
  it('a failed payment leaves the balance unchanged', async () => {
    await api.login('9800000011', 'demo1234');
    const [card] = await api.myCards();
    const { paymentId } = await api.startRecharge(card.id, 20000, 'KHALTI');
    await api.demoGatewayCallback(paymentId, 'FAILED');
    await api.demoGatewayCallback(paymentId, 'SUCCESS'); // late success after failure is ignored
    expect((await api.myCards())[0].balancePaisa).toBe(1500);
  });
});

describe('validator scanning (C-02 to C-11, E-01 to E-04)', () => {
  it('TC-13 and TC-14 tap in, ride 4 km, tap out: Rs. 25 charged', async () => {
    const { card, token } = await sitaToken();
    const run = await asConductor();
    const r1 = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    expect(r1.code).toBe('OK_BOARDED');
    // Kalanki (0 km) -> Thapathali (4.0 km) = stop 5
    for (let i = 0; i < 4; i++) await api.stepStop(run.run.id, 1);
    clock += 15000;
    await api.login('9800000010', 'demo1234');
    const t2 = (await api.issueQrToken(card.id)).token;
    await api.login('9800000003', 'demo1234');
    const r2 = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: t2, mode: 'AUTO', manual: false });
    expect(r2.code).toBe('OK_FARE');
    expect(r2.farePaisa).toBe(2500);
    expect(r2.balancePaisa).toBe(card.balancePaisa - 2500);
    await ledgerMatches();
  });

  it('TC-12 rejects a QR code older than 45 seconds', async () => {
    const { token } = await sitaToken();
    const run = await asConductor();
    clock += 46000;
    const r = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    expect(r.code).toBe('EXPIRED_CODE');
  });

  it('rejects a reused QR code (screenshot replay)', async () => {
    const { token } = await sitaToken();
    const run = await asConductor();
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    clock += 11000; // after the 10-second window
    const r = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    expect(r.code).toBe('USED_CODE');
  });

  it('TC-18 a repeat scan within 10 seconds returns "Already scanned" with no charge', async () => {
    const { token } = await sitaToken();
    const run = await asConductor();
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    clock += 3000;
    const r = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    expect(r.alreadyScanned).toBe(true);
    expect(r.code).toBe('OK_BOARDED');
    expect(r.message).toMatch(/Already scanned/);
  });

  it('a rejected scan does not block the next scan for 10 seconds', async () => {
    const { card, token } = await sitaToken();
    const run = await asConductor();
    clock += 46000; // token is now expired
    const r1 = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    expect(r1.code).toBe('EXPIRED_CODE');
    clock += 2000;
    await api.login('9800000010', 'demo1234');
    const fresh = (await api.issueQrToken(card.id)).token;
    await api.login('9800000003', 'demo1234');
    const r2 = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: fresh, mode: 'AUTO', manual: false });
    expect(r2.code).toBe('OK_BOARDED');
  });

  it('TC-19 a retried request with the same scan ID is charged once', async () => {
    const { card, token } = await sitaToken();
    const run = await asConductor();
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    await api.stepStop(run.run.id, 1);
    clock += 20000;
    await api.login('9800000010', 'demo1234');
    const t2 = (await api.issueQrToken(card.id)).token;
    await api.login('9800000003', 'demo1234');
    const id = scanId();
    const a = await api.processScan({ scanId: id, runId: run.run.id, payload: t2, mode: 'AUTO', manual: false });
    const b = await api.processScan({ scanId: id, runId: run.run.id, payload: t2, mode: 'AUTO', manual: false });
    expect(b).toEqual(a);
    await api.login('9800000010', 'demo1234');
    const ledger = await api.ledger(card.id, 0, 50);
    expect(ledger.rows.filter((e) => e.type === 'FARE' && e.journeyId === a.journeyId)).toHaveLength(1);
  });

  it('TC-20 low balance is refused with the minimum amount', async () => {
    await api.login('9800000011', 'demo1234'); // Rs. 15
    const [card] = await api.myCards();
    const token = (await api.issueQrToken(card.id)).token;
    const run = await asConductor();
    const r = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    expect(r.code).toBe('LOW_BALANCE');
    expect(r.requiredPaisa).toBe(2000);
  });

  it('TC-21 a blocked card is refused', async () => {
    const { card } = await sitaToken();
    await api.blockCard(card.id);
    const run = await asConductor();
    const r = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: card.cardNumber, mode: 'AUTO', manual: true });
    expect(r.code).toBe('BLOCKED');
  });

  it('P-11 a printed QR card works and manual entry checks the number', async () => {
    const run = await asConductor();
    const r = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: `QFP.${DEMO_PHYSICAL_CARD.qrCode}`, mode: 'AUTO', manual: false });
    expect(r.code).toBe('OK_BOARDED');
    const bad = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: '1234123412341234', mode: 'AUTO', manual: true });
    expect(bad.code).toBe('INVALID_CARD_NUMBER');
  });

  it('TC-22 undo keeps the original boarding stop', async () => {
    const { card, token } = await sitaToken();
    const run = await asConductor();
    await api.stepStop(run.run.id, 1); // stop 2 Kalimati
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    await api.stepStop(run.run.id, 1); // accidental tap -> stop 3
    const back = await api.stepStop(run.run.id, -1);
    expect(back.run.currentSeq).toBe(2);
    await api.login('9800000010', 'demo1234');
    const trips = await api.trips(card.id, 0, 5);
    expect(trips.rows[0].boardSeq).toBe(2);
    expect(trips.rows[0].status).toBe('OPEN');
  });

  it('cannot step past the final stop', async () => {
    const run = await asConductor();
    for (let i = 0; i < 8; i++) await api.stepStop(run.run.id, 1);
    await expect(api.stepStop(run.run.id, 1)).rejects.toThrow(/final stop/);
  });

  it('TC-23 ending the trip auto-closes open journeys with the penalty and locks the run', async () => {
    const { card, token } = await sitaToken();
    const run = await asConductor();
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: `QFP.${DEMO_PHYSICAL_CARD.qrCode}`, mode: 'AUTO', manual: false });
    const res = await api.endRun(run.run.id);
    expect(res.autoClosed).toBe(2);
    await expect(api.stepStop(run.run.id, 1)).rejects.toThrow(/ended/);
    await api.login('9800000010', 'demo1234');
    const t = await api.trips(card.id, 0, 1);
    expect(t.rows[0].status).toBe('AUTO_CLOSED');
    expect(t.rows[0].farePaisa).toBe(4500);
    await ledgerMatches();
  });

  it('E-01 boarding another bus closes the earlier open journey with the penalty', async () => {
    const { card, token } = await sitaToken();
    const run1 = await asConductor();
    await api.processScan({ scanId: scanId(), runId: run1.run.id, payload: token, mode: 'AUTO', manual: false });
    await api.login('9800000004', 'demo1234');
    const v = await api.myVehicles();
    const run2 = await api.startRun(v[0].id, 'UP');
    const r = await api.processScan({ scanId: scanId(), runId: run2.run.id, payload: card.cardNumber, mode: 'AUTO', manual: true });
    expect(r.code).toBe('OK_BOARDED');
    expect(r.autoClosedPreviousPaisa).toBe(4500);
  });

  it('E-01 journeys open longer than 3 hours are closed automatically', async () => {
    const { card, token } = await sitaToken();
    const run = await asConductor();
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    clock += 3 * 3600000 + 1000;
    await api.login('9800000010', 'demo1234');
    const t = await api.trips(card.id, 0, 1);
    expect(t.rows[0].status).toBe('AUTO_CLOSED');
  });

  it('E-05 a short balance at exit goes into overdraft and blocks the next boarding', async () => {
    await api.login('9800000002', 'demo1234');
    const [g] = await api.findCards('9800000011');
    await api.cashTopup(g.card.id, 1000); // Rs. 25 total
    await api.login('9800000011', 'demo1234');
    const token = (await api.issueQrToken(g.card.id)).token;
    const run = await asConductor();
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: token, mode: 'AUTO', manual: false });
    for (let i = 0; i < 8; i++) await api.stepStop(run.run.id, 1); // 8 km -> Rs. 35
    clock += 20000;
    const r = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: g.card.cardNumber, mode: 'AUTO', manual: true });
    expect(r.code).toBe('OK_FARE_OVERDRAFT');
    expect(r.balancePaisa).toBe(2500 - 3500);
    clock += 20000;
    const again = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: g.card.cardNumber, mode: 'AUTO', manual: true });
    expect(again.code).toBe('LOW_BALANCE');
  });

  it('only one active run per vehicle', async () => {
    const run = await asConductor();
    await expect(api.startRun(run.run.vehicleId, 'DOWN')).rejects.toThrow();
  });
});

describe('disputes and admin (P-13, A-06, A-09, A-13)', () => {
  it('refunds a reported trip and records it in the audit log', async () => {
    await api.login('9800000010', 'demo1234');
    const [card] = await api.myCards();
    const trips = await api.trips(card.id, 0, 5);
    const trip = trips.rows[0];
    await api.reportDispute(trip.id, 'I got off one stop earlier');
    await api.login('9800000001', 'demo1234');
    const [d] = await api.listDisputes('OPEN');
    await expect(api.resolveDispute(d.id, (trip.farePaisa ?? 0) + 100, 'too much')).rejects.toThrow(/more than the fare/);
    await api.resolveDispute(d.id, 500, 'Refunded Rs. 5');
    const log = await api.auditLog(0, 5);
    expect(log.rows[0].action).toBe('DISPUTE_RESOLVE');
    await ledgerMatches();
  });

  it('replacing a card moves the balance with TRANSFER entries', async () => {
    await api.login('9800000001', 'demo1234');
    const [found] = await api.findCards('9800000010');
    await expect(api.adminCardAction(found.card.id, 'REPLACE', '')).rejects.toThrow(/reason/);
    await api.adminCardAction(found.card.id, 'REPLACE', 'Lost card');
    await api.login('9800000010', 'demo1234');
    const cards = await api.myCards();
    expect(cards).toHaveLength(1);
    expect(cards[0].balancePaisa).toBe(found.card.balancePaisa);
    await ledgerMatches();
  });

  it('reports add up', async () => {
    await api.login('9800000001', 'demo1234');
    const r = await api.reports({ from: '2026-11-01', to: '2026-12-31' });
    expect(r.revenueByDay.reduce((s, d) => s + d.trips, 0)).toBe(6);
    const stats = await api.dashboard();
    expect(stats.activeRuns).toBe(0);
  });
});
