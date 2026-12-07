// Round 2: family cards, replacement, discounts, free ride, self-correction, flags,
// adjustments, settlement, operator portal and route simulation.
import { beforeEach, describe, expect, it } from 'vitest';
import { LocalApi, type StorageLike } from './localApi';
import { priceTrip } from '../../core/fare';
import { SEED_FARE, DEMO_UNLINKED_CARD } from '../seedData';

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

let clock = 0;
let api: LocalApi;
let store: MemoryStorage;
let n = 0;
const scanId = () => `r2-${++n}`;
const SITA = '9800000010';
const BIKASH = '9800000012';

async function as(phone: string) {
  await api.login(phone, 'demo1234');
}

async function cardOf(phone: string) {
  await as(phone);
  return (await api.myCards())[0];
}

/** Ram drives vh-1 on R1 UP; the card number is typed in. Returns both scan results. */
async function ride(cardNumber: string, from: number, to: number) {
  await as('9800000003');
  let run = await api.myActiveRun();
  if (!run) run = await api.startRun('vh-1', 'UP');
  if (run.run.currentSeq > from) {
    await api.endRun(run.run.id);
    run = await api.startRun('vh-1', 'UP');
  }
  for (let s = run.run.currentSeq; s < from; s++) await api.stepStop(run.run.id, 1);
  const a = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: cardNumber, mode: 'AUTO', manual: true });
  for (let s = from; s < to; s++) await api.stepStop(run.run.id, 1);
  clock += 15000;
  const b = await api.processScan({ scanId: scanId(), runId: run.run.id, payload: cardNumber, mode: 'AUTO', manual: true });
  clock += 15000;
  return { a, b, runId: run.run.id };
}

