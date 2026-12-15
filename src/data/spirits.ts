import { getTotalLiquidMass } from '../sim/thermodynamics.ts';
import type { LiquidMix } from '../sim/types.ts';

export interface SpiritMetrics {
  abv: number; // 0..100 (%)
  sweetness: number; // 0..100
  acidity: number; // 0..100
  scorch: number; // 0..100
  toxicity: number; // 0..100
}

export type SpiritCategory =
  | 'spirit'
  | 'vinegar'
  | 'juice'
  | 'smoky'
  | 'toxic'
  | 'fermented'
  | 'empty';

export const BOTTLE_VOLUME_ML = 50;

export function calcBottleCount(volumeMl: number): number {
  return Math.floor(Math.max(0, volumeMl) / BOTTLE_VOLUME_ML);
}

export interface SpiritResult {
  name: string;
  category: SpiritCategory;
  comment: string;
  metrics: SpiritMetrics;
  volumeMl: number;
  bottleCount: number;
}

function clamp100(value: number): number {
  if (value <= 0) return 0;
  if (value >= 100) return 100;
  return Math.round(value * 10) / 10;
}

export function calculateMetrics(mix: LiquidMix): SpiritMetrics {
  const total = getTotalLiquidMass(mix);
  if (total <= 0.001) {
    return { abv: 0, sweetness: 0, acidity: 0, scorch: 0, toxicity: 0 };
  }

  return {
    abv: clamp100((mix.ethanol / total) * 100),
    sweetness: clamp100((mix.flavor / total) * 350),
    acidity: clamp100((mix.acidity / total) * 650),
    scorch: clamp100((mix.scorch / total) * 1000),
    toxicity: clamp100((mix.methanol / total) * 1200),
  };
}

/**
 * Evaluates the final bottled liquid purely from its 5 physical/chemical metrics.
 */
export function evaluateSpirit(mix: LiquidMix): SpiritResult {
  const total = getTotalLiquidMass(mix);
  const metrics = calculateMetrics(mix);
  const volumeMl = Math.round(total);
  const bottleCount = calcBottleCount(volumeMl);

  if (total < 5) {
    return {
      name: '빈 병',
      category: 'empty',
      comment: '아직 병입할 액체가 충분하지 않습니다. 발효와 증류를 진행해 보세요.',
      metrics,
      volumeMl,
      bottleCount,
    };
  }

  if (metrics.toxicity >= 35) {
    return {
      name: '공업용 독주',
      category: 'toxic',
      comment: '초록 연기를 걸러내지 못해 메탄올이 가득합니다. 마시면 큰일 나겠군요!',
      metrics,
      volumeMl,
      bottleCount,
    };
  }

  if (metrics.scorch >= 30) {
    return {
      name: '그을린 스모키 밀주',
      category: 'smoky',
      comment: '85°C를 넘어 당분이 눌어붙었습니다. 거친 불향과 탄내가 강렬하네요.',
      metrics,
      volumeMl,
      bottleCount,
    };
  }

  if (metrics.acidity >= 30) {
    return {
      name: '수제 과일 식초',
      category: 'vinegar',
      comment: '공기와 만나 알코올이 산으로 변했습니다. 샐러드 드레싱으론 최고입니다!',
      metrics,
      volumeMl,
      bottleCount,
    };
  }

  if (metrics.abv >= 35 && metrics.toxicity < 20 && metrics.scorch < 20 && metrics.acidity < 20) {
    return {
      name: '수제 증류주',
      category: 'spirit',
      comment: '초류는 비우고 본류만 정성껏 모았군요! 맑고 깔끔한 명품 증류주입니다.',
      metrics,
      volumeMl,
      bottleCount,
    };
  }

  if (metrics.sweetness >= 30 && metrics.abv < 15) {
    return {
      name: '달달한 발효 주스',
      category: 'juice',
      comment: '당분이 살아있고 도수가 낮아 남녀노소 누구나 즐기기 좋은 주스입니다.',
      metrics,
      volumeMl,
      bottleCount,
    };
  }

  if (metrics.abv >= 8) {
    return {
      name: '수제 발효주',
      category: 'fermented',
      comment: '은은한 도수와 발효 풍미가 어우러진 투박한 양조장 하우스 와인입니다.',
      metrics,
      volumeMl,
      bottleCount,
    };
  }

  return {
    name: '미숙성 혼합액',
    category: 'fermented',
    comment: '아직 특징이 뚜렷하지 않습니다. 조금 더 발효하거나 증류해 보세요.',
    metrics,
    volumeMl,
    bottleCount,
  };
}
