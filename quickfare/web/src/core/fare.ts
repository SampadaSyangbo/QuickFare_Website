// Fare engine (story A-02). Pure functions so they can be unit-tested and
// mirrored exactly by the SQL function qf_calc_fare in Supabase mode.
import type { FareConfig, Rounding } from './types';

/** Distance in metres between two stops of the same route direction. */
export function distanceM(boardCumM: number, exitCumM: number): number {
  return Math.abs(exitCumM - boardCumM);
}

export function applyRounding(paisa: number, rounding: Rounding): number {
  switch (rounding) {
    case 'NONE':
      return paisa;
    case 'NEAREST_1':
      return Math.round(paisa / 100) * 100;
    case 'NEAREST_5':
      return Math.round(paisa / 500) * 500;
    case 'UP_1':
      return Math.ceil(paisa / 100) * 100;
  }
}

/**
 * Fare = base + per-km rate x distance, kept between minimum and maximum,
 * then rounded. Integer arithmetic only: perKm is paisa per km and distance
 * is metres, so raw = base + round(perKm * metres / 1000).
 */
export function calcFare(cfg: Pick<FareConfig, 'baseFarePaisa' | 'perKmPaisa' | 'minFarePaisa' | 'maxFarePaisa' | 'rounding'>, metres: number): number {
  const raw = cfg.baseFarePaisa + Math.round((cfg.perKmPaisa * metres) / 1000);
  const clamped = Math.min(Math.max(raw, cfg.minFarePaisa), cfg.maxFarePaisa);
  return applyRounding(clamped, cfg.rounding);
}

/** The fare configuration in force at a given moment (latest effectiveFrom <= at). */
export function configAt<T extends { effectiveFrom: string }>(configs: T[], at: string): T | null {
  const t = new Date(at).getTime();
  let best: T | null = null;
  for (const c of configs) {
    const ct = new Date(c.effectiveFrom).getTime();
    if (ct <= t && (!best || ct > new Date(best.effectiveFrom).getTime())) best = c;
  }
  return best;
}

export interface Pricing {
  baseFarePaisa: number;
  discountPaisa: number;
  freePaisa: number;
  farePaisa: number;
}

/**
 * Full fare for one trip (A-02, F-09, F-01 to F-03):
 *   distance fare -> approved discount -> daily free ride.
 * The discounted fare is what counts towards the daily spend.
 */
export function priceTrip(
  cfg: Pick<FareConfig, 'baseFarePaisa' | 'perKmPaisa' | 'minFarePaisa' | 'maxFarePaisa' | 'rounding' | 'freeRideMode' | 'freeRideThresholdPaisa' | 'freeRideMaxPaisa'>,
  metres: number,
  discountPct: number,
  spentTodayPaisa: number,
  freeRideUsedToday: boolean,
): Pricing {
  const base = calcFare(cfg, metres);
  const discount = Math.round((base * discountPct) / 100);
  const afterDiscount = base - discount;
  let free = 0;
  if (cfg.freeRideMode === 'SINGLE_FREE_RIDE') {
    if (!freeRideUsedToday && spentTodayPaisa >= cfg.freeRideThresholdPaisa) free = Math.min(afterDiscount, cfg.freeRideMaxPaisa);
  } else if (cfg.freeRideMode === 'DAILY_CAP') {
    if (spentTodayPaisa >= cfg.freeRideThresholdPaisa) free = afterDiscount;
    else if (spentTodayPaisa + afterDiscount > cfg.freeRideThresholdPaisa) free = spentTodayPaisa + afterDiscount - cfg.freeRideThresholdPaisa;
  }
  return { baseFarePaisa: base, discountPaisa: discount, freePaisa: free, farePaisa: afterDiscount - free };
}

export function discountPct(cfg: Pick<FareConfig, 'studentDiscountPct' | 'seniorDiscountPct'>, type: 'STUDENT' | 'SENIOR' | null | undefined): number {
  return type === 'STUDENT' ? cfg.studentDiscountPct : type === 'SENIOR' ? cfg.seniorDiscountPct : 0;
}