async function ledgerMatches() {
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

describe('pricing rules (F-01 to F-03, F-09)', () => {
  it('TC-17 a student pays 55% of Rs. 25 = Rs. 13.75 for 4 km', () => {
    expect(priceTrip(SEED_FARE, 4000, 45, 0, false).farePaisa).toBe(1375);
  });
  it('a senior citizen pays half', () => expect(priceTrip(SEED_FARE, 4000, 50, 0, false).farePaisa).toBe(1250));
  it('single free ride: free once Rs. 100 is reached, only once a day', () => {
    expect(priceTrip(SEED_FARE, 4000, 0, 9999, false).farePaisa).toBe(2500);
    expect(priceTrip(SEED_FARE, 4000, 0, 10000, false)).toEqual({ baseFarePaisa: 2500, discountPaisa: 0, freePaisa: 2500, farePaisa: 0 });
    expect(priceTrip(SEED_FARE, 4000, 0, 10000, true).farePaisa).toBe(2500);
  });
  it('single free ride is limited to the maximum free amount', () => {
    expect(priceTrip({ ...SEED_FARE, freeRideMaxPaisa: 2000 }, 4000, 0, 10000, false).farePaisa).toBe(500);
  });
  it('daily cap: the ride crossing the cap pays only the rest, later rides are free', () => {
    const cap = { ...SEED_FARE, freeRideMode: 'DAILY_CAP' as const };
    expect(priceTrip(cap, 4000, 0, 9000, false).farePaisa).toBe(1000);
    expect(priceTrip(cap, 4000, 0, 10000, false).farePaisa).toBe(0);
  });
  it('free ride off: always the full fare', () => {
    expect(priceTrip({ ...SEED_FARE, freeRideMode: 'OFF' }, 4000, 0, 99999, false).farePaisa).toBe(2500);
  });
});

describe('discounts (F-07, F-08, F-09, C-12)', () => {
  it('a student card is charged the discounted fare and the validator sees the badge', async () => {
    const card = await cardOf(BIKASH);
    expect(card.discountType).toBe('STUDENT');
    const { a, b } = await ride(card.cardNumber, 1, 5);
    expect(a.discountType).toBe('STUDENT');
    expect(b.farePaisa).toBe(1375);
    expect(b.savedPaisa).toBe(1125);
    await ledgerMatches();
  });
  it('the discount stops by itself when the ID expires', async () => {
    await cardOf(BIKASH); // creates the demo data (ID valid for 20 more days)
    clock += 21 * 86400000;
    const card = await cardOf(BIKASH);
    expect(card.discountType).toBe(null);
    const { b } = await ride(card.cardNumber, 1, 5);
    expect(b.farePaisa).toBe(2500);
  });
  it('apply -> admin approves -> fares are discounted', async () => {
    const card = await cardOf(SITA);
    const input = { cardId: card.id, type: 'SENIOR' as const, idNumber: 'SC-1234', institution: '', expiryDate: '2030-01-01', photo: 'data:image/png;base64,AAAA' };
    await expect(api.applyDiscount({ ...input, photo: '' })).rejects.toThrow(/photo/);
    await expect(api.applyDiscount({ ...input, expiryDate: '2026-01-01' })).rejects.toThrow(/expired/);
    await api.applyDiscount(input);
    await expect(api.applyDiscount(input)).rejects.toThrow(/waiting/);
    await as('9800000001');
    const [app] = await api.listDiscountApplications('PENDING');
    expect(app.holderName).toBe('Sita Passenger');
    await expect(api.reviewDiscount(app.id, false, '')).rejects.toThrow(/reason/);
    await api.reviewDiscount(app.id, true, '');
    const { b } = await ride(card.cardNumber, 1, 5);
    expect(b.farePaisa).toBe(1250);
  });
  it('a passenger cannot review discounts', async () => {
    await as(SITA);
    await expect(api.listDiscountApplications()).rejects.toThrow(/permission/);
  });
});

describe('daily free ride (F-01, F-02)', () => {
  it('after Rs. 100 of fares the next ride is free, then fares start again', async () => {
    const card = await cardOf(SITA);
    for (let i = 0; i < 4; i++) expect((await ride(card.cardNumber, 1, 5)).b.farePaisa).toBe(2500);
    await as(SITA);
    expect((await api.freeRideStatus(card.id)).nextRideFree).toBe(true);
    const free = await ride(card.cardNumber, 1, 5);
    expect(free.b.code).toBe('OK_FREE_RIDE');
    expect(free.b.farePaisa).toBe(0);
    expect(free.b.freePaisa).toBe(2500);
    expect((await ride(card.cardNumber, 1, 5)).b.farePaisa).toBe(2500);
    await as(SITA);
    const st = await api.freeRideStatus(card.id);
    expect(st.freeRideUsedToday).toBe(true);
    expect(st.nextRideFree).toBe(false);
    await ledgerMatches();
  });
  it('the count starts again the next day (Nepal time)', async () => {
    const card = await cardOf(SITA);
    for (let i = 0; i < 4; i++) await ride(card.cardNumber, 1, 5);
    clock += 86400000;
    await as(SITA);
    const st = await api.freeRideStatus(card.id);
    expect(st.spentTodayPaisa).toBe(0);
    expect(st.nextRideFree).toBe(false);
  });
});

describe('family cards (P-09) and replacement (P-10)', () => {
  async function looseNumber() {
    await as('9800000001');
    const [c] = await api.findCards('Grandfather');
    return c.card;
  }
  it('links a printed card with its activation code, tops it up, then unlinks it', async () => {
    const loose = await looseNumber();
    await as(SITA);
    await expect(api.linkCard(loose.cardNumber, '000000')).rejects.toThrow(/wrong/);
    const linked = await api.linkCard(loose.cardNumber, DEMO_UNLINKED_CARD.activationCode);
    expect(linked.balancePaisa).toBe(10000);
    expect((await api.myCards()).length).toBe(2);
    const { paymentId } = await api.startRecharge(linked.id, 20000, 'KHALTI');
    await api.demoGatewayCallback(paymentId, 'SUCCESS');
    await as('9800000011');
    await expect(api.linkCard(loose.cardNumber, DEMO_UNLINKED_CARD.activationCode)).rejects.toThrow(/another account/);
    await as(SITA);
    await api.unlinkCard(linked.id);
    expect((await api.myCards()).length).toBe(1);
    await as('9800000001');
    const [after] = await api.findCards('Grandfather');
    expect(after.card.balancePaisa).toBe(30000);
    expect(after.owner).toBe(null);
    await ledgerMatches();
  });
  it('the app card itself cannot be unlinked', async () => {
    const card = await cardOf(SITA);
    await expect(api.unlinkCard(card.id)).rejects.toThrow(/cannot be unlinked/);
  });
  it('a passenger replaces their own card; balance and discount move across', async () => {
    const old = await cardOf(BIKASH);
    await api.replaceMyCard(old.id);
    const cards = await api.myCards();
    expect(cards).toHaveLength(1);
    expect(cards[0].id === old.id).toBe(false);
    expect(cards[0].balancePaisa).toBe(old.balancePaisa);
    expect(cards[0].discountType).toBe('STUDENT');
    await expect(api.replaceMyCard(old.id)).rejects.toThrow(/already replaced/);
    await ledgerMatches();
  });
});

describe('self-correction (F-10, F-11)', () => {
  it('a forgotten tap-out is corrected and the difference refunded', async () => {
    const before = (await cardOf(SITA)).balancePaisa;
    const { card, trip } = await penaltyTrip(SITA);
    expect(trip.status).toBe('AUTO_CLOSED');
    const c = await api.correctTrip(trip.id, 5);
    expect(c.status).toBe('REFUNDED');
    expect(c.refundPaisa).toBe(2000); // Rs. 45 penalty - Rs. 25 fare
    expect((await api.myCards())[0].balancePaisa).toBe(before - 4500 + 2000);
    expect((await api.trips(card.id, 0, 1)).rows[0].status).toBe('CORRECTED');
    await expect(api.correctTrip(trip.id, 4)).rejects.toThrow(/Only trips/);
    await ledgerMatches();
  });

  async function penaltyTrip(phone: string) {
    const card = await cardOf(phone);
    await as('9800000003');
    let run = await api.myActiveRun();
    if (run) await api.endRun(run.run.id);
    run = await api.startRun('vh-1', 'UP');
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: card.cardNumber, mode: 'AUTO', manual: true });
    await api.endRun(run.run.id);
    clock += 60000;
    await as(phone);
    return { card, trip: (await api.trips(card.id, 0, 1)).rows[0] };
  }

  it('a large refund is held for admin review (student fare is much lower than the penalty)', async () => {
    const { trip } = await penaltyTrip(BIKASH);
    const c = await api.correctTrip(trip.id, 2);
    expect(c.refundPaisa).toBe(4500 - 1100);
    expect(c.status).toBe('HELD');
    await as('9800000001');
    const [held] = await api.listCorrections('HELD');
    expect(held.id).toBe(c.id);
    expect((await api.listFlags('OPEN')).some((f) => f.kind === 'LARGE_CORRECTION')).toBe(true);
    await api.reviewCorrection(c.id, true);
    await as(BIKASH);
    expect((await api.trips(held.cardId, 0, 1)).rows[0].status).toBe('CORRECTED');
    await ledgerMatches();
  });

  it('at most 2 corrections a month, and only within 7 days', async () => {
    for (let i = 0; i < 2; i++) {
      const { trip } = await penaltyTrip(SITA);
      await api.correctTrip(trip.id, 3);
    }
    const { trip } = await penaltyTrip(SITA);
    await expect(api.correctTrip(trip.id, 3)).rejects.toThrow(/at most 2/);
    await as('9800000001');
    expect((await api.listFlags('OPEN')).some((f) => f.kind === 'EXCESSIVE_CORRECTIONS')).toBe(true);
  });

  it('a trip older than 7 days cannot be corrected', async () => {
    const { trip } = await penaltyTrip(SITA);
    clock += 8 * 86400000;
    await as(SITA);
    await expect(api.correctTrip(trip.id, 3)).rejects.toThrow(/within 7 days/);
  });

  it('the exit stop must be after the boarding stop', async () => {
    const { trip } = await penaltyTrip(SITA);
    await expect(api.correctTrip(trip.id, 1)).rejects.toThrow(/after the one/);
  });
});

