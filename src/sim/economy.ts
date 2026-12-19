import {
  DAY_DURATION_SEC,
  RENT_INTERVAL_DAYS,
  STARTING_CASH,
  WEEKLY_RENT_BASE,
} from '../data/catalog.ts';
import type { QualityGrade, SpiritCategory, SpiritMetrics, SpiritResult } from '../data/spirits.ts';

export interface CellarBatch {
  id: string;
  customName: string;
  category: SpiritCategory;
  grade: QualityGrade;
  metrics: SpiritMetrics;
  basePricePerBottle: number;
  bottlesRemaining: number;
  totalBottles: number;
  volumePerBottleMl: number;
  locked: boolean;
  createdDay: number;
}

export type CustomerKind = 'regular' | 'vip' | 'shady' | 'chef';

export interface CustomerOffer {
  id: string;
  customerName: string;
  customerKind: CustomerKind;
  batchId: string;
  bottlesWanted: number;
  baseOfferTotal: number;
  currentOfferTotal: number;
  haggleSuccessChance: number;
  haggleStage: 0 | 1;
  status: 'open' | 'accepted' | 'rejected' | 'walked';
  comment: string;
}

export interface EconomyState {
  cash: number;
  day: number;
  dayProgressSec: number;
  daysUntilRent: number;
  weeklyRent: number;
  reputation: number;
  bankrupt: boolean;
  totalEarned: number;
  totalBottlesSold: number;
  cellar: CellarBatch[];
  offers: CustomerOffer[];
  nextBatchSeq: number;
  nextOfferSeq: number;
}

const REGULAR_NAMES = ['동네 목수', '퇴근길 서기', '항구 선원', '벽돌공', '여관 단골'];
const CHEF_NAMES = ['골목 셰프', '식료품 상인', '절임 장인'];
const SHADY_NAMES = ['뒷골목 브로커', '부두 밀매상', '밤거리 기술자'];
const VIP_NAMES = ['수집가 백작', '주점 오너', '미식 평론가'];

export function createInitialEconomy(): EconomyState {
  return {
    cash: STARTING_CASH,
    day: 1,
    dayProgressSec: 0,
    daysUntilRent: RENT_INTERVAL_DAYS,
    weeklyRent: WEEKLY_RENT_BASE,
    reputation: 10,
    bankrupt: false,
    totalEarned: 0,
    totalBottlesSold: 0,
    cellar: [],
    offers: [],
    nextBatchSeq: 1,
    nextOfferSeq: 1,
  };
}

export function addBatchToCellar(econ: EconomyState, result: SpiritResult): CellarBatch | null {
  if (result.category === 'empty') {
    return null;
  }

  const bottles = Math.max(1, result.bottleCount);
  const volumePerBottleMl = Math.max(5, Math.round(result.volumeMl / bottles));

  const batch: CellarBatch = {
    id: `batch-${econ.nextBatchSeq++}`,
    customName: result.name,
    category: result.category,
    grade: result.grade,
    metrics: { ...result.metrics },
    basePricePerBottle: result.basePricePerBottle,
    bottlesRemaining: bottles,
    totalBottles: bottles,
    volumePerBottleMl,
    locked: false,
    createdDay: econ.day,
  };

  econ.cellar.push(batch);
  return batch;
}

export function renameCellarBatch(econ: EconomyState, batchId: string, name: string): boolean {
  const batch = econ.cellar.find((b) => b.id === batchId);
  if (!batch) return false;
  const trimmed = name.trim();
  if (!trimmed) return false;
  batch.customName = trimmed.slice(0, 24);
  return true;
}

export function toggleBatchLock(econ: EconomyState, batchId: string): boolean {
  const batch = econ.cellar.find((b) => b.id === batchId);
  if (!batch) return false;
  batch.locked = !batch.locked;
  return batch.locked;
}

function pickName(pool: string[], rng: () => number): string {
  const idx = Math.floor(rng() * pool.length) % pool.length;
  return pool[Math.max(0, idx)];
}

function isPremiumGrade(grade: QualityGrade): boolean {
  return grade === 'B' || grade === 'A' || grade === 'S';
}