describe('suspicious activity (A-12) and manual adjustment (A-08)', () => {
  it('flags a card used on two buses within 5 minutes and can block it', async () => {
    const card = await cardOf(SITA);
    await as('9800000003');
    const r1 = await api.startRun('vh-1', 'UP');
    await api.processScan({ scanId: scanId(), runId: r1.run.id, payload: card.cardNumber, mode: 'AUTO', manual: true });
    clock += 60000;
    await as('9800000004');
    const r2 = await api.startRun('vh-3', 'UP');
    await api.processScan({ scanId: scanId(), runId: r2.run.id, payload: card.cardNumber, mode: 'AUTO', manual: true });
    await as('9800000001');
    const flags = await api.listFlags('OPEN');
    const f = flags.find((x) => x.kind === 'IMPOSSIBLE_TRAVEL')!;
    expect(f.holderName).toBe('Sita Passenger');
    await api.resolveFlag(f.id, 'BLOCK_CARD');
    const [c] = await api.findCards(card.cardNumber);
    expect(c.card.status).toBe('BLOCKED');
  });
  it('flags a reused QR code', async () => {
    const card = await cardOf(SITA);
    const t = await api.issueQrToken(card.id);
    await as('9800000003');
    const run = await api.startRun('vh-1', 'UP');
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: t.token, mode: 'AUTO', manual: false });
    clock += 15000;
    await api.processScan({ scanId: scanId(), runId: run.run.id, payload: t.token, mode: 'AUTO', manual: false });
    await as('9800000001');
    expect((await api.listFlags('OPEN')).map((f) => f.kind)).toEqual(['QR_REPLAY']);
  });
  it('adjusts a balance with a reason and refuses unsafe amounts', async () => {
    const card = await cardOf('9800000011');
    await as('9800000001');
    await expect(api.adjustBalance(card.id, 500, 'x')).rejects.toThrow(/reason/);
    await expect(api.adjustBalance(card.id, -10000, 'Wrong recharge reversed')).rejects.toThrow(/overdraft/);
    await api.adjustBalance(card.id, 500, 'Goodwill credit for bus breakdown');
    const led = await api.cardLedger(card.id, 0, 1);
    expect(led.rows[0].type).toBe('ADJUSTMENT');
    expect(led.rows[0].balanceAfterPaisa).toBe(2000);
    expect((await api.auditLog(0, 1)).rows[0].action).toBe('BALANCE_ADJUST');
    await as('9800000002');
    await expect(api.adjustBalance(card.id, 500, 'Goodwill credit')).rejects.toThrow(/permission/);
    await ledgerMatches();
  });
});