function customerForBatch(batch: CellarBatch): { kind: CustomerKind; comment: string; pool: string[] } {
  if (batch.category === 'toxic' || batch.category === 'smoky') {
    return {
      kind: 'shady',
      pool: SHADY_NAMES,
      comment:
        batch.category === 'toxic'
          ? '공업용이나 거친 물건이 필요합니다. 조용히 현금으로 치르죠.'
          : '강한 탄내와 불향! 거친 손님들이 딱 찾는 맛입니다.',
    };
  }
  if (batch.category === 'vinegar') {
    return {
      kind: 'chef',
      pool: CHEF_NAMES,
      comment: '산도가 제대로 잡힌 수제 식초네요. 주방용으로 사겠습니다.',
    };
  }
  return {
    kind: 'regular',
    pool: REGULAR_NAMES,
    comment:
      batch.category === 'juice'
        ? '달콤하게 마시기 좋은 한 병 주세요.'
        : batch.category === 'spirit'
          ? '깔끔한 수제 증류주 냄새가 좋군요!'
          : '퇴근 후 가볍게 마실 발효주 몇 병 살게요.',
  };
}

/**
 * Generates up to 3 tailored offers based on current cellar stock.
 * Regular/chef/shady customers only consider unlocked batches.
 * VIP customers visit on even days OR whenever any B/A/S batch exists (even if locked).
 */
export function generateDailyOffers(
  econ: EconomyState,
  rng: () => number = Math.random
): CustomerOffer[] {
  const offers: CustomerOffer[] = [];
  const availableUnlocked = econ.cellar.filter((b) => !b.locked && b.bottlesRemaining > 0);
  const availablePremium = econ.cellar.filter(
    (b) => isPremiumGrade(b.grade) && b.bottlesRemaining > 0
  );

  // Regular / Chef / Shady offers (up to 2)
  const targetRegularCount = Math.min(2, availableUnlocked.length);
  const usedIds = new Set<string>();

  for (let i = 0; i < targetRegularCount; i++) {
    const candidates = availableUnlocked.filter((b) => !usedIds.has(b.id));
    if (candidates.length === 0) break;
    const pickIdx = Math.floor(rng() * candidates.length) % candidates.length;
    const batch = candidates[Math.max(0, pickIdx)];
    usedIds.add(batch.id);

    const maxQty = Math.min(3, batch.bottlesRemaining);
    const qty = Math.max(1, 1 + Math.floor(rng() * maxQty));
    const info = customerForBatch(batch);
    const baseTotal = Math.round(
      batch.basePricePerBottle * qty * (1 + econ.reputation * 0.01)
    );

    offers.push({
      id: `offer-${econ.nextOfferSeq++}`,
      customerName: pickName(info.pool, rng),
      customerKind: info.kind,
      batchId: batch.id,
      bottlesWanted: qty,
      baseOfferTotal: baseTotal,
      currentOfferTotal: baseTotal,
      haggleSuccessChance: info.kind === 'shady' ? 0.65 : 0.7,
      haggleStage: 0,
      status: 'open',
      comment: info.comment,
    });
  }

  // VIP offer: even days or whenever any B/A/S batch exists (respects locked masterpieces)
  const shouldSpawnVip =
    availablePremium.length > 0 && (econ.day % 2 === 0 || availablePremium.length > 0);

  if (shouldSpawnVip) {
    const sorted = [...availablePremium].sort((a, b) => b.basePricePerBottle - a.basePricePerBottle);
    const batch = sorted[0];
    const qty = Math.max(1, Math.min(3, batch.bottlesRemaining));
    const mult = 2.0 + rng() * 0.4; // 2.0x ~ 2.4x premium
    const baseTotal = Math.round(batch.basePricePerBottle * qty * mult);

    offers.push({
      id: `offer-${econ.nextOfferSeq++}`,
      customerName: pickName(VIP_NAMES, rng),
      customerKind: 'vip',
      batchId: batch.id,
      bottlesWanted: qty,
      baseOfferTotal: baseTotal,
      currentOfferTotal: baseTotal,
      haggleSuccessChance: 0.6,
      haggleStage: 0,
      status: 'open',
      comment: `${batch.grade}급 작품이 있다고 들었습니다. 최고가로 모시고 싶군요.`,
    });
  }

  econ.offers = offers;
  return offers;
}

export function acceptOffer(
  econ: EconomyState,
  offerId: string
): { ok: boolean; earned: number; repDelta: number } {
  const offer = econ.offers.find((o) => o.id === offerId);
  if (!offer || offer.status !== 'open') {
    return { ok: false, earned: 0, repDelta: 0 };
  }

  const batch = econ.cellar.find((b) => b.id === offer.batchId);
  if (!batch || batch.bottlesRemaining < offer.bottlesWanted) {
    offer.status = 'rejected';
    return { ok: false, earned: 0, repDelta: 0 };
  }

  batch.bottlesRemaining -= offer.bottlesWanted;
  if (batch.bottlesRemaining <= 0) {
    econ.cellar = econ.cellar.filter((b) => b.id !== batch.id);
  }

  const earned = offer.currentOfferTotal;
  econ.cash += earned;
  econ.totalEarned += earned;
  econ.totalBottlesSold += offer.bottlesWanted;

  let repDelta = 1;
  if (offer.customerKind === 'vip') {
    repDelta = 4;
  } else if (offer.customerKind === 'shady' && batch.category === 'toxic') {
    repDelta = -3;
  } else if (isPremiumGrade(batch.grade)) {
    repDelta = 2;
  }

  econ.reputation = Math.max(0, econ.reputation + repDelta);
  offer.status = 'accepted';

  return { ok: true, earned, repDelta };
}

export function haggleOffer(
  econ: EconomyState,
  offerId: string,
  bumpPct = 0.2,
  roll: number = Math.random()
): { ok: boolean; succeeded: boolean; newOfferTotal: number } {
  const offer = econ.offers.find((o) => o.id === offerId);
  if (!offer || offer.status !== 'open' || offer.haggleStage !== 0) {
    return { ok: false, succeeded: false, newOfferTotal: offer?.currentOfferTotal ?? 0 };
  }

  const chance = Math.max(
    0.25,
    Math.min(0.85, offer.haggleSuccessChance - (bumpPct - 0.2) * 1.2)
  );

  if (roll < chance) {
    offer.currentOfferTotal = Math.round(offer.baseOfferTotal * (1 + bumpPct));
    offer.haggleStage = 1;
    return { ok: true, succeeded: true, newOfferTotal: offer.currentOfferTotal };
  }

  offer.status = 'walked';
  return { ok: true, succeeded: false, newOfferTotal: offer.currentOfferTotal };
}

export function rejectOffer(econ: EconomyState, offerId: string): boolean {
  const offer = econ.offers.find((o) => o.id === offerId);
  if (!offer || offer.status !== 'open') return false;
  offer.status = 'rejected';
  return true;
}

export function advanceEconomyTime(
  econ: EconomyState,
  dt: number,
  avgFume = 0,
  rng: () => number = Math.random
): { dayChanged: boolean; rentCharged: boolean } {
  if (dt <= 0) {
    return { dayChanged: false, rentCharged: false };
  }

  econ.dayProgressSec += dt;
  let dayChanged = false;
  let rentCharged = false;

  while (econ.dayProgressSec >= DAY_DURATION_SEC) {
    econ.dayProgressSec -= DAY_DURATION_SEC;
    econ.day += 1;
    econ.daysUntilRent -= 1;
    dayChanged = true;

    if (avgFume > 35) {
      econ.reputation = Math.max(0, econ.reputation - 2);
    }

    if (econ.daysUntilRent <= 0) {
      econ.cash -= econ.weeklyRent;
      econ.daysUntilRent = RENT_INTERVAL_DAYS;
      rentCharged = true;
      if (econ.cash < 0) {
        econ.bankrupt = true;
      }
    }

    generateDailyOffers(econ, rng);
  }

  return { dayChanged, rentCharged };
}