describe('settlement (F-05) and operator portal (F-06)', () => {
  it("yesterday's settlement is drafted automatically, then approved and locked", async () => {
    const card = await cardOf(SITA);
    await ride(card.cardNumber, 1, 5);
    clock += 86400000;
    await as('9800000001');
    const [st] = await api.listSettlements();
    expect(st.date).toBe('2026-12-07');
    expect(st.status).toBe('DRAFT');
    const bag = st.lines.find((l) => l.operatorId === 'op-bagmati')!;
    expect(bag.trips).toBe(1);
    expect(bag.faresPaisa).toBe(2500);
    expect(st.totalNetPaisa).toBe(2500);
    await api.approveSettlement(st.id);
    await expect(api.generateSettlement('2026-12-07')).rejects.toThrow(/locked/);
    await expect(api.generateSettlement('2026-12-08')).rejects.toThrow(/finished/);
  });
  it('an operator manager sees only their own company', async () => {
    const card = await cardOf(SITA);
    await ride(card.cardNumber, 1, 5);
    await as('9800000005');
    const o = await api.operatorOverview();
    expect(o.operator.id).toBe('op-bagmati');
    expect(o.vehicles.map((v) => v.id)).toEqual(['vh-1', 'vh-2']);
    expect(o.todayTrips).toBe(1);
    expect(o.todayFaresPaisa).toBe(2500);
    expect(o.settlements.every((s) => s.lines.every((l) => l.operatorId === 'op-bagmati'))).toBe(true);
    await expect(api.listSettlements()).rejects.toThrow(/permission/);
  });
  it('an operator manager role needs a bus company', async () => {
    await as('9800000001');
    await expect(api.setRole('9800000011', 'OPERATOR_MANAGER')).rejects.toThrow(/bus company/);
    const p = await api.setRole('9800000011', 'OPERATOR_MANAGER', 'op-himal');
    expect(p.operatorId).toBe('op-himal');
  });
});

describe('route simulation (A-14)', () => {
  it('a simulated bus moves along the route and loops', async () => {
    await as('9800000001');
    const sim = await api.startSimulation('rt-kalanki-koteshwor', 'UP', 30);
    clock += 120000; // 2 minutes at 30 km/h = 1 km
    let [bus] = (await api.liveBuses()).filter((b) => b.source === 'SIM');
    expect(bus.progressM).toBe(1000);
    clock += 16 * 60000 + 120000; // past the 8 km end: loops
    [bus] = (await api.liveBuses()).filter((b) => b.source === 'SIM');
    expect(bus.progressM! < 8000).toBe(true);
    await expect(api.startSimulation('rt-kalanki-koteshwor', 'UP', 200)).rejects.toThrow(/between/);
    await api.stopSimulation(sim.id);
    expect((await api.liveBuses()).some((b) => b.source === 'SIM')).toBe(false);
  });
});
